// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The shell's half of the engine-to-desktop channel (ADR-115 D4), as pure
//! code: no process, no window, no clock of its own.
//!
//! # What the channel is
//!
//! The engine is a child of this shell, and the shell already holds its stdio.
//! The channel is those pipes: the shell writes frames on the engine's
//! **stdin**, the engine writes frames on its **stdout**, one JSON object per
//! line, at most [`MAX_LINE_BYTES`] a line. Every frame carries a per-spawn
//! [`ChannelKey`] the shell generates and sends as the first stdin frame
//! (`hello`). Nothing listens on a port or a socket, so nothing else on the
//! machine, and no page the engine serves, can reach it: the capability file
//! (`capabilities/default.json`) is untouched by this module.
//!
//! # Why the key, when the pipes are already private
//!
//! Against a stray write: a dependency or a worker in the engine that prints
//! run data to stdout. A line without the key is never acted on. It is
//! recorded as log text, which is also what keeps an engine that does not
//! speak the protocol (every engine before the `computer` family) working:
//! its stdout is still its log.
//!
//! # The contract is shared
//!
//! The same contract is written, for the E2E harness, in
//! `specs/fixtures/computer-desktop-core.ts`. The two are held together by
//! `computer-channel-vectors.json` beside this crate's manifest: a table of
//! lines, chunks and requests with the answer each side must give, read by
//! this module's tests and by the harness's.

use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{Map, Value};

// ---------------------------------------------------------------------------
// The frozen constants (ADR-115 D4, D5)
// ---------------------------------------------------------------------------

/// The protocol version every frame carries as `v`.
pub const CHANNEL_VERSION: u8 = 1;

/// The longest line either side accepts, in bytes of UTF-8, newline excluded.
pub const MAX_LINE_BYTES: usize = 65_536;

/// The longest rendered `notify` title the desktop accepts, in characters.
pub const NOTIFY_TITLE_MAX: usize = 100;

/// The longest rendered `notify` body the desktop accepts, in characters.
pub const NOTIFY_BODY_MAX: usize = 500;

/// How many notifications one app may show in [`NOTIFY_WINDOW`].
pub const NOTIFY_PER_WINDOW: usize = 10;

/// The sliding window [`NOTIFY_PER_WINDOW`] is counted over.
pub const NOTIFY_WINDOW: Duration = Duration::from_secs(60);

/// How long the desktop spends on one request before it answers anyway.
///
/// The engine waits 10 seconds for a reply (fixed by D4) and then fails the
/// step `computer_unavailable`. The only slow part on this side is the first
/// notification permission prompt, which waits for a person; answering at 8
/// seconds with a precise code beats letting the engine time out with a vague
/// one.
pub const REQUEST_DEADLINE: Duration = Duration::from_secs(8);

/// The family's closed list of failure codes (ADR-115 D2).
pub const FAILURE_CODES: [&str; 12] = [
    "computer_unavailable",
    "computer_unsupported",
    "computer_permission_denied",
    "computer_rate_limited",
    "folder_not_bound",
    "folder_unavailable",
    "path_refused",
    "file_too_large",
    "file_type_refused",
    "file_exists",
    "file_not_found",
    "text_too_large",
];

/// The OS name `hello` carries for this build.
pub fn this_os() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "linux"
    }
}

/// The operations this desktop build carries out, by their wire names.
///
/// macOS only: ADR-115 D3 lets an operation land on an OS only once it is
/// measured there, and macOS is the one measured (`notify` in W1, `open` in
/// W2, `clipboard` in W5). Elsewhere the list is empty and the engine answers
/// `computer_unsupported` itself. `notify` is further withdrawn from an
/// unbundled build (`computer_host::usable_ops`); `clipboard` is not: writing
/// the pasteboard needs no bundle and no permission.
pub fn offered_ops(os: &str) -> Vec<&'static str> {
    match os {
        "macos" => vec!["notify", "open", "clipboard"],
        _ => Vec::new(),
    }
}

