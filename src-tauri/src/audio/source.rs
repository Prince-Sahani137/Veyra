//! Byte sources for the decoder worker.
//!
//! Local files and remote HTTP streams implement one trait, so the rest of the
//! audio stack does not care where the bytes come from. Nothing here runs on the
//! CPAL callback thread: reads are blocking and happen on the engine worker.
//!
//! Remote reads use HTTP range requests with a fixed read-ahead window. Every
//! request asks for `identity` encoding (so byte offsets stay honest), follows
//! at most a few validated https redirects by hand, and is bounded by a
//! timeout. Providers may hand in a re-resolve hook: Jamendo stream URLs
//! expire, so a 403/410 refreshes the URL once instead of dropping the track.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use symphonia::core::io::MediaSource;
use url::Url;

use crate::util::error::AppError;

/// How many bytes one HTTP range request asks for.
pub const READ_AHEAD_BYTES: usize = 512 * 1024;
/// Upper bound for a server that ignores `Range` and answers with the whole body.
pub const MAX_BUFFERED_BYTES: u64 = 512 * 1024 * 1024;
/// Redirect hops a stream request may follow before giving up.
pub const MAX_REDIRECTS: usize = 3;
/// Per-request timeout for remote streams. Kept short so a stalled CDN node
/// fails over to a fresh range request (and, if needed, the queue can recover)
/// instead of freezing playback for tens of seconds.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(6);
/// How many times a dropped HTTP read is reopened from the current byte.
const MAX_READ_RETRIES: u32 = 3;
/// Overall retry window for a single decoder read. Immediate disconnects can
/// use every retry, while repeated 6 s read timeouts stop after roughly two
/// attempts instead of stacking four timeouts and stalling the song.
const MAX_READ_RECOVERY: Duration = Duration::from_secs(12);

/// Where a track's bytes come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceKind {
    Local,
    Remote,
}

/// A seekable byte source the decoder can read from.
pub trait AudioSource: Read + Seek + Send + Sync {
    fn kind(&self) -> SourceKind;
    /// Human-readable name that never contains query strings or credentials.
    fn label(&self) -> &str;
    /// Container hint (usually a file extension) for the probe.
    fn hint(&self) -> Option<&str>;
    fn total_len(&self) -> Option<u64>;
}

/// Type-erased source handed to the decoder.
pub struct Source {
    inner: Box<dyn AudioSource>,
    seekable: Arc<AtomicBool>,
}

impl Source {
    pub fn local(path: impl AsRef<Path>) -> io::Result<Self> {
        Ok(Self {
            inner: Box::new(LocalSource::open(path.as_ref())?),
            seekable: Arc::new(AtomicBool::new(true)),
        })
    }

    pub fn remote(config: RemoteConfig) -> io::Result<Self> {
        Ok(Self {
            inner: Box::new(HttpRangeSource::open(config)?),
            // Remote containers are advertised as non-seekable while the probe
            // runs, which stops fragmenting demuxers reading to EOF. The decoder
            // switches this back on as soon as probing succeeds.
            seekable: Arc::new(AtomicBool::new(false)),
        })
    }

    /// Shared switch used by the decoder to enable seeking after probing.
    pub fn seekability(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.seekable)
    }

    pub fn kind(&self) -> SourceKind {
        self.inner.kind()
    }

    pub fn label(&self) -> &str {
        self.inner.label()
    }

    pub fn hint(&self) -> Option<&str> {
        self.inner.hint()
    }
}

impl Read for Source {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        self.inner.read(out)
    }
}

impl Seek for Source {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        self.inner.seek(from)
    }
}

impl MediaSource for Source {
    fn is_seekable(&self) -> bool {
        self.seekable.load(Ordering::Acquire)
    }

    fn byte_len(&self) -> Option<u64> {
        self.inner.total_len()
    }
}

/// A file on disk. Kept as its own type so the label/hint logic is shared with
/// the future provider bridge instead of duplicated at call sites.
struct LocalSource {
    file: File,
    path: PathBuf,
    hint: Option<String>,
}

impl LocalSource {
    fn open(path: &Path) -> io::Result<Self> {
        let file = File::open(path)?;
        let hint = path
            .extension()
            .and_then(|value| value.to_str())
            .map(str::to_ascii_lowercase);
        Ok(Self {
            file,
            path: path.to_path_buf(),
            hint,
        })
    }
}

impl Read for LocalSource {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        self.file.read(out)
    }
}

impl Seek for LocalSource {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        self.file.seek(from)
    }
}

impl AudioSource for LocalSource {
    fn kind(&self) -> SourceKind {
        SourceKind::Local
    }

    fn label(&self) -> &str {
        self.path.to_str().unwrap_or("local file")
    }

