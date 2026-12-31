// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

use super::*;
use serde_json::json;

const NOW: u64 = 1_800_000_000_000;
const HOUR: u64 = 60 * 60 * 1000;

fn document(latest: &str, advisories: Value) -> Vec<u8> {
    json!({
        "format": "sovrium-release-status", "schemaVersion": 1, "status": "security-update",
        "current": "0.50.0", "latest": latest, "advisories": advisories, "failure": null
    })
    .to_string()
    .into_bytes()
}

fn advisory(severity: &str, fixed: bool) -> Value {
    json!({
        "id": "GHSA-r7q2-4m8x-9vfc", "severity": severity, "summary": "text to keep out",
        "url": "https://example.com", "fixedIn": "0.51.0", "fixedByLatest": fixed
    })
}

fn read(advisories: Value) -> Option<Advisories> {
    parse_advisories(&document("0.51.0", advisories), "0.50.0", "0.51.0")
}

fn found(grave_and_fixed: bool, unfixed: bool) -> Option<Advisories> {
    Some(Advisories {
        grave_and_fixed,
        unfixed,
    })
}

fn newer() -> Latest {
    Latest::Newer("0.51.0".into())
}

fn set(security: bool) -> Change {
    Change::Set {
        version: "0.51.0".into(),
        security,
    }
}

fn finding(security: bool) -> Finding {
    Finding {
        running: "0.50.0".into(),
        version: "0.51.0".into(),
        security,
    }
}

fn put_off(at: u64, security: bool) -> Option<PutOff> {
    Some(PutOff { at, security })
}

/// Held: a finding whose message the person put off at `NOW`.
fn quiet(security: bool) -> Kept {
    let mut kept = Kept {
        finding: Some(finding(security)),
        ..Kept::default()
    };
    kept.put_off(NOW, security);
    assert!(kept.later(NOW, DAY));
    kept
}

// --- What the engine's answer says -----------------------------------------

#[test]
fn only_a_high_or_critical_advisory_the_offer_fixes_is_a_security_update() {
    assert_eq!(read(json!([])), found(false, false));
    for severity in ["high", "critical"] {
        assert_eq!(read(json!([advisory(severity, true)])), found(true, false));
        assert_eq!(read(json!([advisory(severity, false)])), found(false, true));
    }
    for severity in ["medium", "moderate", "low", "HIGH", "catastrophic", ""] {
        assert_eq!(
            read(json!([advisory(severity, true)])),
            found(false, false),
            "{severity}"
        );
    }
}

#[test]
fn a_missing_severity_reads_as_an_ordinary_update() {
    assert_eq!(
        read(json!([{ "fixedByLatest": true }, { "severity": 9, "fixedByLatest": true }])),
        found(false, false)
    );
}

#[test]
fn advisories_mix() {
    assert_eq!(
        read(json!([advisory("critical", true), advisory("low", false)])),
        found(true, true)
    );
}

#[test]
fn unread_advisories_are_not_an_empty_list() {
    assert_eq!(read(Value::Null), None);
    assert_ne!(read(Value::Null), read(json!([])));
}

#[test]
fn a_document_that_is_not_the_engine_s_reads_as_nothing() {
    for bytes in [
        &b""[..],
        b"Update available: Sovrium v0.51.0",
        b"[]",
        b"{}",
        b"{\"advisories\":[]}",
        b"\xff\xfe",
    ] {
        assert_eq!(parse_advisories(bytes, "0.50.0", "0.51.0"), None);
    }
    let with = |key: &str, value: Value| {
        let mut document: Value =
            serde_json::from_slice(&document("0.51.0", json!([advisory("high", true)]))).unwrap();
        document[key] = value;
        parse_advisories(document.to_string().as_bytes(), "0.50.0", "0.51.0")
    };
    assert_eq!(with("status", "security-update".into()), found(true, false));
    assert_eq!(with("format", "another".into()), None);
    assert_eq!(with("schemaVersion", 2.into()), None);
    assert_eq!(with("schemaVersion", "1".into()), None);
    assert_eq!(with("latest", "0.52.0".into()), None);
    // An engine that is not the shell's own version speaks of another one.
    assert_eq!(with("current", "0.49.0".into()), None);
    assert_eq!(with("current", Value::Null), None);
    assert_eq!(with("advisories", "none".into()), None);
    assert_eq!(with("advisories", json!([{ "severity": "high" }])), None);
}

