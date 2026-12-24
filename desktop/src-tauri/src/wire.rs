// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The checks the frozen wire contracts of `src/domain/models/api/config/`
//! are written in, as Rust: the shapes `builder_channel.rs` and
//! `desktop_session.rs` read a frame against.
//!
//! # Why a port, and how it stays equal
//!
//! The contracts are Effect Schemas in TypeScript; the native side cannot run
//! them, and it must refuse what they refuse before it acts on a frame or
//! relays one to a panel. Each check here mirrors one Schema construct, with
//! the semantics that construct has in the engine:
//!
//! * a struct ignores fields it does not declare (Effect's default), and a
//!   field marked optional may be absent but never `null`;
//! * a string length is counted in UTF-16 code units, as JavaScript counts it;
//! * `Schema.Int` is a safe integer, so `3.0` is one and `3.5` is not;
//! * a pattern is matched whole, with no regex engine: every pattern of these
//!   contracts is ASCII and small enough to say in code.
//!
//! The shared vectors beside each contract are the proof: both sides classify
//! every vector the same way, or one side's test fails.

use serde_json::{Map, Value};

/// A frame that does not decode: which field, and why.
pub type Problem = String;

/// The result of one check.
pub type Checked = Result<(), Problem>;

/// The object of a frame, or why it is not one.
pub fn object(value: &Value) -> Result<&Map<String, Value>, Problem> {
    value
        .as_object()
        .ok_or_else(|| "the frame is not an object".to_string())
}

/// JavaScript's string length: UTF-16 code units.
pub fn js_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// JavaScript's `\s`: Unicode white space plus the byte-order mark.
fn is_js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// A required field.
pub fn field<'a>(map: &'a Map<String, Value>, name: &str) -> Result<&'a Value, Problem> {
    map.get(name).ok_or_else(|| format!("{name} is missing"))
}

/// A required string field.
pub fn string<'a>(map: &'a Map<String, Value>, name: &str) -> Result<&'a str, Problem> {
    field(map, name)?
        .as_str()
        .ok_or_else(|| format!("{name} is not text"))
}

/// A field that is absent, or present and checked. `null` is not absent.
pub fn optional(
    map: &Map<String, Value>,
    name: &str,
    check: impl Fn(&Value) -> Checked,
) -> Checked {
    match map.get(name) {
        None => Ok(()),
        Some(value) => check(value).map_err(|p| format!("{name}: {p}")),
    }
}

/// `Schema.Literal(1)` for the version: the JSON number one, `1.0` included.
pub fn version_one(map: &Map<String, Value>) -> Checked {
    if field(map, "v")?.as_f64() == Some(1.0) {
        Ok(())
    } else {
        Err("v is not 1".into())
    }
}

/// `Schema.Literal(text)` on a field.
pub fn literal(map: &Map<String, Value>, name: &str, expected: &str) -> Checked {
    (string(map, name)? == expected)
        .then_some(())
        .ok_or_else(|| format!("{name} is not {expected}"))
}

/// `Schema.Literals([...])` on a value.
pub fn one_of(value: &Value, allowed: &[&str]) -> Checked {
    match value.as_str() {
        Some(text) if allowed.contains(&text) => Ok(()),
        // The value itself is never echoed: a reason may reach a log.
        Some(_) => Err("a value outside the list".into()),
        None => Err("not text".into()),
    }
}

/// `Schema.Boolean`.
pub fn boolean(value: &Value) -> Checked {
    value
        .is_boolean()
        .then_some(())
        .ok_or_else(|| "not true or false".into())
}

/// A string with JavaScript length bounds, inclusive.
pub fn text_between(value: &Value, min: usize, max: usize) -> Checked {
    let text = value.as_str().ok_or("not text")?;
    let len = js_len(text);
    if len < min {
        return Err(format!("shorter than {min}"));
    }
    if len > max {
        return Err(format!("longer than {max}"));
    }
    Ok(())
}

/// A string matching `pattern` whole.
pub fn text_matching(value: &Value, pattern: fn(&str) -> bool, what: &str) -> Checked {
    match value.as_str() {
        Some(text) if pattern(text) => Ok(()),
        Some(_) => Err(format!("not {what}")),
        None => Err("not text".into()),
    }
}