    fn hint(&self) -> Option<&str> {
        self.hint.as_deref()
    }

    fn total_len(&self) -> Option<u64> {
        self.file.metadata().ok().map(|metadata| metadata.len())
    }
}

/// Cooperative cancellation for one open stream.
///
/// `ureq` can only interrupt a blocked connect or body read by shutting its
/// agent down, so every open owns a signal and registers its agent here. Each
/// stream gets its own signal: cancelling a prebuffer must never kill the track
/// that is already playing.
pub struct CancelSignal {
    flag: AtomicBool,
    agents: Mutex<Vec<ureq::Agent>>,
}

impl CancelSignal {
    pub fn new() -> Self {
        Self {
            flag: AtomicBool::new(false),
            agents: Mutex::new(Vec::new()),
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::Relaxed)
    }

    /// Sets the flag and shuts down every agent registered for this open. The
    /// shutdown closes in-use sockets, which wakes a blocked read immediately.
    pub fn cancel(&self) {
        self.flag.store(true, Ordering::Relaxed);
        let agents = {
            let mut agents = self
                .agents
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            std::mem::take(&mut *agents)
        };
        for agent in agents {
            agent.shutdown();
        }
    }

    fn register_agent(&self, agent: &ureq::Agent) {
        let mut agents = self
            .agents
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        agents.push(agent.clone());
        let cancelled = self.is_cancelled();
        drop(agents);
        if cancelled {
            agent.clone().shutdown();
        }
    }
}

impl Default for CancelSignal {
    fn default() -> Self {
        Self::new()
    }
}

/// Everything needed to open a remote stream.
pub struct RemoteConfig {
    url: String,
    label: String,
    window: usize,
    timeout: Duration,
    hint: Option<String>,
    cancel: Arc<CancelSignal>,
    resolve: Option<Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>>,
}

impl RemoteConfig {
    pub fn new(url: impl Into<String>, label: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            label: label.into(),
            window: READ_AHEAD_BYTES,
            timeout: DEFAULT_TIMEOUT,
            hint: None,
            cancel: Arc::new(CancelSignal::new()),
            resolve: None,
        }
    }

    /// Read-ahead window in bytes. Smaller windows make tests deterministic;
    /// production uses [`READ_AHEAD_BYTES`].
    pub fn with_window(mut self, bytes: usize) -> Self {
        self.window = bytes.max(1);
        self
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn with_hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    pub fn with_cancel(mut self, cancel: Arc<CancelSignal>) -> Self {
        self.cancel = cancel;
        self
    }

    /// Called once when the server reports the URL expired (403/410).
    pub fn with_resolve(
        mut self,
        resolve: Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>,
    ) -> Self {
        self.resolve = Some(resolve);
        self
    }
}

struct HttpRangeSource {
    agent: ureq::Agent,
    url: String,
    label: String,
    hint: Option<String>,
    window: usize,
    cancel: Arc<CancelSignal>,
    resolve: Option<Arc<dyn Fn() -> Result<String, AppError> + Send + Sync>>,
    position: u64,
    length: Option<u64>,
    buffer: Vec<u8>,
    buffer_start: u64,
    /// A 206 response is consumed incrementally so the decoder can start before
    /// the complete read-ahead range has arrived. The mutex keeps this source
    /// Sync while the body itself only needs to be Send.
    body: Option<Mutex<ureq::Body>>,
    range_end: Option<u64>,
}

impl HttpRangeSource {
    fn open(config: RemoteConfig) -> io::Result<Self> {
        validate_stream_url(&config.url).map_err(|error| invalid(error.to_string()))?;
        // A stream response can remain open for the entire song. A global
        // timeout also counts time spent consuming that response body, so it
        // would terminate otherwise healthy playback after the configured limit.
        // Bound connection/headers and each individual network read instead;
        // the per-read budget resets as audio bytes continue to arrive.
        let client = ureq::Agent::config_builder()
            .timeout_resolve(Some(config.timeout))
            .timeout_connect(Some(config.timeout))
            .timeout_send_request(Some(config.timeout))
            .timeout_recv_response(Some(config.timeout))
            .timeout_per_read(Some(config.timeout))
            .http_status_as_error(false)
            .max_redirects(0)
            .user_agent(concat!("Veyra/", env!("CARGO_PKG_VERSION")))
            .build();
        let agent = ureq::Agent::new_with_config(client);
        config.cancel.register_agent(&agent);
        Ok(Self {
            agent,
            url: config.url,
            label: config.label,
            hint: config.hint,
            window: config.window.max(1),
            cancel: config.cancel,
            resolve: config.resolve,
            position: 0,
            length: None,
            buffer: Vec::new(),
            buffer_start: 0,
            body: None,
            range_end: None,
        })
    }

