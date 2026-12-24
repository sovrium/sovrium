// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The shell's reading of the builder's frozen contract
//! (`src/domain/models/api/config/builder-channel.ts`), as pure code: which
//! frames decode, which carry this spawn's key, and what the panel is handed.
//!
//! # The channel
//!
//! The builder (`sovrium assist --apps <file> --app <id>`) is a child of this
//! shell, one per window. Frames are one JSON object per line on its stdin
//! (shell → builder) and stdout (builder → shell), at most
//! [`BUILDER_LINE_LIMIT_BYTES`] a line, each carrying `v: 1` and the per-spawn
//! key the shell sent in `hello`. It is the engine channel's framing
//! (`computer.rs`, ADR-115 D4) with a longer line, because `ready` carries a
//! logo.
//!
//! # What the panel sees
//!
//! Only a builder frame that decodes here and carries this spawn's key is
//! relayed, with its key removed ([`relay`]). Everything else is dropped. The
//! panel never holds the key, a consent token or a provider key: the frames it
//! sends come in as the fields of a `builder_*` command and are built into a
//! stdin frame here ([`inbound_line`]), which checks them against the same
//! contract before anything is written.
//!
//! # Held equal to the engine
//!
//! `builder-channel-vectors.json`, beside the contract, is read by the
//! engine's unit test and by this module's test: both must classify every
//! vector the same way.

use serde_json::{Map, Value};

use crate::computer::ChannelKey;
use crate::wire::{self, Checked};

// ---------------------------------------------------------------------------
// The frozen constants, as the contract writes them
// ---------------------------------------------------------------------------

/// The one version of the channel.
pub const BUILDER_CHANNEL_VERSION: u8 = 1;

/// The longest line either side accepts, in bytes of UTF-8, newline excluded.
pub const BUILDER_LINE_LIMIT_BYTES: usize = 262_144;

/// How long a consent token stays usable after the click that minted it.
pub const BUILDER_CONSENT_TTL_MS: u64 = 300_000;

/// The most answer choices a question offers.
pub const BUILDER_QUESTION_MAX_CHOICES: usize = 6;

/// The most entries a `conversation` answer holds, the newest kept.
pub const BUILDER_CONVERSATION_MAX_ENTRIES: usize = 50;

/// The panel event the native side emits for each builder frame.
pub const BUILDER_PANEL_EVENT: &str = "builder:event";

/// The panel's commands to the native side, each one stdin frame.
pub const BUILDER_PANEL_COMMANDS: [&str; 9] = [
    "builder_send",
    "builder_stop",
    "builder_finish",
    "builder_consent",
    "builder_decline",
    "builder_undo",
    "builder_restore",
    "builder_read",
    "builder_rename",
];

/// The longest name a `rename` frame carries, in UTF-16 units as the contract
/// counts: room for a name the app refuses, so it is answered by a sentence
/// (`renamed` with `invalid-name`) rather than dropped by the channel.
pub const BUILDER_RENAME_MAX_LENGTH: usize = 1000;

const PROVIDER_KINDS: [&str; 6] = [
    "ollama",
    "anthropic",
    "openai",
    "mistral",
    "google",
    "openai-compatible",
];
const LOCALES: [&str; 2] = ["en", "fr"];
const LOGO_TYPES: [&str; 5] = [
    "image/svg+xml",
    "image/png",
    "image/webp",
    "image/avif",
    "image/jpeg",
];

// ---------------------------------------------------------------------------
// The building blocks of the contract
// ---------------------------------------------------------------------------

fn id(value: &Value) -> Checked {
    wire::text_matching(value, wire::is_lower_uuid, "a lower-case UUID")
}

fn hex64(value: &Value) -> Checked {
    wire::text_matching(
        value,
        wire::is_hex64,
        "64 lower-case hexadecimal characters",
    )
}

fn plain(max: usize) -> impl Fn(&Value) -> Checked {
    move |value| wire::text_between(value, 1, max)
}

fn instant(value: &Value) -> Checked {
    wire::text_matching(value, wire::is_utc_instant, "an instant in UTC")
}

fn struct_of(value: &Value, check: impl Fn(&Map<String, Value>) -> Checked) -> Checked {
    check(wire::object(value)?)
}

/// The envelope every frame carries, and the field `type` names.
fn envelope(map: &Map<String, Value>) -> Result<String, wire::Problem> {
    wire::version_one(map)?;
    wire::at(map, "k", hex64)?;
    Ok(wire::string(map, "type")?.to_string())
}

// ---------------------------------------------------------------------------
// Shell → builder (stdin)
// ---------------------------------------------------------------------------