/// `Schema.Int` at zero or more: a safe integer, so `3.0` counts.
pub fn count(value: &Value) -> Checked {
    const MAX_SAFE: f64 = 9_007_199_254_740_991.0;
    match value.as_f64() {
        Some(n) if n.fract() == 0.0 && n.abs() <= MAX_SAFE && n >= 0.0 => Ok(()),
        _ => Err("not a count".into()),
    }
}

/// An array whose length is within bounds, each item checked.
pub fn array_of(
    value: &Value,
    min: usize,
    max: usize,
    item: impl Fn(&Value) -> Checked,
) -> Checked {
    let items = value.as_array().ok_or("not a list")?;
    if items.len() < min {
        return Err(format!("fewer than {min} items"));
    }
    if items.len() > max {
        return Err(format!("more than {max} items"));
    }
    items
        .iter()
        .enumerate()
        .try_for_each(|(i, v)| item(v).map_err(|p| format!("[{i}] {p}")))
}

/// `Schema.NullOr`.
pub fn null_or(value: &Value, check: impl Fn(&Value) -> Checked) -> Checked {
    if value.is_null() {
        Ok(())
    } else {
        check(value)
    }
}

/// Run a check on a named field, prefixing its problem with the name.
pub fn at(map: &Map<String, Value>, name: &str, check: impl Fn(&Value) -> Checked) -> Checked {
    check(field(map, name)?).map_err(|p| format!("{name}: {p}"))
}

// ---------------------------------------------------------------------------
// The patterns of the contracts, each matched whole
// ---------------------------------------------------------------------------

fn lower_hex(text: &str) -> bool {
    text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn digits(text: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit())
}

/// `/^[0-9a-f]{64}$/`: the channel key, a plan hash, a consent token.
pub fn is_hex64(text: &str) -> bool {
    text.len() == 64 && lower_hex(text)
}

/// `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/`.
pub fn is_lower_uuid(text: &str) -> bool {
    let groups: Vec<&str> = text.split('-').collect();
    groups.len() == 5
        && groups
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(group, len)| group.len() == len && lower_hex(group))
}

/// The host-and-port tail of a loopback literal: `127.0.0.1:<1-5 digits>` or
/// `[::1]:<1-5 digits>`, followed by nothing, or by what `rest` admits.
fn loopback_then(text: &str, rest: impl Fn(&str) -> bool) -> bool {
    let after = text
        .strip_prefix("127.0.0.1:")
        .or_else(|| text.strip_prefix("[::1]:"));
    let Some(after) = after else { return false };
    let port_len = after.bytes().take_while(u8::is_ascii_digit).count();
    (1..=5).contains(&port_len) && rest(&after[port_len..])
}

/// `/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[0-9]{1,5}$/`.
pub fn is_loopback_url(text: &str) -> bool {
    text.strip_prefix("http://")
        .is_some_and(|tail| loopback_then(tail, str::is_empty))
}

/// An `http` host on this computer as the contract spells it:
/// `127.0.0.1`, `[::1]`, `(?:[a-z0-9-]+\.)*localhost\.?`, `0.0.0.0` or `[::]`.
fn on_this_computer_host(host: &str) -> bool {
    if matches!(host, "127.0.0.1" | "[::1]" | "0.0.0.0" | "[::]") {
        return true;
    }
    let name = host.strip_suffix('.').unwrap_or(host);
    let Some(labels) = name.strip_suffix("localhost") else {
        return false;
    };
    // Before `localhost`: nothing, or labels each ended by a dot.
    labels.is_empty()
        || labels.strip_suffix('.').is_some_and(|labels| {
            labels.split('.').all(|label| {
                !label.is_empty()
                    && label
                        .bytes()
                        .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
            })
        })
}

/// The `https` tail's two lookaheads, `(?![^/?#\s]*\.\.)` and
/// `(?!(?:[^/?#\s@]*@)?\.)`: no `..` before the first `/`, `?`, `#` or
/// space, and no `.` first, nor first after a leading `user@`. A host with
/// an empty label is no address (R8 T2).
fn https_host_has_no_empty_label(tail: &str) -> bool {
    let ends = |c: char| matches!(c, '/' | '?' | '#') || is_js_space(c);
    let authority = tail.split(ends).next().unwrap_or("");
    if authority.contains("..") || tail.starts_with('.') {
        return false;
    }
    // The optional `user@`: the first of `/?#`, a space or `@` is an `@`.
    match tail.find(|c: char| ends(c) || c == '@') {
        Some(at) if tail[at..].starts_with('@') => !tail[at + 1..].starts_with('.'),
        _ => true,
    }
}