/// An inner bound on a `clipboard` text, in characters (Unicode scalar
/// values, as the harness counts them), which in practice never binds.
///
/// The contract a person and the engine see is the channel's line: the whole
/// request line, the text JSON-escaped in it, holds at most [`MAX_LINE_BYTES`]
/// (ADR-115 D5 limits, amended 2026-12-19). A text that fits it is always far
/// under 100,000 characters, so this check is a second fence, kept because it
/// costs nothing and the shared vectors replay it. The engine refuses a text
/// whose line would not fit, `text_too_large`, before it sends it; a line that
/// arrives over the limit anyway is dropped here as every oversize line is.
/// Never cut: a cut IBAN pastes wrong.
pub const CLIPBOARD_TEXT_MAX: usize = 100_000;

/// How many clipboard writes one app may make in [`NOTIFY_WINDOW`]: each one
/// replaces what the person copied, so a runaway automation must not keep
/// overwriting it (an engine value, like [`OPEN_PER_WINDOW`]).
pub const CLIPBOARD_PER_WINDOW: usize = 10;

/// How many things one app may open in [`NOTIFY_WINDOW`]: `open` takes the
/// person's focus, so a runaway automation must not bury the screen in
/// windows (ADR-115 D5 limits, an engine value).
pub const OPEN_PER_WINDOW: usize = 10;

/// Whether `name` is a folder name (ADR-115 D5): lower-kebab, 1 to 63
/// characters, starting with a letter.
pub fn is_folder_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    (1..=63).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

// ---------------------------------------------------------------------------
// The key
// ---------------------------------------------------------------------------

/// The per-spawn key: 32 random bytes, written as 64 lower-case hex characters.
///
/// Its `Debug` and `Display` never print it: the key must not reach a log, and
/// a `{:?}` in a log line is the easiest way for it to get there.
#[derive(Clone, PartialEq, Eq)]
pub struct ChannelKey(String);

impl ChannelKey {
    /// A fresh key from the OS's random source.
    pub fn generate() -> Result<Self, String> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes)
            .map_err(|e| format!("the channel key could not be generated: {e}"))?;
        Ok(Self::from_bytes(&bytes))
    }

    /// The key for these bytes, as the wire writes it.
    pub fn from_bytes(bytes: &[u8; 32]) -> Self {
        Self(bytes.iter().map(|b| format!("{b:02x}")).collect())
    }

    /// A key given as text, accepted only in the exact wire shape.
    pub fn parse(text: &str) -> Option<Self> {
        is_key_shape(text).then(|| Self(text.to_string()))
    }

    /// The wire form. Only frame encoding should call this.
    fn as_wire(&self) -> &str {
        &self.0
    }

    /// The wire form, for the frame encoders of the other keyed channels
    /// (`builder_channel.rs`, `desktop_session.rs`). Never for a log.
    pub(crate) fn wire(&self) -> &str {
        &self.0
    }

    /// `text` with every occurrence of this key replaced by `<key>`, for a
    /// line that is about to reach a log: an engine line that carries the key
    /// but is not a frame the shell reads (a field missing, the JSON cut off)
    /// is still log text, and the key must never be kept with it.
    pub fn redact(&self, text: &str) -> String {
        text.replace(&self.0, "<key>")
    }

    /// Whether `candidate` is this key, compared in constant time.
    ///
    /// Every byte is compared whatever the earlier ones gave, so the time taken
    /// does not say how much of a guess was right. A candidate of another
    /// length or type never matches.
    pub fn matches(&self, candidate: &Value) -> bool {
        let Some(candidate) = candidate.as_str() else {
            return false;
        };
        let expected = self.0.as_bytes();
        let candidate = candidate.as_bytes();
        if candidate.len() != expected.len() {
            return false;
        }
        let difference = expected
            .iter()
            .zip(candidate)
            .fold(0u8, |acc, (a, b)| acc | (a ^ b));
        std::hint::black_box(difference) == 0
    }
}

impl fmt::Debug for ChannelKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ChannelKey(<redacted>)")
    }
}

/// Whether `text` has the shape of a key: 64 lower-case hex characters.
pub fn is_key_shape(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

// ---------------------------------------------------------------------------
// Frames the shell writes (stdin)
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct HelloFrame<'a> {
    v: u8,
    k: &'a str,
    #[serde(rename = "type")]
    kind: &'static str,
    os: &'a str,
    ops: &'a [&'a str],
}

