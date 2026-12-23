//! Following the pomodoro app (Study Assistant) through its read-only plugin
//! channel, `\\.\pipe\study-assistant-<user>-observe`.
//!
//! Only while the user has turned following on, a thread connects, sends one
//! `hello` and from then on only reads: the pomodoro app pushes its timer
//! state whenever it changes. Nothing else is ever sent. The page gets two
//! events: `pomodoro-link`, the link's status when it changes, and
//! `pomodoro-state`, each state message as the app sent it (the page checks
//! its fields before using them).
//!
//! The pomodoro app sends only on change, so silence says nothing: the link
//! is lost only when the pipe breaks. A lost link gets a few seconds to come
//! back while the status stays `connected` (the page keeps what it shows);
//! after that the status turns to `searching` and the pet is on its own until
//! the pomodoro app is back. Turning following off closes the pipe at once
//! and stops all attempts.
//!
//! The pomodoro app may also send `quit` (the user turned its desktop sprite
//! off): following turns off for this run, and the page gets `pomodoro-quit`
//! (a pet the pomodoro app started then quits).

use std::io::{self, Read, Write};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use serde_json::Value;

/// The plugin channel's protocol version this build speaks.
pub const PROTOCOL: u64 = 1;
/// A state message is about 150 bytes; a frame this big is not one.
pub const MAX_FRAME: usize = 16 * 1024;
/// How long a lost link may take to come back before the pet is on its own.
pub const GRACE: Duration = Duration::from_secs(5);
/// How often to retry during that time.
pub const GRACE_RETRY: Duration = Duration::from_secs(1);
/// How often to try otherwise (not found, or refused).
pub const RETRY: Duration = Duration::from_secs(5);
/// How often an open link looks for new bytes, and for following turned off.
const POLL: Duration = Duration::from_millis(100);

/// The pipe's name: the pomodoro app names it after the Windows user, keeping
/// only ASCII letters and digits.
pub fn pipe_name(user: &str) -> String {
    let user: String = user.chars().filter(char::is_ascii_alphanumeric).collect();
    format!(r"\\.\pipe\study-assistant-{user}-observe")
}

/// The hello: a 4-byte little-endian length, then the JSON.
pub fn hello_frame() -> Vec<u8> {
    let body = format!(r#"{{"type":"hello","protocol":{PROTOCOL}}}"#);
    let mut frame = (body.len() as u32).to_le_bytes().to_vec();
    frame.extend_from_slice(body.as_bytes());
    frame
}

// ---- reading -----------------------------------------------------------------

/// Cuts the byte stream into frames. Bytes may arrive in any pieces.
#[derive(Default)]
pub struct Frames {
    buf: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct TooLarge;

impl Frames {
    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<Vec<u8>>, TooLarge> {
        self.buf.extend_from_slice(bytes);
        let mut frames = Vec::new();
        while self.buf.len() >= 4 {
            let len = u32::from_le_bytes([self.buf[0], self.buf[1], self.buf[2], self.buf[3]]);
            let len = len as usize;
            if len > MAX_FRAME {
                return Err(TooLarge);
            }
            if self.buf.len() < 4 + len {
                break;
            }
            frames.push(self.buf[4..4 + len].to_vec());
            self.buf.drain(..4 + len);
        }
        Ok(frames)
    }
}

/// One message from the pomodoro app.
#[derive(Debug, PartialEq)]
pub enum Incoming {
    Hello {
        protocol: Option<u64>,
    },
    /// The whole message, `type` included; the page checks the fields.
    State(Value),
    Disabled,
    Unsupported,
    Busy,
    Error,
    /// The user turned the pomodoro app's desktop sprite off.
    Quit,
    /// Not JSON, not an object, or a type this build does not know (newer
    /// versions may add some): ignored once linked.
    Other,
}

pub fn classify(raw: &[u8]) -> Incoming {
    let Ok(Value::Object(map)) = serde_json::from_slice::<Value>(raw) else {
        return Incoming::Other;
    };
    match map.get("type").and_then(Value::as_str) {
        Some("hello") => Incoming::Hello {
            protocol: map.get("protocol").and_then(Value::as_u64),
        },
        Some("state") => Incoming::State(Value::Object(map)),
        Some("disabled") => Incoming::Disabled,
        Some("unsupported") => Incoming::Unsupported,
        Some("busy") => Incoming::Busy,
        Some("error") => Incoming::Error,
        Some("quit") => Incoming::Quit,
        _ => Incoming::Other,
    }
}

// ---- the link's status -----------------------------------------------------------

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Status {
    /// Following is turned off.
    #[default]
    Off,
    /// Waiting for the pomodoro app to start.
    Searching,
    Connected,
    /// The pomodoro app has not allowed plugins to read its state.
    Disabled,
    /// The two speak different versions.
    Unsupported,
    /// The pomodoro app has no room for another plugin.
    Busy,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Off => "off",
            Status::Searching => "searching",
            Status::Connected => "connected",
            Status::Disabled => "disabled",
            Status::Unsupported => "unsupported",
            Status::Busy => "busy",
        }
    }
}