    fn check_cancel(&self) -> io::Result<()> {
        if self.cancel.is_cancelled() {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                "playback was cancelled",
            ));
        }
        Ok(())
    }

    /// Sends one range request. Redirects are followed by hand (CDNs such as
    /// googlevideo hand a request to another cache node with a `302`), and
    /// every hop must pass `validate_stream_url`. The new URL is kept for the
    /// following requests and inherits the headers recorded for the old one.
    fn request(&mut self, start: u64, end: u64) -> io::Result<ureq::http::Response<ureq::Body>> {
        let range = format!("bytes={start}-{end}");
        for _ in 0..=MAX_REDIRECTS {
            self.check_cancel()?;
            let mut request = self
                .agent
                .get(&self.url)
                .header("Range", range.as_str())
                .header("Accept-Encoding", "identity");
            // Headers the provider recorded for this URL (YouTube's client User-Agent).
            for (name, value) in crate::providers::stream_headers::lookup(&self.url) {
                request = request.header(name.as_str(), value.as_str());
            }
            let response = request.call().map_err(|error| {
                io::Error::other(format!("the stream request could not be sent: {error}"))
            })?;
            tracing::debug!(
                start,
                end,
                status = response.status().as_u16(),
                custom_headers = crate::providers::stream_headers::lookup(&self.url).len(),
                target = %url_diag(&self.url),
                "stream range response"
            );
            if !matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
                return Ok(response);
            }
            let next = response
                .headers()
                .get("location")
                .and_then(|value| value.to_str().ok())
                .and_then(|location| Url::parse(&self.url).ok()?.join(location).ok())
                .map(String::from)
                .filter(|next| validate_stream_url(next).is_ok());
            let Some(next) = next else {
                return Ok(response);
            };
            let inherited = crate::providers::stream_headers::lookup(&self.url);
            crate::providers::stream_headers::register(&next, inherited);
            self.url = next;
        }
        Err(io::Error::other("the stream redirected too many times"))
    }

    fn refresh(&mut self) -> io::Result<bool> {
        let Some(resolve) = self.resolve.clone() else {
            return Ok(false);
        };
        self.check_cancel()?;
        let previous = self.url.clone();
        let url = resolve().map_err(|error| io::Error::other(error.to_string()))?;
        validate_stream_url(&url).map_err(|error| io::Error::other(error.to_string()))?;
        tracing::debug!(
            changed = previous != url,
            previous = %url_diag(&previous),
            refreshed = %url_diag(&url),
            "remote stream URL refreshed"
        );
        self.url = url;
        Ok(true)
    }

    fn read_body(&self, body: &mut ureq::Body, limit: usize) -> io::Result<Vec<u8>> {
        let mut reader = body.as_reader();
        let mut buffer = Vec::with_capacity(limit.min(64 * 1024));
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            self.check_cancel()?;
            let read = reader.read(&mut chunk).map_err(|error| {
                io::Error::other(format!("the stream was interrupted: {error}"))
            })?;
            if read == 0 {
                break;
            }
            if buffer.len() + read > limit {
                return Err(io::Error::other(
                    "the server sent more data than the range it advertised",
                ));
            }
            buffer.extend_from_slice(&chunk[..read]);
        }
        Ok(buffer)
    }

    fn fill(&mut self, start: u64) -> io::Result<()> {
        // A seek outside the bytes already received abandons the old response
        // and starts a fresh range at the requested byte offset.
        self.body = None;
        self.range_end = None;
        if let Some(len) = self.length {
            if start >= len {
                self.buffer.clear();
                self.buffer_start = start;
                return Ok(());
            }
        }
        let last = match self.length {
            Some(len) => start.saturating_add(self.window as u64 - 1).min(len - 1),
            None => start.saturating_add(self.window as u64 - 1),
        };
        let mut refreshed = false;
        loop {
            self.check_cancel()?;
            let mut response = self.request(start, last)?;
            let status = response.status().as_u16();
            match status {
                206 => {
                    let (range_start, range_end, total) = parse_content_range(response.headers())?;
                    if range_start != start {
                        return Err(io::Error::other(
                            "the server answered a different range than requested",
                        ));
                    }
                    if let Some(total) = total {
                        self.length = Some(total);
                    }
                    self.buffer.clear();
                    self.buffer_start = range_start;
                    self.range_end = Some(range_end);
                    // A server may cap each range below the requested end;
                    // only the advertised total or a later 416 establishes EOF.
                    // Do not read the whole range here. The decoder worker can
                    // consume bytes as the CDN sends them, while received bytes
                    // remain cached for seeks within this range.
                    self.body = Some(Mutex::new(response.into_body()));
                    return Ok(());
                }
                200 => {
                    if start != 0 {
                        return Err(io::Error::other(
                            "the server ignored the range request and sent the whole file",
                        ));
                    }
                    self.buffer =
                        self.read_body(response.body_mut(), MAX_BUFFERED_BYTES as usize)?;
                    self.length = Some(self.buffer.len() as u64);
                    self.buffer_start = 0;
                    return Ok(());
                }
                403 | 410 => {
                    if !refreshed && self.refresh()? {
                        refreshed = true;
                        continue;
                    }
                    let body = response
                        .body_mut()
                        .with_config()
                        .limit(512)
                        .read_to_string()
                        .unwrap_or_default();
                    tracing::debug!(
                        status,
                        refreshed,
                        body = %body.trim(),
                        "stream range refused"
                    );
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "the stream URL has expired",
                    ));
                }
                416 => {
                    if self.length.is_some_and(|len| start < len) {
                        return Err(io::Error::other(
                            "the server rejected a range that starts inside the file",
                        ));
                    }
                    self.length = Some(start);
                    self.buffer.clear();
                    self.buffer_start = start;
                    return Ok(());
                }
                _ => {
                    return Err(io::Error::other(format!(
                        "the stream request failed with HTTP {status}"
                    )))
                }
            }
        }
    }
}