#[derive(Serialize)]
struct ReplyOk<'a> {
    v: u8,
    k: &'a str,
    #[serde(rename = "type")]
    kind: &'static str,
    id: &'a str,
    ok: bool,
}

#[derive(Serialize)]
struct ReplyErr<'a> {
    v: u8,
    k: &'a str,
    #[serde(rename = "type")]
    kind: &'static str,
    id: &'a str,
    ok: bool,
    code: &'a str,
    message: &'a str,
}

/// The `hello` line, newline included. The first and only `hello` per spawn.
pub fn hello_line(key: &ChannelKey, os: &str, ops: &[&str]) -> String {
    let frame = HelloFrame {
        v: CHANNEL_VERSION,
        k: key.as_wire(),
        kind: "hello",
        os,
        ops,
    };
    // Serialising a struct of strings cannot fail.
    format!("{}\n", serde_json::to_string(&frame).unwrap_or_default())
}

#[derive(Serialize)]
struct GrantsFrame<'a> {
    v: u8,
    k: &'a str,
    #[serde(rename = "type")]
    kind: &'static str,
    folders: &'a [FolderBinding],
}

/// One folder grant as the `grants` frame carries it: the name the config
/// uses and the absolute path the person picked for it (ADR-115 D4, D5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FolderBinding {
    pub name: String,
    pub path: String,
}

/// The `grants` line, newline included: the whole set, replacing the last
/// one. Written right after `hello` on every spawn (an empty set included),
/// then again on every change while that engine runs.
pub fn grants_line(key: &ChannelKey, folders: &[FolderBinding]) -> String {
    let frame = GrantsFrame {
        v: CHANNEL_VERSION,
        k: key.as_wire(),
        kind: "grants",
        folders,
    };
    format!("{}\n", serde_json::to_string(&frame).unwrap_or_default())
}

/// Whether the `grants` line for `folders` fits in one line of the channel.
///
/// The key is always 64 characters, so the length does not depend on which
/// key signs it. A line over [`MAX_LINE_BYTES`] would be dropped by the
/// engine, which would then keep the set it had: a revoked folder would stay
/// granted. The shell therefore refuses a grant that would not fit
/// (`folder_grants::GrantRefusal::TooMany`) and never sends such a line
/// (`computer_host::push_grants`).
pub fn grants_fit(folders: &[FolderBinding]) -> bool {
    let key = ChannelKey("0".repeat(64));
    grants_line(&key, folders).len() - 1 <= MAX_LINE_BYTES
}

/// How the shell answers one request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    /// The operation was carried out.
    Done,
    /// It was not: a code of [`FAILURE_CODES`] and a message starting with it.
    Refused { code: &'static str, message: String },
}

impl Answer {
    /// A refusal, its message made to start with its code (ADR-115 D2).
    pub fn refuse(code: &'static str, message: &str) -> Self {
        debug_assert!(FAILURE_CODES.contains(&code), "{code} is not a family code");
        let message = if message.starts_with(code) {
            message.to_string()
        } else {
            format!("{code}: {message}")
        };
        Self::Refused { code, message }
    }
}

/// The `reply` line for `id`, newline included.
///
/// The field order is the harness's (`JSON.stringify` of its frame object), so
/// a reply is byte-identical whichever side wrote it; the shared vectors check
/// exactly that.
pub fn reply_line(key: &ChannelKey, id: &str, answer: &Answer) -> String {
    let line = match answer {
        Answer::Done => serde_json::to_string(&ReplyOk {
            v: CHANNEL_VERSION,
            k: key.as_wire(),
            kind: "reply",
            id,
            ok: true,
        }),
        Answer::Refused { code, message } => serde_json::to_string(&ReplyErr {
            v: CHANNEL_VERSION,
            k: key.as_wire(),
            kind: "reply",
            id,
            ok: false,
            code,
            message,
        }),
    };
    format!("{}\n", line.unwrap_or_default())
}

