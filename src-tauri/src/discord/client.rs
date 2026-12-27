//! The presence worker: connect, handshake, answer pings, reconnect with
//! backoff, rate-limit updates and clear the activity on exit.

use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};

use super::ipc::{
    read_frame, write_frame, Connector, IpcStream, OP_CLOSE, OP_FRAME, OP_HANDSHAKE, OP_PING,
    OP_PONG,
};
use super::presence::{self, Activity};
use crate::models::player::PlayerSnapshot;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Disabled,
    /// Enabled, but Discord is not running or not reachable yet.
    Disconnected,
    Connected,
}

#[derive(Clone)]
pub struct Config {
    pub application_id: String,
    /// Discord limits how often an activity may change; updates are coalesced.
    pub min_update_gap: Duration,
    pub reconnect_initial: Duration,
    pub reconnect_max: Duration,
}

impl Config {
    pub fn new(application_id: &str) -> Self {
        Self {
            application_id: application_id.to_owned(),
            min_update_gap: Duration::from_secs(5),
            reconnect_initial: Duration::from_secs(2),
            reconnect_max: Duration::from_secs(60),
        }
    }
}

enum Message {
    Activity(Option<Activity>),
    Enabled(bool),
    Shutdown,
}

pub struct DiscordPresence {
    sender: Sender<Message>,
    status: Arc<Mutex<Status>>,
    worker: Mutex<Option<JoinHandle<()>>>,
    last: Mutex<Option<Option<Activity>>>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Two presences are "the same" if only the timestamps drifted by a moment, so
/// the 2 Hz position ticks never cause a Discord update.
fn same_presence(a: &Option<Activity>, b: &Option<Activity>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => {
            let mut a = a.clone();
            let mut b = b.clone();
            let close = match (&a.timestamps, &b.timestamps) {
                (Some(x), Some(y)) => x.start.abs_diff(y.start) <= 3,
                (None, None) => true,
                _ => false,
            };
            a.timestamps = None;
            b.timestamps = None;
            close && a == b
        }
        _ => false,
    }
}

impl DiscordPresence {
    pub fn start(config: Config, connector: Arc<dyn Connector>, enabled: bool) -> Self {
        let (sender, receiver) = mpsc::channel();
        let status = Arc::new(Mutex::new(if enabled {
            Status::Disconnected
        } else {
            Status::Disabled
        }));
        let worker_status = Arc::clone(&status);
        let handle = thread::Builder::new()
            .name("discord-presence".into())
            .spawn(move || run(config, connector, enabled, receiver, worker_status))
            .ok();
        Self {
            sender,
            status,
            worker: Mutex::new(handle),
            last: Mutex::new(None),
        }
    }

    pub fn status(&self) -> Status {
        *self.status.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn set_enabled(&self, enabled: bool) {
        let _ = self.sender.send(Message::Enabled(enabled));
    }

    /// Call on every player state change; unchanged presences are dropped here.
    pub fn update(&self, snapshot: &PlayerSnapshot) {
        let next = presence::build(snapshot, now_secs());
        let mut last = self.last.lock().unwrap_or_else(|p| p.into_inner());
        if last
            .as_ref()
            .is_some_and(|previous| same_presence(previous, &next))
        {
            return;
        }
        *last = Some(next.clone());
        let _ = self.sender.send(Message::Activity(next));
    }

    /// Clears the presence, closes the socket and waits briefly for the worker.
    pub fn shutdown(&self) {
        let _ = self.sender.send(Message::Shutdown);
        let handle = self.worker.lock().unwrap_or_else(|p| p.into_inner()).take();
        if let Some(handle) = handle {
            let deadline = Instant::now() + Duration::from_secs(2);
            while !handle.is_finished() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }
            if handle.is_finished() {
                let _ = handle.join();
            }
        }
    }
}

struct Session {
    writer: Box<dyn IpcStream>,
    incoming: Receiver<(u32, Value)>,
    nonce: u64,
}

impl Drop for Session {
    fn drop(&mut self) {
        // Unblock the reader thread and release the cloned handle even when the
        // session is discarded without an explicit close (failed update, EOF).
        self.writer.shutdown();
    }
}