fn local_provider(map: &Map<String, Value>) -> Checked {
    wire::literal(map, "kind", "ollama")?;
    wire::at(map, "baseUrl", |v| {
        wire::text_matching(v, wire::is_loopback_url, "a loopback literal")
    })?;
    wire::at(map, "model", |v| wire::text_between(v, 1, 128))
}

/// The providers whose address is the provider list's own: a frame naming an
/// address for one of these is refused, so a key cannot be pointed at another
/// server (`BUILDER_FIRST_PARTY_KEY_KINDS`, DEC-1926 point 5).
const FIRST_PARTY_KEY_KINDS: [&str; 4] = ["anthropic", "openai", "mistral", "google"];

fn first_party_key_provider(map: &Map<String, Value>) -> Checked {
    wire::at(map, "kind", |v| wire::one_of(v, &FIRST_PARTY_KEY_KINDS))?;
    wire::at(map, "model", |v| wire::text_between(v, 1, 128))?;
    wire::at(map, "apiKey", |v| wire::text_between(v, 1, 1024))?;
    // `Schema.optionalKey(Schema.Never)`: absent, or the frame is refused.
    match map.get("baseUrl") {
        None => Ok(()),
        Some(_) => Err("baseUrl: a first-party provider takes no address".into()),
    }
}

fn compatible_key_provider(map: &Map<String, Value>) -> Checked {
    wire::literal(map, "kind", "openai-compatible")?;
    wire::at(map, "model", |v| wire::text_between(v, 1, 128))?;
    wire::at(map, "apiKey", |v| wire::text_between(v, 1, 1024))?;
    wire::at(map, "baseUrl", |v| {
        wire::text_matching(v, wire::is_remote_url, "https or a loopback literal")
    })
}

fn provider(value: &Value) -> Checked {
    let map = wire::object(value)?;
    local_provider(map)
        .or_else(|_| first_party_key_provider(map))
        .or_else(|_| compatible_key_provider(map))
}

/// Check a frame the shell is about to write on the builder's stdin. Answers
/// the frame's type.
pub fn check_inbound(value: &Value) -> Result<String, wire::Problem> {
    let map = wire::object(value)?;
    let kind = envelope(map)?;
    match kind.as_str() {
        "hello" => {
            wire::at(map, "locale", |v| wire::one_of(v, &LOCALES))?;
            wire::at(map, "transcriptDir", |v| {
                wire::text_matching(v, wire::is_absolute_path, "an absolute folder")
            })?;
        }
        // A provider, or `null`: no AI may be used, and the one held before
        // is dropped. The key itself is required: a frame naming nothing is
        // not a provider frame.
        "provider" => wire::at(map, "provider", |v| wire::null_or(v, provider))?,
        "message" => {
            wire::at(map, "id", id)?;
            wire::at(map, "text", plain(8000))?;
            wire::optional(map, "inReplyTo", id)?;
        }
        "stop" | "finish" => wire::at(map, "turnId", id)?,
        "consent" => {
            wire::at(map, "planId", id)?;
            wire::at(map, "planHash", hex64)?;
            wire::at(map, "token", hex64)?;
        }
        "decline" => wire::at(map, "planId", id)?,
        "undo" => wire::at(map, "changeId", id)?,
        "restore" => wire::at(map, "checkpointId", id)?,
        "read" => {
            wire::at(map, "id", id)?;
            wire::at(map, "what", |v| {
                wire::one_of(v, &["history", "context", "conversation"])
            })?;
        }
        "check" => wire::at(map, "id", id)?,
        "rename" => {
            wire::at(map, "id", id)?;
            wire::at(map, "name", plain(BUILDER_RENAME_MAX_LENGTH))?;
        }
        _ => return Err("not a frame type the shell writes".into()),
    }
    Ok(kind)
}

// ---------------------------------------------------------------------------
// Builder → shell (stdout)
// ---------------------------------------------------------------------------

fn logo(value: &Value) -> Checked {
    struct_of(value, |map| {
        wire::at(map, "mediaType", |v| wire::one_of(v, &LOGO_TYPES))?;
        wire::at(map, "base64", |v| {
            wire::text_matching(v, wire::is_base64, "base64")?;
            wire::text_between(v, 0, 131_072)
        })
    })
}

