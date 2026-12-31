// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Each window's builder: `sovrium assist --apps <file> --app <id>`, a second
//! child of this shell beside the serving engine, and the relay between its
//! stdio and that window's panel (DEC-1921 points 2, 3, 6, 14 and 15).
//!
//! # What the shell does, and what it does not
//!
//! It spawns the process, writes `hello` and `provider` first, relays every
//! frame the builder writes to that window's panel only, after checking it
//! against the frozen contract and removing its key (`builder_channel.rs`),
//! and turns each `builder_*` command into one stdin frame. It mints the
//! consent token from the person's click ([`ConsentBook`]). It reads no
//! frame's meaning beyond that: the conversation is the builder's.
//!
//! # The process
//!
//! Started with an environment cleared down to [`builder_env`]: no AI setting
//! and no key from the shell's environment ever reaches it (DEC-1921 point
//! 3). The key arrives as a field of the keyed `provider` frame, never as an
//! argument. Its stdout carries frames only; its stderr is its log, kept in a
//! short ring here and never written to the shell's log file, since what a
//! person typed could be in it.
//!
//! # Writing to it never waits
//!
//! Every frame goes through the builder's own queue ([`Outbox`]), written by
//! a thread of its own: a builder that stops reading its stdin holds up only
//! its own frames, never a window command, another builder, or the order of
//! the kept AI (`builders::in_choice_order`). The queue keeps the frames in
//! the order they were given. A newer `provider` frame takes the place of one
//! not written yet only when that one names an AI and waits last, nothing
//! behind it: a waiting "no AI", or a frame with lines queued behind it, is
//! written before the newer one, so a line never reaches the builder under
//! an AI other than the one it was queued under. An older frame ([`Stamp`])
//! is never written after a newer one. Until the first `provider` frame is
//! given, nothing after `hello` is written, so a message never reaches a
//! builder before it knows which AI it may use.
//!
//! # Stopping
//!
//! Closing a window, or quitting, closes the builder's stdin: the builder
//! treats that as a stop (what is done is kept and listed next time) and
//! exits. Frames not written yet are dropped. It is given [`STOP_GRACE`] to
//! exit, then killed.

use std::collections::{HashMap, VecDeque};
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value};

use crate::builder_channel::{self, BuilderLine, BUILDER_CONSENT_TTL_MS, BUILDER_LINE_LIMIT_BYTES};
use crate::computer::{ChannelKey, LineSplitter, Piece};
use crate::wire;
use crate::words::Say;

/// How long a stopping builder is given to finish its step and exit.
pub const STOP_GRACE: Duration = Duration::from_secs(3);

/// Lines of the builder's stderr kept in memory for a diagnosis.
const STDERR_RING: usize = 200;

// ---------------------------------------------------------------------------
// The process's environment and arguments
// ---------------------------------------------------------------------------

/// The variables a builder may see from the shell's environment: what the OS
/// and the runtime need to run a program for this user, and nothing that
/// configures an AI, a server or the engine.
const PASSED_THROUGH: [&str; 17] = [
    "HOME",
    "USER",
    "LOGNAME",
    "PATH",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "SystemRoot",
    "SystemDrive",
    "WINDIR",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "XDG_RUNTIME_DIR",
    "XDG_DATA_HOME",
];

/// Whether a variable is one of [`PASSED_THROUGH`], in any letter case, or
/// says a language.
pub fn is_passed_through(name: &str) -> bool {
    PASSED_THROUGH
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(name))
        || name.starts_with("LC_")
}

/// The whole environment of a builder: [`PASSED_THROUGH`] from the shell's,
/// plus the desktop marker. Everything else is dropped, `AI_PROVIDER`,
/// `OLLAMA_BASE_URL`, `ECO_AI_PROVIDER_PRECEDENCE` and every `*_API_KEY`
/// included, so the builder can only use the provider the shell hands it.
pub fn builder_env(
    parent: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    let mut env: Vec<(OsString, OsString)> = parent
        .into_iter()
        .filter(|(name, _)| name.to_str().is_some_and(is_passed_through))
        .collect();
    env.push(("SOVRIUM_INSTALL_METHOD".into(), "desktop".into()));
    env
}

/// The arguments of `sovrium assist` for one app of "Your apps".
pub fn builder_args(apps_file: &Path, app_id: &str) -> Vec<OsString> {
    vec![
        "assist".into(),
        "--apps".into(),
        apps_file.as_os_str().to_os_string(),
        "--app".into(),
        app_id.into(),
    ]
}

// ---------------------------------------------------------------------------
// Consent, minted from the person's click
// ---------------------------------------------------------------------------

