// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Tests of the channel's pure half. The first group replays the shared
//! vectors the E2E harness replays too; the rest cover what only the shell
//! does (the key's secrecy, the rate limit, the deadline).

use super::*;

const VECTORS: &str = include_str!("../computer-channel-vectors.json");

fn vectors() -> Value {
    serde_json::from_str(VECTORS).expect("the shared vectors are JSON")
}

fn vector_key(v: &Value) -> ChannelKey {
    ChannelKey::parse(v["key"].as_str().unwrap()).expect("the vectors' key has the wire shape")
}

fn list<'a>(v: &'a Value, name: &str) -> &'a Vec<Value> {
    let items = v[name]
        .as_array()
        .unwrap_or_else(|| panic!("{name} is a list"));
    // A table that went empty would make every test below pass vacuously.
    assert!(!items.is_empty(), "the vectors' {name} table is empty");
    items
}

fn decode_hex(hex: &str) -> Vec<u8> {
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect()
}

// --- The shared vectors ----------------------------------------------------

#[test]
fn every_classification_vector_gets_the_same_kind_and_reason() {
    let v = vectors();
    let key = vector_key(&v);
    for case in list(&v, "classify") {
        let line = case["line"].as_str().unwrap();
        let got = classify(line, &key);
        assert_eq!(got.kind(), case["kind"].as_str().unwrap(), "line: {line}");
        if let (EngineLine::Malformed(reason), Some(expected)) = (&got, case["reason"].as_str()) {
            assert_eq!(reason, expected, "line: {line}");
        }
    }
}

#[test]
fn every_argument_vector_gets_the_same_refusal() {
    let v = vectors();
    for case in list(&v, "args") {
        let request = Request {
            id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
            op: case["op"].as_str().unwrap().into(),
            args: case["args"].as_object().unwrap().clone(),
        };
        let offered: Vec<&str> = case["offered"]
            .as_array()
            .unwrap()
            .iter()
            .map(|op| op.as_str().unwrap())
            .collect();
        let got = check_request(&request, &offered);
        assert_eq!(
            got.as_ref().map(|r| r.code),
            case["code"].as_str(),
            "case: {case}"
        );
        assert_eq!(
            got.as_ref().map(|r| r.rule),
            case["rule"].as_str(),
            "case: {case}"
        );
    }
}

/// The clipboard cap, as repeats: the vectors name a unit and a count so the
/// file does not carry 100 KB literals. Counted in characters on both sides,
/// so a text of astral characters is held to the same 100,000.
#[test]
fn every_clipboard_text_vector_gets_the_same_refusal() {
    let v = vectors();
    for case in list(&v, "clipboardTexts") {
        let unit = case["repeat"].as_str().unwrap();
        let times = usize::try_from(case["times"].as_u64().unwrap()).unwrap();
        let mut args = Map::new();
        args.insert("text".into(), Value::String(unit.repeat(times)));
        let request = Request {
            id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
            op: "clipboard".into(),
            args,
        };
        let got = check_request(&request, &["clipboard"]);
        assert_eq!(
            got.as_ref().map(|r| r.code),
            case["code"].as_str(),
            "{times} x {unit:?}"
        );
        if got.is_some() {
            assert_eq!(got.map(|r| r.rule), Some("clipboard-args"));
        }
    }
}

#[test]
fn every_split_vector_gives_the_same_pieces_in_order() {
    let v = vectors();
    for case in list(&v, "split") {
        let max = case["max"].as_u64().unwrap() as usize;
        let chunks: Vec<Vec<u8>> = match case.get("chunksHex") {
            Some(hex) => hex
                .as_array()
                .unwrap()
                .iter()
                .map(|c| decode_hex(c.as_str().unwrap()))
                .collect(),
            None => case["chunks"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c.as_str().unwrap().as_bytes().to_vec())
                .collect(),
        };
        let mut splitter = LineSplitter::new(max);
        let mut pieces: Vec<Piece> = chunks.iter().flat_map(|c| splitter.push(c)).collect();
        pieces.extend(splitter.end());
        let expected: Vec<Piece> = case["pieces"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| match p.get("line") {
                Some(line) => Piece::Line(line.as_str().unwrap().into()),
                None => Piece::Oversize(p["oversize"].as_u64().unwrap() as usize),
            })
            .collect();
        assert_eq!(pieces, expected, "case: {case}");
    }
}