/// Decides the status and when to try again. Each method returns the new
/// status when it changed.
pub struct Tracker {
    status: Status,
    lost_since: Option<Instant>,
}

impl Default for Tracker {
    fn default() -> Self {
        Tracker {
            status: Status::Off,
            lost_since: None,
        }
    }
}

impl Tracker {
    #[cfg(test)]
    pub fn status(&self) -> Status {
        self.status
    }

    fn set(&mut self, status: Status) -> Option<Status> {
        (self.status != status).then(|| {
            self.status = status;
            status
        })
    }

    /// Following was turned on.
    pub fn start(&mut self) -> Option<Status> {
        if self.status == Status::Off {
            self.set(Status::Searching)
        } else {
            None
        }
    }

    /// Following was turned off.
    pub fn stop(&mut self) -> Option<Status> {
        self.lost_since = None;
        self.set(Status::Off)
    }

    pub fn connected(&mut self) -> Option<Status> {
        self.lost_since = None;
        self.set(Status::Connected)
    }

    /// The pomodoro app answered but will not link (or unlinked us).
    pub fn refused(&mut self, why: Status) -> Option<Status> {
        self.lost_since = None;
        self.set(why)
    }

    /// The pomodoro app could not be reached, or the link broke. A link that
    /// was up stays `connected` for `GRACE`, retried every `GRACE_RETRY`.
    /// Returns the status change and how long to wait before trying again.
    pub fn unreachable(&mut self, now: Instant) -> (Option<Status>, Duration) {
        if self.status == Status::Connected {
            let since = *self.lost_since.get_or_insert(now);
            if now.duration_since(since) < GRACE {
                return (None, GRACE_RETRY);
            }
        }
        self.lost_since = None;
        (self.set(Status::Searching), RETRY)
    }
}

// ---- the switch ------------------------------------------------------------------

/// Whether following is on, shared with the page's command.
#[derive(Default)]
pub struct Follow {
    on: Mutex<bool>,
    changed: Condvar,
}

impl Follow {
    pub fn set(&self, on: bool) {
        *self.on.lock().unwrap_or_else(|e| e.into_inner()) = on;
        self.changed.notify_all();
    }