/// A plan the builder asked the person about, as its `confirm` frame said it.
#[derive(Debug, Clone)]
struct Offer {
    plan_hash: String,
    /// The earlier of the card's own `expiresAt` and five minutes after the
    /// shell saw it.
    deadline: SystemTime,
    /// The card names no request: it asks about a going back, whose yes is
    /// watched to its end ([`RequestWatch::going_back`]).
    goes_back: bool,
}

/// Whether a card asks about a going back, whatever it would do: one that comes
/// from no request, as the panel reads it (`asksToGoBack`).
fn asks_to_go_back(frame: &Value) -> bool {
    let kind = frame.get("kind").and_then(Value::as_str);
    kind == Some("restore") || (frame.get("turnId").is_none() && kind != Some("remove-sample-data"))
}

/// Why a yes was not turned into a token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConsentRefusal {
    /// No card for this plan is open (never shown, declined, or already used).
    Unknown,
    /// The panel named another plan hash than the card's.
    OtherPlan,
    /// The card is past its time.
    Expired,
}

/// The `confirm` cards the builder showed in one window, and the single-use
/// tokens minted for them.
///
/// The panel never chooses what it agrees to: a yes names a plan the builder
/// itself offered, with the hash the builder wrote, within the card's time,
/// and once. Only then is a token drawn from the OS's random source; it goes
/// straight into the `consent` frame and is returned to nobody.
#[derive(Debug, Default)]
pub struct ConsentBook {
    offers: HashMap<String, Offer>,
}

impl ConsentBook {
    /// Remember a `confirm` frame the builder wrote (the key already removed).
    pub fn offer(&mut self, frame: &Value, now: SystemTime) {
        let (Some(plan_id), Some(plan_hash)) = (
            frame.get("planId").and_then(Value::as_str),
            frame.get("planHash").and_then(Value::as_str),
        ) else {
            return;
        };
        let ttl = now + Duration::from_millis(BUILDER_CONSENT_TTL_MS);
        let deadline = frame
            .get("expiresAt")
            .and_then(Value::as_str)
            .and_then(parse_utc_instant)
            .map_or(ttl, |card| card.min(ttl));
        self.offers.insert(
            plan_id.to_string(),
            Offer {
                plan_hash: plan_hash.to_string(),
                deadline,
                goes_back: asks_to_go_back(frame),
            },
        );
    }

    /// The person said yes to `plan_id`: check it against the card and take
    /// the card out, whatever the answer, so a yes is never replayed. Answers
    /// whether the card asked about a going back.
    pub fn accept(
        &mut self,
        plan_id: &str,
        plan_hash: &str,
        now: SystemTime,
    ) -> Result<bool, ConsentRefusal> {
        let offer = self.offers.remove(plan_id).ok_or(ConsentRefusal::Unknown)?;
        if offer.plan_hash != plan_hash {
            return Err(ConsentRefusal::OtherPlan);
        }
        if now >= offer.deadline {
            return Err(ConsentRefusal::Expired);
        }
        Ok(offer.goes_back)
    }

    /// The person said no: the card is gone.
    pub fn decline(&mut self, plan_id: &str) {
        self.offers.remove(plan_id);
    }
}

/// A single-use consent token: 32 bytes from the OS's random source, as 64
/// lower-case hexadecimal characters.
pub fn mint_token() -> Result<String, String> {
    let key = ChannelKey::generate()?;
    Ok(key.wire().to_string())
}

/// Days from 1970-01-01 to a civil date (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = year - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Parse an instant of the contract's shape (`YYYY-MM-DDTHH:MM:SS[.mmm]Z`).
pub fn parse_utc_instant(text: &str) -> Option<SystemTime> {
    if !wire::is_utc_instant(text) {
        return None;
    }
    let n = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let days = days_from_civil(n(0..4)?, n(5..7)?, n(8..10)?);
    let seconds = days * 86_400 + n(11..13)? * 3600 + n(14..16)? * 60 + n(17..19)?;
    let millis = match text.get(19..20) {
        Some(".") => {
            let digits = &text[20..text.len() - 1];
            format!("{digits:0<3}").parse::<u64>().ok()?
        }
        _ => 0,
    };
    let seconds = u64::try_from(seconds).ok()?;
    Some(UNIX_EPOCH + Duration::from_secs(seconds) + Duration::from_millis(millis))
}

// ---------------------------------------------------------------------------
// One running builder
// ---------------------------------------------------------------------------

/// What `hello` says.
#[derive(Debug, Clone)]
pub struct Hello {
    pub locale: String,
    pub transcript_dir: PathBuf,
}

/// What a builder's pump hands back: each relayed frame, with its type.
pub type FrameSink = Box<dyn Fn(&str, Value) + Send + 'static>;