fn ready(map: &Map<String, Value>) -> Checked {
    wire::at(map, "app", |v| {
        struct_of(v, |app| {
            wire::at(app, "name", plain(200))?;
            wire::at(app, "logo", |l| wire::null_or(l, logo))
        })
    })?;
    wire::at(map, "locale", |v| wire::one_of(v, &LOCALES))?;
    wire::at(map, "provider", |v| {
        wire::null_or(v, |p| {
            struct_of(p, |p| {
                wire::at(p, "kind", |k| wire::one_of(k, &PROVIDER_KINDS))?;
                wire::at(p, "model", |m| wire::text_between(m, 1, usize::MAX))
            })
        })
    })?;
    wire::at(map, "endpoint", |v| {
        wire::null_or(v, |e| {
            struct_of(e, |e| {
                wire::at(e, "version", |s| wire::text_between(s, 0, usize::MAX))
            })
        })
    })
}

fn loss(value: &Value) -> Checked {
    struct_of(value, |map| {
        wire::at(map, "what", plain(120))?;
        // `Schema.NullOr(Count)`: a loss that could not be counted is still
        // shown, the card saying "an unknown number" (DEC-1926 point 2).
        wire::at(map, "count", |v| wire::null_or(v, wire::count))
    })
}

fn outbound_fields(kind: &str, map: &Map<String, Value>) -> Checked {
    match kind {
        "ready" => ready(map),
        "plan" => {
            wire::at(map, "turnId", id)?;
            wire::at(map, "text", plain(1000))
        }
        "content" => {
            wire::at(map, "turnId", id)?;
            wire::at(map, "text", plain(8000))
        }
        "question" => {
            wire::at(map, "turnId", id)?;
            wire::at(map, "questionId", id)?;
            wire::at(map, "text", plain(1000))?;
            wire::at(map, "choices", |v| {
                wire::array_of(v, 0, BUILDER_QUESTION_MAX_CHOICES, plain(120))
            })
        }
        "confirm" => {
            wire::optional(map, "turnId", id)?;
            wire::at(map, "planId", id)?;
            wire::at(map, "planHash", hex64)?;
            wire::at(map, "kind", |v| {
                wire::one_of(
                    v,
                    &[
                        "data-loss",
                        "open-to-anyone",
                        "restore",
                        "remove-sample-data",
                        "send-outside",
                    ],
                )
            })?;
            wire::at(map, "text", plain(500))?;
            // Every card counts at least one loss, except going back: a
            // restore with nothing recorded since counts none (the TS
            // contract's `kind === 'restore' || losses.length > 0`).
            let fewest_losses = if wire::string(map, "kind")? == "restore" {
                0
            } else {
                1
            };
            wire::at(map, "losses", |v| {
                wire::array_of(v, fewest_losses, usize::MAX, loss)
            })?;
            wire::at(map, "expiresAt", instant)
        }
        "progress" => {
            wire::at(map, "turnId", id)?;
            wire::at(map, "steps", |v| {
                wire::array_of(v, 1, usize::MAX, |step| {
                    struct_of(step, |s| {
                        wire::at(s, "text", plain(300))?;
                        wire::at(s, "state", |x| wire::one_of(x, &["done", "doing", "todo"]))
                    })
                })
            })
        }
        "change" => {
            wire::optional(map, "turnId", id)?;
            wire::at(map, "changeId", id)?;
            wire::at(map, "text", plain(500))?;
            wire::optional(map, "show", |v| {
                struct_of(v, |s| {
                    wire::at(s, "path", |p| {
                        wire::text_matching(p, wire::is_page_path, "a path on the app's origin")
                    })
                })
            })?;
            wire::at(map, "touchedData", wire::boolean)?;
            wire::at(map, "undoable", wire::boolean)
        }
        "stopped" => {
            wire::at(map, "turnId", id)?;
            wire::optional(map, "checkpointId", id)?;
            wire::at(map, "done", |v| {
                wire::array_of(v, 0, usize::MAX, plain(500))
            })?;
            wire::at(map, "notDone", |v| {
                wire::array_of(v, 0, usize::MAX, plain(500))
            })
        }
        "done" => wire::at(map, "turnId", id),
        "error" => {
            wire::optional(map, "turnId", id)?;
            wire::at(map, "code", |v| {
                wire::one_of(
                    v,
                    &[
                        "no-provider",
                        "provider-unreachable",
                        "provider-refused-key",
                        "model-missing",
                        "endpoint-untrusted",
                        "offline",
                        "consent-expired",
                        "internal",
                    ],
                )
            })?;
            wire::at(map, "text", plain(500))
        }
        "history" => {
            wire::at(map, "id", id)?;
            wire::at(map, "entries", |v| {
                wire::array_of(v, 0, usize::MAX, |entry| {
                    struct_of(entry, |e| {
                        wire::at(e, "id", id)?;
                        wire::at(e, "at", instant)?;
                        wire::at(e, "text", plain(500))?;
                        wire::at(e, "kind", |k| {
                            wire::one_of(
                                k,
                                &[
                                    "change",
                                    "checkpoint",
                                    "restore",
                                    "stopped",
                                    "sample-removed",
                                ],
                            )
                        })?;
                        wire::at(e, "touchedData", wire::boolean)?;
                        wire::at(e, "canGoBack", wire::boolean)
                    })
                })
            })
        }
        "conversation" => {
            wire::at(map, "id", id)?;
            wire::at(map, "entries", |v| {
                wire::array_of(v, 0, BUILDER_CONVERSATION_MAX_ENTRIES, |entry| {
                    struct_of(entry, |e| {
                        wire::at(e, "at", instant)?;
                        wire::at(e, "kind", |k| {
                            wire::one_of(k, &["message", "answer", "change"])
                        })?;
                        wire::at(e, "text", plain(8000))
                    })
                })
            })
        }
        "context" => {
            wire::at(map, "id", id)?;
            wire::at(map, "terms", |v| {
                wire::array_of(v, 0, usize::MAX, |term| {
                    struct_of(term, |t| {
                        wire::at(t, "term", plain(120))?;
                        wire::at(t, "meaning", plain(1000))?;
                        wire::optional(t, "learnedAt", instant)
                    })
                })
            })?;
            wire::at(map, "rules", |v| {
                wire::array_of(v, 0, usize::MAX, |rule| {
                    struct_of(rule, |r| {
                        wire::at(r, "text", plain(1000))?;
                        wire::optional(r, "learnedAt", instant)
                    })
                })
            })
        }
        "checked" => {
            wire::at(map, "id", id)?;
            match wire::field(map, "ok")?.as_bool() {
                Some(true) => Ok(()),
                Some(false) => {
                    wire::at(map, "code", |v| {
                        wire::one_of(
                            v,
                            &[
                                "no-provider",
                                "provider-unreachable",
                                "provider-refused-key",
                                "model-missing",
                                "endpoint-untrusted",
                            ],
                        )
                    })?;
                    wire::at(map, "text", plain(500))
                }
                None => Err("ok: not true or false".into()),
            }
        }
        "renamed" => {
            wire::at(map, "id", id)?;
            match wire::field(map, "ok")?.as_bool() {
                Some(true) => Ok(()),
                Some(false) => {
                    wire::at(map, "code", |v| {
                        wire::one_of(v, &["invalid-name", "not-written"])
                    })?;
                    wire::at(map, "text", plain(500))
                }
                None => Err("ok: not true or false".into()),
            }
        }
        _ => Err("not a builder frame type".into()),
    }
}