#[test]
fn every_reply_vector_is_byte_identical() {
    let v = vectors();
    let key = vector_key(&v);
    for case in list(&v, "replies") {
        let answer = match case["answer"]["kind"].as_str().unwrap() {
            "ok" => Answer::Done,
            _ => {
                let code = case["answer"]["code"].as_str().unwrap();
                let code = FAILURE_CODES.iter().find(|c| **c == code).unwrap();
                Answer::refuse(code, case["answer"]["message"].as_str().unwrap())
            }
        };
        let line = reply_line(&key, case["id"].as_str().unwrap(), &answer);
        assert_eq!(line, format!("{}\n", case["line"].as_str().unwrap()));
    }
}

#[test]
fn every_hello_vector_is_byte_identical() {
    let v = vectors();
    let key = vector_key(&v);
    for case in list(&v, "hello") {
        let ops: Vec<&str> = case["ops"]
            .as_array()
            .unwrap()
            .iter()
            .map(|op| op.as_str().unwrap())
            .collect();
        let line = hello_line(&key, case["os"].as_str().unwrap(), &ops);
        assert_eq!(line, format!("{}\n", case["line"].as_str().unwrap()));
    }
}

#[test]
fn every_key_vector_agrees() {
    let v = vectors();
    let key = vector_key(&v);
    for case in v["keys"]["shape"].as_array().unwrap() {
        let text = case["text"].as_str().unwrap();
        assert_eq!(is_key_shape(text), case["key"].as_bool().unwrap(), "{text}");
    }
    for case in v["keys"]["match"].as_array().unwrap() {
        assert_eq!(
            key.matches(&case["candidate"]),
            case["matches"].as_bool().unwrap()
        );
    }
}

#[test]
fn every_grants_vector_is_byte_identical() {
    let v = vectors();
    let key = vector_key(&v);
    for case in list(&v, "grants") {
        let folders: Vec<FolderBinding> = case["folders"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| FolderBinding {
                name: f["name"].as_str().unwrap().into(),
                path: f["path"].as_str().unwrap().into(),
            })
            .collect();
        let line = grants_line(&key, &folders);
        assert_eq!(line, format!("{}\n", case["line"].as_str().unwrap()));
    }
}

#[test]
fn every_open_url_vector_agrees() {
    let v = vectors();
    for case in list(&v, "openUrls") {
        let url = case["url"].as_str().unwrap();
        assert_eq!(is_open_url(url), case["ok"].as_bool().unwrap(), "{url:?}");
    }
}

#[test]
fn the_open_file_types_are_the_shared_list() {
    let v = vectors();
    let shared: Vec<&str> = list(&v, "openFileTypes")
        .iter()
        .map(|t| t.as_str().unwrap())
        .collect();
    assert_eq!(OPEN_FILE_TYPES.to_vec(), shared);
    for case in list(&v, "openFileNames") {
        let name = case["name"].as_str().unwrap();
        assert_eq!(
            is_open_file_type(name),
            case["ok"].as_bool().unwrap(),
            "{name}"
        );
    }
}

#[test]
fn every_folder_name_vector_agrees() {
    let v = vectors();
    for case in list(&v, "folderNames") {
        let name = case["name"].as_str().unwrap();
        assert_eq!(
            is_folder_name(name),
            case["ok"].as_bool().unwrap(),
            "{name}"
        );
    }
}

// --- The key ---------------------------------------------------------------

#[test]
fn a_generated_key_has_the_wire_shape_and_two_keys_differ() {
    let a = ChannelKey::generate().unwrap();
    let b = ChannelKey::generate().unwrap();
    assert!(is_key_shape(a.as_wire()));
    assert_ne!(a, b);
}