/// `/^(?:https:\/\/(?![^/?#\s]*\.\.)(?!(?:[^/?#\s@]*@)?\.)[^\s]+|http:\/\/(?:127\.0\.0\.1|\[::1\]|(?:[a-z0-9-]+\.)*localhost\.?|0\.0\.0\.0|\[::\]):[0-9]{1,5}(?:\/[^\s]*)?)$/`:
/// `https` anywhere a host has no empty label, `http` only on this computer
/// (a local model's address stays a loopback literal, [`is_loopback_url`]).
pub fn is_remote_url(text: &str) -> bool {
    if let Some(tail) = text.strip_prefix("https://") {
        return !tail.is_empty()
            && !tail.chars().any(is_js_space)
            && https_host_has_no_empty_label(tail);
    }
    let Some(tail) = text.strip_prefix("http://") else {
        return false;
    };
    // The host ends at the last `:` before the first `/` (an IPv6 host is
    // bracketed, so its own colons come before its `]`).
    let authority = tail.split('/').next().unwrap_or(tail);
    let Some((host, port)) = authority.rsplit_once(':') else {
        return false;
    };
    let rest = &tail[authority.len()..];
    on_this_computer_host(host)
        && digits(port, 1, 5)
        && (rest.is_empty() || !rest.chars().any(is_js_space))
}

/// `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/`.
pub fn is_utc_instant(text: &str) -> bool {
    let Some(body) = text.strip_suffix('Z') else {
        return false;
    };
    let (main, fraction) = match body.split_once('.') {
        Some((main, fraction)) => (main, Some(fraction)),
        None => (body, None),
    };
    let Some((date, time)) = main.split_once('T') else {
        return false;
    };
    let date: Vec<&str> = date.split('-').collect();
    let time: Vec<&str> = time.split(':').collect();
    date.len() == 3
        && digits(date[0], 4, 4)
        && digits(date[1], 2, 2)
        && digits(date[2], 2, 2)
        && time.len() == 3
        && time.iter().all(|part| digits(part, 2, 2))
        && fraction.is_none_or(|f| digits(f, 1, 3))
}

/// `/^\/[^\s]*$/`: a path on the app's own origin.
pub fn is_page_path(text: &str) -> bool {
    text.starts_with('/') && !text.chars().any(is_js_space)
}

