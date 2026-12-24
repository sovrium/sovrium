// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Quick actions: the open app's manual automations, started from the tray
//! menu or from one global shortcut (ADR-115 W5, `US-COMPUTER-SHORTCUT`), as
//! pure code. What touches the engine, the tray and the shortcut is
//! `quick_actions_host.rs`.
//!
//! # A desktop setting, never config
//!
//! Which actions appear in the tray and which one a shortcut starts is the
//! person's choice on this computer, kept by the shell in its own store
//! ([`STORE_FILE`], in its application config directory), keyed by the app
//! like the computer switch. It is never a key of the app's config (ADR-069,
//! Config Surface C1), and an app put online behaves as it did.
//!
//! # The engine's own path, the person's own rights
//!
//! Nothing new on the engine side. The list is `GET /api/automations`, which
//! answers each caller with the automations her role may see (an admin every
//! one, anyone else the manual ones she may start); a run is
//! `POST /api/automations/:name/trigger`, the button press, which checks the
//! trigger's role again and records her as the starter; a run still going is
//! not followed: the notice says it carries on, and the app's own run
//! history has the rest. Each request carries the
//! session cookies of the shell's own window for the app's origin, so it runs
//! as the person signed in there and nobody else: signed out, nothing starts.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// The store file, beside `computer.json` in the shell's config directory.
pub const STORE_FILE: &str = "quick-actions.json";
pub const STORE_KEY: &str = "apps";

/// The most actions the tray lists for one app: a menu is read at a glance.
pub const TRAY_MAX: usize = 10;

/// The longest label the tray shows, in characters; past it, an ellipsis.
pub const LABEL_MAX_CHARS: usize = 60;

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

/// One action the person put in the tray. The label is kept so the menu is
/// built without asking the engine (the tray is rebuilt on every state
/// change, and a paused app still shows what it would start).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrayItem {
    pub name: String,
    pub label: String,
}

/// The person's one global shortcut for this app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShortcutChoice {
    /// As the shortcut parser reads it, e.g. `CommandOrControl+Shift+I`.
    pub accelerator: String,
    /// The automation it starts.
    pub automation: String,
    /// That automation's label when it was bound, so the settings window can
    /// name it while the app is stopped. Display text only: a press always
    /// starts the automation by `automation`, and reads its label again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

/// One app's quick actions. Unknown fields are kept, so a shell that
/// predates a field never erases it on a write.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AppQuickActions {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tray: Vec<TrayItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcut: Option<ShortcutChoice>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// Every app's quick actions, by the app key of `computer_host::app_key`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct QuickStore(pub BTreeMap<String, AppQuickActions>);

impl QuickStore {
    pub fn app(&self, key: &str) -> AppQuickActions {
        self.0.get(key).cloned().unwrap_or_default()
    }

    pub fn set_tray(&mut self, key: &str, tray: Vec<TrayItem>) {
        self.0.entry(key.to_string()).or_default().tray = tray;
    }

    pub fn set_shortcut(&mut self, key: &str, shortcut: Option<ShortcutChoice>) {
        self.0.entry(key.to_string()).or_default().shortcut = shortcut;
    }
}

// ---------------------------------------------------------------------------
// What may be started by hand
// ---------------------------------------------------------------------------

/// One automation the signed-in person may start by hand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartableAction {
    pub name: String,
    /// The manual trigger's `label`, else the automation's name.
    pub label: String,
    /// It asks for information before it starts (its manual trigger's input
    /// schema requires a field), so it is never started blind.
    pub needs_input: bool,
}

/// The manual automations in a `GET /api/automations` answer, in its order.
///
/// An automation counts when it is enabled and one of its triggers is
/// `manual`. The listing has already applied the role rule to the caller, so
/// a non-admin only ever sees what she may start; an admin sees every
/// automation, and the non-manual ones are dropped here. Anything that is not
/// the documented shape is skipped, never guessed at.
pub fn startable_actions(listing: &Value) -> Vec<StartableAction> {
    let Some(items) = listing.as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let name = item.get("name")?.as_str()?;
            if name.is_empty() || item.get("enabled").and_then(Value::as_bool) == Some(false) {
                return None;
            }
            let triggers = item
                .get("triggers")
                .and_then(Value::as_array)
                .cloned()
                .or_else(|| item.get("trigger").map(|t| vec![t.clone()]))?;
            let manual = triggers
                .iter()
                .find(|t| t.get("type").and_then(Value::as_str) == Some("manual"))?;
            let label = manual
                .get("label")
                .and_then(Value::as_str)
                .map(clean_label)
                .filter(|label| !label.is_empty())
                .unwrap_or_else(|| clean_label(name));
            Some(StartableAction {
                name: name.to_string(),
                label,
                needs_input: requires_input(manual.get("inputSchema")),
            })
        })
        .collect()
}