#[test]
fn a_key_never_prints_itself() {
    let key = ChannelKey::generate().unwrap();
    let shown = format!("{key:?} {:?}", Some(key.clone()));
    assert!(!shown.contains(key.as_wire()));
    assert!(shown.contains("redacted"));
}

#[test]
fn a_frame_keyed_with_the_previous_spawns_key_is_unkeyed() {
    let old = ChannelKey::generate().unwrap();
    let new = ChannelKey::generate().unwrap();
    let line = format!(
        r#"{{"v":1,"k":"{}","type":"request","id":"3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b","op":"notify","args":{{"title":"x"}}}}"#,
        old.as_wire()
    );
    assert_eq!(classify(&line, &new), EngineLine::Unkeyed);
    assert!(matches!(classify(&line, &old), EngineLine::Request(_)));
}

// --- Frames ----------------------------------------------------------------

#[test]
fn a_refusal_message_always_starts_with_its_code_once() {
    let a = Answer::refuse("computer_unavailable", "computer access is off");
    let b = Answer::refuse(
        "computer_unavailable",
        "computer_unavailable: already prefixed",
    );
    assert_eq!(
        a,
        Answer::Refused {
            code: "computer_unavailable",
            message: "computer_unavailable: computer access is off".into()
        }
    );
    let Answer::Refused { message, .. } = b else {
        panic!()
    };
    assert_eq!(message, "computer_unavailable: already prefixed");
}

#[test]
fn every_frame_the_shell_writes_is_one_line_within_the_limit() {
    let key = ChannelKey::generate().unwrap();
    let long = "x".repeat(4000);
    for line in [
        hello_line(&key, this_os(), &offered_ops(this_os())),
        reply_line(&key, "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b", &Answer::Done),
        reply_line(
            &key,
            "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b",
            &Answer::refuse("computer_permission_denied", &long),
        ),
    ] {
        assert!(line.ends_with('\n'));
        assert_eq!(line.matches('\n').count(), 1, "a frame is one line");
        assert!(line.len() - 1 <= MAX_LINE_BYTES);
    }
}

#[test]
fn a_message_with_a_newline_stays_on_one_line() {
    let key = ChannelKey::generate().unwrap();
    let line = reply_line(
        &key,
        "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b",
        &Answer::refuse("computer_unsupported", "two\nlines"),
    );
    assert_eq!(line.matches('\n').count(), 1);
}

#[test]
fn only_macos_offers_notify_open_and_clipboard() {
    assert_eq!(offered_ops("macos"), vec!["notify", "open", "clipboard"]);
    assert!(offered_ops("linux").is_empty());
    assert!(offered_ops("windows").is_empty());
}

#[test]
fn the_family_has_twelve_codes_each_once() {
    let mut codes = FAILURE_CODES.to_vec();
    codes.sort_unstable();
    codes.dedup();
    assert_eq!(codes.len(), 12);
}

#[test]
fn the_deadline_answers_before_the_engine_gives_up() {
    // The engine's reply wait is fixed at 10 s by ADR-115 D4.
    assert!(REQUEST_DEADLINE < Duration::from_secs(10));
}

// --- Malformed and oversized input -------------------------------------------

#[test]
fn a_megabyte_without_a_newline_is_never_held() {
    let mut splitter = LineSplitter::new(MAX_LINE_BYTES);
    let chunk = vec![b'x'; 8192];
    for _ in 0..128 {
        assert!(splitter.push(&chunk).is_empty());
        assert!(splitter.pending.len() <= MAX_LINE_BYTES);
    }
    assert_eq!(splitter.push(b"\n"), vec![Piece::Oversize(8192 * 128)]);
    assert_eq!(splitter.push(b"next\n"), vec![Piece::Line("next".into())]);
}

#[test]
fn a_line_exactly_at_the_limit_is_kept_one_byte_more_is_not() {
    let mut splitter = LineSplitter::new(MAX_LINE_BYTES);
    let exact = format!("{}\n", "a".repeat(MAX_LINE_BYTES));
    let over = format!("{}\n", "a".repeat(MAX_LINE_BYTES + 1));
    assert!(matches!(
        splitter.push(exact.as_bytes()).as_slice(),
        [Piece::Line(_)]
    ));
    assert_eq!(
        splitter.push(over.as_bytes()),
        vec![Piece::Oversize(MAX_LINE_BYTES + 1)]
    );
}

