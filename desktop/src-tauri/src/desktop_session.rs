// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The app pane's sign-in, as pure code: the `session_request` the shell
//! writes on the serving engine's stdin, the `session` answer it reads back
//! on the engine's stdout, and the cookie it puts into that app's own store
//! (`src/domain/models/api/config/desktop-session.ts`). After `no-owner` the
//! same channel carries `first_account_request` and its `first_account`
//! answer: the one-time address of the app's own first-account page, which
//! is read like a cookie value, never logged and never shown in a `Debug`
//! line.
//!
//! # Why the session never crosses HTTP
//!
//! The frames ride the engine's keyed channel (`computer.rs`, ADR-115 D4):
//! the pipes only this process holds, keyed by the spawn's `hello`. No route
//! of the engine turns anything into a session, so no page, link or other
//! program on the machine can ask for one. The cookie the engine answers is
//! set by the native side into the one webview it is for (`app_pane.rs`) and
//! is never written to a log: [`SessionAnswer`]'s `Debug` hides the value, as
//! [`ChannelKey`]'s hides the key.
//!
//! # Held equal to the engine
//!
//! `desktop-session-vectors.json`, beside the contract, is read by the
//! engine's unit test and by this module's test: both classify every frame
//! the same way.

use std::collections::HashMap;
use std::fmt;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Mutex;

use serde_json::{Map, Value};

use crate::computer::ChannelKey;
use crate::wire::{self, Checked};

/// The one version of the channel these frames ride.
pub const DESKTOP_SESSION_CHANNEL_VERSION: u8 = 1;

/// The literal host every app pane is served on and every cookie is set for
/// (DEC-1922 condition 3: one spelling of the address).
pub const PANE_HOST: &str = "127.0.0.1";

/// The codes of a refused session.
pub const REFUSAL_CODES: [&str; 3] = ["no-sign-in", "no-owner", "refused"];

/// The codes of a refused first-account address.
pub const FIRST_ACCOUNT_REFUSAL_CODES: [&str; 3] = ["no-sign-in", "has-owner", "refused"];

/// The engine's built-in first-account page, on the app's own origin.
pub const FIRST_ACCOUNT_PATH: &str = "/auth/first-account";

/// What follows `#` in a first-account address, before its token.
pub const FIRST_ACCOUNT_FRAGMENT_PREFIX: &str = "token=";

// ---------------------------------------------------------------------------
// The contract's patterns
// ---------------------------------------------------------------------------

/// `/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/`: an RFC 6265 token.
pub fn is_cookie_name(text: &str) -> bool {
    (1..=128).contains(&text.len())
        && text.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'!' | b'#'
                        | b'$'
                        | b'%'
                        | b'&'
                        | b'\''
                        | b'*'
                        | b'+'
                        | b'-'
                        | b'.'
                        | b'^'
                        | b'_'
                        | b'`'
                        | b'|'
                        | b'~'
                )
        })
}

/// `/^[!#$%&'()*+\-./0-9:<=>?@A-Z[\]^_`a-z{|}~]{1,4096}$/`: printable ASCII
/// without space, `"`, `,`, `;` and `\`, so a value can smuggle no attribute.
pub fn is_cookie_value(text: &str) -> bool {
    (1..=4096).contains(&text.len())
        && text
            .bytes()
            .all(|b| (0x21..=0x7e).contains(&b) && !matches!(b, b'"' | b',' | b';' | b'\\'))
}