/// Where one `provider` frame stands among all the others the shell hands
/// out: its place in the order of the kept AI, then whether it is the frame
/// that drops the earlier AI at once (`withdraw`) or the one read for that
/// same place (`settled`), which comes after it. A builder takes a frame only
/// when its stamp is later than the last one it took.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Stamp {
    seq: u64,
    settled: bool,
}

impl Stamp {
    /// The frame that drops the earlier AI at place `seq`.
    pub fn withdraw(seq: u64) -> Self {
        Self {
            seq,
            settled: false,
        }
    }

    /// The frame read for place `seq`.
    pub fn settled(seq: u64) -> Self {
        Self { seq, settled: true }
    }
}

/// What a builder does with a `provider` frame, given the last one it took
/// (its stamp, and whether it named no AI).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProviderTake {
    /// Stamped no later than the last one taken: dropped.
    Stale,
    /// "No AI" again: taken, with no second line.
    Unchanged,
    /// Taken and written.
    Write,
}

/// The rule of [`ProviderTake`], one place for the queue and the tests.
pub fn provider_take(last: Option<(Stamp, bool)>, stamp: Stamp, names_none: bool) -> ProviderTake {
    match last {
        Some((last, _)) if stamp <= last => ProviderTake::Stale,
        Some((_, true)) if names_none => ProviderTake::Unchanged,
        _ => ProviderTake::Write,
    }
}

/// One frame waiting to be written.
enum Pending {
    Line(zeroize::Zeroizing<String>),
    /// The `provider` frame's place; `None` until the first one is given.
    Provider(Option<ProviderLine>),
}

/// A `provider` frame waiting to be written, and whether it names no AI.
struct ProviderLine {
    line: zeroize::Zeroizing<String>,
    names_none: bool,
}

/// A builder's frames not written yet ([`Writer`]).
#[derive(Default)]
struct Outbox {
    queue: VecDeque<Pending>,
    /// The stamp of the last `provider` frame taken, and whether it named no AI.
    provider: Option<(Stamp, bool)>,
    /// Stopped: nothing more is taken, and what waits is dropped.
    closed: bool,
    /// A write failed: the builder no longer reads.
    broken: bool,
}

impl Outbox {
    /// The next line to write, taken out of the queue: none while the queue
    /// is empty or the first `provider` frame is not given yet.
    fn next_line(&mut self) -> Option<zeroize::Zeroizing<String>> {
        if matches!(self.queue.front(), Some(Pending::Provider(None)) | None) {
            return None;
        }
        match self.queue.pop_front()? {
            Pending::Line(line) | Pending::Provider(Some(ProviderLine { line, .. })) => Some(line),
            Pending::Provider(None) => None,
        }
    }

    /// Queue a `provider` frame, keeping the order of every frame. It fills
    /// the first frame's place while that is still empty; else it replaces a
    /// frame naming an AI that waits last, with nothing behind it (that AI was
    /// never used); else it goes behind everything. A waiting "no AI" is never
    /// replaced by a later AI, nor a frame with lines behind it: the lines
    /// queued under one AI never reach the builder under another.
    fn queue_provider(&mut self, waiting: ProviderLine) {
        let placeholder = self
            .queue
            .iter_mut()
            .find(|pending| matches!(pending, Pending::Provider(None)));
        if let Some(slot) = placeholder {
            *slot = Pending::Provider(Some(waiting));
            return;
        }
        match self.queue.back_mut() {
            Some(
                slot @ Pending::Provider(Some(ProviderLine {
                    names_none: false, ..
                })),
            ) => *slot = Pending::Provider(Some(waiting)),
            _ => self.queue.push_back(Pending::Provider(Some(waiting))),
        }
    }
}

/// The queue and the thread that writes it on the builder's stdin.
#[derive(Default)]
struct Writer {
    outbox: Mutex<Outbox>,
    wake: Condvar,
}

impl Writer {
    fn outbox(&self) -> std::sync::MutexGuard<'_, Outbox> {
        self.outbox.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn open(outbox: &Outbox) -> Result<(), String> {
        if outbox.closed {
            Err("the assistant has stopped".into())
        } else if outbox.broken {
            Err("the assistant did not take the message".into())
        } else {
            Ok(())
        }
    }

    fn push(&self, line: zeroize::Zeroizing<String>) -> Result<(), String> {
        let mut outbox = self.outbox();
        Self::open(&outbox)?;
        outbox.queue.push_back(Pending::Line(line));
        self.wake.notify_one();
        Ok(())
    }

