// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

use super::*;
use serde_json::json;

fn listing() -> Value {
    json!([
        { "name": "send-invoices", "enabled": true,
          "trigger": { "type": "manual", "label": "Send this month's invoices" },
          "triggers": [{ "type": "manual", "label": "Send this month's invoices" }] },
        { "name": "nightly", "enabled": true,
          "trigger": { "type": "schedule" }, "triggers": [{ "type": "schedule" }] },
        { "name": "off-one", "enabled": false,
          "trigger": { "type": "manual" }, "triggers": [{ "type": "manual" }] },
        { "name": "both", "enabled": true,
          "trigger": { "type": "schedule" },
          "triggers": [{ "type": "schedule" }, { "type": "manual" }] },
        { "name": "ask-first", "enabled": true,
          "triggers": [{ "type": "manual", "label": "Quote",
                         "inputSchema": { "type": "object", "required": ["client"] } }] },
        { "name": "optional-input", "enabled": true,
          "triggers": [{ "type": "manual",
                         "inputSchema": { "type": "object", "required": [] } }] },
        { "enabled": true, "triggers": [{ "type": "manual" }] },
        "not an automation"
    ])
}

#[test]
fn only_enabled_manual_automations_are_startable_in_listing_order() {
    let names: Vec<String> = startable_actions(&listing())
        .into_iter()
        .map(|a| a.name)
        .collect();
    assert_eq!(
        names,
        ["send-invoices", "both", "ask-first", "optional-input"]
    );
}

#[test]
fn a_label_falls_back_to_the_name_and_required_input_is_flagged() {
    let actions = startable_actions(&listing());
    let find = |n: &str| actions.iter().find(|a| a.name == n).unwrap().clone();
    assert_eq!(find("send-invoices").label, "Send this month's invoices");
    assert_eq!(find("both").label, "both");
    assert!(find("ask-first").needs_input);
    assert!(!find("optional-input").needs_input);
    assert!(!find("send-invoices").needs_input);
}

#[test]
fn a_listing_that_is_not_an_array_starts_nothing() {
    assert!(startable_actions(&json!({ "error": "x" })).is_empty());
    assert!(startable_actions(&Value::Null).is_empty());
}

#[test]
fn a_label_is_one_clean_line_of_bounded_length() {
    assert_eq!(
        clean_label("  Send\n\tthe   invoices "),
        "Send the invoices"
    );
    assert_eq!(clean_label("a\u{202E}b\u{2066}c"), "abc");
    let long = "x".repeat(200);
    let cut = clean_label(&long);
    assert_eq!(cut.chars().count(), LABEL_MAX_CHARS);
    assert!(cut.ends_with('…'));
}

#[test]
fn the_tray_takes_startable_names_in_order_once_each() {
    let available = startable_actions(&listing());
    let chosen = choose_tray(
        &available,
        &[
            "ask-first".into(),
            "send-invoices".into(),
            "ask-first".into(),
        ],
    )
    .unwrap();
    assert_eq!(
        chosen,
        vec![
            TrayItem {
                name: "ask-first".into(),
                label: "Quote".into()
            },
            TrayItem {
                name: "send-invoices".into(),
                label: "Send this month's invoices".into()
            },
        ]
    );
}

#[test]
fn the_tray_refuses_a_name_that_cannot_be_started_by_hand() {
    let available = startable_actions(&listing());
    assert_eq!(
        choose_tray(&available, &["nightly".into()]),
        Err(ChoiceRefusal::NotStartable("nightly".into()))
    );
}

#[test]
fn the_tray_refuses_more_than_its_ceiling() {
    let available: Vec<StartableAction> = (0..TRAY_MAX + 1)
        .map(|i| StartableAction {
            name: format!("a{i}"),
            label: format!("A{i}"),
            needs_input: false,
        })
        .collect();
    let names: Vec<String> = available.iter().map(|a| a.name.clone()).collect();
    assert_eq!(choose_tray(&available, &names), Err(ChoiceRefusal::TooMany));
    assert!(choose_tray(&available, &names[..TRAY_MAX]).is_ok());
}