/// `[A-Za-z0-9_-]{40,128}`: a first-account claim token.
pub fn is_first_account_token(text: &str) -> bool {
    (40..=128).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// The contract's address shape: `http://`, a `127.x.x.x` literal or `[::1]`,
/// a port, [`FIRST_ACCOUNT_PATH`] and `#token=` with a token. The shell's own
/// check is narrower (`app_pane::first_account_address`): this one only says
/// whether a frame decodes, as the engine's schema does.
pub fn is_first_account_url(text: &str) -> bool {
    let Some(rest) = text.strip_prefix("http://") else {
        return false;
    };
    let rest = if let Some(rest) = rest.strip_prefix("[::1]") {
        rest
    } else {
        let Some(end) = rest.find(':') else {
            return false;
        };
        let octets: Vec<&str> = rest[..end].split('.').collect();
        let digits = |o: &&str| (1..=3).contains(&o.len()) && o.bytes().all(|b| b.is_ascii_digit());
        if octets.len() != 4 || octets[0] != "127" || !octets.iter().all(digits) {
            return false;
        }
        &rest[end..]
    };
    let Some(rest) = rest.strip_prefix(':') else {
        return false;
    };
    let Some(slash) = rest.find('/') else {
        return false;
    };
    let port = &rest[..slash];
    if !(1..=5).contains(&port.len()) || !port.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    rest[slash..]
        .strip_prefix(FIRST_ACCOUNT_PATH)
        .and_then(|r| r.strip_prefix('#'))
        .and_then(|r| r.strip_prefix(FIRST_ACCOUNT_FRAGMENT_PREFIX))
        .is_some_and(is_first_account_token)
}

fn id(value: &Value) -> Checked {
    wire::text_matching(value, wire::is_lower_uuid, "a lower-case UUID")
}

fn envelope(map: &Map<String, Value>) -> Checked {
    wire::version_one(map)?;
    wire::at(map, "k", |v| {
        wire::text_matching(v, wire::is_hex64, "64 lower-case hexadecimal characters")
    })
}

/// Check a `session_request` frame. Answers its type.
pub fn check_request(value: &Value) -> Result<String, wire::Problem> {
    let map = wire::object(value)?;
    envelope(map)?;
    wire::literal(map, "type", "session_request")?;
    wire::at(map, "id", id)?;
    wire::optional(map, "email", |v| wire::text_between(v, 3, 320))?;
    Ok("session_request".into())
}

/// Check a `session` answer frame. Answers its type.
pub fn check_answer(value: &Value) -> Result<String, wire::Problem> {
    let map = wire::object(value)?;
    envelope(map)?;
    wire::literal(map, "type", "session")?;
    wire::at(map, "id", id)?;
    match map.get("ok") {
        Some(Value::Bool(true)) => {
            wire::at(map, "cookie", |c| {
                let cookie = wire::object(c)?;
                wire::at(cookie, "name", |n| {
                    wire::text_matching(n, is_cookie_name, "a cookie name")
                })?;
                wire::at(cookie, "value", |n| {
                    wire::text_matching(n, is_cookie_value, "a cookie value")
                })
            })?;
            wire::at(map, "expiresAt", |v| {
                wire::text_matching(v, wire::is_utc_instant, "an instant in UTC")
            })?;
        }
        Some(Value::Bool(false)) => wire::at(map, "code", |v| wire::one_of(v, &REFUSAL_CODES))?,
        _ => return Err("ok is not true or false".into()),
    }
    Ok("session".into())
}

/// Check a `first_account_request` frame. Answers its type.
pub fn check_first_account_request(value: &Value) -> Result<String, wire::Problem> {
    let map = wire::object(value)?;
    envelope(map)?;
    wire::literal(map, "type", "first_account_request")?;
    wire::at(map, "id", id)?;
    Ok("first_account_request".into())
}

/// Check a `first_account` answer frame. Answers its type.
pub fn check_first_account_answer(value: &Value) -> Result<String, wire::Problem> {
    let map = wire::object(value)?;
    envelope(map)?;
    wire::literal(map, "type", "first_account")?;
    wire::at(map, "id", id)?;
    match map.get("ok") {
        Some(Value::Bool(true)) => wire::at(map, "url", |v| {
            wire::text_matching(v, is_first_account_url, "a first-account address")
        })?,
        Some(Value::Bool(false)) => wire::at(map, "code", |v| {
            wire::one_of(v, &FIRST_ACCOUNT_REFUSAL_CODES)
        })?,
        _ => return Err("ok is not true or false".into()),
    }
    Ok("first_account".into())
}

/// What one parsed frame is to a side holding `key`, as the vectors spell it.
pub fn classify(
    check: fn(&Value) -> Result<String, wire::Problem>,
    frame: &Value,
    key: &ChannelKey,
) -> String {
    match check(frame) {
        Err(_) => "invalid".into(),
        Ok(kind) if key.matches(frame.get("k").unwrap_or(&Value::Null)) => kind,
        Ok(_) => "foreign".into(),
    }
}

// ---------------------------------------------------------------------------
// The request the shell writes
// ---------------------------------------------------------------------------

/// A fresh request id: a random lower-case UUID (version 4).
pub fn new_request_id() -> Result<String, String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| format!("a request id could not be made: {e}"))?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    ))
}