// ---------------------------------------------------------------------------
// Reading the engine's stdout
// ---------------------------------------------------------------------------

/// A keyed, well-formed request from the engine.
#[derive(Debug, Clone, PartialEq)]
pub struct Request {
    pub id: String,
    pub op: String,
    pub args: Map<String, Value>,
}

/// What one line of the engine's stdout is.
#[derive(Debug, Clone, PartialEq)]
pub enum EngineLine {
    /// A request to carry out.
    Request(Request),
    /// The folder names the config uses (W2 shows them to the person).
    Folders(Vec<String>),
    /// Shaped like a frame, without this spawn's key: log text, never acted on.
    Unkeyed,
    /// Keyed, but not a valid frame: dropped, and the reason logged.
    Malformed(String),
    /// Not a frame at all: an ordinary log line.
    Text,
}

impl EngineLine {
    /// The kind's name, as the shared vectors spell it.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Request(_) => "request",
            Self::Folders(_) => "folders",
            Self::Unkeyed => "unkeyed",
            Self::Malformed(_) => "malformed",
            Self::Text => "text",
        }
    }
}

/// A request id: a UUID, any letter case.
fn is_uuid(text: &str) -> bool {
    let groups: Vec<&str> = text.split('-').collect();
    groups.len() == 5
        && groups
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(group, len)| group.len() == len && group.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Classify one line of the engine's stdout, the newline already removed.
///
/// Read exactly as the harness reads it (`classifyEngineLine`): only a JSON
/// object with a string `type` and a `v` field is shaped like a frame;
/// anything else is text. A frame-shaped line without the key is unkeyed
/// before anything else is looked at, so an unkeyed line never reveals which
/// of its fields was wrong.
pub fn classify(line: &str, key: &ChannelKey) -> EngineLine {
    if !line.trim_start().starts_with('{') {
        return EngineLine::Text;
    }
    let Ok(Value::Object(value)) = serde_json::from_str::<Value>(line) else {
        return EngineLine::Text;
    };
    let kind = match value.get("type") {
        Some(Value::String(kind)) if value.contains_key("v") => kind.clone(),
        _ => return EngineLine::Text,
    };
    if !key.matches(value.get("k").unwrap_or(&Value::Null)) {
        return EngineLine::Unkeyed;
    }
    // `1.0` is the number 1 in JSON, as it is to the harness.
    if value.get("v").and_then(Value::as_f64) != Some(f64::from(CHANNEL_VERSION)) {
        let shown = value.get("v").map(Value::to_string).unwrap_or_default();
        return EngineLine::Malformed(format!("v is {shown}, not 1"));
    }
    match kind.as_str() {
        "request" => read_request(&value),
        "folders" => read_folders(&value),
        other => EngineLine::Malformed(format!("\"{other}\" is not an engine frame type")),
    }
}

fn read_request(value: &Map<String, Value>) -> EngineLine {
    let id = match value.get("id") {
        Some(Value::String(id)) if is_uuid(id) => id.clone(),
        _ => return EngineLine::Malformed("request.id is not a UUID".into()),
    };
    let op = match value.get("op") {
        Some(Value::String(op)) if !op.is_empty() => op.clone(),
        _ => return EngineLine::Malformed("request.op is not a name".into()),
    };
    let Some(Value::Object(args)) = value.get("args") else {
        return EngineLine::Malformed("request.args is not an object".into());
    };
    EngineLine::Request(Request {
        id,
        op,
        args: args.clone(),
    })
}

fn read_folders(value: &Map<String, Value>) -> EngineLine {
    let names = value
        .get("names")
        .and_then(Value::as_array)
        .and_then(|names| {
            names
                .iter()
                .map(|name| name.as_str().map(str::to_string))
                .collect::<Option<Vec<_>>>()
        });
    match names {
        Some(names) => EngineLine::Folders(names),
        None => EngineLine::Malformed("folders.names is not a list of names".into()),
    }
}

// ---------------------------------------------------------------------------
// Splitting a byte stream into lines
// ---------------------------------------------------------------------------

/// What the splitter yields.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Piece {
    /// A complete line, decoded as UTF-8 (invalid bytes become U+FFFD).
    Line(String),
    /// A line over the limit, dropped whole; how many bytes it held.
    Oversize(usize),
}