/// Whether a manual trigger's input schema requires at least one field.
fn requires_input(schema: Option<&Value>) -> bool {
    schema
        .and_then(|s| s.get("required"))
        .and_then(Value::as_array)
        .is_some_and(|required| !required.is_empty())
}

/// Whether the app's answer to `GET /api/auth/get-session` says someone is
/// signed in: a `200` whose body is an object with a `session`. Signed out,
/// the route answers `null`; anything else (an error, a body that does not
/// read) is not proof of a session.
pub fn is_signed_in_answer(status: u16, body: &str) -> bool {
    status == 200
        && serde_json::from_str::<Value>(body)
            .ok()
            .and_then(|answer| answer.get("session").cloned())
            .is_some_and(|session| session.is_object())
}

/// A label for a menu: one line, no control or bidirectional characters,
/// runs of white space closed up, at most [`LABEL_MAX_CHARS`].
pub fn clean_label(raw: &str) -> String {
    let spaced: String = raw
        .chars()
        .filter(|c| !matches!(*c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'))
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let joined = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    if joined.chars().count() <= LABEL_MAX_CHARS {
        return joined;
    }
    let kept: String = joined.chars().take(LABEL_MAX_CHARS - 1).collect();
    format!("{}…", kept.trim_end())
}

/// Why a tray choice was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChoiceRefusal {
    /// More than [`TRAY_MAX`] actions.
    TooMany,
    /// A name the person may not start by hand (or that is gone).
    NotStartable(String),
}

/// The tray items for `names`, in the person's order, each once, each one an
/// action she may start by hand now. An action that asks for information may
/// be chosen: the tray then brings the app's window forward rather than
/// starting it blind.
pub fn choose_tray(
    available: &[StartableAction],
    names: &[String],
) -> Result<Vec<TrayItem>, ChoiceRefusal> {
    let mut chosen: Vec<TrayItem> = Vec::new();
    for name in names {
        if chosen.iter().any(|item| &item.name == name) {
            continue;
        }
        let action = available
            .iter()
            .find(|action| &action.name == name)
            .ok_or_else(|| ChoiceRefusal::NotStartable(name.clone()))?;
        chosen.push(TrayItem {
            name: action.name.clone(),
            label: action.label.clone(),
        });
    }
    if chosen.len() > TRAY_MAX {
        return Err(ChoiceRefusal::TooMany);
    }
    Ok(chosen)
}

// ---------------------------------------------------------------------------
// What a run came to
// ---------------------------------------------------------------------------

/// The outcome of one start, as the notice reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
    /// Every step succeeded (`completed`), or it ended with some step failed
    /// under `continueOnError` (`with_errors`).
    Done { with_errors: bool },
    /// It stopped on a failure; the engine's reason, already redacted.
    Failed { reason: Option<String> },
    /// It ended without running (`skipped`, `cancelled`, `rejected`).
    NotRun,
    /// It waits on an approval or a long delay.
    Waiting,
    /// Accepted and still going (`202`, or a status still in progress).
    Running { run_id: String },
    /// The request went out and no answer came within the shell's wait: the
    /// run most likely started and carries on.
    NoAnswerYet,
    /// The engine answers as if the automation did not exist: gone, renamed,
    /// switched off, or not one this person may start.
    NotFound,
    /// No session: the person is not signed in to the app in Sovrium.
    SignedOut,
    /// Anything else: the status and a short reason for the log.
    Unexpected(String),
}

/// Read a run status the engine reported.
pub fn outcome_of_status(status: &str, error: Option<String>, run_id: &str) -> RunOutcome {
    match status {
        "completed" => RunOutcome::Done { with_errors: false },
        "completed-with-errors" => RunOutcome::Done { with_errors: true },
        "failed" | "timed-out" | "exhausted" => RunOutcome::Failed { reason: error },
        "skipped" | "cancelled" | "rejected" => RunOutcome::NotRun,
        "waiting-approval" | "waiting-delay" => RunOutcome::Waiting,
        "pending" | "held" | "queued" | "running" | "retrying" => RunOutcome::Running {
            run_id: run_id.to_string(),
        },
        other => RunOutcome::Unexpected(format!("a run status the shell does not know: {other}")),
    }
}

/// Read the answer to `POST /api/automations/:name/trigger`: `200` with the
/// finished run (`{ success, id, status, error? }`), `202` with a run still
/// going (`{ runId, status }`), `401` or `404` as the engine refuses.
pub fn read_trigger_answer(status: u16, body: &str) -> RunOutcome {
    let parsed: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let text = |key: &str| parsed.get(key).and_then(Value::as_str).map(str::to_string);
    match status {
        200 => match (text("id"), text("status")) {
            (Some(id), Some(run_status)) => outcome_of_status(&run_status, text("error"), &id),
            _ => RunOutcome::Unexpected("a 200 without a run id and status".into()),
        },
        202 => match text("runId") {
            Some(run_id) => RunOutcome::Running { run_id },
            None => RunOutcome::Unexpected("a 202 without a run id".into()),
        },
        401 => RunOutcome::SignedOut,
        404 => RunOutcome::NotFound,
        other => RunOutcome::Unexpected(format!(
            "the engine answered {other}{}",
            text("message")
                .map(|m| format!(": {m}"))
                .unwrap_or_default()
        )),
    }
}