#[test]
fn the_store_keeps_apps_apart_and_keeps_unknown_fields() {
    let raw = json!({
        "/a": { "tray": [{ "name": "x", "label": "X" }], "future": 1 },
        "/b": { "shortcut": { "accelerator": "CommandOrControl+Shift+I", "automation": "y" } }
    });
    let mut store: QuickStore = serde_json::from_value(raw).unwrap();
    assert_eq!(store.app("/a").tray.len(), 1);
    assert_eq!(store.app("/a").shortcut, None);
    assert_eq!(store.app("/b").shortcut.unwrap().automation, "y");
    assert_eq!(store.app("/c"), AppQuickActions::default());
    store.set_tray("/a", vec![]);
    let written = serde_json::to_value(&store).unwrap();
    assert_eq!(written["/a"], json!({ "future": 1 }));
    store.set_shortcut("/b", None);
    assert_eq!(serde_json::to_value(&store).unwrap()["/b"], json!({}));
}

#[test]
fn a_finished_run_reads_as_done_failed_or_not_run() {
    let ok = r#"{"success":true,"id":"r1","status":"completed"}"#;
    assert_eq!(
        read_trigger_answer(200, ok),
        RunOutcome::Done { with_errors: false }
    );
    let partial = r#"{"success":true,"id":"r1","status":"completed-with-errors"}"#;
    assert_eq!(
        read_trigger_answer(200, partial),
        RunOutcome::Done { with_errors: true }
    );
    let failed = r#"{"success":true,"id":"r1","status":"failed","error":"step 2: no such record"}"#;
    assert_eq!(
        read_trigger_answer(200, failed),
        RunOutcome::Failed {
            reason: Some("step 2: no such record".into())
        }
    );
    let skipped = r#"{"success":true,"id":"r1","status":"skipped"}"#;
    assert_eq!(read_trigger_answer(200, skipped), RunOutcome::NotRun);
    let waiting = r#"{"success":true,"id":"r1","status":"waiting-approval"}"#;
    assert_eq!(read_trigger_answer(200, waiting), RunOutcome::Waiting);
}