#[test]
fn invalid_utf8_becomes_text_never_a_panic() {
    let key = ChannelKey::generate().unwrap();
    let mut splitter = LineSplitter::new(MAX_LINE_BYTES);
    let pieces = splitter.push(b"{\"v\":1,\xff\xfe}\n");
    let [Piece::Line(line)] = pieces.as_slice() else {
        panic!("one line")
    };
    assert_eq!(classify(line, &key), EngineLine::Text);
}

#[test]
fn deeply_nested_json_is_text_not_a_stack_overflow() {
    let key = ChannelKey::generate().unwrap();
    let line = format!("{{\"a\":{}{}}}", "[".repeat(10_000), "]".repeat(10_000));
    assert_eq!(classify(&line, &key), EngineLine::Text);
}

// --- The rate limit --------------------------------------------------------

#[test]
fn ten_notifications_a_minute_then_a_refusal() {
    let mut limits = NotifyLimits::default();
    let start = Instant::now();
    for i in 0..NOTIFY_PER_WINDOW {
        assert!(
            limits.admit("/apps/crm", start + Duration::from_secs(i as u64)),
            "{i}"
        );
    }
    assert!(!limits.admit("/apps/crm", start + Duration::from_secs(30)));
}

#[test]
fn the_window_slides_rather_than_resetting() {
    let mut limits = NotifyLimits::default();
    let start = Instant::now();
    for i in 0..NOTIFY_PER_WINDOW {
        assert!(limits.admit("/apps/crm", start + Duration::from_secs(i as u64 * 5)));
    }
    // At 59 s the first one (at 0 s) is still inside the minute.
    assert!(!limits.admit("/apps/crm", start + Duration::from_secs(59)));
    // At 60 s it has left; exactly one slot is free, not ten.
    assert!(limits.admit("/apps/crm", start + Duration::from_secs(60)));
    assert!(!limits.admit("/apps/crm", start + Duration::from_secs(61)));
}

#[test]
fn a_refused_notification_does_not_use_a_slot() {
    let mut limits = NotifyLimits::default();
    let start = Instant::now();
    for _ in 0..NOTIFY_PER_WINDOW {
        assert!(limits.admit("/apps/crm", start));
    }
    for s in 1..60 {
        assert!(!limits.admit("/apps/crm", start + Duration::from_secs(s)));
    }
    // Had the refusals counted, the window would still be full here.
    assert!(limits.admit("/apps/crm", start + NOTIFY_WINDOW));
}

#[test]
fn each_app_has_its_own_allowance() {
    let mut limits = NotifyLimits::default();
    let now = Instant::now();
    for _ in 0..NOTIFY_PER_WINDOW {
        assert!(limits.admit("/apps/crm", now));
    }
    assert!(!limits.admit("/apps/crm", now));
    assert!(limits.admit("/apps/invoices", now));
}

#[test]
fn open_has_an_allowance_of_its_own() {
    let mut limits = NotifyLimits::default();
    let now = Instant::now();
    for _ in 0..NOTIFY_PER_WINDOW {
        assert!(limits.admit("/apps/crm", now));
    }
    for _ in 0..OPEN_PER_WINDOW {
        assert!(limits.admit_open("/apps/crm", now));
    }
    assert!(!limits.admit_open("/apps/crm", now));
    assert!(limits.admit_open("/apps/invoices", now));
    assert!(limits.admit_open("/apps/crm", now + NOTIFY_WINDOW));
}

#[test]
fn clipboard_has_an_allowance_of_its_own() {
    let mut limits = NotifyLimits::default();
    let now = Instant::now();
    for _ in 0..OPEN_PER_WINDOW {
        assert!(limits.admit_open("/apps/crm", now));
    }
    for _ in 0..CLIPBOARD_PER_WINDOW {
        assert!(limits.admit_clipboard("/apps/crm", now));
    }
    assert!(!limits.admit_clipboard("/apps/crm", now));
    assert!(limits.admit_clipboard("/apps/invoices", now));
    assert!(limits.admit_clipboard("/apps/crm", now + NOTIFY_WINDOW));
}