/// Check a frame the builder wrote. Answers the frame's type.
pub fn check_outbound(value: &Value) -> Result<String, wire::Problem> {
    let map = wire::object(value)?;
    let kind = envelope(map)?;
    outbound_fields(&kind, map)?;
    Ok(kind)
}

// ---------------------------------------------------------------------------
// Classification, as the shared vectors spell it
// ---------------------------------------------------------------------------

/// What one parsed frame is to a side holding `key`: its type when it decodes
/// with this key, `"foreign"` when it decodes with another, `"invalid"` when it
/// does not decode.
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
// What the pump does with one line of the builder's stdout
// ---------------------------------------------------------------------------

/// One line of the builder's stdout, as the shell treats it.
#[derive(Debug, Clone, PartialEq)]
pub enum BuilderLine {
    /// A frame to hand the panel: the decoded frame without its key, and its type.
    Relay { kind: String, frame: Value },
    /// Decodes, but with another key: never shown, never acted on.
    Foreign,
    /// Not a frame of the contract: dropped, the reason logged (never the line,
    /// which could hold anything the builder printed).
    Dropped(String),
}

/// Read one line of the builder's stdout, the newline already removed.
pub fn relay(line: &str, key: &ChannelKey) -> BuilderLine {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return BuilderLine::Dropped("a line that is not JSON".into());
    };
    match check_outbound(&value) {
        Err(problem) => BuilderLine::Dropped(problem),
        Ok(_) if !key.matches(value.get("k").unwrap_or(&Value::Null)) => BuilderLine::Foreign,
        Ok(kind) => {
            let mut frame = value;
            if let Some(map) = frame.as_object_mut() {
                map.remove("k");
            }
            BuilderLine::Relay { kind, frame }
        }
    }
}

// ---------------------------------------------------------------------------
// Frames the shell writes
// ---------------------------------------------------------------------------