/// `/^[A-Za-z0-9+/]+={0,2}$/`.
pub fn is_base64(text: &str) -> bool {
    let body = text.trim_end_matches('=');
    let padding = text.len() - body.len();
    padding <= 2
        && !body.is_empty()
        && body
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

/// The contract's `isAbsolutePath`: POSIX, a UNC share, or a drive letter.
pub fn is_absolute_path(text: &str) -> bool {
    let bytes = text.as_bytes();
    text.starts_with('/')
        || text.starts_with("\\\\")
        || (bytes.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && matches!(bytes[2], b'\\' | b'/'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn lengths_are_counted_as_javascript_counts_them() {
        // One astral character is two UTF-16 units: a 4000-emoji text is 8000
        // long to the engine, and must be to this side too.
        assert_eq!(js_len("a"), 1);
        assert_eq!(js_len("é"), 1);
        assert_eq!(js_len("🌙"), 2);
        assert!(text_between(&json!("🌙"), 1, 1).is_err());
    }

    #[test]
    fn a_count_is_a_safe_integer_at_zero_or_more() {
        assert!(count(&json!(0)).is_ok());
        assert!(count(&json!(3.0)).is_ok());
        assert!(count(&json!(3.5)).is_err());
        assert!(count(&json!(-1)).is_err());
        assert!(count(&json!("3")).is_err());
        assert!(count(&json!(9_007_199_254_740_992.0)).is_err());
    }

    #[test]
    fn loopback_urls_are_the_two_literals_and_nothing_else() {
        assert!(is_loopback_url("http://127.0.0.1:11434"));
        assert!(is_loopback_url("http://[::1]:11434"));
        assert!(!is_loopback_url("http://localhost:11434"));
        assert!(!is_loopback_url("http://127.0.0.1:114345"));
        assert!(!is_loopback_url("http://127.0.0.1:"));
        assert!(!is_loopback_url("http://127.0.0.1:11434/"));
        assert!(!is_loopback_url("https://127.0.0.1:11434"));
        assert!(!is_loopback_url("http://127.0.0.10:11434"));
    }

    #[test]
    fn remote_urls_are_https_or_a_loopback_with_a_path() {
        assert!(is_remote_url("https://api.example.com/v1"));
        assert!(is_remote_url("http://127.0.0.1:8080/v1"));
        assert!(is_remote_url("http://127.0.0.1:8080"));
        assert!(!is_remote_url("http://api.example.com/v1"));
        assert!(!is_remote_url("https://"));
        assert!(!is_remote_url("https://a b"));
        assert!(!is_remote_url("http://127.0.0.1:8080v1"));
    }

    #[test]
    fn an_http_name_on_this_computer_is_a_remote_url_as_the_contract_says() {
        for url in [
            "http://localhost:1234/v1",
            "http://api.localhost:1234/v1",
            "http://a.b-2.localhost:1234",
            "http://localhost.:1234/v1",
            "http://0.0.0.0:1234/v1",
            "http://[::]:1234/v1",
            "http://[::1]:1234/v1",
        ] {
            assert!(is_remote_url(url), "{url}");
        }
        for url in [
            "http://localhost.example.com:1234/v1",
            "http://localhost/v1",
            "http://localhost:/v1",
            "http://localhost:123456/v1",
            "http://127.0.0.2:1234/v1",
            "http://LOCALHOST:1234/v1",
            "http://.localhost:1234/v1",
            "http://a..localhost:1234/v1",
            "http://evillocalhost:1234/v1",
            "http://localhost..:1234/v1",
            "http://localhost:1234/a b",
            "http://user@localhost:1234/v1",
        ] {
            assert!(!is_remote_url(url), "{url}");
        }
        // A local model's address stays a loopback literal.
        assert!(!is_loopback_url("http://localhost:11434"));
    }

    #[test]
    fn an_https_host_with_an_empty_label_is_no_remote_url() {
        for url in [
            "https://localhost.:8443/v1",
            "https://api.example.com/v1",
            "https://user@api.example.com/v1",
            "https://api.example.com/a..b",
            "https://api.example.com/v1?q=..",
            "https://api.example.com#..",
            "https://a/.x",
        ] {
            assert!(is_remote_url(url), "{url}");
        }
        for url in [
            "https://localhost..:8443/v1",
            "https://a..localhost:8443/v1",
            "https://.localhost:8443/v1",
            "https://..:8443/v1",
            "https://user@.example.com/v1",
            "https://us..er@example.com/v1",
            "https://.",
        ] {
            assert!(!is_remote_url(url), "{url}");
        }
    }

    #[test]
    fn instants_are_utc_with_up_to_milliseconds() {
        assert!(is_utc_instant("2026-12-19T21:00:00Z"));
        assert!(is_utc_instant("2026-12-19T21:00:00.123Z"));
        assert!(!is_utc_instant("2026-12-19T21:00:00.1234Z"));
        assert!(!is_utc_instant("2026-12-19T21:00:00+01:00"));
        assert!(!is_utc_instant("2026-12-19 21:00:00Z"));
    }

    #[test]
    fn the_small_patterns() {
        assert!(is_lower_uuid("3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b"));
        assert!(!is_lower_uuid("3F1C2B4A-5D6E-4F70-8A9B-0C1D2E3F4A5B"));
        assert!(is_base64("YWJj"));
        assert!(is_base64("YWI="));
        assert!(!is_base64("YQ==="));
        assert!(!is_base64("===="));
        assert!(is_page_path("/invoices?x=1"));
        assert!(!is_page_path("https://x"));
        assert!(!is_page_path("/a b"));
        assert!(is_absolute_path("/Users/x"));
        assert!(is_absolute_path("C:\\Users"));
        assert!(is_absolute_path("\\\\server\\share"));
        assert!(!is_absolute_path("apps/k3d9"));
    }
}