#[test]
fn clipboard_text_is_kept_exactly_as_sent() {
    let mut args = Map::new();
    args.insert("text".into(), Value::String("  FR76 3000\n".into()));
    let request = Request {
        id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
        op: "clipboard".into(),
        args,
    };
    assert_eq!(check_request(&request, &["clipboard"]), None);
    assert_eq!(clipboard_text(&request), "  FR76 3000\n");
}

/// The channel's line limit binds before the clipboard cap: a text of
/// 100,000 characters cannot travel in one request line, whatever its
/// characters. The engine refuses it `text_too_large` before sending (ADR-115,
/// W5, the desktop half); this pins the arithmetic that decision rests on.
#[test]
fn a_clipboard_text_at_the_cap_does_not_fit_in_one_line() {
    let key = ChannelKey::from_bytes(&[7; 32]);
    let line = format!(
        r#"{{"v":1,"k":"{}","type":"request","id":"3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b","op":"clipboard","args":{{"text":"{}"}}}}"#,
        key.as_wire(),
        "x".repeat(CLIPBOARD_TEXT_MAX)
    );
    assert!(line.len() > MAX_LINE_BYTES);
    // The longest ASCII text that does fit, with this envelope.
    let envelope = line.len() - CLIPBOARD_TEXT_MAX;
    assert!(MAX_LINE_BYTES - envelope > 65_000);
}

#[test]
fn every_grants_frame_is_one_line_within_the_limit() {
    let key = ChannelKey::generate().unwrap();
    let folders: Vec<FolderBinding> = (0..100)
        .map(|i| FolderBinding {
            name: format!("folder-{i}"),
            path: format!("/Users/ada/Documents/Line\nbreak {i}"),
        })
        .collect();
    let line = grants_line(&key, &folders);
    assert_eq!(line.matches('\n').count(), 1);
    assert!(line.len() - 1 <= MAX_LINE_BYTES);
}

#[test]
fn notify_text_reads_title_and_optional_body() {
    let mut args = Map::new();
    args.insert("title".into(), Value::String("Paid".into()));
    let request = Request {
        id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
        op: "notify".into(),
        args,
    };
    assert_eq!(notify_text(&request), ("Paid".into(), None));
}

// --- What `open` hands to the system (ADR-115 D6, the W6 audit) ------------

#[test]
fn a_web_address_is_handed_over_as_the_parser_wrote_it_back() {
    // An international host travels in its ASCII form.
    assert_eq!(
        open_url_target("https://b\u{fc}cher.example/").as_deref(),
        Some("https://xn--bcher-kva.example/")
    );
    // A direction control in the path reaches the browser as an escape.
    assert_eq!(
        open_url_target("https://example.com/\u{202e}gnp.pdf").as_deref(),
        Some("https://example.com/%E2%80%AEgnp.pdf")
    );
    // An address already in its written-back form is unchanged.
    assert_eq!(
        open_url_target("https://example.com/invoices?id=12").as_deref(),
        Some("https://example.com/invoices?id=12")
    );
    // A mailto address is ASCII by its grammar and travels as written.
    assert_eq!(
        open_url_target("mailto:ada@example.com?Subject=Hi").as_deref(),
        Some("mailto:ada@example.com?Subject=Hi")
    );
}

#[test]
fn a_backslash_anywhere_refuses_an_address() {
    for url in [
        "http://good.example\\@evil.example/",
        "https://example.com/a\\b",
        "mailto:ada@example.com\\",
    ] {
        assert_eq!(open_url_target(url), None, "{url:?}");
    }
}