/// Reassemble lines from chunks however the pipe cut them.
///
/// The shell never trusts the plugin's chunking (it is spawned in raw mode,
/// so a chunk is whatever one read returned). Bytes are buffered, not
/// characters, so a UTF-8 sequence cut across two chunks decodes whole. A line
/// over the limit is dropped, and the splitter discards up to the next newline
/// WITHOUT holding the rest: an engine printing a megabyte with no newline
/// costs the shell at most the limit.
#[derive(Debug)]
pub struct LineSplitter {
    max: usize,
    pending: Vec<u8>,
    discarding: bool,
    discarded: usize,
}

impl LineSplitter {
    pub fn new(max: usize) -> Self {
        Self {
            max,
            pending: Vec::new(),
            discarding: false,
            discarded: 0,
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Vec<Piece> {
        let mut out = Vec::new();
        let mut rest = chunk;
        while let Some(newline) = rest.iter().position(|b| *b == b'\n') {
            self.finish_line(&rest[..newline], &mut out);
            rest = &rest[newline + 1..];
        }
        if !rest.is_empty() {
            self.keep(rest);
        }
        out
    }

    /// The stream ended. An unterminated last line is reported as a line: it
    /// is not a frame (the engine ends every frame with a newline), but it is
    /// text the stream cut off, and the log should have it.
    pub fn end(&mut self) -> Vec<Piece> {
        let out = if self.discarding {
            vec![Piece::Oversize(self.discarded)]
        } else if !self.pending.is_empty() {
            vec![Piece::Line(
                String::from_utf8_lossy(&self.pending).into_owned(),
            )]
        } else {
            Vec::new()
        };
        self.pending.clear();
        self.discarding = false;
        self.discarded = 0;
        out
    }

    fn finish_line(&mut self, tail: &[u8], out: &mut Vec<Piece>) {
        if self.discarding {
            out.push(Piece::Oversize(self.discarded + tail.len()));
            self.discarding = false;
            self.discarded = 0;
            return;
        }
        let bytes = self.pending.len() + tail.len();
        if bytes > self.max {
            out.push(Piece::Oversize(bytes));
        } else {
            self.pending.extend_from_slice(tail);
            let mut line = String::from_utf8_lossy(&self.pending).into_owned();
            if line.ends_with('\r') {
                line.pop();
            }
            out.push(Piece::Line(line));
        }
        self.pending.clear();
    }

    fn keep(&mut self, part: &[u8]) {
        if self.discarding {
            self.discarded += part.len();
            return;
        }
        if self.pending.len() + part.len() > self.max {
            self.discarding = true;
            self.discarded = self.pending.len() + part.len();
            self.pending = Vec::new();
            return;
        }
        self.pending.extend_from_slice(part);
    }
}

// ---------------------------------------------------------------------------
// What the shell re-checks before acting (ADR-115 D4)
// ---------------------------------------------------------------------------

/// Why the shell refused a request before trying it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub code: &'static str,
    /// The contract rule it broke, as the harness names it.
    pub rule: &'static str,
    /// What was wrong, in words.
    pub detail: String,
}

fn text_problem(field: &str, value: Option<&Value>, max: usize, required: bool) -> Option<String> {
    let Some(value) = value else {
        return required.then(|| format!("{field} is missing"));
    };
    let Some(text) = value.as_str() else {
        return Some(format!("{field} is not text"));
    };
    if required && text.is_empty() {
        return Some(format!("{field} is empty"));
    }
    (text.chars().count() > max).then(|| format!("{field} is over {max} characters"))
}

/// The refusal for a request outside what this shell offered or outside its
/// caps, or `None` when it is within them.
///
/// The engine is meant never to send such a request: it renders, cuts and
/// checks first. A refusal here is therefore also a contract breach worth a
/// log line. The order and the codes are the harness's (`desktopArgRefusal`),
/// for the operations this build offers.
pub fn check_request(request: &Request, offered: &[&str]) -> Option<Refusal> {
    let refuse = |code, rule, detail: &str| {
        Some(Refusal {
            code,
            rule,
            detail: detail.to_string(),
        })
    };
    if !offered.contains(&request.op.as_str()) {
        return refuse(
            "computer_unsupported",
            "op-not-offered",
            "an operation hello did not offer",
        );
    }
    match request.op.as_str() {
        "notify" => {
            let args = &request.args;
            let problem = text_problem("title", args.get("title"), NOTIFY_TITLE_MAX, true)
                .or_else(|| text_problem("body", args.get("body"), NOTIFY_BODY_MAX, false));
            problem.and_then(|p| refuse("text_too_large", "notify-args", &p))
        }
        "clipboard" => text_problem("text", request.args.get("text"), CLIPBOARD_TEXT_MAX, true)
            .and_then(|p| refuse("text_too_large", "clipboard-args", &p)),
        "open" => open_args(&request.args).err(),
        _ => refuse(
            "computer_unsupported",
            "op-unknown",
            "an operation outside the closed list",
        ),
    }
}

/// What an `open` request names, once its arguments are checked: the one
/// value the shell carries out, so what was checked is what is opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenArgs {
    /// A web or email address, in the form handed to the system
    /// ([`open_url_target`]).
    Url(String),
    /// A file by its folder name and its plain relative path.
    File { folder: String, path: String },
}