// --- The decision -----------------------------------------------------------

#[test]
fn the_advisories_are_read_for_a_newer_version_or_when_the_person_asks() {
    let running = "0.50.0";
    assert_eq!(version_to_compare(&newer(), false, running), Some("0.51.0"));
    assert_eq!(version_to_compare(&newer(), true, running), Some("0.51.0"));
    assert_eq!(
        version_to_compare(&Latest::NothingNewer, false, running),
        None
    );
    assert_eq!(
        version_to_compare(&Latest::NothingNewer, true, running),
        Some(running)
    );
    assert_eq!(version_to_compare(&Latest::Unread, false, running), None);
    assert_eq!(version_to_compare(&Latest::Unread, true, running), None);
}

#[test]
fn every_row_of_a_newer_version() {
    let rows = [
        (None, set(false), Answer::Offer),
        (found(false, false), set(false), Answer::Offer),
        (found(true, false), set(true), Answer::Offer),
        (found(false, true), set(false), Answer::OfferWithoutFix),
        (found(true, true), set(true), Answer::OfferWithoutFix),
    ];
    for (advisories, change, answer) in rows {
        assert_eq!(
            decide(&newer(), advisories, None),
            (change, answer),
            "{advisories:?}"
        );
    }
}

#[test]
fn every_row_of_nothing_newer() {
    let rows = [
        (found(false, false), Answer::UpToDate),
        (found(false, true), Answer::NoFixYet),
        (None, Answer::NoticesUnread),
    ];
    for (advisories, answer) in rows {
        assert_eq!(
            decide(&Latest::NothingNewer, advisories, Some(&finding(true))),
            (Change::Clear, answer)
        );
    }
}

#[test]
fn an_address_that_could_not_be_read_erases_nothing() {
    assert_eq!(
        decide(&Latest::Unread, None, Some(&finding(true))),
        (Change::Keep, Answer::NotChecked)
    );
}

#[test]
fn unread_advisories_keep_a_security_finding_for_the_same_version_only() {
    let known = finding(true);
    assert_eq!(decide(&newer(), None, Some(&known)).0, set(true));
    let other = Finding {
        version: "0.50.9".into(),
        ..finding(true)
    };
    assert_eq!(decide(&newer(), None, Some(&other)).0, set(false));
    // Read again, and no longer grave: it goes back to an ordinary one.
    assert_eq!(
        decide(&newer(), found(false, false), Some(&known)).0,
        set(false)
    );
}

#[test]
fn the_answers_are_the_window_s_words() {
    let words = [
        (Answer::Offer, "offer"),
        (Answer::OfferWithoutFix, "offer-without-fix"),
        (Answer::UpToDate, "up-to-date"),
        (Answer::NoFixYet, "no-fix-yet"),
        (Answer::NoticesUnread, "notices-unread"),
        (Answer::NotChecked, "not-checked"),
    ];
    for (answer, word) in words {
        assert_eq!(serde_json::to_value(answer).unwrap(), word);
        assert_eq!(answer.is_offer(), word.starts_with("offer"));
    }
}

// --- What is kept, and when -------------------------------------------------

#[test]
fn a_check_is_due_once_a_day() {
    let checked = |at| Kept {
        checked_at: Some(at),
        ..Kept::default()
    };
    assert!(Kept::default().due(NOW, DAY));
    assert!(!checked(NOW).due(NOW, DAY));
    assert!(!checked(NOW - 23 * HOUR).due(NOW, DAY));
    assert!(checked(NOW - 24 * HOUR).due(NOW, DAY));
}