#[test]
fn a_mailto_address_sets_only_the_five_fields() {
    assert!(is_open_url("mailto:ada@example.com?to=b@example.com&cc=c@example.com&bcc=d@example.com&subject=s&body=b"));
    assert!(is_open_url("mailto:ada@example.com?SUBJECT=s"));
    assert!(is_open_url("mailto:ada@example.com?subject"));
    for url in [
        "mailto:ada@example.com?attach=/etc/passwd",
        "mailto:ada@example.com?subject=a&attachment=x",
        "mailto:ada@example.com?",
        "mailto:ada@example.com?subject=a&",
        "mailto:ada@example.com?%73ubject=x",
    ] {
        assert!(!is_open_url(url), "{url:?}");
    }
}

fn args(value: Value) -> Map<String, Value> {
    value.as_object().unwrap().clone()
}

#[test]
fn open_args_name_exactly_what_was_checked() {
    assert_eq!(
        open_args(&args(
            serde_json::json!({ "url": "https://b\u{fc}cher.example/" })
        )),
        Ok(OpenArgs::Url("https://xn--bcher-kva.example/".into()))
    );
    assert_eq!(
        open_args(&args(
            serde_json::json!({ "folder": "invoices", "path": "2026/a.pdf" })
        )),
        Ok(OpenArgs::File {
            folder: "invoices".into(),
            path: "2026/a.pdf".into()
        })
    );
    // A `url` that is not text never lets the file beside it through: the
    // shell used to check the file and then open the empty address.
    for url in [serde_json::json!(5), Value::Null, serde_json::json!(["x"])] {
        let got = open_args(&args(
            serde_json::json!({ "url": url, "folder": "invoices", "path": "a.pdf" }),
        ));
        assert_eq!(got.map_err(|r| r.rule), Err("open-args"), "{url}");
    }
}

// --- What reaches a log or a system surface ----------------------------------

#[test]
fn the_key_is_redacted_from_a_line_kept_as_log_text() {
    let key = ChannelKey::from_bytes(&[9; 32]);
    let line = format!(r#"{{"k":"{}","type":"request"}}"#, key.as_wire());
    // Keyed, but no `v`: not a frame, so log text.
    assert_eq!(classify(&line, &key).kind(), "text");
    let kept = key.redact(&line);
    assert!(!kept.contains(key.as_wire()), "{kept}");
    assert_eq!(kept, r#"{"k":"<key>","type":"request"}"#);
    assert_eq!(key.redact("no key here"), "no key here");
}

#[test]
fn notification_text_loses_direction_and_control_characters() {
    let mut args = Map::new();
    args.insert(
        "title".into(),
        Value::String("Invoice\u{202e}fdp.exe\u{7}\nPaid".into()),
    );
    args.insert(
        "body".into(),
        Value::String("line one\r\nline\ttwo\u{2066}\u{200f}".into()),
    );
    let request = Request {
        id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
        op: "notify".into(),
        args,
    };
    let (title, body) = notify_text(&request);
    assert_eq!(title, "Invoicefdp.exe  Paid");
    assert_eq!(body.as_deref(), Some("line one\nline two"));
    assert!(title
        .chars()
        .all(|c| !c.is_control() && !is_bidi_control(c)));
}

// --- The grants frame fits in one line (the W6 audit) -----------------------

#[test]
fn a_grants_set_too_long_for_one_line_is_known_before_it_is_sent() {
    let binding = |i: usize| FolderBinding {
        name: format!("folder-{i}"),
        path: format!("/Volumes/Archive/{}/{i}", "deep-folder-name".repeat(60)),
    };
    let few: Vec<FolderBinding> = (0..3).map(binding).collect();
    assert!(grants_fit(&few));
    let many: Vec<FolderBinding> = (0..80).map(binding).collect();
    assert!(!grants_fit(&many));
    let key = ChannelKey::generate().unwrap();
    assert!(grants_line(&key, &many).len() - 1 > MAX_LINE_BYTES);
    // The boundary is the line's, newline excluded, whatever the key.
    let mut n = 0;
    while grants_fit(&(0..n + 1).map(binding).collect::<Vec<_>>()) {
        n += 1;
    }
    let at: Vec<FolderBinding> = (0..n).map(binding).collect();
    assert!(grants_line(&key, &at).len() - 1 <= MAX_LINE_BYTES);
}