/// The `first_account_request` line, newline included, checked against the
/// contract. Written only after a `no-owner` answer, on the same spawn.
pub fn first_account_request_line(key: &ChannelKey, id: &str) -> Result<String, String> {
    let mut frame = Map::new();
    frame.insert("v".into(), Value::from(DESKTOP_SESSION_CHANNEL_VERSION));
    frame.insert("k".into(), Value::from(key.wire()));
    frame.insert("type".into(), Value::from("first_account_request"));
    frame.insert("id".into(), Value::from(id));
    let frame = Value::Object(frame);
    check_first_account_request(&frame)?;
    Ok(format!(
        "{}\n",
        serde_json::to_string(&frame).unwrap_or_default()
    ))
}

/// The `session_request` line, newline included, checked against the contract.
///
/// `email` is the owner the person picked when the app has several
/// administrators (DEC-1922 point 6); `None` asks for the app's owner.
pub fn request_line(key: &ChannelKey, id: &str, email: Option<&str>) -> Result<String, String> {
    let mut frame = Map::new();
    frame.insert("v".into(), Value::from(DESKTOP_SESSION_CHANNEL_VERSION));
    frame.insert("k".into(), Value::from(key.wire()));
    frame.insert("type".into(), Value::from("session_request"));
    frame.insert("id".into(), Value::from(id));
    if let Some(email) = email {
        frame.insert("email".into(), Value::from(email));
    }
    let frame = Value::Object(frame);
    check_request(&frame)?;
    Ok(format!(
        "{}\n",
        serde_json::to_string(&frame).unwrap_or_default()
    ))
}

// ---------------------------------------------------------------------------
// The answer the engine writes
// ---------------------------------------------------------------------------

/// The engine's answer to one request: a `session` frame (`Granted`,
/// `Refused`) or a `first_account` frame (`FirstAccount`,
/// `FirstAccountRefused`). Each request expects its own frame type; the
/// other type answering it counts as no answer.
#[derive(Clone, PartialEq, Eq)]
pub enum SessionAnswer {
    /// A session made: the cookie to set in that app's store.
    Granted {
        name: String,
        value: String,
        expires_at: String,
    },
    /// No session, and why.
    Refused(String),
    /// The one-time address of the app's first-account page, as the engine
    /// wrote it. Still to be checked by the shell before the pane opens it.
    FirstAccount { url: String },
    /// No first-account address, and why.
    FirstAccountRefused(String),
}

impl fmt::Debug for SessionAnswer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Granted {
                name, expires_at, ..
            } => write!(f, "Granted({name}=<redacted>, until {expires_at})"),
            Self::Refused(code) => write!(f, "Refused({code})"),
            Self::FirstAccount { .. } => write!(f, "FirstAccount(<redacted>)"),
            Self::FirstAccountRefused(code) => write!(f, "FirstAccountRefused({code})"),
        }
    }
}

/// What one line of the engine's stdout is to the sign-in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionLine {
    /// A keyed, well-formed answer, with the request id it answers.
    Answer { id: String, answer: SessionAnswer },
    /// A `session` or `first_account` frame that is not keyed with this
    /// spawn's key, or does not decode: never acted on, and never logged with
    /// its content.
    Ignored,
    /// Neither a `session` nor a `first_account` frame: the computer
    /// channel's to read.
    NotSession,
}