impl HttpRangeSource {
    fn read_once(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if out.is_empty() {
            return Ok(0);
        }

        loop {
            if self.length.is_some_and(|len| self.position >= len) {
                return Ok(0);
            }

            let buffer_end = self.buffer_start.saturating_add(self.buffer.len() as u64);
            let in_buffer = self.position >= self.buffer_start && self.position < buffer_end;
            if in_buffer {
                let offset = (self.position - self.buffer_start) as usize;
                let available = self.buffer.len() - offset;
                let read = available.min(out.len());
                out[..read].copy_from_slice(&self.buffer[offset..offset + read]);
                self.position += read as u64;
                return Ok(read);
            }

            // Continue consuming the current 206 response when the cursor is
            // at its received edge, or when a seek lands later in this same
            // requested range. This preserves in-window seeking without
            // discarding the connection or issuing another HTTP request.
            let can_continue = self.body.is_some()
                && self
                    .range_end
                    .is_some_and(|end| self.position >= buffer_end && self.position <= end);
            if can_continue {
                let range_end = self.range_end.expect("checked above");
                let remaining = range_end.saturating_sub(buffer_end).saturating_add(1);
                let seek_gap = self.position.saturating_sub(buffer_end);
                let wanted = if seek_gap > 0 {
                    usize::try_from(seek_gap).unwrap_or(usize::MAX)
                } else {
                    out.len()
                };
                let limit = wanted
                    .min(64 * 1024)
                    .min(usize::try_from(remaining).unwrap_or(usize::MAX));
                if limit == 0 {
                    self.body = None;
                    continue;
                }

                self.check_cancel()?;
                let mut chunk = vec![0u8; limit];
                let read = {
                    let body = self.body.as_ref().expect("checked above");
                    let mut body = body.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                    body.as_reader().read(&mut chunk)?
                };
                if read == 0 {
                    self.body = None;
                    // An empty range must not spin forever. If this was a
                    // partial window, the next iteration requests the next
                    // range; if no bytes were ever received, report EOF.
                    if self.buffer.is_empty() {
                        return Ok(0);
                    }
                    continue;
                }
                self.buffer.extend_from_slice(&chunk[..read]);
                continue;
            }

            self.fill(self.position)?;
            if self.buffer.is_empty() && self.body.is_none() {
                return Ok(0);
            }
        }
    }
}

impl Read for HttpRangeSource {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let started = Instant::now();
        let mut attempt = 0u32;
        loop {
            match self.read_once(out) {
                Ok(read) => return Ok(read),
                Err(error)
                    if attempt < MAX_READ_RETRIES
                        && started.elapsed() < MAX_READ_RECOVERY
                        && !self.cancel.is_cancelled()
                        && matches!(
                            error.kind(),
                            io::ErrorKind::Other
                                | io::ErrorKind::ConnectionAborted
                                | io::ErrorKind::ConnectionReset
                                | io::ErrorKind::TimedOut
                                | io::ErrorKind::UnexpectedEof
                                | io::ErrorKind::WouldBlock
                                | io::ErrorKind::BrokenPipe
                        ) =>
                {
                    attempt += 1;
                    tracing::debug!(
                        attempt,
                        position = self.position,
                        %error,
                        "remote read failed; reopening stream from the current byte"
                    );
                    self.body = None;
                    self.range_end = None;
                    thread::sleep(Duration::from_millis(40 * u64::from(attempt)));
                }
                Err(error) => return Err(error),
            }
        }
    }
}