    /// Take a `provider` frame stamped `stamp`: answers whether it will be
    /// written. One stamped no later than the last taken is not; a second
    /// "no AI" in a row is taken without a second line.
    fn offer_provider(
        &self,
        stamp: Stamp,
        names_none: bool,
        line: zeroize::Zeroizing<String>,
    ) -> Result<bool, String> {
        let mut outbox = self.outbox();
        Self::open(&outbox)?;
        match provider_take(outbox.provider, stamp, names_none) {
            ProviderTake::Stale => return Ok(false),
            ProviderTake::Unchanged => {
                outbox.provider = Some((stamp, true));
                return Ok(false);
            }
            ProviderTake::Write => outbox.provider = Some((stamp, names_none)),
        }
        outbox.queue_provider(ProviderLine { line, names_none });
        self.wake.notify_one();
        Ok(true)
    }

    /// Stop taking frames and drop those waiting (their bytes overwritten).
    fn close(&self) {
        let mut outbox = self.outbox();
        outbox.closed = true;
        outbox.queue.clear();
        self.wake.notify_all();
    }

    /// The writing thread: one frame at a time, in order, the queue's lock
    /// never held while writing. Ends, closing stdin, once stopped.
    fn run(&self, mut stdin: ChildStdin) {
        loop {
            let line = {
                let mut outbox = self.outbox();
                loop {
                    if outbox.closed {
                        return;
                    }
                    if let Some(line) = outbox.next_line() {
                        break line;
                    }
                    outbox = self.wake.wait(outbox).unwrap_or_else(|e| e.into_inner());
                }
            };
            if stdin
                .write_all(line.as_bytes())
                .and_then(|()| stdin.flush())
                .is_err()
            {
                let mut outbox = self.outbox();
                outbox.broken = true;
                outbox.queue.clear();
                return;
            }
        }
    }
}

/// What a sender is answered when the builder ended before its frame could be read.
const ENDED: &str = "the assistant has ended";

/// One window's builder process.
pub struct BuilderHost {
    key: ChannelKey,
    writer: Arc<Writer>,
    child: Arc<Mutex<Child>>,
    consents: Arc<Mutex<ConsentBook>>,
    stderr: Arc<Mutex<VecDeque<String>>>,
    /// What the panel is waiting on: a request was sent and no frame has
    /// ended it yet ([`RequestWatch`]).
    watch: Arc<RequestWatch>,
    /// The last `ready` it sent, for a panel that was not listening yet.
    ready: Arc<Mutex<Option<Value>>>,
    /// The app of "Your apps" this builder addresses.
    pub app_id: String,
}

/// The request under way, what it did, the going back under way beside it,
/// and whether the shell itself stopped the builder: what decides if the end
/// of the process is told to the panel, and in which words (DEC-1956 point 3,
/// DEC-2126 A3).
#[derive(Debug, Default)]
pub struct RequestWatch {
    request: Mutex<Option<OpenRequest>>,
    going_back: Mutex<Option<OpenGoingBack>>,
    stopping: AtomicBool,
    /// The builder's output ended and [`RequestWatch::ended`] was asked.
    over: AtomicBool,
    /// What it was given and has not finished ([`Work`]).
    work: Mutex<Work>,
}

/// Whether the builder has finished what it was given, as an update asks
/// before it stops everything.
///
/// The builder does one thing at a time: a request, a yes, a restore and a
/// rename wait in one line, and most of them say nothing when they end.
/// Reading the conversation waits in that same line, so its answer proves that
/// everything written before it is done. A request that asked the person a
/// question, or showed a plan, has left the line: it holds nothing up.
#[derive(Debug, Default)]
struct Work {
    /// The frames written that give the builder something to do.
    sent: u64,
    /// How many of them are known to be done.
    settled: u64,
    /// The reads not answered yet: their id, and how much each one proves.
    asked: Vec<(String, u64)>,
    asked_at: Option<Instant>,
}

/// How long a read may stay unanswered before another is written.
const ASK_AGAIN: Duration = Duration::from_secs(30);

/// Whether a frame gives the builder something to do.
fn is_work(kind: &str) -> bool {
    matches!(
        kind,
        "message" | "finish" | "consent" | "restore" | "rename"
    )
}

impl Work {
    fn sent(&mut self, kind: &str) {
        if is_work(kind) {
            self.sent += 1;
        }
    }

    /// Whether to write a read now: none is waiting that proves everything.
    fn must_ask(&self, now: Instant) -> bool {
        let covered = self
            .asked
            .last()
            .is_some_and(|(_, upto)| *upto == self.sent);
        let recent = self
            .asked_at
            .is_some_and(|at| now.duration_since(at) < ASK_AGAIN);
        !(covered && recent)
    }

    fn asked(&mut self, id: String, now: Instant) {
        self.asked.push((id, self.sent));
        self.asked_at = Some(now);
    }