/// Read one line of the engine's stdout for the sign-in.
///
/// Called before the computer channel classifies the line, so a `session` or
/// `first_account` frame never reaches the engine log: even an unkeyed or
/// malformed one is dropped here whole, since it may carry a cookie value or
/// a one-time address.
///
/// Every line that opens with `{` is decoded, and its decoded `type` alone
/// says what it is: a frame is known however its JSON is spelled (escapes,
/// spacing, key order), never by its raw text.
pub fn read_line(line: &str, key: &ChannelKey) -> SessionLine {
    if !line.trim_start().starts_with('{') {
        return SessionLine::NotSession;
    }
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return SessionLine::NotSession;
    };
    let check = match value.get("type").and_then(Value::as_str) {
        Some("session") => check_answer,
        Some("first_account") => check_first_account_answer,
        _ => return SessionLine::NotSession,
    };
    if check(&value).is_err() || !key.matches(value.get("k").unwrap_or(&Value::Null)) {
        return SessionLine::Ignored;
    }
    let id = value["id"].as_str().unwrap_or_default().to_string();
    let granted = value["ok"] == Value::Bool(true);
    let text = |field: &Value| field.as_str().unwrap_or_default().to_string();
    let answer = match (value["type"].as_str(), granted) {
        (Some("first_account"), true) => SessionAnswer::FirstAccount {
            url: text(&value["url"]),
        },
        (Some("first_account"), false) => SessionAnswer::FirstAccountRefused(text(&value["code"])),
        (_, true) => SessionAnswer::Granted {
            name: text(&value["cookie"]["name"]),
            value: text(&value["cookie"]["value"]),
            expires_at: text(&value["expiresAt"]),
        },
        (_, false) => SessionAnswer::Refused(text(&value["code"])),
    };
    SessionLine::Answer { id, answer }
}

// ---------------------------------------------------------------------------
// The cookie the native side sets
// ---------------------------------------------------------------------------

/// The cookie for a granted session (DEC-1922 condition 5): `HttpOnly`,
/// `SameSite=Lax`, `Path=/`, no `Max-Age` and no expiry, so it dies with its
/// store, and not `Secure`, since the pane is plain HTTP on loopback.
///
/// `secure` is left unsaid, never set to `false`. macOS keeps a cookie as
/// `Secure` once its `Secure` property is present, whatever its value, and wry
/// (0.58.2, as pinned) writes the property as soon as `secure` is said. Left
/// unsaid, no such property is written, and the cookie is not `Secure`.
/// WebView2 and libsoup make a cookie not `Secure` until told otherwise, so on
/// Windows and Linux saying nothing and saying `false` are the same.
///
/// The native cookie stores need the host a cookie belongs to, so the host
/// field is the literal [`PANE_HOST`] with no leading dot: every native store
/// (WebKit's `NSHTTPCookie`, WebView2, libsoup) reads that as host-only, which
/// is what "no `Domain`" means on the wire. An IP literal has no subdomains a
/// wider cookie could reach in any case. wry (0.58.2, as pinned) passes the
/// `SameSite` attribute through to all three stores: WKWebView, WebView2 and
/// WebKitGTK. The packaging-tier check reads the attributes back from the
/// pane's own store on each OS ([`cookies_for`]).
pub fn pane_cookie(name: &str, value: &str) -> tauri::webview::Cookie<'static> {
    tauri::webview::Cookie::build((name.to_string(), value.to_string()))
        .domain(PANE_HOST)
        .path("/")
        .http_only(true)
        .same_site(tauri::webview::cookie::SameSite::Lax)
        .build()
}

/// The cookies of a webview's own store, `all` (its `cookies()`), that a
/// request to `url` carries: the host matches, the path matches, and a
/// `Secure` cookie goes only to `https` or to loopback. A named host also
/// reads its parent domains' cookies: the `cookie` crate drops the leading
/// dot, so a host-only cookie and a domain cookie read alike. An IP literal
/// matches itself only.
///
/// The shell reads a store this way and never with `cookies_for_url`: wry
/// (0.58.2, as pinned) filters WKWebView's cookies by `Url::domain()`, which
/// is `None` for an IP literal, so on macOS it reads no cookie at all for
/// `http://127.0.0.1:<port>/`, the only origin a pane or a served app has.
/// `cookies()` reads the same store whole (the pane's identified store on
/// macOS, its profile elsewhere) and this filter does the rest, the same on
/// every OS.
pub fn cookies_for(
    all: Vec<tauri::webview::Cookie<'static>>,
    url: &tauri::Url,
) -> Vec<tauri::webview::Cookie<'static>> {
    let Some(host) = url.host_str() else {
        return Vec::new();
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let is_ip = host.parse::<std::net::IpAddr>().is_ok();
    let loopback = host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    let path = url.path();
    all.into_iter()
        .filter(|cookie| {
            let Some(domain) = cookie.domain() else {
                return false;
            };
            let domain = domain.trim_start_matches('[').trim_end_matches(']');
            let host_matches = domain.eq_ignore_ascii_case(host)
                || (!is_ip
                    && host.len() > domain.len()
                    && host[host.len() - domain.len()..].eq_ignore_ascii_case(domain)
                    && host.as_bytes()[host.len() - domain.len() - 1] == b'.');
            let secure_ok =
                !cookie.secure().unwrap_or(false) || url.scheme() == "https" || loopback;
            host_matches && secure_ok && path_matches(cookie.path().unwrap_or("/"), path)
        })
        .collect()
}