#[test]
fn an_accepted_run_reads_as_still_running() {
    let accepted = r#"{"runId":"abc","status":"queued"}"#;
    assert_eq!(
        read_trigger_answer(202, accepted),
        RunOutcome::Running {
            run_id: "abc".into()
        }
    );
    assert_eq!(
        read_trigger_answer(200, r#"{"id":"abc","status":"running"}"#),
        RunOutcome::Running {
            run_id: "abc".into()
        }
    );
}

#[test]
fn a_refusal_reads_as_signed_out_or_not_found_never_as_done() {
    assert_eq!(read_trigger_answer(401, "{}"), RunOutcome::SignedOut);
    assert_eq!(
        read_trigger_answer(404, r#"{"success":false}"#),
        RunOutcome::NotFound
    );
    assert!(matches!(
        read_trigger_answer(500, "boom"),
        RunOutcome::Unexpected(_)
    ));
    assert!(matches!(
        read_trigger_answer(200, "{}"),
        RunOutcome::Unexpected(_)
    ));
    assert!(matches!(
        read_trigger_answer(200, r#"{"id":"r","status":"new-status"}"#),
        RunOutcome::Unexpected(_)
    ));
}

#[test]
fn only_a_loopback_http_origin_is_spoken_to() {
    let v4 = parse_origin("http://127.0.0.1:4567").unwrap();
    assert_eq!(v4.port, 4567);
    assert_eq!(v4.host, "127.0.0.1:4567");
    let v6 = parse_origin("http://[::1]:4567").unwrap();
    assert_eq!(v6.host, "[::1]:4567");
    assert!(parse_origin("https://127.0.0.1:4567").is_none());
    assert!(parse_origin("http://192.168.1.2:4567").is_none());
    assert!(parse_origin("http://localhost:4567").is_none());
    assert!(parse_origin("http://127.0.0.1").is_none());
}

#[test]
fn a_name_travels_as_one_encoded_path_segment() {
    assert_eq!(
        trigger_path("send-invoices"),
        "/api/automations/send-invoices/trigger"
    );
    assert_eq!(trigger_path("a/b c"), "/api/automations/a%2Fb%20c/trigger");
    assert_eq!(trigger_path("é"), "/api/automations/%C3%A9/trigger");
}

#[test]
fn the_cookie_header_leaves_out_what_could_break_it() {
    let pairs = vec![
        ("session".to_string(), "abc".to_string()),
        ("bad;name".to_string(), "x".to_string()),
        ("evil".to_string(), "x\r\nHost: other".to_string()),
        (String::new(), "x".to_string()),
        ("csrf".to_string(), "def".to_string()),
    ];
    assert_eq!(
        cookie_header(&pairs).as_deref(),
        Some("session=abc; csrf=def")
    );
    assert_eq!(cookie_header(&[]), None);
}

#[test]
fn a_request_carries_the_apps_own_origin_and_its_session() {
    let origin = parse_origin("http://127.0.0.1:4567").unwrap();
    let post = http_request(
        "POST",
        &origin,
        "/api/automations/x/trigger",
        Some("s=1"),
        Some("{}"),
    );
    assert!(post.starts_with("POST /api/automations/x/trigger HTTP/1.1\r\n"));
    assert!(post.contains("\r\nHost: 127.0.0.1:4567\r\n"));
    assert!(post.contains("\r\nOrigin: http://127.0.0.1:4567\r\n"));
    assert!(post.contains("\r\nCookie: s=1\r\n"));
    assert!(post.ends_with("Content-Length: 2\r\n\r\n{}"));
    let get = http_request("GET", &origin, "/api/automations", None, None);
    assert!(!get.contains("Cookie:"));
    assert!(get.ends_with("\r\n\r\n"));
}

#[test]
fn an_answer_is_read_plain_or_chunked() {
    let plain = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"a\":1}";
    assert_eq!(parse_http_response(plain), Some((200, "{\"a\":1}".into())));
    let chunked =
        b"HTTP/1.1 202 Accepted\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n";
    assert_eq!(
        parse_http_response(chunked),
        Some((202, "{\"a\":1}".into()))
    );
    assert_eq!(parse_http_response(b"garbage"), None);
    assert_eq!(parse_http_response(b"SMTP 200 x\r\n\r\n"), None);
}

// --- What the settings window needs while the app is stopped (W5 follow-up) --

#[test]
fn a_shortcut_keeps_its_label_and_a_stored_one_without_it_still_reads() {
    let old: ShortcutChoice = serde_json::from_value(serde_json::json!({
        "accelerator": "CommandOrControl+Shift+I",
        "automation": "send-invoice"
    }))
    .unwrap();
    assert_eq!(old.label, None);
    let back = serde_json::to_value(&old).unwrap();
    assert!(back.get("label").is_none(), "no label is not written");
    let labelled = ShortcutChoice {
        label: Some("Send the invoice".into()),
        ..old
    };
    let back = serde_json::to_value(&labelled).unwrap();
    assert_eq!(back["label"], "Send the invoice");
}

#[test]
fn only_a_session_object_reads_as_signed_in() {
    assert!(is_signed_in_answer(
        200,
        r#"{"session":{"id":"s"},"user":{"id":"u"}}"#
    ));
    assert!(!is_signed_in_answer(200, "null"));
    assert!(!is_signed_in_answer(200, r#"{"session":null}"#));
    assert!(!is_signed_in_answer(200, "not json"));
    assert!(!is_signed_in_answer(401, r#"{"session":{"id":"s"}}"#));
}
