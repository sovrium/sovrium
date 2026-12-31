// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

use super::*;

#[test]
fn a_disabled_check_says_why_rather_than_greying_out() {
    for (locale, place) in [("en", "Settings"), ("fr", "réglages")] {
        let (label, enabled) = menu_entry(false, None, words::update(locale));
        assert!(!enabled);
        assert!(
            label.contains(place),
            "it must point at the switch: {label}"
        );
    }
}

#[test]
fn a_known_update_is_named_in_the_menu() {
    let entry = |locale| menu_entry(true, Some("0.26.0"), words::update(locale));
    assert_eq!(entry("en"), ("Update to 0.26.0…".into(), true));
    assert_eq!(entry("fr"), ("Mettre à jour vers 0.26.0…".into(), true));
}

#[test]
fn nothing_known_offers_a_check() {
    let entry = |locale| menu_entry(true, None, words::update(locale));
    assert_eq!(entry("en"), ("Check for updates…".into(), true));
    assert_eq!(entry("fr"), ("Rechercher les mises à jour…".into(), true));
}

#[test]
fn a_known_update_is_ignored_while_checks_are_off() {
    // The setting wins over a version remembered from before it was turned
    // off — otherwise the tray keeps advertising an update the person has
    // asked the shell to stop looking for.
    let (label, enabled) = menu_entry(false, Some("0.26.0"), words::update("en"));
    assert!(!enabled);
    assert!(!label.contains("0.26.0"), "{label}");
}

#[test]
fn the_dialogs_say_what_the_answer_is_and_no_more() {
    let en = words::update("en");
    assert_eq!(
        offer_dialog(Answer::Offer, false, en),
        Some((en.title, en.body.to_string()))
    );
    assert_eq!(
        offer_dialog(Answer::Offer, true, en),
        Some((en.security_title, en.security_body.to_string()))
    );
    assert_eq!(
        offer_dialog(Answer::OfferWithoutFix, false, en).unwrap().1,
        format!("{}\n\n{}", en.body, en.offer_without_fix)
    );
    for (answer, sentence) in [
        (Answer::UpToDate, en.up_to_date),
        (Answer::NoFixYet, en.no_fix_yet),
        (Answer::NoticesUnread, en.notices_unread),
        (Answer::NotChecked, en.not_checked),
    ] {
        assert_eq!(offer_dialog(answer, true, en), None);
        assert_eq!(answer_sentence(answer, en), sentence);
    }
}

/// Standard-alphabet base64 with `=` padding, which is what both the
/// `pubkey` field and the minisign key line inside it use. Hand-rolled so
/// the test needs no dependency the shell does not already carry.
fn base64_decode(input: &str) -> Vec<u8> {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for byte in input.trim_end_matches('=').bytes() {
        let value = ALPHABET
            .iter()
            .position(|&c| c == byte)
            .unwrap_or_else(|| panic!("not base64: {:?}", byte as char)) as u32;
        acc = (acc << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}

/// `tauri build` with `createUpdaterArtifacts` on rejects a pubkey that is
/// not a base64-encoded minisign public key — an empty one included, with
/// "failed to decode pubkey: Missing comment in public key". The packaging
/// build is the first place that would show, so the shape is pinned here where
/// `cargo test` reaches it on every change.
#[test]
fn the_updater_pubkey_is_a_minisign_public_key() {
    let conf: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
    let pubkey = conf["plugins"]["updater"]["pubkey"]
        .as_str()
        .expect("plugins.updater.pubkey must be a string");
    assert!(!pubkey.is_empty(), "plugins.updater.pubkey is empty");
    assert!(
        !pubkey.chars().any(char::is_whitespace),
        "the pubkey is one base64 line, never a wrapped or multi-line value"
    );

    let decoded = String::from_utf8(base64_decode(pubkey)).expect("decodes to UTF-8 text");
    let mut lines = decoded.lines();
    let comment = lines.next().expect("a comment line");
    assert!(
        comment.starts_with("untrusted comment: "),
        "minisign keys open with an `untrusted comment:` line, got {comment:?}"
    );
    let key = base64_decode(lines.next().expect("a key line"));
    assert_eq!(
        key.len(),
        42,
        "2-byte algorithm + 8-byte key id + 32-byte Ed25519 key"
    );
    assert_eq!(&key[..2], b"Ed", "minisign signature algorithm");

    // The comment names the key id; it must be the id the key carries
    // (stored little-endian), or the half pasted here belongs to another key.
    let key_id: String = key[2..10]
        .iter()
        .rev()
        .map(|b| format!("{b:02X}"))
        .collect();
    assert!(
        comment.ends_with(&key_id),
        "the comment names key id {comment:?} but the key carries {key_id}"
    );
}

/// The update endpoint's response is served over TLS but is not itself
/// signed, and an update signature covers only the downloaded file. With
/// `requireSignedVersion` the plugin also reads the version from the
/// signature's trusted comment (which the signature covers) and refuses an
/// update whose announced version differs: a crafted response pairing a
/// higher version number with an older, genuinely signed release is
/// refused instead of installed. Asserted through the plugin's own
/// deserializer, so a misspelt key, which serde would silently drop to the
/// default `false`, fails here.
#[test]
fn the_updater_requires_the_signed_version() {
    let conf: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
    let updater = conf["plugins"]["updater"].clone();
    assert_eq!(
        updater["requireSignedVersion"],
        serde_json::Value::Bool(true),
        "plugins.updater.requireSignedVersion must be true"
    );
    let parsed: tauri_plugin_updater::Config =
        serde_json::from_value(updater).expect("the plugin parses its configuration");
    assert!(parsed.require_signed_version);
    assert!(
        !parsed.allow_downgrades,
        "downgrades stay refused: the version check is the other half of this guard"
    );
}