impl Seek for HttpRangeSource {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        let target = match from {
            SeekFrom::Start(offset) => i128::from(offset),
            SeekFrom::Current(delta) => i128::from(self.position) + i128::from(delta),
            SeekFrom::End(delta) => {
                let len = self.length.ok_or_else(|| {
                    io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "the stream length is not known yet",
                    )
                })?;
                i128::from(len) + i128::from(delta)
            }
        };
        if target < 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "cannot seek before the start of the stream",
            ));
        }
        self.position = u64::try_from(target).unwrap_or(u64::MAX);
        Ok(self.position)
    }
}

impl AudioSource for HttpRangeSource {
    fn kind(&self) -> SourceKind {
        SourceKind::Remote
    }

    fn label(&self) -> &str {
        &self.label
    }

    fn hint(&self) -> Option<&str> {
        self.hint.as_deref()
    }

    fn total_len(&self) -> Option<u64> {
        self.length
    }
}

/// Stream URLs must be `https`, except for loopback `http` used by local
/// proxies and tests. Credentials embedded in the URL are always rejected so a
/// provider response can never smuggle a secret into a request line.
pub fn validate_stream_url(raw: &str) -> Result<(), AppError> {
    let url = Url::parse(raw).map_err(|_| AppError::invalid_input("The stream URL is invalid"))?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::invalid_input(
            "Stream URLs must not contain credentials",
        ));
    }
    let host = url
        .host_str()
        .ok_or_else(|| AppError::invalid_input("The stream URL has no host"))?;
    match url.scheme() {
        "https" => Ok(()),
        "http" if is_loopback(host) => Ok(()),
        _ => Err(AppError::invalid_input("Stream URLs must use https")),
    }
}

/// Non-secret URL diagnostics: host, query parameter names, and how soon
/// `expire` is (when present). Never includes signatures or tokens.
fn url_diag(raw: &str) -> String {
    let Ok(url) = Url::parse(raw) else {
        return "unparseable".into();
    };
    let mut keys: Vec<String> = url.query_pairs().map(|(key, _)| key.into_owned()).collect();
    keys.sort();
    keys.dedup();
    let expire = url
        .query_pairs()
        .find(|(key, _)| key == "expire")
        .and_then(|(_, value)| value.parse::<u64>().ok())
        .map(|expire| {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |elapsed| elapsed.as_secs());
            i64::try_from(expire).unwrap_or(i64::MAX) - i64::try_from(now).unwrap_or(i64::MAX)
        });
    format!(
        "{} keys=[{}] expire_in={:?}",
        url.host_str().unwrap_or("?"),
        keys.join(","),
        expire
    )
}

fn is_loopback(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    let bare = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    bare.parse::<std::net::IpAddr>()
        .is_ok_and(|address| address.is_loopback())
}

fn parse_content_range(headers: &ureq::http::HeaderMap) -> io::Result<(u64, u64, Option<u64>)> {
    let value = headers
        .get("content-range")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| io::Error::other("the stream response had no Content-Range header"))?;
    let value = value
        .strip_prefix("bytes ")
        .ok_or_else(|| io::Error::other("the stream response had an invalid Content-Range"))?;
    let (range, total) = value
        .split_once('/')
        .ok_or_else(|| io::Error::other("the stream response had an invalid Content-Range"))?;
    let (start, end) = range
        .split_once('-')
        .ok_or_else(|| io::Error::other("the stream response had an invalid Content-Range"))?;
    let start = parse_u64(start)?;
    let end = parse_u64(end)?;
    if end < start {
        return Err(io::Error::other(
            "the stream response had an inverted Content-Range",
        ));
    }
    let total = match total.trim() {
        "*" => None,
        value => Some(parse_u64(value)?),
    };
    Ok((start, end, total))
}

fn parse_u64(raw: &str) -> io::Result<u64> {
    raw.trim()
        .parse::<u64>()
        .map_err(|_| io::Error::other("the stream response had an invalid Content-Range"))
}

