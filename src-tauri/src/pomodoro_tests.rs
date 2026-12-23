use super::*;
use std::collections::VecDeque;
use std::sync::Arc;

fn frame(json: &str) -> Vec<u8> {
    let mut f = (json.len() as u32).to_le_bytes().to_vec();
    f.extend_from_slice(json.as_bytes());
    f
}

const HELLO_OK: &str = r#"{"type":"hello","protocol":1}"#;
const FOCUS: &str = r#"{"type":"state","state":"focus","remainingMs":3000000,"totalMs":3000000,"away":null,"idlePaused":false}"#;
const AWAY: &str = r#"{"type":"state","state":"away","remainingMs":600000,"totalMs":600000,"away":{"reason":"bathroom","timeUp":false},"idlePaused":false}"#;

/// What happens once every chunk has been read.
#[derive(Clone, Copy)]
enum Then {
    /// The pomodoro app goes away.
    Break,
    /// The user turns following off (ends a session test).
    TurnOff,
    /// Nothing more arrives.
    Wait,
}

struct FakePipe {
    chunks: VecDeque<Vec<u8>>,
    written: Arc<Mutex<Vec<u8>>>,
    then: Then,
    follow: Arc<Follow>,
}

impl FakePipe {
    fn new(chunks: Vec<Vec<u8>>, then: Then, follow: &Arc<Follow>) -> (Self, Arc<Mutex<Vec<u8>>>) {
        let written = Arc::new(Mutex::new(Vec::new()));
        let pipe = FakePipe {
            chunks: chunks.into(),
            written: written.clone(),
            then,
            follow: follow.clone(),
        };
        (pipe, written)
    }
}

impl Read for FakePipe {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let Some(mut chunk) = self.chunks.pop_front() else {
            return Ok(0);
        };
        let n = chunk.len().min(buf.len());
        buf[..n].copy_from_slice(&chunk[..n]);
        if n < chunk.len() {
            self.chunks.push_front(chunk.split_off(n));
        }
        Ok(n)
    }
}

impl Write for FakePipe {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.written.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Pipe for FakePipe {
    fn available(&mut self) -> io::Result<usize> {
        if let Some(c) = self.chunks.front() {
            return Ok(c.len());
        }
        match self.then {
            Then::Break => Err(io::ErrorKind::BrokenPipe.into()),
            Then::TurnOff => {
                self.follow.set(false);
                Ok(0)
            }
            Then::Wait => Ok(0),
        }
    }
}

#[derive(Debug, PartialEq)]
enum Event {
    Status(Status),
    State(Value),
    Quit,
}

#[derive(Default)]
struct Recorder(Mutex<Vec<Event>>);

impl Sink for Recorder {
    fn status(&self, status: Status) {
        self.0.lock().unwrap().push(Event::Status(status));
    }
    fn state(&self, state: Value) {
        self.0.lock().unwrap().push(Event::State(state));
    }
    fn quit(&self) {
        self.0.lock().unwrap().push(Event::Quit);
    }
}

impl Recorder {
    fn events(&self) -> Vec<String> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .map(|e| match e {
                Event::Status(s) => s.as_str().to_owned(),
                Event::State(v) => format!("state:{}", v["state"].as_str().unwrap_or("?")),
                Event::Quit => "quit".to_owned(),
            })
            .collect()
    }
}

fn on() -> Arc<Follow> {
    let follow = Arc::new(Follow::default());
    follow.set(true);
    follow
}

/// Runs one session over these chunks; returns how it ended, what the page
/// got and what was sent.
fn run_session(chunks: Vec<Vec<u8>>, then: Then) -> (Ended, Vec<String>, Vec<u8>) {
    let follow = on();
    let (pipe, written) = FakePipe::new(chunks, then, &follow);
    let sink = Recorder::default();
    let mut tracker = Tracker::default();
    tracker.start();
    let ended = session(Ok(pipe), &follow, &mut tracker, &sink);
    let sent = written.lock().unwrap().clone();
    (ended, sink.events(), sent)
}

// ---- names and frames ---------------------------------------------------------------

#[test]
fn the_pipe_is_named_like_the_pomodoro_app_names_it() {
    assert_eq!(
        pipe_name("ryder"),
        r"\\.\pipe\study-assistant-ryder-observe"
    );
    assert_eq!(
        pipe_name("Ry der_é.1"),
        r"\\.\pipe\study-assistant-Ryder1-observe"
    );
}