/// RFC 6265 §5.1.4: a cookie's path covers the request's path.
fn path_matches(cookie_path: &str, request_path: &str) -> bool {
    request_path == cookie_path
        || (request_path.starts_with(cookie_path)
            && (cookie_path.ends_with('/')
                || request_path.as_bytes().get(cookie_path.len()) == Some(&b'/')))
}

// ---------------------------------------------------------------------------
// Requests waiting for their answer
// ---------------------------------------------------------------------------

/// The requests one shell has in flight, by id. The pump hands an answer to
/// the waiting request; an answer for an id nobody asked for is dropped.
#[derive(Default)]
pub struct Pending(Mutex<HashMap<String, Sender<SessionAnswer>>>);

impl Pending {
    /// Register `id` and get the receiver its answer arrives on.
    pub fn register(&self, id: &str) -> Receiver<SessionAnswer> {
        let (tx, rx) = mpsc::channel();
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.to_string(), tx);
        rx
    }

    /// Hand an answer to the request it answers. `false` when nobody waits.
    pub fn resolve(&self, id: &str, answer: SessionAnswer) -> bool {
        let sender = self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        sender.is_some_and(|tx| tx.send(answer).is_ok())
    }

    /// Forget a request that timed out.
    pub fn forget(&self, id: &str) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const VECTORS: &str =
        include_str!("../../../src/domain/models/api/config/desktop-session-vectors.json");

    fn vectors() -> Value {
        serde_json::from_str(VECTORS).expect("the shared vectors are JSON")
    }

    fn key(v: &Value) -> ChannelKey {
        ChannelKey::parse(v["key"].as_str().unwrap()).expect("the vectors' key has the wire shape")
    }

    fn rows<'a>(v: &'a Value, name: &str) -> &'a Vec<Value> {
        let rows = v[name].as_array().expect("a table");
        assert!(!rows.is_empty(), "the vectors' {name} table is empty");
        rows
    }

    #[test]
    fn every_request_vector_is_classified_as_the_engine_classifies_it() {
        let v = vectors();
        let key = key(&v);
        for row in rows(&v, "requests") {
            assert_eq!(
                classify(check_request, &row["frame"], &key),
                row["kind"].as_str().unwrap(),
                "request: {}",
                row["why"]
            );
        }
    }

    #[test]
    fn every_answer_vector_is_classified_as_the_engine_classifies_it() {
        let v = vectors();
        let key = key(&v);
        for row in rows(&v, "answers") {
            assert_eq!(
                classify(check_answer, &row["frame"], &key),
                row["kind"].as_str().unwrap(),
                "answer: {}",
                row["why"]
            );
        }
    }

    #[test]
    fn a_line_is_acted_on_only_when_it_is_a_keyed_well_formed_answer() {
        let v = vectors();
        let key = key(&v);
        for row in rows(&v, "answers") {
            let line = serde_json::to_string(&row["frame"]).unwrap();
            let read = read_line(&line, &key);
            match row["kind"].as_str().unwrap() {
                "session" => assert!(matches!(read, SessionLine::Answer { .. }), "{}", row["why"]),
                _ => assert_eq!(read, SessionLine::Ignored, "{}", row["why"]),
            }
        }
        assert_eq!(
            read_line("listening on 4321", &key),
            SessionLine::NotSession
        );
        assert_eq!(
            read_line(r#"{"v":1,"type":"request","id":"x"}"#, &key),
            SessionLine::NotSession
        );
    }

    #[test]
    fn every_first_account_request_vector_is_classified_as_the_engine_classifies_it() {
        let v = vectors();
        let key = key(&v);
        for row in rows(&v, "firstAccountRequests") {
            assert_eq!(
                classify(check_first_account_request, &row["frame"], &key),
                row["kind"].as_str().unwrap(),
                "first-account request: {}",
                row["why"]
            );
        }
    }

    #[test]
    fn every_first_account_answer_vector_is_classified_as_the_engine_classifies_it() {
        let v = vectors();
        let key = key(&v);
        for row in rows(&v, "firstAccountAnswers") {
            assert_eq!(
                classify(check_first_account_answer, &row["frame"], &key),
                row["kind"].as_str().unwrap(),
                "first-account answer: {}",
                row["why"]
            );
        }
    }

    #[test]
    fn a_first_account_line_is_read_like_a_session_line_and_never_passed_on() {
        let v = vectors();
        let key = key(&v);
        for row in rows(&v, "firstAccountAnswers") {
            let line = serde_json::to_string(&row["frame"]).unwrap();
            let read = read_line(&line, &key);
            match row["kind"].as_str().unwrap() {
                "first_account" => {
                    assert!(matches!(read, SessionLine::Answer { .. }), "{}", row["why"])
                }
                _ => assert_eq!(read, SessionLine::Ignored, "{}", row["why"]),
            }
        }
        // The request type is the shell's own frame, never an answer.
        let request = serde_json::to_string(&rows(&v, "firstAccountRequests")[0]["frame"]).unwrap();
        assert_eq!(read_line(&request, &key), SessionLine::NotSession);
    }

    #[test]
    fn a_frame_is_known_by_its_decoded_type_however_its_json_is_spelled() {
        let v = vectors();
        let key = key(&v);
        let spellings: [(&str, &[&str]); 2] = [
            (
                "session",
                &[
                    r#""type":"\u0073ession""#,
                    r#""type":"sess\u0069on""#,
                    r#""\u0074ype":"session""#,
                ],
            ),
            (
                "first_account",
                &[
                    r#""type":"first\u005faccount""#,
                    r#""type":"\u0066irst_account""#,
                ],
            ),
        ];
        for (kind, respelled) in spellings {
            let table = if kind == "session" {
                "answers"
            } else {
                "firstAccountAnswers"
            };
            let plain = format!(r#""type":"{kind}""#);
            let mut seen = 0;
            for row in rows(&v, table) {
                let line = serde_json::to_string(&row["frame"]).unwrap();
                if !line.contains(&plain) {
                    continue;
                }
                seen += 1;
                let expected = read_line(&line, &key);
                assert_ne!(expected, SessionLine::NotSession, "{}", row["why"]);
                for spelling in respelled {
                    let line = line.replacen(&plain, spelling, 1);
                    assert_eq!(
                        read_line(&line, &key),
                        expected,
                        "{spelling}: {}",
                        row["why"]
                    );
                    // Spaced and indented, it is still the same frame.
                    let spaced = format!("  {}", line.replace(',', " , ").replace(':', " : "));
                    let read = read_line(&spaced, &key);
                    assert_ne!(read, SessionLine::NotSession, "{spelling}: {}", row["why"]);
                }
            }
            assert!(seen > 0, "the {table} vectors hold {kind} frames");
        }
        // A JSON line of another type is still the computer channel's.
        assert_eq!(
            read_line(r#"{"type":"\u0072equest","note":"session"}"#, &key),
            SessionLine::NotSession
        );
    }

    #[test]
    fn a_first_account_answer_keeps_its_frame_type() {
        let v = vectors();
        let key = key(&v);
        let mut granted = 0;
        for row in rows(&v, "firstAccountAnswers") {
            if row["kind"] != "first_account" {
                continue;
            }
            let line = serde_json::to_string(&row["frame"]).unwrap();
            let SessionLine::Answer { answer, .. } = read_line(&line, &key) else {
                panic!("{}", row["why"]);
            };
            match answer {
                SessionAnswer::FirstAccount { url } => {
                    granted += 1;
                    assert_eq!(url, row["frame"]["url"].as_str().unwrap());
                }
                SessionAnswer::FirstAccountRefused(code) => {
                    assert!(FIRST_ACCOUNT_REFUSAL_CODES.contains(&code.as_str()))
                }
                SessionAnswer::Granted { .. } | SessionAnswer::Refused(_) => {
                    panic!("{}: read as an answer about a session", row["why"])
                }
            }
        }
        assert_eq!(granted, 1, "the vectors hold one granted address");
    }

    #[test]
    fn a_first_account_address_never_reaches_a_debug_line() {
        let answer = SessionAnswer::FirstAccount {
            url: "http://127.0.0.1:4321/auth/first-account#token=abcdefghijklmnopqrstuvwxyz0123456789ABCD"
                .into(),
        };
        let shown = format!("{answer:?}");
        assert!(!shown.contains("token"));
        assert!(!shown.contains("4321"));
        assert!(shown.contains("<redacted>"));
    }

    #[test]
    fn the_first_account_request_the_shell_writes_is_one_the_engine_accepts() {
        let v = vectors();
        let key = key(&v);
        let id = new_request_id().unwrap();
        let line = first_account_request_line(&key, &id).unwrap();
        assert!(line.ends_with('\n'));
        let frame: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(
            classify(check_first_account_request, &frame, &key),
            "first_account_request"
        );
        assert!(first_account_request_line(&key, "not-an-id").is_err());
    }

    #[test]
    fn the_contract_address_shape_is_held_by_hand() {
        let token = "a".repeat(40);
        for good in [
            format!("http://127.0.0.1:51234/auth/first-account#token={token}"),
            format!(
                "http://127.9.9.9:1/auth/first-account#token={}",
                "Z_-9".repeat(32)
            ),
            format!("http://[::1]:51234/auth/first-account#token={token}"),
        ] {
            assert!(is_first_account_url(&good), "{good}");
        }
        for bad in [
            format!("http://127.0.0.1:51234/auth/first-account?token={token}"),
            format!("https://127.0.0.1:51234/auth/first-account#token={token}"),
            format!("http://localhost:51234/auth/first-account#token={token}"),
            format!("http://128.0.0.1:51234/auth/first-account#token={token}"),
            format!("http://127.0.0.1:123456/auth/first-account#token={token}"),
            format!("http://127.0.0.1/auth/first-account#token={token}"),
            format!(
                "http://127.0.0.1:51234/auth/first-account#token={}",
                "a".repeat(39)
            ),
            format!(
                "http://127.0.0.1:51234/auth/first-account#token={}",
                "a".repeat(129)
            ),
            format!("http://127.0.0.1:51234/auth/first-account#token={token}&x=1"),
            format!("http://127.0.0.1:51234/auth/first-account/#token={token}"),
            format!("http://127.0.0.1:51234/auth/first-account#token={token} "),
        ] {
            assert!(!is_first_account_url(&bad), "{bad}");
        }
    }

    #[test]
    fn the_request_the_shell_writes_is_one_the_engine_accepts() {
        let v = vectors();
        let key = key(&v);
        let id = new_request_id().unwrap();
        assert!(wire::is_lower_uuid(&id));
        for email in [None, Some("camille@example.com")] {
            let line = request_line(&key, &id, email).unwrap();
            assert!(line.ends_with('\n'));
            let frame: Value = serde_json::from_str(line.trim_end()).unwrap();
            assert_eq!(classify(check_request, &frame, &key), "session_request");
        }
        assert!(request_line(&key, "not-an-id", None).is_err());
    }

    #[test]
    fn a_granted_cookie_value_never_reaches_a_debug_line() {
        let answer = SessionAnswer::Granted {
            name: "better-auth.session_token".into(),
            value: "s3cr3t-value".into(),
            expires_at: "2026-12-19T21:00:00Z".into(),
        };
        let shown = format!("{answer:?}");
        assert!(!shown.contains("s3cr3t-value"));
        assert!(shown.contains("<redacted>"));
    }

    #[test]
    fn the_cookie_has_the_attributes_of_condition_five() {
        let cookie = pane_cookie("better-auth.session_token", "abc.def");
        assert_eq!(cookie.name(), "better-auth.session_token");
        assert_eq!(cookie.value(), "abc.def");
        assert_eq!(cookie.http_only(), Some(true));
        // Unsaid, never `Some(false)`: macOS keeps a cookie told "not Secure"
        // as a `Secure` one.
        assert_eq!(cookie.secure(), None);
        assert_eq!(
            cookie.same_site(),
            Some(tauri::webview::cookie::SameSite::Lax)
        );
        assert_eq!(cookie.path(), Some("/"));
        assert_eq!(cookie.domain(), Some(PANE_HOST));
        assert_eq!(cookie.max_age(), None);
        assert_eq!(cookie.expires(), None);
    }

    fn names(cookies: Vec<tauri::webview::Cookie<'static>>) -> Vec<String> {
        cookies.iter().map(|c| c.name().to_string()).collect()
    }

    /// A cookie as a webview's store hands it over, `Secure` or not.
    fn stored(
        name: &str,
        domain: &str,
        path: &str,
        secure: bool,
    ) -> tauri::webview::Cookie<'static> {
        let mut cookie = tauri::webview::Cookie::new(name.to_string(), "v");
        cookie.set_domain(domain.to_string());
        cookie.set_path(path.to_string());
        cookie.set_secure(secure);
        cookie
    }

    #[test]
    fn the_pane_cookie_is_read_back_for_its_ip_literal_origin() {
        let url = tauri::Url::parse("http://127.0.0.1:4321/").unwrap();
        // `Url::domain()` is `None` here: the reason the store is read whole.
        assert_eq!(url.domain(), None);
        let read = cookies_for(
            vec![
                pane_cookie("better-auth.session_token", "abc.def"),
                stored("elsewhere", "127.0.0.2", "/", false),
                stored("named", "localhost", "/", false),
            ],
            &url,
        );
        assert_eq!(names(read), ["better-auth.session_token"]);
    }

    #[test]
    fn a_cookie_is_read_only_where_its_path_and_secure_flag_send_it() {
        let at = |s: &str| tauri::Url::parse(s).unwrap();
        let all = || {
            vec![
                stored("root", PANE_HOST, "/", false),
                stored("admin", PANE_HOST, "/admin", false),
                stored("secure", PANE_HOST, "/", true),
            ]
        };
        assert_eq!(
            names(cookies_for(all(), &at("http://127.0.0.1:4321/"))),
            ["root", "secure"]
        );
        assert_eq!(
            names(cookies_for(all(), &at("http://127.0.0.1:4321/admin/users"))),
            ["root", "admin", "secure"]
        );
        assert_eq!(
            names(cookies_for(all(), &at("http://127.0.0.1:4321/administer"))),
            ["root", "secure"]
        );
        // `Secure` goes to loopback and to https, never to plain http elsewhere.
        let off_loopback = vec![
            stored("plain", "example.com", "/", false),
            stored("secure", "example.com", "/", true),
            stored("parent", ".example.com", "/", false),
        ];
        assert_eq!(
            names(cookies_for(
                off_loopback.clone(),
                &at("http://example.com/")
            )),
            ["plain", "parent"]
        );
        assert_eq!(
            names(cookies_for(off_loopback, &at("https://app.example.com/"))),
            ["plain", "secure", "parent"]
        );
        assert_eq!(
            names(cookies_for(
                vec![stored("v6", "::1", "/", false)],
                &at("http://[::1]:4321/")
            )),
            ["v6"]
        );
        assert!(cookies_for(all(), &at("about:blank")).is_empty());
    }

    #[test]
    fn an_answer_reaches_only_the_request_that_waits_for_it() {
        let pending = Pending::default();
        let rx = pending.register("a");
        assert!(!pending.resolve("b", SessionAnswer::Refused("refused".into())));
        assert!(pending.resolve("a", SessionAnswer::Refused("no-sign-in".into())));
        assert_eq!(
            rx.recv().unwrap(),
            SessionAnswer::Refused("no-sign-in".into())
        );
        // Answered once: a second answer for the same id finds nobody.
        assert!(!pending.resolve("a", SessionAnswer::Refused("refused".into())));
    }
}