impl Session {
    fn open(connector: &dyn Connector, application_id: &str) -> Result<Self, String> {
        let stream = connector.connect().map_err(|e| e.to_string())?;
        let mut reader = stream.try_clone_box().map_err(|e| e.to_string())?;
        let mut writer = stream;
        let (tx, incoming) = mpsc::channel();
        thread::Builder::new()
            .name("discord-ipc-reader".into())
            .spawn(move || {
                while let Ok(frame) = read_frame(&mut reader) {
                    if tx.send(frame).is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| e.to_string())?;

        let handshake = write_frame(
            &mut writer,
            OP_HANDSHAKE,
            &json!({"v": 1, "client_id": application_id}),
        )
        .map_err(|e| e.to_string())
        .and_then(|_| match incoming.recv_timeout(Duration::from_secs(5)) {
            Ok((OP_FRAME, frame)) if frame["evt"] == "READY" => Ok(()),
            Ok((_, frame)) => Err(format!(
                "handshake refused: {}",
                frame["data"]["message"]
                    .as_str()
                    .unwrap_or("unexpected reply")
            )),
            Err(_) => Err("handshake timed out".into()),
        });

        match handshake {
            Ok(()) => Ok(Self {
                writer,
                incoming,
                nonce: 0,
            }),
            Err(error) => {
                // The reader thread is blocked in `read_frame` on its cloned
                // handle; shut the socket down so it exits instead of leaking
                // a thread and descriptor on every failed reconnect attempt.
                writer.shutdown();
                Err(error)
            }
        }
    }

    /// Handles pings and closes. Returns false when the connection is gone.
    fn service(&mut self) -> bool {
        loop {
            match self.incoming.try_recv() {
                Ok((OP_PING, payload)) => {
                    if write_frame(&mut self.writer, OP_PONG, &payload).is_err() {
                        return false;
                    }
                }
                Ok((OP_CLOSE, _)) => return false,
                Ok((_, frame)) => {
                    if frame["evt"] == "ERROR" {
                        tracing::warn!(
                            code = frame["data"]["code"].as_i64().unwrap_or(0),
                            "discord rejected an activity update"
                        );
                    }
                }
                Err(mpsc::TryRecvError::Empty) => return true,
                Err(mpsc::TryRecvError::Disconnected) => return false,
            }
        }
    }

    fn set_activity(&mut self, activity: &Option<Activity>) -> std::io::Result<()> {
        self.nonce += 1;
        let payload = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": std::process::id(),
                "activity": activity.as_ref().map(|a| serde_json::to_value(a).unwrap_or(Value::Null)),
            },
            "nonce": self.nonce.to_string(),
        });
        write_frame(&mut self.writer, OP_FRAME, &payload)
    }

    fn close(mut self, clear: bool) {
        if clear {
            let _ = self.set_activity(&None);
        }
        let _ = write_frame(&mut self.writer, OP_CLOSE, &json!({}));
        self.writer.shutdown();
    }
}

fn set_status(status: &Mutex<Status>, value: Status) {
    *status.lock().unwrap_or_else(|p| p.into_inner()) = value;
}