    /// Take the answer of a read, if `id` is one of ours.
    fn answered(&mut self, id: &str) -> bool {
        let Some(at) = self.asked.iter().position(|(asked, _)| asked == id) else {
            return false;
        };
        // Answered in order: the earlier ones prove nothing more.
        let (_, upto) = self.asked.drain(..=at).next_back().unwrap_or_default();
        self.settled = self.settled.max(upto);
        true
    }

    fn done(&self) -> bool {
        self.settled >= self.sent
    }
}

/// A going back the panel is waiting on: from the press in History to its
/// card, then from the person's yes to the app put back. The builder answers
/// it with frames that name no request.
#[derive(Debug, Default)]
struct OpenGoingBack {
    /// Its line was written: the next `ready` is its end. One said before it,
    /// by a builder that just started or after a rename, is not.
    told: bool,
}

/// A request the panel is waiting on.
#[derive(Debug)]
struct OpenRequest {
    id: String,
    /// The builder wrote a `change` frame for it.
    changed: bool,
}

impl RequestWatch {
    fn request(&self) -> MutexGuard<'_, Option<OpenRequest>> {
        self.request.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The `message` `id` is about to be written. A new id starts a request;
    /// the id of the one under way answers its question, and what it changed
    /// stays known. Answers whether a request started.
    pub fn sending(&self, id: &str) -> bool {
        let mut request = self.request();
        if request.as_ref().is_some_and(|open| open.id == id) {
            return false;
        }
        *request = Some(OpenRequest {
            id: id.to_string(),
            changed: false,
        });
        true
    }

    /// The request `id` could not be written: none is under way.
    fn not_sent(&self, id: &str) {
        let mut request = self.request();
        if request.as_ref().is_some_and(|open| open.id == id) {
            *request = None;
        }
    }

    fn going_back(&self) -> MutexGuard<'_, Option<OpenGoingBack>> {
        self.going_back.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A `restore`, or the yes to its card, is about to be written.
    pub fn sending_back(&self) {
        *self.going_back() = Some(OpenGoingBack::default());
    }

    /// It could not be written: no going back is under way.
    fn back_not_sent(&self) {
        *self.going_back() = None;
    }

    /// Whether the message `id` just written came after the builder's end was
    /// looked at, so nobody will tell the panel of its request: its sender
    /// does. Once.
    pub fn missed(&self, id: &str) -> bool {
        self.over.load(Ordering::SeqCst) && self.request().take_if(|open| open.id == id).is_some()
    }

    /// The same for the going back just written.
    pub fn missed_back(&self) -> bool {
        self.over.load(Ordering::SeqCst) && self.going_back().take().is_some()
    }

    /// Read a frame that names no request for the going back under way: its
    /// card and its `error` end it, and so does the `ready` after its line.
    /// Answers whether the frame was its error, which then ends nothing else.
    fn relayed_back(&self, kind: &str, frame: &Value) -> bool {
        let mut going_back = self.going_back();
        let Some(open) = going_back.as_mut() else {
            return false;
        };
        match kind {
            "change" => open.told = true,
            "confirm" if asks_to_go_back(frame) => *going_back = None,
            "error" => *going_back = None,
            "ready" if open.told => *going_back = None,
            _ => {}
        }
        kind == "error"
    }

    /// The builder wrote a frame. For the request under way, `change` is
    /// remembered, and `done`, `stopped` and `error` end it. An `error` that
    /// names no request ends the going back under way, and it alone; with none,
    /// a yes that came too late (`consent-expired`) ends nothing, and any other
    /// ends the request, as they do in the panel. A frame of another request (a
    /// stop told again at the next start) says nothing of this one.
    pub fn relayed(&self, kind: &str, frame: &Value) {
        if frame.get("turnId").is_none() && self.relayed_back(kind, frame) {
            return;
        }
        let late_yes = frame.get("code").and_then(Value::as_str) == Some("consent-expired");
        let mut request = self.request();
        let Some(open) = request.as_mut() else {
            return;
        };
        let turn = frame.get("turnId").and_then(Value::as_str);
        let its_own = turn == Some(open.id.as_str());
        match kind {
            "change" if its_own => open.changed = true,
            "done" | "stopped" | "error" if its_own => *request = None,
            "error" if turn.is_none() && !late_yes => *request = None,
            _ => {}
        }
    }

    fn work(&self) -> std::sync::MutexGuard<'_, Work> {
        self.work.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Take a frame that answers a read of the shell's own ([`Work`]): it is
    /// not for the panel, which did not ask.
    fn answers_the_shell(&self, kind: &str, frame: &Value) -> bool {
        kind == "conversation"
            && frame
                .get("id")
                .and_then(Value::as_str)
                .is_some_and(|id| self.work().answered(id))
    }