#[test]
fn the_hello_is_one_frame_with_this_protocol() {
    assert_eq!(hello_frame(), frame(r#"{"type":"hello","protocol":1}"#));
}

#[test]
fn frames_arrive_in_any_pieces() {
    let mut stream = frame(HELLO_OK);
    stream.extend(frame(FOCUS));
    stream.extend(frame(""));
    let mut frames = Frames::default();
    let mut got = Vec::new();
    for byte in &stream {
        got.extend(frames.push(&[*byte]).unwrap());
    }
    assert_eq!(
        got,
        vec![
            HELLO_OK.as_bytes().to_vec(),
            FOCUS.as_bytes().to_vec(),
            vec![]
        ]
    );

    let mut frames = Frames::default();
    assert_eq!(frames.push(&stream).unwrap().len(), 3);
}

#[test]
fn a_frame_bigger_than_any_message_is_refused() {
    let mut frames = Frames::default();
    let ok = vec![b' '; MAX_FRAME];
    assert_eq!(
        frames
            .push(&frame(std::str::from_utf8(&ok).unwrap()))
            .unwrap()
            .len(),
        1
    );
    let mut frames = Frames::default();
    // Refused from the length alone, before the body arrives.
    assert_eq!(
        frames.push(&((MAX_FRAME + 1) as u32).to_le_bytes()),
        Err(TooLarge)
    );
}

#[test]
fn messages_are_told_apart_by_their_type() {
    assert_eq!(
        classify(HELLO_OK.as_bytes()),
        Incoming::Hello { protocol: Some(1) }
    );
    assert_eq!(
        classify(br#"{"type":"hello"}"#),
        Incoming::Hello { protocol: None }
    );
    let Incoming::State(state) = classify(AWAY.as_bytes()) else {
        panic!("a state");
    };
    assert_eq!(state["away"]["reason"], "bathroom");
    assert_eq!(state["remainingMs"], 600000);
    assert_eq!(classify(br#"{"type":"disabled"}"#), Incoming::Disabled);
    assert_eq!(
        classify(br#"{"type":"unsupported","protocol":2}"#),
        Incoming::Unsupported
    );
    assert_eq!(classify(br#"{"type":"busy"}"#), Incoming::Busy);
    assert_eq!(classify(br#"{"type":"error"}"#), Incoming::Error);
    assert_eq!(classify(br#"{"type":"quit"}"#), Incoming::Quit);
    for other in [
        &br#"{"type":"somethingNew","x":1}"#[..],
        br#"{"state":"focus"}"#,
        br#"["state"]"#,
        b"not json",
        b"",
    ] {
        assert_eq!(classify(other), Incoming::Other);
    }
}

// ---- status ---------------------------------------------------------------------------

#[test]
fn turning_on_searches_and_turning_off_says_off() {
    let mut t = Tracker::default();
    assert_eq!(t.status(), Status::Off);
    assert_eq!(t.start(), Some(Status::Searching));
    assert_eq!(t.start(), None);
    assert_eq!(t.connected(), Some(Status::Connected));
    assert_eq!(t.start(), None, "turning on again changes nothing");
    assert_eq!(t.stop(), Some(Status::Off));
    assert_eq!(t.stop(), None);
}

#[test]
fn a_lost_link_stays_connected_for_a_few_seconds() {
    let mut t = Tracker::default();
    t.start();
    t.connected();
    let lost = Instant::now();
    assert_eq!(t.unreachable(lost), (None, GRACE_RETRY));
    assert_eq!(
        t.unreachable(lost + Duration::from_secs(4)),
        (None, GRACE_RETRY)
    );
    assert_eq!(t.status(), Status::Connected);
    assert_eq!(
        t.unreachable(lost + GRACE),
        (Some(Status::Searching), RETRY)
    );
    assert_eq!(t.unreachable(lost + GRACE * 2), (None, RETRY));
}

#[test]
fn coming_back_in_time_keeps_following_and_a_later_loss_gets_its_own_grace() {
    let mut t = Tracker::default();
    t.start();
    t.connected();
    let lost = Instant::now();
    t.unreachable(lost);
    assert_eq!(
        t.connected(),
        None,
        "no news for the page: it never stopped following"
    );
    let later = lost + Duration::from_secs(60);
    assert_eq!(t.unreachable(later), (None, GRACE_RETRY));
    assert_eq!(
        t.unreachable(later + Duration::from_secs(4)),
        (None, GRACE_RETRY)
    );
}

#[test]
fn a_refusal_is_shown_at_once_and_a_vanished_app_is_searched_for() {
    let mut t = Tracker::default();
    t.start();
    assert_eq!(t.unreachable(Instant::now()), (None, RETRY));
    assert_eq!(t.refused(Status::Disabled), Some(Status::Disabled));
    assert_eq!(t.refused(Status::Disabled), None);
    // Unlinked with `disabled`: no grace.
    t.connected();
    assert_eq!(t.refused(Status::Disabled), Some(Status::Disabled));
    assert_eq!(
        t.unreachable(Instant::now()),
        (Some(Status::Searching), RETRY)
    );
}

// ---- a session --------------------------------------------------------------------------

#[test]
fn says_hello_then_only_reads_and_forwards_every_state() {
    let (ended, events, sent) = run_session(
        vec![frame(HELLO_OK), frame(FOCUS), frame(AWAY), frame(FOCUS)],
        Then::Break,
    );
    assert_eq!(ended, Ended::Lost);
    assert_eq!(
        events,
        ["connected", "state:focus", "state:away", "state:focus"]
    );
    assert_eq!(sent, hello_frame(), "nothing but the hello is ever sent");
}

#[test]
fn messages_split_or_joined_in_any_way_are_read() {
    let mut stream = frame(HELLO_OK);
    stream.extend(frame(FOCUS));
    stream.extend(frame(AWAY));
    let chunks = stream.chunks(7).map(<[u8]>::to_vec).collect();
    let (_, events, _) = run_session(chunks, Then::Break);
    assert_eq!(events, ["connected", "state:focus", "state:away"]);
    let (_, events, _) = run_session(vec![stream], Then::Break);
    assert_eq!(events, ["connected", "state:focus", "state:away"]);
}

#[test]
fn a_refusing_answer_ends_the_session_without_linking() {
    for (answer, why) in [
        (r#"{"type":"disabled"}"#, Status::Disabled),
        (r#"{"type":"busy"}"#, Status::Busy),
        (
            r#"{"type":"unsupported","protocol":2}"#,
            Status::Unsupported,
        ),
        (r#"{"type":"error"}"#, Status::Unsupported),
        (r#"{"type":"hello","protocol":2}"#, Status::Unsupported),
        (r#"{"type":"hello"}"#, Status::Unsupported),
        (FOCUS, Status::Unsupported),
        ("garbage", Status::Unsupported),
    ] {
        let (ended, events, _) = run_session(vec![frame(answer), frame(FOCUS)], Then::Break);
        assert_eq!(ended, Ended::Refused(why), "{answer}");
        assert!(events.is_empty(), "{answer}: nothing reaches the page");
    }
}

#[test]
fn withdrawn_consent_unlinks() {
    let (ended, events, _) = run_session(
        vec![
            frame(HELLO_OK),
            frame(FOCUS),
            frame(r#"{"type":"disabled"}"#),
            frame(AWAY),
        ],
        Then::Break,
    );
    assert_eq!(ended, Ended::Refused(Status::Disabled));
    assert_eq!(events, ["connected", "state:focus"]);
}

#[test]
fn quit_ends_the_link_and_only_once_linked() {
    let (ended, events, _) = run_session(
        vec![
            frame(HELLO_OK),
            frame(FOCUS),
            frame(r#"{"type":"quit"}"#),
            frame(AWAY),
        ],
        Then::Break,
    );
    assert_eq!(ended, Ended::Quit);
    assert_eq!(events, ["connected", "state:focus"]);
    // As the answer to the hello it is not a link.
    let (ended, events, _) = run_session(vec![frame(r#"{"type":"quit"}"#)], Then::Break);
    assert_eq!(ended, Ended::Refused(Status::Unsupported));
    assert!(events.is_empty());
}

#[test]
fn unknown_messages_are_ignored_once_linked() {
    let (ended, events, _) = run_session(
        vec![
            frame(HELLO_OK),
            frame(r#"{"type":"somethingNew"}"#),
            frame(HELLO_OK),
            frame("garbage"),
            frame(AWAY),
        ],
        Then::Break,
    );
    assert_eq!(ended, Ended::Lost);
    assert_eq!(events, ["connected", "state:away"]);
}

#[test]
fn an_oversized_frame_ends_the_link() {
    let mut huge = ((MAX_FRAME + 1) as u32).to_le_bytes().to_vec();
    huge.extend(vec![b' '; 64]);
    let (ended, events, _) = run_session(vec![frame(HELLO_OK), huge, frame(AWAY)], Then::Break);
    assert_eq!(ended, Ended::Refused(Status::Unsupported));
    assert_eq!(events, ["connected"]);
}

#[test]
fn no_pomodoro_app_or_one_that_leaves_before_answering_is_not_found() {
    let follow = on();
    let sink = Recorder::default();
    let mut tracker = Tracker::default();
    let gone: io::Result<FakePipe> = Err(io::ErrorKind::NotFound.into());
    assert_eq!(session(gone, &follow, &mut tracker, &sink), Ended::NotFound);
    let (ended, events, _) = run_session(vec![], Then::Break);
    assert_eq!(ended, Ended::NotFound);
    assert!(events.is_empty());
}

#[test]
fn turning_following_off_closes_the_link() {
    let (ended, events, sent) = run_session(vec![frame(HELLO_OK), frame(FOCUS)], Then::TurnOff);
    assert_eq!(ended, Ended::TurnedOff);
    assert_eq!(events, ["connected", "state:focus"]);
    assert_eq!(sent, hello_frame());
}

#[test]
fn a_switch_wakes_a_waiting_link() {
    let follow = on();
    let f = follow.clone();
    let t = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(50));
        f.set(false);
    });
    let start = Instant::now();
    follow.wait(Duration::from_secs(30));
    assert!(start.elapsed() < Duration::from_secs(10));
    t.join().unwrap();
}

// ---- the whole loop -------------------------------------------------------------------------

fn wait_for(sink: &Recorder, wanted: &[&str]) {
    let start = Instant::now();
    while sink.events() != wanted {
        assert!(
            start.elapsed() < Duration::from_secs(10),
            "got {:?}, wanted {wanted:?}",
            sink.events()
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn follows_only_while_on_and_says_why_it_is_not() {
    let follow = Arc::new(Follow::default());
    let sink = Arc::new(Recorder::default());
    let attempts = Arc::new(Mutex::new(0));
    {
        let (follow, sink, attempts) = (follow.clone(), sink.clone(), attempts.clone());
        // The loop runs for the life of the app; this thread is left waiting.
        std::thread::spawn(move || {
            let f = follow.clone();
            run(
                &follow,
                || {
                    *attempts.lock().unwrap() += 1;
                    let (pipe, _) =
                        FakePipe::new(vec![frame(r#"{"type":"disabled"}"#)], Then::Break, &f);
                    Ok(pipe)
                },
                &*sink,
            );
        });
    }
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(*attempts.lock().unwrap(), 0, "no attempt while off");
    assert!(sink.events().is_empty());

    follow.set(true);
    wait_for(&sink, &["searching", "disabled"]);
    follow.set(false);
    wait_for(&sink, &["searching", "disabled", "off"]);
    let tried = *attempts.lock().unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(
        *attempts.lock().unwrap(),
        tried,
        "no attempts after turning off"
    );
}

#[test]
fn an_open_link_is_followed_until_turned_off() {
    let follow = Arc::new(Follow::default());
    let sink = Arc::new(Recorder::default());
    {
        let (follow, sink) = (follow.clone(), sink.clone());
        std::thread::spawn(move || {
            let f = follow.clone();
            run(
                &follow,
                || {
                    let (pipe, _) =
                        FakePipe::new(vec![frame(HELLO_OK), frame(AWAY)], Then::Wait, &f);
                    Ok(pipe)
                },
                &*sink,
            );
        });
    }
    follow.set(true);
    wait_for(&sink, &["searching", "connected", "state:away"]);
    follow.set(false);
    wait_for(&sink, &["searching", "connected", "state:away", "off"]);
}

#[test]
fn asked_to_quit_it_stops_following_and_tries_nothing_more() {
    let follow = Arc::new(Follow::default());
    let sink = Arc::new(Recorder::default());
    let attempts = Arc::new(Mutex::new(0));
    {
        let (follow, sink, attempts) = (follow.clone(), sink.clone(), attempts.clone());
        std::thread::spawn(move || {
            let f = follow.clone();
            run(
                &follow,
                || {
                    *attempts.lock().unwrap() += 1;
                    let (pipe, _) = FakePipe::new(
                        vec![frame(HELLO_OK), frame(FOCUS), frame(r#"{"type":"quit"}"#)],
                        Then::Wait,
                        &f,
                    );
                    Ok(pipe)
                },
                &*sink,
            );
        });
    }
    follow.set(true);
    wait_for(
        &sink,
        &["searching", "connected", "state:focus", "quit", "off"],
    );
    assert!(!follow.is_on(), "off for this run");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(*attempts.lock().unwrap(), 1, "not linked again by itself");
    // Asked again (the pomodoro app started the pet once more): it follows again.
    follow.set(true);
    wait_for(
        &sink,
        &[
            "searching",
            "connected",
            "state:focus",
            "quit",
            "off",
            "searching",
            "connected",
            "state:focus",
            "quit",
            "off",
        ],
    );
}

#[cfg(target_os = "windows")]
#[test]
fn nothing_is_there_when_the_pomodoro_app_is_not_running() {
    let name = pipe_name(&format!("pomochibitest{}", std::process::id()));
    assert!(connect(&name).is_err());
}
