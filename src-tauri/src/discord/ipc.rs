//! Discord's local IPC: framing, socket discovery and transports.
//!
//! Frames are `[opcode: u32 LE][length: u32 LE][UTF-8 JSON]`. Linux uses a Unix
//! socket named `discord-ipc-N`; Windows uses the named pipe `\\.\pipe\discord-ipc-N`.
//! The Windows transport is compiled only on Windows and has not been run from
//! this build environment.

use std::io::{self, Read, Write};
use std::path::PathBuf;

use serde_json::Value;

pub const OP_HANDSHAKE: u32 = 0;
pub const OP_FRAME: u32 = 1;
pub const OP_CLOSE: u32 = 2;
pub const OP_PING: u32 = 3;
pub const OP_PONG: u32 = 4;

/// Discord never sends large frames; refuse anything absurd.
const MAX_FRAME: usize = 64 * 1024;

pub fn encode(opcode: u32, payload: &Value) -> Vec<u8> {
    let body = serde_json::to_vec(payload).unwrap_or_default();
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend_from_slice(&opcode.to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(&body);
    frame
}

pub fn read_frame(reader: &mut impl Read) -> io::Result<(u32, Value)> {
    let mut header = [0u8; 8];
    reader.read_exact(&mut header)?;
    let opcode = u32::from_le_bytes(header[0..4].try_into().unwrap());
    let length = u32::from_le_bytes(header[4..8].try_into().unwrap()) as usize;
    if length > MAX_FRAME {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "oversized IPC frame",
        ));
    }
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body)?;
    let value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    Ok((opcode, value))
}

pub fn write_frame(writer: &mut impl Write, opcode: u32, payload: &Value) -> io::Result<()> {
    writer.write_all(&encode(opcode, payload))?;
    writer.flush()
}

pub trait IpcStream: Read + Write + Send {
    fn try_clone_box(&self) -> io::Result<Box<dyn IpcStream>>;
    /// Unblocks a reader thread blocked in `read`.
    fn shutdown(&self);
}

#[cfg(unix)]
impl IpcStream for std::os::unix::net::UnixStream {
    fn try_clone_box(&self) -> io::Result<Box<dyn IpcStream>> {
        Ok(Box::new(self.try_clone()?))
    }
    fn shutdown(&self) {
        let _ = std::os::unix::net::UnixStream::shutdown(self, std::net::Shutdown::Both);
    }
}

/// Windows named pipe.
///
/// A synchronous pipe handle serialises I/O per file object, so a reader thread
/// parked in `ReadFile` would block every write on the same pipe (including the
/// handshake that makes Discord answer at all). Reads therefore only happen once
/// `PeekNamedPipe` reports data, which also lets `shutdown` stop the reader.
#[cfg(windows)]
mod pipe {
    use std::ffi::c_void;
    use std::fs::File;
    use std::io::{self, Read, Write};
    use std::os::windows::io::AsRawHandle;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use super::IpcStream;

    #[link(name = "kernel32")]
    extern "system" {
        fn PeekNamedPipe(
            pipe: *mut c_void,
            buffer: *mut c_void,
            buffer_size: u32,
            bytes_read: *mut u32,
            total_bytes_available: *mut u32,
            bytes_left_this_message: *mut u32,
        ) -> i32;
    }

    pub struct PipeStream {
        file: Arc<File>,
        closed: Arc<AtomicBool>,
    }

    impl PipeStream {
        pub fn new(file: File) -> Self {
            Self {
                file: Arc::new(file),
                closed: Arc::new(AtomicBool::new(false)),
            }
        }
    }

    impl Read for PipeStream {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            if buf.is_empty() {
                return Ok(0);
            }
            loop {
                if self.closed.load(Ordering::Acquire) {
                    return Err(io::Error::new(
                        io::ErrorKind::ConnectionAborted,
                        "discord pipe closed",
                    ));
                }
                let mut available = 0u32;
                // SAFETY: the handle is owned by `self.file` and outlives the call;
                // only the "total bytes available" out-pointer is requested.
                let ok = unsafe {
                    PeekNamedPipe(
                        self.file.as_raw_handle() as *mut c_void,
                        std::ptr::null_mut(),
                        0,
                        std::ptr::null_mut(),
                        &mut available,
                        std::ptr::null_mut(),
                    )
                };
                if ok == 0 {
                    // Discord closed its end (ERROR_BROKEN_PIPE) or the handle is gone.
                    return Err(io::Error::last_os_error());
                }
                if available > 0 {
                    let limit = buf.len().min(available as usize);
                    return (&*self.file).read(&mut buf[..limit]);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }

    impl Write for PipeStream {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            (&*self.file).write(buf)
        }
        fn flush(&mut self) -> io::Result<()> {
            (&*self.file).flush()
        }
    }