/// Read the arguments of an `open` request (ADR-115 D4, D6), or the refusal.
///
/// A `url` key decides the request is an address whatever its value: a `url`
/// that is not text is refused (`open-args`), never read as absent, so the
/// shell cannot check a file and then open an address, or the other way round.
pub fn open_args(args: &Map<String, Value>) -> Result<OpenArgs, Refusal> {
    let refuse = |rule, detail: &str| Refusal {
        code: "path_refused",
        rule,
        detail: detail.to_string(),
    };
    if let Some(url) = args.get("url") {
        let Value::String(url) = url else {
            return Err(refuse("open-args", "a url that is not text"));
        };
        if args.contains_key("folder") || args.contains_key("path") {
            return Err(refuse("open-args", "both a url and a file"));
        }
        return open_url_target(url)
            .map(OpenArgs::Url)
            .ok_or_else(|| refuse("open-url", "a url outside http, https and mailto"));
    }
    let folder = match args.get("folder") {
        Some(Value::String(folder)) if is_folder_name(folder) => folder.clone(),
        _ => return Err(refuse("open-args", "neither a url nor a folder name")),
    };
    match args.get("path") {
        Some(Value::String(path)) if is_plain_relative_path(path) => Ok(OpenArgs::File {
            folder,
            path: path.clone(),
        }),
        _ => Err(refuse("open-path", "a path that is not plain and relative")),
    }
}

// ---------------------------------------------------------------------------
// What `open` accepts (ADR-115 D6)
// ---------------------------------------------------------------------------

/// Whether `path` is plain and relative (ADR-115 D5 rule 1): not empty, no
/// leading `/` or `\`, no drive letter, no control character, and no empty,
/// `.` or `..` segment, `/` and `\` both counting as separators.
pub fn is_plain_relative_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    let drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    !path.is_empty()
        && !path.starts_with('/')
        && !path.starts_with('\\')
        && !drive
        && !path.chars().any(|c| (c as u32) < 0x20)
        && path
            .split(['/', '\\'])
            .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

/// Whether `url` is an address `open` may hand to the system: see
/// [`open_url_target`].
pub fn is_open_url(url: &str) -> bool {
    open_url_target(url).is_some()
}

/// The fields a `mailto:` address may set: never an attachment. The engine
/// holds the same list (`computer-path-service.ts`, `MAILTO_FIELDS`).
pub const MAILTO_FIELDS: [&str; 5] = ["to", "cc", "bcc", "subject", "body"];