#[test]
fn a_clock_set_back_silences_neither_the_check_nor_the_message() {
    let kept = Kept {
        checked_at: Some(NOW + 400 * 24 * HOUR),
        put_off: put_off(NOW + 400 * 24 * HOUR, false),
        finding: Some(finding(false)),
    };
    assert!(kept.due(NOW, DAY));
    assert!(!kept.later(NOW, DAY));
}

#[test]
fn later_hides_for_a_day() {
    let kept = Kept {
        put_off: put_off(NOW, true),
        finding: Some(finding(true)),
        ..Kept::default()
    };
    assert!(kept.later(NOW, DAY));
    assert!(kept.later(NOW + 23 * HOUR, DAY));
    assert!(!kept.later(NOW + 24 * HOUR, DAY));
}

#[test]
fn another_running_version_drops_the_finding_and_its_later() {
    let kept = Kept {
        checked_at: Some(NOW),
        finding: Some(finding(true)),
        put_off: put_off(NOW, true),
    };
    assert_eq!(kept.clone().under("0.50.0"), kept);
    let after = kept.under("0.51.0");
    assert_eq!(
        after,
        Kept {
            checked_at: Some(NOW),
            ..Kept::default()
        }
    );
}

#[test]
fn a_finding_that_goes_takes_its_later_with_it() {
    let mut kept = Kept {
        finding: Some(finding(false)),
        put_off: put_off(NOW, true),
        ..Kept::default()
    };
    kept.take(Change::Keep, "0.50.0");
    assert!(kept.later(NOW, DAY));
    kept.take(Change::Clear, "0.50.0");
    assert_eq!(kept, Kept::default());
    kept.take(set(true), "0.50.0");
    assert_eq!(kept.finding, Some(finding(true)));
    assert!(!kept.later(NOW, DAY));
}

#[test]
fn later_ends_only_for_a_security_update_the_person_did_not_read_of() {
    let rows = [
        // put off, found, still quiet
        (false, false, true),
        (false, true, false),
        (true, false, true),
        (true, true, true),
    ];
    for version in ["0.51.0", "0.52.0"] {
        for (read, security, still_quiet) in rows {
            let mut kept = quiet(read);
            kept.take(
                Change::Set {
                    version: version.into(),
                    security,
                },
                "0.50.0",
            );
            let row = format!("{read} then {security}, {version}");
            assert_eq!(kept.later(NOW + HOUR, DAY), still_quiet, "{row}");
            // The windows hear the difference.
            let shown = view(&kept, Step::Idle, true, NOW + HOUR, DAY);
            assert_eq!(shown.later, still_quiet, "{row}");
            assert_eq!(shown.offer.unwrap().security, security, "{row}");
        }
    }
}

#[test]
fn a_check_that_learns_nothing_leaves_later_alone() {
    for security in [false, true] {
        let before = quiet(security);
        let mut kept = before.clone();
        // No answer at all, then an answer without the notices.
        for latest in [Latest::Unread, newer()] {
            let change = decide(&latest, None, kept.finding.as_ref()).0;
            kept.take(change, "0.50.0");
            assert_eq!(kept, before, "{latest:?}");
        }
    }
}

#[test]
fn a_security_message_put_off_stays_so_through_an_ordinary_finding() {
    let mut kept = quiet(true);
    let next = || Latest::Newer("0.52.0".into());
    // A newer version, its notices unread, then read.
    for (advisories, security) in [(None, false), (found(true, false), true)] {
        let change = decide(&next(), advisories, kept.finding.as_ref()).0;
        kept.take(change, "0.50.0");
        assert_eq!(kept.finding.as_ref().unwrap().security, security);
        assert!(kept.later(NOW + 23 * HOUR, DAY));
        assert!(!kept.later(NOW + 24 * HOUR, DAY));
    }
}