fn invalid(message: String) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::AtomicUsize;
    use std::sync::Mutex;
    use std::thread;

    #[derive(Clone, Copy)]
    enum Behaviour {
        HonorRange,
        HonorRangeWithoutTotal,
        IgnoreRange,
        ExpireOnce,
        AlwaysGone,
        DropFirstBody,
    }

    struct Server {
        url: String,
        requests: Arc<Mutex<Vec<Option<String>>>>,
    }

    fn serve(data: Vec<u8>, behaviour: Behaviour) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        let address = listener.local_addr().expect("mock server address");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&requests);
        let counter = Arc::new(AtomicUsize::new(0));
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                let data = data.clone();
                let seen = Arc::clone(&seen);
                let counter = Arc::clone(&counter);
                thread::spawn(move || {
                    handle(stream, &data, behaviour, &seen, &counter);
                });
            }
        });
        Server {
            url: format!("http://{address}/stream.mp3"),
            requests,
        }
    }

    fn handle(
        mut stream: TcpStream,
        data: &[u8],
        behaviour: Behaviour,
        seen: &Mutex<Vec<Option<String>>>,
        counter: &AtomicUsize,
    ) {
        let Ok(clone) = stream.try_clone() else {
            return;
        };
        let mut reader = BufReader::new(clone);
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() {
            return;
        }
        let mut range = None;
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).unwrap_or(0) == 0 {
                break;
            }
            if header == "\r\n" {
                break;
            }
            if let Some(value) = header
                .strip_prefix("Range: ")
                .or_else(|| header.strip_prefix("range: "))
            {
                range = Some(value.trim().to_owned());
            }
        }
        seen.lock().expect("request log").push(range.clone());
        let first = counter.fetch_add(1, Ordering::SeqCst) == 0;

        if matches!(behaviour, Behaviour::ExpireOnce) && first {
            write_response(&mut stream, 403, None, &[]);
            return;
        }
        if matches!(behaviour, Behaviour::AlwaysGone) {
            write_response(&mut stream, 410, None, &[]);
            return;
        }
        if matches!(behaviour, Behaviour::IgnoreRange) {
            write_response(&mut stream, 200, None, data);
            return;
        }

        let Some((start, end)) = range.as_deref().and_then(parse_range) else {
            write_response(&mut stream, 416, None, &[]);
            return;
        };
        if start >= data.len() as u64 {
            let total = if matches!(behaviour, Behaviour::HonorRange) {
                format!("bytes */{}", data.len())
            } else {
                "bytes */*".to_owned()
            };
            write_response(&mut stream, 416, Some(total), &[]);
            return;
        }
        let end = (end.min(data.len() as u64 - 1)) as usize;
        let body = &data[start as usize..=end];
        if matches!(behaviour, Behaviour::DropFirstBody) && first {
            let head = format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nConnection: close\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{}\r\n\r\n",
                body.len(),
                data.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let partial = body.len().min(8);
            let _ = stream.write_all(&body[..partial]);
            let _ = stream.flush();
            return;
        }
        let total = if matches!(behaviour, Behaviour::HonorRangeWithoutTotal) {
            format!("bytes {start}-{end}/*")
        } else {
            format!("bytes {start}-{end}/{}", data.len())
        };
        write_response(&mut stream, 206, Some(total), body);
    }

    fn parse_range(value: &str) -> Option<(u64, u64)> {
        let value = value.strip_prefix("bytes=")?;
        let (start, end) = value.split_once('-')?;
        Some((start.parse().ok()?, end.parse().ok()?))
    }

    fn write_response(stream: &mut TcpStream, status: u16, range: Option<String>, body: &[u8]) {
        let reason = match status {
            200 => "OK",
            206 => "Partial Content",
            403 => "Forbidden",
            410 => "Gone",
            416 => "Range Not Satisfiable",
            _ => "Error",
        };
        let mut head = format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\nAccept-Ranges: bytes\r\n",
            body.len()
        );
        if let Some(range) = range {
            head.push_str(&format!("Content-Range: {range}\r\n"));
        }
        head.push_str("\r\n");
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(body);
        let _ = stream.flush();
    }

    fn sample(len: usize) -> Vec<u8> {
        (0..len).map(|index| (index % 251) as u8).collect()
    }

    fn request_count(server: &Server) -> usize {
        server.requests.lock().expect("request log").len()
    }

    #[test]
    fn local_source_reads_and_seeks() {
        let directory = tempfile::tempdir().expect("temp dir");
        let path = directory.path().join("track.flac");
        std::fs::write(&path, b"0123456789").expect("write fixture");

        let mut source = Source::local(&path).expect("open local source");
        assert_eq!(source.kind(), SourceKind::Local);
        assert_eq!(source.hint(), Some("flac"));
        assert_eq!(source.byte_len(), Some(10));

        let mut head = [0u8; 4];
        source.read_exact(&mut head).expect("read head");
        assert_eq!(&head, b"0123");

        source.seek(SeekFrom::Start(6)).expect("seek");
        let mut tail = [0u8; 4];
        source.read_exact(&mut tail).expect("read tail");
        assert_eq!(&tail, b"6789");
    }

    #[test]
    fn remote_source_reads_across_windows() {
        let data = sample(1_000);
        let server = serve(data.clone(), Behaviour::HonorRange);
        let mut source = Source::remote(RemoteConfig::new(&server.url, "test").with_window(64))
            .expect("open remote source");

        let mut out = Vec::new();
        source.read_to_end(&mut out).expect("read stream");
        assert_eq!(out, data);
        assert!(request_count(&server) > 1);
    }

    #[test]
    fn remote_source_is_marked_non_seekable_for_probing_until_enabled() {
        let data = sample(64);
        let server = serve(data, Behaviour::HonorRange);
        let source = Source::remote(RemoteConfig::new(&server.url, "test").with_window(64))
            .expect("open remote source");
        assert!(!source.is_seekable());
        source.seekability().store(true, Ordering::Release);
        assert!(source.is_seekable());
    }

    #[test]
    fn remote_read_retries_after_a_mid_body_disconnect() {
        let data = sample(256);
        let server = serve(data.clone(), Behaviour::DropFirstBody);
        let mut source = Source::remote(RemoteConfig::new(&server.url, "test").with_window(64))
            .expect("open remote source");
        let mut got = Vec::new();
        source.read_to_end(&mut got).expect("read across retry");
        assert_eq!(got, data);
        assert!(
            request_count(&server) >= 2,
            "the dropped response must be reopened from the current byte"
        );
    }

    #[test]
    fn remote_body_can_stream_longer_than_the_per_read_timeout() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind slow server");
        let address = listener.local_addr().expect("slow server address");
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let Ok(clone) = stream.try_clone() else {
                return;
            };
            let mut reader = BufReader::new(clone);
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                return;
            }
            loop {
                let mut header = String::new();
                if reader.read_line(&mut header).unwrap_or(0) == 0 || header == "\r\n" {
                    break;
                }
            }

            let head = b"HTTP/1.1 206 Partial Content\r\nContent-Length: 48\r\nContent-Range: bytes 0-47/48\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n";
            if stream.write_all(head).is_err() || stream.write_all(&[1u8; 12]).is_err() {
                return;
            }
            let _ = stream.flush();
            // Keep the full response longer than the timeout while ensuring
            // each individual body read has a generous scheduling margin.
            for value in [2u8, 3, 4] {
                thread::sleep(Duration::from_millis(400));
                if stream.write_all(&[value; 12]).is_err() {
                    return;
                }
                let _ = stream.flush();
            }
        });

        let url = format!("http://{address}/stream.mp3");
        let mut source = Source::remote(
            RemoteConfig::new(url, "long stream")
                .with_window(48)
                .with_timeout(Duration::from_secs(1)),
        )
        .expect("open remote source");
        let mut bytes = [0u8; 48];
        source
            .read_exact(&mut bytes)
            .expect("stream should outlive the per-read timeout");
        assert_eq!(&bytes[..12], &[1u8; 12]);
        assert_eq!(&bytes[12..24], &[2u8; 12]);
        assert_eq!(&bytes[24..36], &[3u8; 12]);
        assert_eq!(&bytes[36..], &[4u8; 12]);
    }

    #[test]
    fn remote_source_yields_bytes_before_the_range_finishes_downloading() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind slow server");
        let address = listener.local_addr().expect("slow server address");
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let Ok(clone) = stream.try_clone() else {
                return;
            };
            let mut reader = BufReader::new(clone);
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                return;
            }
            loop {
                let mut header = String::new();
                if reader.read_line(&mut header).unwrap_or(0) == 0 || header == "\r\n" {
                    break;
                }
            }

            let head = b"HTTP/1.1 206 Partial Content\r\nContent-Length: 64\r\nContent-Range: bytes 0-63/64\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n";
            if stream.write_all(head).is_err() || stream.write_all(&[7u8; 16]).is_err() {
                return;
            }
            let _ = stream.flush();
            // A full-window read would block here. Incremental reads should
            // return the first bytes while the remainder is still in flight.
            thread::sleep(Duration::from_secs(1));
            let _ = stream.write_all(&[9u8; 48]);
            let _ = stream.flush();
        });

        let url = format!("http://{address}/stream.mp3");
        let mut source = Source::remote(RemoteConfig::new(url, "slow test").with_window(64))
            .expect("open slow source");
        let started = std::time::Instant::now();
        let mut head = [0u8; 16];
        source.read_exact(&mut head).expect("read first bytes");
        assert_eq!(head, [7u8; 16]);
        assert!(
            started.elapsed() < Duration::from_millis(800),
            "the first bytes were not exposed until the full range arrived"
        );
    }

    #[test]
    fn remote_seek_within_window_does_not_refetch() {
        let server = serve(sample(256), Behaviour::HonorRange);
        let mut source = Source::remote(RemoteConfig::new(&server.url, "test").with_window(64))
            .expect("open remote source");

        let mut buffer = [0u8; 16];
        source.read_exact(&mut buffer).expect("read head");
        assert_eq!(request_count(&server), 1);

        source
            .seek(SeekFrom::Start(32))
            .expect("seek inside window");
        source.read_exact(&mut buffer).expect("read middle");
        assert_eq!(request_count(&server), 1);

        source.seek(SeekFrom::Start(200)).expect("seek past window");
        source.read_exact(&mut buffer).expect("read tail");
        assert_eq!(request_count(&server), 2);
    }

    #[test]
    fn remote_source_accepts_servers_without_range_support() {
        let data = sample(500);
        let server = serve(data.clone(), Behaviour::IgnoreRange);
        let mut source = Source::remote(RemoteConfig::new(&server.url, "test").with_window(64))
            .expect("open remote source");

        let mut head = [0u8; 10];
        source.read_exact(&mut head).expect("read head");
        source.seek(SeekFrom::Start(400)).expect("seek");
        source.read_exact(&mut head).expect("read tail");
        assert_eq!(&head, &data[400..410]);
    }

    #[test]
    fn remote_read_past_end_returns_eof() {
        let data = sample(100);
        let server = serve(data.clone(), Behaviour::HonorRangeWithoutTotal);
        let mut source = Source::remote(RemoteConfig::new(&server.url, "test").with_window(32))
            .expect("open remote source");

        let mut out = Vec::new();
        source.read_to_end(&mut out).expect("read stream");
        assert_eq!(out, data);
        assert_eq!(source.read(&mut [0u8; 8]).expect("read eof"), 0);
    }

    #[test]
    fn expired_url_is_refreshed_once() {
        let data = sample(100);
        let server = serve(data.clone(), Behaviour::ExpireOnce);
        let url = server.url.clone();
        let resolutions = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&resolutions);
        let resolve = Arc::new(move || {
            counter.fetch_add(1, Ordering::SeqCst);
            Ok(url.clone())
        });

        let mut source = Source::remote(
            RemoteConfig::new(&server.url, "test")
                .with_window(64)
                .with_resolve(resolve),
        )
        .expect("open remote source");

        let mut out = Vec::new();
        source.read_to_end(&mut out).expect("read stream");
        assert_eq!(out, data);
        assert_eq!(resolutions.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn unrecoverable_stream_error_is_reported() {
        let server = serve(sample(10), Behaviour::AlwaysGone);
        let mut source =
            Source::remote(RemoteConfig::new(&server.url, "test")).expect("open remote source");
        let error = source.read(&mut [0u8; 4]).expect_err("gone stream");
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
    }

    #[test]
    fn cancellation_interrupts_a_read() {
        let server = serve(sample(10), Behaviour::HonorRange);
        let cancel = Arc::new(CancelSignal::new());
        let mut source =
            Source::remote(RemoteConfig::new(&server.url, "test").with_cancel(Arc::clone(&cancel)))
                .expect("open remote source");

        cancel.cancel();
        let error = source.read(&mut [0u8; 4]).expect_err("cancelled read");
        assert_eq!(error.kind(), io::ErrorKind::Interrupted);
        assert_eq!(request_count(&server), 0);
    }

    #[test]
    fn cancellation_wakes_a_request_that_never_answers() {
        // A server that accepts the connection, reads the request, and then
        // holds it open without sending a response. Only an agent shutdown can
        // wake the blocked call before the per-read timeout.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind hanging server");
        let url = format!(
            "http://{}/stream.mp3",
            listener.local_addr().expect("hanging address")
        );
        let (accepted_tx, accepted_rx) = std::sync::mpsc::channel();
        thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                accepted_tx.send(()).ok();
                thread::sleep(Duration::from_secs(10));
                drop(stream);
            }
        });

        let cancel = Arc::new(CancelSignal::new());
        let mut source =
            Source::remote(RemoteConfig::new(&url, "test").with_cancel(Arc::clone(&cancel)))
                .expect("open remote source");
        let reader = thread::spawn(move || {
            let mut buffer = [0u8; 4];
            source.read(&mut buffer)
        });

        accepted_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("the request reached the server");
        let started = std::time::Instant::now();
        cancel.cancel();
        let error = reader
            .join()
            .expect("reader thread")
            .expect_err("cancelled");
        assert!(started.elapsed() < Duration::from_secs(2), "{error}");
    }

    #[test]
    fn stream_urls_must_be_https_or_loopback() {
        assert!(validate_stream_url("https://prod-1.storage.jamendo.com/x.mp3").is_ok());
        assert!(validate_stream_url("http://127.0.0.1:8898/x").is_ok());
        assert!(validate_stream_url("http://[::1]:8898/x").is_ok());
        assert!(validate_stream_url("http://localhost/x").is_ok());
        assert!(validate_stream_url("http://example.com/x").is_err());
        assert!(validate_stream_url("file:///etc/passwd").is_err());
        assert!(validate_stream_url("https://user:pass@example.com/x").is_err());
        assert!(validate_stream_url("not a url").is_err());
    }

    #[test]
    fn content_range_parsing_rejects_garbage() {
        assert!(parse_content_range(&ureq::http::HeaderMap::new()).is_err());
    }
}