/// The address `open` hands to the system for `url`, or `None` when it may
/// not open it.
///
/// Accepted: a web address (`http://` or `https://` as written, with a host
/// and no credentials), or an email address (`mailto:`, in the kernel's
/// contact-address grammar, `src/domain/kernel/url/contact-address-safety.ts`,
/// setting only [`MAILTO_FIELDS`]). Any space, control character or backslash
/// refuses it, wherever it is: the system reads an address with its own
/// parser, which may not split a `\` where this one does, and would otherwise
/// read a different address than the one checked.
///
/// A web address is handed over as the URL parser wrote it back, never as it
/// arrived: the host in its ASCII form (an international name becomes its
/// `xn--` spelling) and every character outside ASCII in the path or query
/// percent-encoded, so a direction control or a look-alike character reaches
/// the browser as an escape, not as text that reads as another address. A
/// `mailto:` address is ASCII by its grammar and is handed over as written.
pub fn open_url_target(url: &str) -> Option<String> {
    if url.chars().any(|c| c <= ' ' || c == '\u{7f}' || c == '\\') {
        return None;
    }
    if url.starts_with("http://") || url.starts_with("https://") {
        let parsed = tauri::Url::parse(url).ok()?;
        let fine = matches!(parsed.scheme(), "http" | "https")
            && parsed.username().is_empty()
            && parsed.password().is_none()
            && parsed.host_str().is_some_and(|host| !host.is_empty());
        return fine.then(|| parsed.as_str().to_string());
    }
    let address = url.strip_prefix("mailto:")?;
    (is_contact_tail(address) && has_only_mailto_fields(address)).then(|| url.to_string())
}

/// Whether every field of a `mailto:` address's query is one of
/// [`MAILTO_FIELDS`], read as the engine reads it: from the first `?`, split
/// on `&`, each name up to its first `=`, letter case ignored. An empty field
/// (a trailing `&`, a lone `?`) is not a listed one.
fn has_only_mailto_fields(tail: &str) -> bool {
    let Some(query) = tail.find('?') else {
        return true;
    };
    tail[query + 1..].split('&').all(|field| {
        let name = field.split('=').next().unwrap_or_default();
        MAILTO_FIELDS.contains(&name.to_ascii_lowercase().as_str())
    })
}

/// The part after `mailto:`, in the kernel's grammar: not empty, not starting
/// with `?`, and made only of `\w.~!$&'()*+,;=:@/?-` or `%` and two hex digits.
fn is_contact_tail(tail: &str) -> bool {
    if tail.is_empty() || tail.starts_with('?') {
        return false;
    }
    let bytes = tail.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'%' {
            let hex = |at: usize| bytes.get(at).is_some_and(u8::is_ascii_hexdigit);
            if !(hex(i + 1) && hex(i + 2)) {
                return false;
            }
            i += 3;
            continue;
        }
        if !(b.is_ascii_alphanumeric() || b"_.~!$&'()*+,;=:@/?-".contains(&b)) {
            return false;
        }
        i += 1;
    }
    true
}

/// The file types `open` opens, by extension, compared without letter case
/// (ADR-115 D6: an ALLOWLIST of documents, spreadsheets, presentations, PDF,
/// images, audio, video, plain text, CSV and Markdown). Never a denylist: an
/// enumerated denylist fails open on the first launcher type nobody listed.
/// Left out on purpose: anything that runs (`.app`, `.command`, `.terminal`,
/// `.workflow`, `.webloc`, `.fileloc`, `.html`, `.svg`), and the
/// macro-enabled Office types (`.docm`, `.xlsm`, `.pptm`). A wider list needs
/// an amendment of ADR-115. The E2E fake holds the same list, and the shared
/// vectors check both.
pub const OPEN_FILE_TYPES: [&str; 41] = [
    // documents
    "pdf", "doc", "docx", "odt", "rtf", "pages", // spreadsheets
    "xls", "xlsx", "ods", "numbers", // presentations
    "ppt", "pptx", "odp", "key", // images
    "png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "heif", "tif", "tiff", "bmp",
    // audio
    "mp3", "m4a", "wav", "aac", "flac", "ogg", // video
    "mp4", "m4v", "mov", "webm", // text
    "txt", "csv", "tsv", "md", "markdown", "text",
];