    pub fn is_on(&self) -> bool {
        *self.on.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Sleeps for `d`, or less if following is switched meanwhile.
    pub fn wait(&self, d: Duration) {
        let guard = self.on.lock().unwrap_or_else(|e| e.into_inner());
        let was = *guard;
        drop(self.changed.wait_timeout_while(guard, d, |on| *on == was));
    }

    pub fn wait_until_on(&self) {
        let guard = self.on.lock().unwrap_or_else(|e| e.into_inner());
        drop(self.changed.wait_while(guard, |on| !*on));
    }
}

// ---- one connection --------------------------------------------------------------

/// A connected pipe: readable without blocking, by asking first how many
/// bytes are waiting.
pub trait Pipe: Read + Write {
    fn available(&mut self) -> io::Result<usize>;
}

/// Where the link's news goes (the page, in the app).
pub trait Sink {
    fn status(&self, status: Status);
    fn state(&self, state: Value);
    /// The pomodoro app asked plugins to quit; following is already off.
    fn quit(&self);
}

#[derive(Debug, PartialEq, Eq)]
pub enum Ended {
    /// Could not connect, or the pipe closed before an answer.
    NotFound,
    /// Answered with this instead of a link (or unlinked us with `disabled`).
    Refused(Status),
    /// The pipe broke while linked.
    Lost,
    TurnedOff,
    /// The pomodoro app said `quit`.
    Quit,
}

/// Says hello, then forwards states until the link ends.
pub fn session<P: Pipe>(
    pipe: io::Result<P>,
    follow: &Follow,
    tracker: &mut Tracker,
    sink: &impl Sink,
) -> Ended {
    let Ok(mut pipe) = pipe else {
        return Ended::NotFound;
    };
    if pipe.write_all(&hello_frame()).is_err() {
        return Ended::NotFound;
    }
    let mut frames = Frames::default();
    let mut linked = false;
    let broken = |linked: bool| if linked { Ended::Lost } else { Ended::NotFound };
    loop {
        if !follow.is_on() {
            return Ended::TurnedOff;
        }
        let waiting = match pipe.available() {
            Ok(n) => n,
            Err(_) => return broken(linked),
        };
        if waiting == 0 {
            follow.wait(POLL);
            continue;
        }
        let mut buf = vec![0; waiting.min(4 + MAX_FRAME)];
        let read = match pipe.read(&mut buf) {
            Ok(0) | Err(_) => return broken(linked),
            Ok(n) => n,
        };
        let Ok(messages) = frames.push(&buf[..read]) else {
            return Ended::Refused(Status::Unsupported);
        };
        for raw in messages {
            let message = classify(&raw);
            if !linked {
                // The first message is always the answer to the hello.
                match message {
                    Incoming::Hello {
                        protocol: Some(PROTOCOL),
                    } => {
                        linked = true;
                        if let Some(s) = tracker.connected() {
                            sink.status(s);
                        }
                    }
                    Incoming::Disabled => return Ended::Refused(Status::Disabled),
                    Incoming::Busy => return Ended::Refused(Status::Busy),
                    _ => return Ended::Refused(Status::Unsupported),
                }
            } else {
                match message {
                    Incoming::State(state) => sink.state(state),
                    Incoming::Disabled => return Ended::Refused(Status::Disabled),
                    Incoming::Quit => return Ended::Quit,
                    _ => {} // unknown or out of place: ignored
                }
            }
        }
    }
}

/// Follows for as long as the app runs.
pub fn run<P: Pipe>(follow: &Follow, mut connect: impl FnMut() -> io::Result<P>, sink: &impl Sink) {
    let mut tracker = Tracker::default();
    loop {
        if !follow.is_on() {
            if let Some(s) = tracker.stop() {
                sink.status(s);
            }
            follow.wait_until_on();
        }
        if let Some(s) = tracker.start() {
            sink.status(s);
        }
        let wait = match session(connect(), follow, &mut tracker, sink) {
            Ended::TurnedOff => continue,
            Ended::Quit => {
                // Off for this run (the page's saved switch is not touched):
                // the status turns to off before anything is tried again.
                follow.set(false);
                sink.quit();
                continue;
            }
            Ended::Refused(why) => {
                if let Some(s) = tracker.refused(why) {
                    sink.status(s);
                }
                RETRY
            }
            Ended::NotFound | Ended::Lost => {
                let (change, wait) = tracker.unreachable(Instant::now());
                if let Some(s) = change {
                    sink.status(s);
                }
                wait
            }
        };
        follow.wait(wait);
    }
}

// ---- Windows ------------------------------------------------------------------------

#[cfg(target_os = "windows")]
mod windows_pipe {
    use std::fs::{File, OpenOptions};
    use std::io;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        #[link_name = "PeekNamedPipe"]
        fn peek_named_pipe(
            pipe: *mut core::ffi::c_void,
            buffer: *mut core::ffi::c_void,
            buffer_size: u32,
            bytes_read: *mut u32,
            total_available: *mut u32,
            bytes_left_this_message: *mut u32,
        ) -> i32;
    }

    /// SECURITY_IDENTIFICATION: the pipe's server may learn who we are, but
    /// may not act as us.
    const SECURITY_IDENTIFICATION: u32 = 1 << 16;

    pub fn connect(name: &str) -> io::Result<File> {
        OpenOptions::new()
            .read(true)
            .write(true)
            .security_qos_flags(SECURITY_IDENTIFICATION)
            .open(name)
    }

    impl super::Pipe for File {
        fn available(&mut self) -> io::Result<usize> {
            let mut total = 0u32;
            // SAFETY: the handle is this open pipe; only the count is written.
            let ok = unsafe {
                peek_named_pipe(
                    self.as_raw_handle(),
                    std::ptr::null_mut(),
                    0,
                    std::ptr::null_mut(),
                    &mut total,
                    std::ptr::null_mut(),
                )
            };
            if ok == 0 {
                Err(io::Error::last_os_error())
            } else {
                Ok(total as usize)
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use windows_pipe::connect;

#[cfg(test)]
#[path = "pomodoro_tests.rs"]
mod tests;