// ---------------------------------------------------------------------------
// One request to the app's own server, on loopback
// ---------------------------------------------------------------------------

/// The parts of an origin the shell connects to: `http://127.0.0.1:4567` or
/// `http://[::1]:4567`, as `sidecar::origin_for` writes it. Anything else is
/// refused: this client speaks only to the engine it spawned, on loopback.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoopbackOrigin {
    pub ip: std::net::IpAddr,
    pub port: u16,
    /// The `Host` header value, brackets kept for IPv6.
    pub host: String,
}

pub fn parse_origin(origin: &str) -> Option<LoopbackOrigin> {
    let rest = origin.strip_prefix("http://")?;
    let (host, port) = rest.rsplit_once(':')?;
    let port: u16 = port.parse().ok()?;
    let bare = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host);
    let ip: std::net::IpAddr = bare.parse().ok()?;
    ip.is_loopback().then(|| LoopbackOrigin {
        ip,
        port,
        host: format!("{host}:{port}"),
    })
}

/// The path of an automation's trigger, its name percent-encoded as one
/// segment.
pub fn trigger_path(name: &str) -> String {
    format!("/api/automations/{}/trigger", encode_segment(name))
}

fn encode_segment(segment: &str) -> String {
    segment
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// The `Cookie` header for these name and value pairs, or `None` when there
/// is none to send. A pair whose name or value could break the header is
/// left out.
pub fn cookie_header(pairs: &[(String, String)]) -> Option<String> {
    let safe = |s: &str| !s.bytes().any(|b| b < 0x20 || b == 0x7f || b == b';');
    let kept: Vec<String> = pairs
        .iter()
        .filter(|(name, value)| {
            !name.is_empty() && safe(name) && safe(value) && !name.contains('=')
        })
        .map(|(name, value)| format!("{name}={value}"))
        .collect();
    (!kept.is_empty()).then(|| kept.join("; "))
}

/// One HTTP/1.1 request, `Connection: close`. The `Origin` is the app's own,
/// as the page's own requests carry it: the engine's cross-site guard judges
/// a cookie-carrying `POST` by it.
pub fn http_request(
    method: &str,
    origin: &LoopbackOrigin,
    path: &str,
    cookie: Option<&str>,
    body: Option<&str>,
) -> String {
    let mut head = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nUser-Agent: \
         sovrium-desktop\r\nAccept: application/json\r\nOrigin: http://{host}\r\n",
        host = origin.host
    );
    if let Some(cookie) = cookie {
        head.push_str(&format!("Cookie: {cookie}\r\n"));
    }
    match body {
        Some(body) => format!(
            "{head}Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        ),
        None => format!("{head}\r\n"),
    }
}

/// The most bytes of an answer the shell reads: the listing of a large app
/// fits many times over, and nothing larger is ever expected.
pub const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

/// Read a whole HTTP/1.1 answer: its status and its body as text, the body
/// de-chunked when it was sent in chunks. `None` when it is not one.
pub fn parse_http_response(raw: &[u8]) -> Option<(u16, String)> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..split]).ok()?;
    let body = &raw[split + 4..];
    let mut lines = head.split("\r\n");
    let status_line = lines.next()?;
    let mut parts = status_line.splitn(3, ' ');
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    let status: u16 = parts.next()?.parse().ok()?;
    let chunked = lines.any(|line| {
        line.split_once(':').is_some_and(|(name, value)| {
            name.trim().eq_ignore_ascii_case("transfer-encoding")
                && value.to_ascii_lowercase().contains("chunked")
        })
    });
    let body = if chunked {
        dechunk(body)?
    } else {
        body.to_vec()
    };
    Some((status, String::from_utf8_lossy(&body).into_owned()))
}

fn dechunk(mut rest: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let line_end = rest.windows(2).position(|w| w == b"\r\n")?;
        let size_text = std::str::from_utf8(&rest[..line_end]).ok()?;
        let size_text = size_text.split(';').next()?.trim();
        let size = usize::from_str_radix(size_text, 16).ok()?;
        rest = &rest[line_end + 2..];
        if size == 0 {
            return Some(out);
        }
        if rest.len() < size + 2 {
            return None;
        }
        out.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}

#[cfg(test)]
#[path = "quick_actions_tests.rs"]
mod tests;