/// Whether a file of this name is of a type `open` opens: the part after its
/// last `.` is on [`OPEN_FILE_TYPES`]. A name with no `.`, or whose only `.`
/// starts it (`.pdf`, a hidden file), has no type and is refused.
pub fn is_open_file_type(file_name: &str) -> bool {
    match file_name.rfind('.') {
        Some(dot) if dot > 0 => {
            let extension = file_name[dot + 1..].to_ascii_lowercase();
            OPEN_FILE_TYPES.contains(&extension.as_str())
        }
        _ => false,
    }
}

/// The title and body of a `notify` request that passed [`check_request`],
/// made safe for a system surface.
///
/// The text is run data, and it reaches the person's notification centre: the
/// bidirectional controls are dropped (they can make a text read as another,
/// `gnp.exe` for `exe.png`), and every other control character becomes a
/// space, except a line break in the body, which macOS shows as one. Nothing
/// else is rewritten, and nothing is cut: the caps were checked already.
pub fn notify_text(request: &Request) -> (String, Option<String>) {
    let title = request
        .args
        .get("title")
        .and_then(Value::as_str)
        .map(|title| display_text(title, false))
        .unwrap_or_default();
    let body = request
        .args
        .get("body")
        .and_then(Value::as_str)
        .map(|body| display_text(body, true));
    (title, body)
}

/// Whether `c` is a bidirectional formatting control (the embeddings,
/// overrides, isolates and marks), which can reorder how a text reads.
pub fn is_bidi_control(c: char) -> bool {
    matches!(c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// `raw` without bidirectional controls, every control character a space,
/// a line break kept when `keep_newlines` (a `\r\n` becomes one `\n`).
pub fn display_text(raw: &str, keep_newlines: bool) -> String {
    raw.replace("\r\n", "\n")
        .chars()
        .filter(|c| !is_bidi_control(*c))
        .map(|c| match c {
            '\n' if keep_newlines => '\n',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect()
}

/// The text of a `clipboard` request that passed [`check_request`]. Written
/// exactly as received: no trimming, no newline added or removed.
pub fn clipboard_text(request: &Request) -> String {
    request
        .args
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

// ---------------------------------------------------------------------------
// The notify rate limit, per app
// ---------------------------------------------------------------------------

/// The notifications each app showed recently, for the per-app limit.
///
/// Keyed by the app (its canonical project folder), not by the spawn: an
/// engine that restarts does not get a fresh allowance, which is what "10 a
/// minute, counted by the desktop app" means (ADR-115 D5 limits).
#[derive(Debug, Default)]
pub struct NotifyLimits {
    shown: HashMap<String, VecDeque<Instant>>,
}

impl NotifyLimits {
    /// Count one notification for `app` at `now`, or refuse it when the app
    /// already showed [`NOTIFY_PER_WINDOW`] in the [`NOTIFY_WINDOW`] before.
    /// A refused one is not counted, so a burst does not push the window on.
    pub fn admit(&mut self, app: &str, now: Instant) -> bool {
        self.admit_within(app, now, NOTIFY_PER_WINDOW)
    }

    /// Count one `open` for `app`, under [`OPEN_PER_WINDOW`] in the same
    /// sliding window, on an allowance of its own.
    pub fn admit_open(&mut self, app: &str, now: Instant) -> bool {
        self.admit_within(&format!("open\u{0}{app}"), now, OPEN_PER_WINDOW)
    }

    /// Count one clipboard write for `app`, under [`CLIPBOARD_PER_WINDOW`] in
    /// the same sliding window, on an allowance of its own.
    pub fn admit_clipboard(&mut self, app: &str, now: Instant) -> bool {
        self.admit_within(&format!("clipboard\u{0}{app}"), now, CLIPBOARD_PER_WINDOW)
    }

    fn admit_within(&mut self, key: &str, now: Instant, max: usize) -> bool {
        let stamps = self.shown.entry(key.to_string()).or_default();
        while stamps
            .front()
            .is_some_and(|first| now.saturating_duration_since(*first) >= NOTIFY_WINDOW)
        {
            stamps.pop_front();
        }
        if stamps.len() >= max {
            return false;
        }
        stamps.push_back(now);
        true
    }
}

#[cfg(test)]
#[path = "computer_tests.rs"]
mod tests;