/// Build one stdin frame from its type and fields, put the key in, check it
/// against the contract, and answer the line, newline included.
///
/// The fields come from the panel (or from the shell itself, for `hello`,
/// `provider` and `consent`); a `v`, `k` or `type` among them is overwritten,
/// so the panel can never choose the key or the frame's type.
pub fn inbound_line(
    key: &ChannelKey,
    kind: &str,
    fields: Map<String, Value>,
) -> Result<String, wire::Problem> {
    let mut frame = Map::new();
    frame.insert("v".into(), Value::from(BUILDER_CHANNEL_VERSION));
    frame.insert("k".into(), Value::from(key.wire()));
    frame.insert("type".into(), Value::from(kind));
    for (name, value) in fields {
        if !matches!(name.as_str(), "v" | "k" | "type") {
            frame.insert(name, value);
        }
    }
    let frame = Value::Object(frame);
    check_inbound(&frame)?;
    Ok(format!(
        "{}\n",
        serde_json::to_string(&frame).unwrap_or_default()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const VECTORS: &str =
        include_str!("../../../src/domain/models/api/config/builder-channel-vectors.json");
    const CONTRACT: &str = include_str!("../../../src/domain/models/api/config/builder-channel.ts");

    fn vectors() -> Value {
        serde_json::from_str(VECTORS).expect("the shared vectors are JSON")
    }

    fn key(v: &Value) -> ChannelKey {
        ChannelKey::parse(v["key"].as_str().unwrap()).expect("the vectors' key has the wire shape")
    }

    fn table<'a>(v: &'a Value, name: &str) -> &'a Vec<Value> {
        let rows = v[name].as_array().expect("a table of vectors");
        assert!(!rows.is_empty(), "the vectors' {name} table is empty");
        rows
    }

    #[test]
    fn every_inbound_vector_is_classified_as_the_engine_classifies_it() {
        let v = vectors();
        let key = key(&v);
        for row in table(&v, "inbound") {
            assert_eq!(
                classify(check_inbound, &row["frame"], &key),
                row["kind"].as_str().unwrap(),
                "inbound: {}",
                row["why"]
            );
        }
    }

    #[test]
    fn every_outbound_vector_is_classified_as_the_engine_classifies_it() {
        let v = vectors();
        let key = key(&v);
        for row in table(&v, "outbound") {
            assert_eq!(
                classify(check_outbound, &row["frame"], &key),
                row["kind"].as_str().unwrap(),
                "outbound: {}",
                row["why"]
            );
        }
    }

    #[test]
    fn the_vectors_carry_refused_and_foreign_frames_both_ways() {
        // Without them a decoder that accepts everything would pass.
        let v = vectors();
        for name in ["inbound", "outbound"] {
            let kinds: Vec<&str> = table(&v, name)
                .iter()
                .map(|row| row["kind"].as_str().unwrap())
                .collect();
            assert!(kinds.contains(&"invalid"), "{name} has no invalid vector");
            assert!(kinds.contains(&"foreign"), "{name} has no foreign vector");
        }
    }

    #[test]
    fn the_frozen_numbers_and_names_are_the_contracts() {
        // Read off the TypeScript source, so a change there that this side did
        // not follow fails here.
        for (name, value) in [
            ("BUILDER_LINE_LIMIT_BYTES", "262_144"),
            ("BUILDER_CONSENT_TTL_MS", "300_000"),
            ("BUILDER_QUESTION_MAX_CHOICES", "6"),
            ("BUILDER_CONVERSATION_MAX_ENTRIES", "50"),
            ("BUILDER_CHANNEL_VERSION", "1"),
        ] {
            assert!(
                CONTRACT.contains(&format!("export const {name} = {value}\n")),
                "{name} is not {value} in the contract"
            );
        }
        assert_eq!(BUILDER_LINE_LIMIT_BYTES, 262_144);
        assert_eq!(BUILDER_CONSENT_TTL_MS, 300_000);
        assert!(CONTRACT.contains(&format!(
            "export const BUILDER_PANEL_EVENT = '{BUILDER_PANEL_EVENT}'"
        )));
        for command in BUILDER_PANEL_COMMANDS {
            assert!(
                CONTRACT.contains(&format!("  '{command}',\n")),
                "{command} is not a panel command of the contract"
            );
        }
    }

    #[test]
    fn a_relayed_frame_loses_its_key_and_a_foreign_one_is_not_relayed() {
        let v = vectors();
        let key = key(&v);
        let ready = table(&v, "outbound")
            .iter()
            .find(|row| row["kind"] == "ready")
            .unwrap();
        let line = serde_json::to_string(&ready["frame"]).unwrap();
        match relay(&line, &key) {
            BuilderLine::Relay { kind, frame } => {
                assert_eq!(kind, "ready");
                assert!(frame.get("k").is_none());
                assert!(!serde_json::to_string(&frame).unwrap().contains(key.wire()));
            }
            other => panic!("not relayed: {other:?}"),
        }
        let foreign = table(&v, "outbound")
            .iter()
            .find(|row| row["kind"] == "foreign")
            .unwrap();
        let line = serde_json::to_string(&foreign["frame"]).unwrap();
        assert_eq!(relay(&line, &key), BuilderLine::Foreign);
        assert!(matches!(relay("not json", &key), BuilderLine::Dropped(_)));
        assert!(matches!(
            relay(r#"{"v":1,"k":"x","type":"tool_call"}"#, &key),
            BuilderLine::Dropped(_)
        ));
    }

    #[test]
    fn the_panel_cannot_choose_the_key_or_the_type() {
        let key = ChannelKey::from_bytes(&[7u8; 32]);
        let mut fields = Map::new();
        fields.insert("k".into(), Value::from("f".repeat(64)));
        fields.insert("type".into(), Value::from("consent"));
        fields.insert(
            "turnId".into(),
            Value::from("3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b"),
        );
        let line = inbound_line(&key, "stop", fields).unwrap();
        let value: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(value["type"], "stop");
        assert!(key.matches(&value["k"]));
        assert_eq!(classify(check_inbound, &value, &key), "stop");
    }

    #[test]
    fn a_frame_the_contract_refuses_is_never_built() {
        let key = ChannelKey::from_bytes(&[7u8; 32]);
        let mut fields = Map::new();
        fields.insert(
            "id".into(),
            Value::from("3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b"),
        );
        fields.insert("text".into(), Value::from(""));
        assert!(inbound_line(&key, "message", fields).is_err());
        assert!(inbound_line(&key, "shutdown", Map::new()).is_err());
    }

    fn framed(key: &ChannelKey, fields: Value) -> Value {
        let mut frame = fields;
        let map = frame.as_object_mut().unwrap();
        map.insert("v".into(), Value::from(1));
        map.insert("k".into(), Value::from(key.wire()));
        frame
    }

    const UUID: &str = "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b";

    #[test]
    fn a_loss_that_could_not_be_counted_still_reaches_the_panel() {
        // DEC-1926 point 2: a data-loss card with an uncountable loss is still
        // drawn ("an unknown number"), so it must not be dropped here.
        let key = ChannelKey::from_bytes(&[3u8; 32]);
        let confirm = |count: Value| {
            framed(
                &key,
                serde_json::json!({
                    "type": "confirm", "planId": UUID, "planHash": "a".repeat(64),
                    "kind": "data-loss", "text": "Remove the phone column",
                    "losses": [{"what": "phone numbers", "count": count}],
                    "expiresAt": "2026-12-19T10:00:00Z"
                }),
            )
        };
        for count in [Value::Null, Value::from(0), Value::from(12)] {
            let line = serde_json::to_string(&confirm(count.clone())).unwrap();
            assert!(
                matches!(relay(&line, &key), BuilderLine::Relay { .. }),
                "count {count}"
            );
        }
        for count in [Value::from(-1), Value::from(1.5), Value::from("3")] {
            assert!(
                check_outbound(&confirm(count.clone())).is_err(),
                "count {count}"
            );
        }
    }

    #[test]
    fn the_second_round_frames_decode_as_the_contract_says() {
        let key = ChannelKey::from_bytes(&[4u8; 32]);
        let ok = |fields: Value| check_outbound(&framed(&key, fields));
        // `stopped` names its checkpoint, or not, but never a malformed one.
        let stopped =
            serde_json::json!({"type": "stopped", "turnId": UUID, "done": [], "notDone": []});
        assert!(ok(stopped.clone()).is_ok());
        let mut with = stopped.clone();
        with["checkpointId"] = Value::from(UUID);
        assert!(ok(with).is_ok());
        let mut bad = stopped;
        bad["checkpointId"] = Value::from("not-an-id");
        assert!(ok(bad).is_err());
        // A context entry no version holds has no `learnedAt`.
        assert!(ok(serde_json::json!({
            "type": "context", "id": UUID,
            "terms": [{"term": "client", "meaning": "a customer"}],
            "rules": [{"text": "Never call after 7pm"}]
        }))
        .is_ok());
        // `checked`, accepted and refused.
        assert!(ok(serde_json::json!({"type": "checked", "id": UUID, "ok": true})).is_ok());
        assert!(ok(serde_json::json!({
            "type": "checked", "id": UUID, "ok": false,
            "code": "provider-refused-key", "text": "This key was refused."
        }))
        .is_ok());
        assert!(ok(serde_json::json!({"type": "checked", "id": UUID, "ok": false})).is_err());
        assert!(ok(serde_json::json!({
            "type": "checked", "id": UUID, "ok": false, "code": "offline", "text": "x"
        }))
        .is_err());
        // The shell may write a `check`.
        let check = framed(&key, serde_json::json!({"type": "check", "id": UUID}));
        assert_eq!(check_inbound(&check).as_deref(), Ok("check"));
    }

    #[test]
    fn a_rename_is_built_with_an_id_and_a_name_within_the_contract_s_limit() {
        let key = ChannelKey::from_bytes(&[6u8; 32]);
        let rename = |id: &str, name: Value| {
            let mut fields = Map::new();
            fields.insert("id".into(), Value::from(id));
            fields.insert("name".into(), name);
            inbound_line(&key, "rename", fields)
        };
        let line = rename(UUID, Value::from("Atelier Soleil")).unwrap();
        let value: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(value["type"], "rename");
        assert_eq!(value["name"], "Atelier Soleil");
        assert!(key.matches(&value["k"]));
        assert_eq!(classify(check_inbound, &value, &key), "rename");
        // A name the app will refuse still crosses, up to the channel's limit:
        // the builder answers it with a sentence.
        assert!(rename(UUID, Value::from("x".repeat(BUILDER_RENAME_MAX_LENGTH))).is_ok());
        assert!(rename(UUID, Value::from("two\nlines")).is_ok());
        // Counted as the contract counts, in UTF-16 units: 500 emoji are 1,000.
        assert!(rename(UUID, Value::from("\u{1F319}".repeat(500))).is_ok());
        assert!(rename(UUID, Value::from("\u{1F319}".repeat(501))).is_err());
        // Refused before anything is written.
        assert!(rename(UUID, Value::from("")).is_err());
        assert!(rename(UUID, Value::from("x".repeat(BUILDER_RENAME_MAX_LENGTH + 1))).is_err());
        assert!(rename(UUID, Value::from(5)).is_err());
        assert!(rename("not-an-id", Value::from("Atelier")).is_err());
        assert!(rename(&UUID.to_uppercase(), Value::from("Atelier")).is_err());
        let mut no_name = Map::new();
        no_name.insert("id".into(), Value::from(UUID));
        assert!(inbound_line(&key, "rename", no_name).is_err());
        // The builder writes no `rename`, the shell no `renamed`.
        assert!(check_outbound(&value).is_err());
    }

    #[test]
    fn a_renamed_answer_reaches_the_panel_without_its_key() {
        let key = ChannelKey::from_bytes(&[8u8; 32]);
        let relayed =
            |fields: Value| relay(&serde_json::to_string(&framed(&key, fields)).unwrap(), &key);
        match relayed(serde_json::json!({"type": "renamed", "id": UUID, "ok": true})) {
            BuilderLine::Relay { kind, frame } => {
                assert_eq!(kind, "renamed");
                assert!(frame.get("k").is_none());
                assert_eq!(frame["id"], UUID);
            }
            other => panic!("not relayed: {other:?}"),
        }
        let refused = serde_json::json!({
            "type": "renamed", "id": UUID, "ok": false,
            "code": "invalid-name", "text": "A name fits on one line."
        });
        assert!(matches!(
            relayed(refused.clone()),
            BuilderLine::Relay { .. }
        ));
        let mut not_written = refused.clone();
        not_written["code"] = Value::from("not-written");
        assert!(matches!(relayed(not_written), BuilderLine::Relay { .. }));
        // Dropped: a refusal without its reason or sentence, a code of another
        // frame, an `ok` that is not a boolean, an id of the wrong shape.
        let mut no_text = refused.clone();
        no_text.as_object_mut().unwrap().remove("text");
        let mut other_code = refused.clone();
        other_code["code"] = Value::from("offline");
        let mut long_text = refused.clone();
        long_text["text"] = Value::from("x".repeat(501));
        for bad in [
            serde_json::json!({"type": "renamed", "id": UUID, "ok": false}),
            serde_json::json!({"type": "renamed", "id": UUID, "ok": "true"}),
            serde_json::json!({"type": "renamed", "id": "x", "ok": true}),
            serde_json::json!({"type": "renamed", "ok": true}),
            no_text,
            other_code,
            long_text,
        ] {
            assert!(
                matches!(relayed(bad.clone()), BuilderLine::Dropped(_)),
                "{bad}"
            );
        }
        // Another spawn's answer is never shown.
        let mut foreign = framed(
            &key,
            serde_json::json!({"type": "renamed", "id": UUID, "ok": true}),
        );
        foreign["k"] = Value::from("f".repeat(64));
        assert_eq!(
            relay(&serde_json::to_string(&foreign).unwrap(), &key),
            BuilderLine::Foreign
        );
    }

    #[test]
    fn the_rename_limit_is_the_contract_s() {
        let start = CONTRACT
            .find("inbound('rename', {")
            .expect("the contract declares the rename frame");
        let block = &CONTRACT[start..start + CONTRACT[start..].find("})\n").unwrap()];
        assert!(
            block.contains(&format!("Schema.isMaxLength({BUILDER_RENAME_MAX_LENGTH})")),
            "the rename frame's name limit is not {BUILDER_RENAME_MAX_LENGTH} in the contract"
        );
    }

    #[test]
    fn a_provider_frame_names_an_address_only_for_an_openai_compatible_key() {
        let key = ChannelKey::from_bytes(&[5u8; 32]);
        let provider =
            |p: Value| framed(&key, serde_json::json!({"type": "provider", "provider": p}));
        assert!(check_inbound(&provider(serde_json::json!({
            "kind": "anthropic", "model": "claude", "apiKey": "sk"
        })))
        .is_ok());
        assert!(check_inbound(&provider(serde_json::json!({
            "kind": "anthropic", "model": "claude", "apiKey": "sk",
            "baseUrl": "https://api.anthropic.com/v1"
        })))
        .is_err());
        assert!(check_inbound(&provider(serde_json::json!({
            "kind": "openai-compatible", "model": "m", "apiKey": "sk"
        })))
        .is_err());
        assert!(check_inbound(&provider(serde_json::json!({
            "kind": "openai-compatible", "model": "m", "apiKey": "sk",
            "baseUrl": "https://llm.example.com/v1"
        })))
        .is_ok());
        assert!(check_inbound(&provider(serde_json::json!({
            "kind": "ollama", "model": "ministral-3:8b", "baseUrl": "http://127.0.0.1:11434"
        })))
        .is_ok());
    }

    #[test]
    fn a_provider_frame_may_name_no_ai_but_never_nothing() {
        let key = ChannelKey::from_bytes(&[6u8; 32]);
        // `null`: no AI may be used, and the frame is the contract's.
        let none = framed(
            &key,
            serde_json::json!({"type": "provider", "provider": null}),
        );
        assert_eq!(check_inbound(&none).as_deref(), Ok("provider"));
        assert_eq!(classify(check_inbound, &none, &key), "provider");
        // The shell builds it as it builds every frame.
        let mut fields = Map::new();
        fields.insert("provider".into(), Value::Null);
        let line = inbound_line(&key, "provider", fields).unwrap();
        let value: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert!(value["provider"].is_null());
        // The key missing: refused, and never built.
        let missing = framed(&key, serde_json::json!({"type": "provider"}));
        assert!(check_inbound(&missing).is_err());
        assert_eq!(classify(check_inbound, &missing, &key), "invalid");
        assert!(inbound_line(&key, "provider", Map::new()).is_err());
        // The engine's two vectors for this rule, as its patch spells them,
        // until they land in the shared file.
        for (frame, kind) in [
            (
                serde_json::json!({"v": 1, "k": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", "type": "provider", "provider": null}),
                "provider",
            ),
            (
                serde_json::json!({"v": 1, "k": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", "type": "provider"}),
                "invalid",
            ),
        ] {
            let vectors_key = ChannelKey::parse(frame["k"].as_str().unwrap()).unwrap();
            assert_eq!(classify(check_inbound, &frame, &vectors_key), kind);
        }
    }

    #[test]
    fn a_reason_for_dropping_a_line_never_carries_a_field_value() {
        let key = crate::computer::ChannelKey::from_bytes(&[9u8; 32]);
        let secret = "sk-ant-very-secret-value";
        for frame in [
            serde_json::json!({"v": 1, "k": key.wire(), "type": secret}),
            serde_json::json!({"v": 1, "k": key.wire(), "type": "provider",
                "provider": {"kind": secret, "model": "m"}}),
            serde_json::json!({"v": 1, "k": key.wire(), "type": "say", "text": 5, "extra": secret}),
        ] {
            let line = serde_json::to_string(&frame).unwrap();
            if let BuilderLine::Dropped(reason) = relay(&line, &key) {
                assert!(!reason.contains(secret), "{reason}");
            }
            if let Err(reason) = check_inbound(&frame) {
                assert!(!reason.contains(secret), "{reason}");
            }
        }
        assert!(!crate::wire::one_of(&serde_json::json!(secret), &["a"])
            .unwrap_err()
            .contains(secret));
    }
}