#[test]
fn later_on_a_message_already_replaced_by_a_security_one_puts_nothing_off() {
    let mut kept = Kept {
        finding: Some(finding(true)),
        ..Kept::default()
    };
    kept.put_off(NOW, false);
    assert!(!kept.later(NOW, DAY));
    kept.put_off(NOW, true);
    assert!(kept.later(NOW, DAY));
    // With nothing on offer there is nothing to put off.
    let mut kept = Kept::default();
    kept.put_off(NOW, true);
    assert_eq!(kept, Kept::default());
}

#[test]
fn what_is_kept_survives_a_file_from_another_version() {
    let read = |value: Value| serde_json::from_value::<Kept>(value);
    assert_eq!(read(json!({})).unwrap(), Kept::default());
    assert_eq!(
        read(json!({ "checkedAt": 5, "somethingNew": true }))
            .unwrap()
            .checked_at,
        Some(5)
    );
    let kept = Kept {
        checked_at: Some(NOW),
        finding: Some(finding(true)),
        put_off: put_off(NOW, true),
    };
    assert_eq!(read(serde_json::to_value(&kept).unwrap()).unwrap(), kept);
}

#[test]
fn the_next_look_is_hourly_and_sooner_when_later_ends() {
    let mut kept = Kept {
        finding: Some(finding(false)),
        ..Kept::default()
    };
    assert_eq!(kept.next_look(NOW, DAY), Duration::from_secs(3600));
    kept.put_off = put_off(NOW, false);
    assert_eq!(kept.next_look(NOW, DAY), Duration::from_secs(600));
    let nearly = NOW + 24 * HOUR - 5_000;
    assert_eq!(kept.next_look(nearly, DAY), Duration::from_secs(5));
}

// --- What a window hears ----------------------------------------------------

#[test]
fn the_view_is_the_window_s_contract() {
    let kept = Kept {
        finding: Some(finding(true)),
        put_off: put_off(NOW, true),
        ..Kept::default()
    };
    let shown = |step| serde_json::to_value(view(&kept, step, true, NOW, DAY)).unwrap();
    assert_eq!(
        shown(Step::Idle),
        json!({
            "offer": { "security": true },
            "later": true, "step": { "kind": "idle" }
        })
    );
    let step = |step| shown(step)["step"].clone();
    assert_eq!(
        step(Step::Downloading { percent: None }),
        json!({ "kind": "downloading", "percent": null })
    );
    assert_eq!(
        step(Step::Downloading { percent: Some(41) }),
        json!({ "kind": "downloading", "percent": 41 })
    );
    assert_eq!(step(Step::Waiting), json!({ "kind": "waiting" }));
    assert_eq!(step(Step::Installing), json!({ "kind": "installing" }));
    assert_eq!(step(Step::Failed), json!({ "kind": "failed" }));
}

#[test]
fn the_setting_off_hides_a_known_update() {
    let kept = Kept {
        finding: Some(finding(true)),
        put_off: put_off(NOW, true),
        ..Kept::default()
    };
    assert_eq!(
        serde_json::to_value(view(&kept, Step::Idle, false, NOW, DAY)).unwrap(),
        json!({ "offer": null, "later": false, "step": { "kind": "idle" } })
    );
    assert_eq!(offered(&kept, false), None);
    assert_eq!(offered(&kept, true).unwrap().version, "0.51.0");
}

#[test]
fn the_setting_off_leaves_no_failure_to_try_again() {
    let step = |step, enabled| view(&Kept::default(), step, enabled, NOW, DAY).step;
    assert_eq!(step(Step::Failed, true), Step::Failed);
    assert_eq!(step(Step::Failed, false), Step::Idle);
    // One past the point where it can be cancelled is still told.
    assert_eq!(step(Step::Installing, false), Step::Installing);
}

#[test]
fn a_version_too_long_for_a_menu_is_told() {
    assert!(fits_a_menu("0.51.0"));
    assert!(fits_a_menu(&format!("0.51.0-{}", "a".repeat(57))));
    assert!(!fits_a_menu(&format!("0.51.0-{}", "a".repeat(58))));
}