    impl IpcStream for PipeStream {
        fn try_clone_box(&self) -> io::Result<Box<dyn IpcStream>> {
            Ok(Box::new(PipeStream {
                file: Arc::clone(&self.file),
                closed: Arc::clone(&self.closed),
            }))
        }
        fn shutdown(&self) {
            self.closed.store(true, Ordering::Release);
        }
    }
}

pub trait Connector: Send + Sync {
    fn connect(&self) -> io::Result<Box<dyn IpcStream>>;
}

/// Finds a running Discord by probing `discord-ipc-0..9`.
pub struct SystemConnector;

impl Connector for SystemConnector {
    fn connect(&self) -> io::Result<Box<dyn IpcStream>> {
        let mut last = io::Error::new(io::ErrorKind::NotFound, "Discord is not running");
        for candidate in candidate_paths() {
            match open(&candidate) {
                Ok(stream) => return Ok(stream),
                Err(error) => last = error,
            }
        }
        Err(last)
    }
}

/// Connects to one specific socket path (used by tests).
pub struct PathConnector(pub PathBuf);

impl Connector for PathConnector {
    fn connect(&self) -> io::Result<Box<dyn IpcStream>> {
        open(&self.0)
    }
}

#[cfg(unix)]
fn open(path: &std::path::Path) -> io::Result<Box<dyn IpcStream>> {
    Ok(Box::new(std::os::unix::net::UnixStream::connect(path)?))
}

#[cfg(windows)]
fn open(path: &std::path::Path) -> io::Result<Box<dyn IpcStream>> {
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)?;
    Ok(Box::new(pipe::PipeStream::new(file)))
}

#[cfg(not(any(unix, windows)))]
fn open(_: &std::path::Path) -> io::Result<Box<dyn IpcStream>> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "Discord IPC is not supported here",
    ))
}

#[cfg(windows)]
pub fn candidate_paths() -> Vec<PathBuf> {
    (0..10)
        .map(|n| PathBuf::from(format!(r"\\.\pipe\discord-ipc-{n}")))
        .collect()
}

/// Runtime directories used by native, Flatpak and Snap Discord installs.
#[cfg(unix)]
pub fn candidate_paths() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
        .iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .collect();
    roots.push(PathBuf::from("/tmp"));
    roots.dedup();
    let subdirs = [
        "",
        "app/com.discordapp.Discord",
        "app/com.discordapp.DiscordCanary",
        "snap.discord",
        "snap.discord-canary",
    ];
    let mut paths = Vec::new();
    for root in &roots {
        for sub in subdirs {
            for n in 0..10 {
                paths.push(root.join(sub).join(format!("discord-ipc-{n}")));
            }
        }
    }
    paths
}

#[cfg(not(any(unix, windows)))]
pub fn candidate_paths() -> Vec<PathBuf> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip_and_use_little_endian_header() {
        let payload = serde_json::json!({"v":1,"client_id":"123"});
        let bytes = encode(OP_HANDSHAKE, &payload);
        assert_eq!(&bytes[0..4], &[0, 0, 0, 0]);
        let length = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        assert_eq!(length, bytes.len() - 8);
        let (opcode, value) = read_frame(&mut &bytes[..]).unwrap();
        assert_eq!((opcode, value), (OP_HANDSHAKE, payload));
    }

    #[test]
    fn oversized_and_truncated_frames_are_rejected() {
        let mut huge = Vec::new();
        huge.extend_from_slice(&1u32.to_le_bytes());
        huge.extend_from_slice(&(10_000_000u32).to_le_bytes());
        assert!(read_frame(&mut &huge[..]).is_err());
        let truncated = [1u8, 0, 0, 0, 5, 0, 0, 0, b'{'];
        assert!(read_frame(&mut &truncated[..]).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn candidates_cover_native_flatpak_and_snap() {
        let paths: Vec<String> = candidate_paths()
            .iter()
            .map(|p| p.display().to_string())
            .collect();
        assert!(paths.iter().any(|p| p.ends_with("discord-ipc-0")));
        assert!(paths
            .iter()
            .any(|p| p.contains("app/com.discordapp.Discord/discord-ipc-")));
        assert!(paths
            .iter()
            .any(|p| p.contains("snap.discord/discord-ipc-")));
        assert_eq!(
            paths
                .iter()
                .filter(|p| p.starts_with("/tmp/discord-ipc-"))
                .count(),
            10
        );
    }
}