fn run(
    config: Config,
    connector: Arc<dyn Connector>,
    mut enabled: bool,
    receiver: Receiver<Message>,
    status: Arc<Mutex<Status>>,
) {
    let mut wanted: Option<Activity> = None;
    let mut sent: Option<Option<Activity>> = None;
    let mut session: Option<Session> = None;
    let mut backoff = config.reconnect_initial;
    let mut next_attempt = Instant::now();
    let mut last_send: Option<Instant> = None;

    loop {
        let mut shutdown = false;
        let mut first = match receiver.recv_timeout(Duration::from_millis(50)) {
            Ok(message) => Some(message),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => {
                shutdown = true;
                None
            }
        };
        while let Some(message) = first.take().or_else(|| receiver.try_recv().ok()) {
            match message {
                Message::Activity(activity) => wanted = activity,
                Message::Enabled(value) => {
                    enabled = value;
                    if !enabled {
                        if let Some(open) = session.take() {
                            open.close(true);
                        }
                        sent = None;
                    }
                }
                Message::Shutdown => shutdown = true,
            }
        }
        if shutdown {
            if let Some(open) = session.take() {
                open.close(true);
            }
            set_status(&status, Status::Disabled);
            return;
        }
        if !enabled {
            set_status(&status, Status::Disabled);
            continue;
        }

        if session.is_none() && Instant::now() >= next_attempt {
            match Session::open(connector.as_ref(), &config.application_id) {
                Ok(open) => {
                    session = Some(open);
                    backoff = config.reconnect_initial;
                    sent = None;
                    set_status(&status, Status::Connected);
                }
                Err(error) => {
                    tracing::debug!(%error, "discord not reachable");
                    next_attempt = Instant::now() + backoff;
                    backoff = (backoff * 2).min(config.reconnect_max);
                    set_status(&status, Status::Disconnected);
                }
            }
        }

        let Some(open) = session.as_mut() else {
            continue;
        };
        if !open.service() {
            session = None;
            sent = None;
            next_attempt = Instant::now() + config.reconnect_initial;
            set_status(&status, Status::Disconnected);
            continue;
        }
        let due = last_send.is_none_or(|at| at.elapsed() >= config.min_update_gap);
        let nothing_to_clear = sent.is_none() && wanted.is_none();
        if due && sent.as_ref() != Some(&wanted) && !nothing_to_clear {
            if open.set_activity(&wanted).is_ok() {
                sent = Some(wanted.clone());
                last_send = Some(Instant::now());
            } else {
                session = None;
                sent = None;
                next_attempt = Instant::now() + config.reconnect_initial;
                set_status(&status, Status::Disconnected);
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::net::{UnixListener, UnixStream};

    use super::*;
    use crate::discord::ipc::PathConnector;
    use crate::models::player::{PlaybackStatus, TrackSummary};

    const APP_ID: &str = "123456789012345678";

    fn playing(title: &str) -> PlayerSnapshot {
        PlayerSnapshot {
            status: PlaybackStatus::Playing,
            track: Some(TrackSummary {
                id: "t".into(),
                title: title.into(),
                artist: "Field Notes".into(),
                album: None,
                artwork_url: None,
                duration_ms: 100_000,
                provider: "local".into(),
                is_local: true,
                license_name: None,
                license_url: None,
                attribution: None,
            }),
            position_ms: 5_000,
            duration_ms: 100_000,
            ..Default::default()
        }
    }

    fn config() -> Config {
        Config {
            application_id: APP_ID.into(),
            min_update_gap: Duration::ZERO,
            reconnect_initial: Duration::from_millis(50),
            reconnect_max: Duration::from_millis(200),
        }
    }

    fn accept_and_handshake(listener: &UnixListener) -> UnixStream {
        let (mut stream, _) = listener.accept().unwrap();
        let (opcode, hello) = read_frame(&mut stream).unwrap();
        assert_eq!(
            (opcode, hello["v"].as_i64(), hello["client_id"].as_str()),
            (OP_HANDSHAKE, Some(1), Some(APP_ID))
        );
        let ready = json!({"cmd":"DISPATCH","evt":"READY","data":{"user":{"username":"tester"}}});
        write_frame(&mut stream, OP_FRAME, &ready).unwrap();
        stream
    }

    fn wait_for(presence: &DiscordPresence, wanted: Status) {
        for _ in 0..100 {
            if presence.status() == wanted {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        panic!("status never became {wanted:?}, is {:?}", presence.status());
    }

    #[test]
    fn handshake_activity_ping_and_clear_on_shutdown() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("discord-ipc-0");
        let listener = UnixListener::bind(&path).unwrap();
        let (tx, rx) = mpsc::channel();
        let server = thread::spawn(move || {
            let mut stream = accept_and_handshake(&listener);
            let (_, set) = read_frame(&mut stream).unwrap();
            tx.send(set).unwrap();
            write_frame(&mut stream, OP_PING, &json!({"nonce":"abc"})).unwrap();
            let (opcode, pong) = read_frame(&mut stream).unwrap();
            tx.send(json!({"op": opcode, "pong": pong})).unwrap();
            let (_, cleared) = read_frame(&mut stream).unwrap();
            tx.send(cleared).unwrap();
            let (opcode, _) = read_frame(&mut stream).unwrap();
            tx.send(json!({"closeOp": opcode})).unwrap();
        });

        let presence = DiscordPresence::start(config(), Arc::new(PathConnector(path)), true);
        presence.update(&playing("Amber Hours"));
        let recv = || rx.recv_timeout(Duration::from_secs(5)).unwrap();

        let set = recv();
        assert_eq!(set["cmd"], "SET_ACTIVITY");
        assert_eq!(set["args"]["activity"]["details"], "Amber Hours");
        assert_eq!(set["args"]["activity"]["type"], 2);
        assert_eq!(set["args"]["pid"], std::process::id());
        assert!(
            !set.to_string().contains("/home"),
            "no local paths are sent"
        );

        let pong = recv();
        assert_eq!(
            (pong["op"].as_u64(), pong["pong"]["nonce"].as_str()),
            (Some(OP_PONG as u64), Some("abc"))
        );
        assert_eq!(presence.status(), Status::Connected);

        presence.shutdown();
        assert_eq!(
            recv()["args"]["activity"],
            Value::Null,
            "presence is cleared on exit"
        );
        assert_eq!(recv()["closeOp"], OP_CLOSE);
        server.join().unwrap();
    }

    #[test]
    fn reconnects_and_resends_the_current_activity() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("discord-ipc-0");
        let listener = UnixListener::bind(&path).unwrap();
        let (tx, rx) = mpsc::channel();
        let server = thread::spawn(move || {
            let mut first = accept_and_handshake(&listener);
            tx.send(read_frame(&mut first).unwrap().1).unwrap();
            drop(first); // Discord restarts
            let mut second = accept_and_handshake(&listener);
            tx.send(read_frame(&mut second).unwrap().1).unwrap();
        });
        let presence = DiscordPresence::start(config(), Arc::new(PathConnector(path)), true);
        presence.update(&playing("Glasshouse"));
        let a = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let b = rx.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(a["args"]["activity"]["details"], "Glasshouse");
        assert_eq!(b["args"]["activity"]["details"], "Glasshouse");
        server.join().unwrap();
        presence.shutdown();
    }

    #[test]
    fn disabled_never_connects_until_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("discord-ipc-0");
        let listener = UnixListener::bind(&path).unwrap();
        listener.set_nonblocking(true).unwrap();
        let presence = DiscordPresence::start(config(), Arc::new(PathConnector(path)), false);
        presence.update(&playing("Quiet"));
        thread::sleep(Duration::from_millis(400));
        assert!(listener.accept().is_err(), "no connection while disabled");
        assert_eq!(presence.status(), Status::Disabled);

        listener.set_nonblocking(false).unwrap();
        presence.set_enabled(true);
        let _stream = accept_and_handshake(&listener);
        wait_for(&presence, Status::Connected);
        presence.shutdown();
    }

    #[test]
    fn unreachable_discord_stays_disconnected_without_panicking() {
        let dir = tempfile::tempdir().unwrap();
        let presence = DiscordPresence::start(
            config(),
            Arc::new(PathConnector(dir.path().join("missing"))),
            true,
        );
        presence.update(&playing("Nobody listening"));
        thread::sleep(Duration::from_millis(300));
        assert_eq!(presence.status(), Status::Disconnected);
        presence.shutdown();
    }

    #[test]
    fn timestamp_drift_does_not_cause_updates() {
        let a = presence::build(&playing("Same"), 1_000);
        let b = presence::build(&playing("Same"), 1_002);
        let c = presence::build(&playing("Same"), 1_060);
        assert!(same_presence(&a, &b));
        assert!(!same_presence(&a, &c), "a seek is a real change");
        assert!(!same_presence(&a, &None));
    }
}