    /// The shell is stopping the builder (a window closed, Sovrium quits).
    pub fn stopping(&self) {
        self.stopping.store(true, Ordering::SeqCst);
    }

    /// The builder's output ended: what the panel is to be told, once each.
    /// The going back comes first: in the panel, the first error of no request
    /// ends it, and the next one the request. Nothing when neither was under
    /// way or the shell stopped the builder.
    pub fn ended(&self) -> Vec<Say> {
        // First: a frame sent from here on is its sender's to tell of
        // ([`RequestWatch::missed`]).
        self.over.store(true, Ordering::SeqCst);
        if self.stopping.load(Ordering::SeqCst) {
            // Left as they are: a frame written as the shell stopped the
            // builder is still its sender's to tell of.
            return Vec::new();
        }
        let going_back = self.going_back().take().map(|_| Say::GoingBackEnded);
        let request = self.request().take().map(|open| {
            if open.changed {
                Say::AssistantEndedAfterChange
            } else {
                Say::AssistantEnded
            }
        });
        going_back.into_iter().chain(request).collect()
    }
}

/// The frame the shell writes to the panel when the builder ends during a
/// request or a going back: an `error` of no request saying `say` ([`RequestWatch::ended`]) in
/// the person's language, which gives the message box back for a request (DEC-1956 point 3,
/// `APP-DESKTOP-EDIT-LIVE-024`, `-031`).
pub fn ended_frame(say: Say, locale: &str) -> Value {
    serde_json::json!({
        "v": builder_channel::BUILDER_CHANNEL_VERSION,
        "type": "error",
        "code": "internal",
        "text": crate::words::text(say, locale),
    })
}

impl std::fmt::Debug for BuilderHost {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BuilderHost")
            .field("app_id", &self.app_id)
            .finish_non_exhaustive()
    }
}

impl BuilderHost {
    /// Spawn `command` as a builder: environment and stdio set here, `hello`
    /// queued before anything else, then the place of its first `provider`
    /// frame ([`BuilderHost::provide`]), which every later frame waits on; and
    /// its stdout pumped into `sink`.
    pub fn spawn(
        mut command: Command,
        env: Vec<(OsString, OsString)>,
        app_id: String,
        hello: &Hello,
        sink: FrameSink,
    ) -> Result<Arc<Self>, String> {
        let key = ChannelKey::generate()?;
        let mut hello_fields = Map::new();
        hello_fields.insert("locale".into(), Value::from(hello.locale.as_str()));
        hello_fields.insert(
            "transcriptDir".into(),
            Value::from(hello.transcript_dir.to_string_lossy().into_owned()),
        );
        let first = builder_channel::inbound_line(&key, "hello", hello_fields)?;

        command
            .env_clear()
            .envs(env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command
            .spawn()
            .map_err(|e| format!("the assistant could not be started: {e}"))?;
        let stdin = child.stdin.take().ok_or("the assistant has no input")?;
        let stdout = child.stdout.take().ok_or("the assistant has no output")?;
        let stderr = child.stderr.take();
        // `hello` first, then the first `provider` frame's place.
        let writer = Arc::new(Writer::default());
        {
            let mut outbox = writer.outbox();
            outbox
                .queue
                .push_back(Pending::Line(zeroize::Zeroizing::new(first)));
            outbox.queue.push_back(Pending::Provider(None));
        }
        {
            let writer = writer.clone();
            std::thread::spawn(move || writer.run(stdin));
        }

        let host = Arc::new(Self {
            key: key.clone(),
            writer,
            child: Arc::new(Mutex::new(child)),
            consents: Arc::new(Mutex::new(ConsentBook::default())),
            stderr: Arc::new(Mutex::new(VecDeque::with_capacity(STDERR_RING))),
            watch: Arc::new(RequestWatch::default()),
            ready: Arc::default(),
            app_id,
        });

        let consents = host.consents.clone();
        let watch = host.watch.clone();
        let child = host.child.clone();
        let locale = hello.locale.clone();
        let ready = host.ready.clone();
        // Kept before it is sent: a panel that listens, then asks, has it one
        // way or the other.
        let sink: FrameSink = Box::new(move |kind, frame| {
            if kind == "ready" {
                *ready.lock().unwrap_or_else(|e| e.into_inner()) = Some(frame.clone());
            }
            sink(kind, frame);
        });
        std::thread::spawn(move || {
            pump_stdout(stdout, &key, &consents, &watch, &sink);
            // The output ends a moment before the process does. The panel is
            // told once it has: its next message then finds a builder that
            // ended, and starts a new one, instead of being written to it.
            wait_for_exit(&child, STOP_GRACE);
            for say in watch.ended() {
                sink("error", ended_frame(say, &locale));
            }
        });
        if let Some(stderr) = stderr {
            let ring = host.stderr.clone();
            std::thread::spawn(move || pump_stderr(stderr, &ring));
        }
        Ok(host)
    }

    /// Write one frame built from a panel command's fields.
    pub fn send(&self, kind: &str, fields: Map<String, Value>) -> Result<(), String> {
        if matches!(kind, "hello" | "consent") {
            // `hello` is written once at spawn; `consent` only by `consent`.
            return Err(format!("{kind} is not a frame the panel sends"));
        }
        if kind == "decline" {
            if let Some(plan) = fields.get("planId").and_then(Value::as_str) {
                self.consents
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .decline(plan);
            }
        }
        if kind == "provider" {
            // Only through `provide`, which keeps their order.
            return Err("provider is not a frame the panel sends".into());
        }
        let request = match kind {
            "message" => fields.get("id").and_then(Value::as_str).map(str::to_string),
            _ => None,
        };
        let line = zeroize::Zeroizing::new(builder_channel::inbound_line(&self.key, kind, fields)?);
        // Watched before it is written: the builder's first frame, or its end,
        // can come back before `push` returns.
        let started = request.as_ref().is_some_and(|id| self.watch.sending(id));
        if kind == "restore" {
            self.watch.sending_back();
        }
        // Counted with the write, so a read asked meanwhile is behind it; not
        // counted at all when the write is refused.
        let mut work = self.watch.work();
        let written = self.writer.push(line);
        if written.is_ok() {
            work.sent(kind);
        }
        drop(work);
        written.inspect_err(|_| {
            if kind == "restore" {
                self.watch.back_not_sent();
            }
            if let Some(id) = request.as_ref().filter(|_| started) {
                self.watch.not_sent(id);
            }
        })?;
        let missed = (kind == "restore" && self.watch.missed_back())
            || request.is_some_and(|id| self.watch.missed(&id));
        if missed {
            return Err(ENDED.into());
        }
        Ok(())
    }

    /// Whether nothing it was given is still under way. Never waits: the first
    /// time it cannot tell, it asks the builder ([`Work`]) and answers no.
    pub fn idle(&self) -> bool {
        if self.exited() {
            return true;
        }
        let mut work = self.watch.work();
        if work.done() {
            return true;
        }
        let now = Instant::now();
        if work.must_ask(now) {
            let asked = crate::desktop_session::new_request_id().and_then(|id| {
                let mut fields = Map::new();
                fields.insert("id".into(), Value::from(id.as_str()));
                fields.insert("what".into(), Value::from("conversation"));
                let line = builder_channel::inbound_line(&self.key, "read", fields)?;
                self.writer.push(zeroize::Zeroizing::new(line))?;
                Ok(id)
            });
            match asked {
                Ok(id) => work.asked(id, now),
                Err(error) => log::warn!("a builder could not be asked if it is done: {error}"),
            }
        }
        false
    }

    /// Hand the builder a `provider` frame: `fields` (`{ "provider": … }`),
    /// or `None` for "no AI may be used" (`provider: null`), which drops the
    /// AI it held. Never waits. Answers whether the frame will be written: not
    /// when a frame stamped later was taken already, nor for a second "no AI"
    /// in a row.
    pub fn provide(
        &self,
        stamp: Stamp,
        fields: Option<&Map<String, Value>>,
    ) -> Result<bool, String> {
        let fields = match fields {
            Some(fields) => fields.clone(),
            None => {
                let mut none = Map::new();
                none.insert("provider".into(), Value::Null);
                none
            }
        };
        let names_none = fields.get("provider").is_some_and(Value::is_null);
        // The line may carry the person's key: its bytes are overwritten once
        // written, or dropped.
        let line = zeroize::Zeroizing::new(builder_channel::inbound_line(
            &self.key, "provider", fields,
        )?);
        self.writer.offer_provider(stamp, names_none, line)
    }

    /// The person clicked yes on a card: check it against the card the
    /// builder showed, mint a token and write `consent`. The token is not
    /// returned: it exists only in that frame.
    pub fn consent(&self, plan_id: &str, plan_hash: &str) -> Result<(), String> {
        let goes_back = self
            .consents
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .accept(plan_id, plan_hash, SystemTime::now())
            .map_err(|refusal| match refusal {
                ConsentRefusal::Unknown => "this choice is no longer open".to_string(),
                ConsentRefusal::OtherPlan => "this choice does not match the plan".to_string(),
                ConsentRefusal::Expired => "this choice has expired".to_string(),
            })?;
        let mut fields = Map::new();
        fields.insert("planId".into(), Value::from(plan_id));
        fields.insert("planHash".into(), Value::from(plan_hash));
        fields.insert("token".into(), Value::from(mint_token()?));
        let line = builder_channel::inbound_line(&self.key, "consent", fields)?;
        if goes_back {
            self.watch.sending_back();
        }
        let mut work = self.watch.work();
        let written = self.writer.push(zeroize::Zeroizing::new(line));
        if written.is_ok() {
            work.sent("consent");
        }
        drop(work);
        written.inspect_err(|_| {
            if goes_back {
                self.watch.back_not_sent();
            }
        })?;
        if goes_back && self.watch.missed_back() {
            return Err(ENDED.into());
        }
        Ok(())
    }

    /// The last `ready` frame this builder sent, as the panel got it. `None`
    /// before the first one, and once the builder is stopped or has ended.
    pub fn ready(&self) -> Option<Value> {
        if self.watch.stopping.load(Ordering::SeqCst) || self.exited() {
            return None;
        }
        self.ready.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Whether the process has exited.
    pub fn exited(&self) -> bool {
        has_exited(&self.child)
    }

    /// Close stdin (the builder's stop), wait up to [`STOP_GRACE`], then kill.
    /// A builder that stopped reading cannot hold this up: its writing thread
    /// ends with the kill.
    pub fn stop(&self) {
        self.watch.stopping();
        self.writer.close();
        if wait_for_exit(&self.child, STOP_GRACE) {
            return;
        }
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        let _ = child.kill();
        let _ = child.wait();
    }

    /// The last lines the builder wrote on stderr, oldest first.
    pub fn stderr_tail(&self) -> Vec<String> {
        self.stderr
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .cloned()
            .collect()
    }
}

/// Whether the builder's process has exited.
fn has_exited(child: &Mutex<Child>) -> bool {
    child
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .try_wait()
        .map(|status| status.is_some())
        .unwrap_or(true)
}

/// Wait up to `grace` for the builder's process to exit. Answers whether it
/// did. The lock is not held between two looks.
fn wait_for_exit(child: &Mutex<Child>, grace: Duration) -> bool {
    let deadline = Instant::now() + grace;
    while Instant::now() < deadline {
        if has_exited(child) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    false
}

/// Read the builder's stdout: relay keyed frames, drop the rest.
fn pump_stdout(
    mut stdout: impl Read,
    key: &ChannelKey,
    consents: &Mutex<ConsentBook>,
    watch: &RequestWatch,
    sink: &FrameSink,
) {
    let mut splitter = LineSplitter::new(BUILDER_LINE_LIMIT_BYTES);
    let mut buffer = vec![0u8; 16 * 1024];
    loop {
        let read = match stdout.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        for piece in splitter.push(&buffer[..read]) {
            match piece {
                Piece::Line(line) => handle_line(&line, key, consents, watch, sink),
                Piece::Oversize(bytes) => {
                    log::warn!("builder channel: dropped a line of {bytes} bytes");
                }
            }
        }
    }
    // An unterminated last line is not a frame (every frame ends with a newline).
    let _ = splitter.end();
}

fn handle_line(
    line: &str,
    key: &ChannelKey,
    consents: &Mutex<ConsentBook>,
    watch: &RequestWatch,
    sink: &FrameSink,
) {
    if line.trim().is_empty() {
        return;
    }
    match builder_channel::relay(line, key) {
        BuilderLine::Relay { kind, frame } => {
            if watch.answers_the_shell(&kind, &frame) {
                return;
            }
            if kind == "confirm" {
                consents
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .offer(&frame, SystemTime::now());
            }
            watch.relayed(&kind, &frame);
            sink(&kind, frame);
        }
        BuilderLine::Foreign => log::warn!("builder channel: a frame with another key, ignored"),
        // The reason names a field, never the line's content.
        BuilderLine::Dropped(reason) => log::warn!("builder channel: dropped a line: {reason}"),
    }
}

fn pump_stderr(mut stderr: impl Read, ring: &Mutex<VecDeque<String>>) {
    let mut splitter = LineSplitter::new(4096);
    let mut buffer = vec![0u8; 8 * 1024];
    loop {
        let read = match stderr.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        for piece in splitter.push(&buffer[..read]) {
            if let Piece::Line(line) = piece {
                let mut ring = ring.lock().unwrap_or_else(|e| e.into_inner());
                if ring.len() == STDERR_RING {
                    ring.pop_front();
                }
                ring.push_back(line);
            }
        }
    }
}

#[cfg(test)]
#[path = "builder_tests.rs"]
mod tests;
