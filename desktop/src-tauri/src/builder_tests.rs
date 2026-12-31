// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The builder host against a stub child: a small POSIX shell script that
//! speaks the contract as `sovrium assist` does, so the plumbing is tested
//! without an engine.

use super::*;
use std::sync::mpsc;

const TURN: &str = "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const PLAN: &str = "c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5";
const PLAN_HASH: &str = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

#[test]
fn the_environment_keeps_what_runs_a_program_and_drops_every_ai_setting() {
    let parent: Vec<(OsString, OsString)> = [
        ("HOME", "/Users/camille"),
        ("PATH", "/usr/bin"),
        ("LC_CTYPE", "fr_FR.UTF-8"),
        ("OPENAI_API_KEY", "sk-a"),
        ("ANTHROPIC_API_KEY", "sk-b"),
        ("AI_PROVIDER", "openai"),
        ("OLLAMA_BASE_URL", "http://10.0.0.2:11434"),
        ("ECO_AI_PROVIDER_PRECEDENCE", "cloud"),
        ("SOVRIUM_BIND_HOST", "0.0.0.0"),
        ("BASE_URL", "https://example.com"),
        ("DATABASE_URL", "postgres://x"),
    ]
    .into_iter()
    .map(|(k, v)| (k.into(), v.into()))
    .collect();
    let env = builder_env(parent);
    let names: Vec<String> = env
        .iter()
        .map(|(k, _)| k.to_string_lossy().into_owned())
        .collect();
    assert!(names.contains(&"HOME".to_string()));
    assert!(names.contains(&"PATH".to_string()));
    assert!(names.contains(&"LC_CTYPE".to_string()));
    for dropped in [
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "AI_PROVIDER",
        "OLLAMA_BASE_URL",
        "ECO_AI_PROVIDER_PRECEDENCE",
        "SOVRIUM_BIND_HOST",
        "BASE_URL",
        "DATABASE_URL",
    ] {
        assert!(!names.contains(&dropped.to_string()), "{dropped} passed");
    }
    assert!(env
        .iter()
        .any(|(k, v)| k == "SOVRIUM_INSTALL_METHOD" && v == "desktop"));
}

#[test]
fn the_arguments_address_one_app_of_the_list() {
    let args = builder_args(Path::new("/x/apps.json"), "k3d9a1b2c3d4");
    assert_eq!(
        args,
        ["assist", "--apps", "/x/apps.json", "--app", "k3d9a1b2c3d4"]
            .map(OsString::from)
            .to_vec()
    );
}

#[test]
fn an_instant_parses_to_the_moment_it_names() {
    assert_eq!(parse_utc_instant("1970-01-01T00:00:00Z"), Some(UNIX_EPOCH));
    assert_eq!(
        parse_utc_instant("2026-12-19T21:00:00.5Z"),
        Some(UNIX_EPOCH + Duration::from_millis(1_797_714_000_500))
    );
    assert_eq!(parse_utc_instant("2026-12-19T21:00:00+01:00"), None);
}

fn confirm(expires: &str) -> Value {
    serde_json::json!({
        "v": 1, "type": "confirm", "planId": PLAN, "planHash": PLAN_HASH,
        "kind": "data-loss", "text": "Remove the phone column",
        "losses": [{ "what": "phone numbers", "count": 3 }], "expiresAt": expires
    })
}

#[test]
fn a_yes_is_accepted_once_for_the_plan_the_card_named() {
    let now = SystemTime::now();
    let mut book = ConsentBook::default();
    book.offer(&confirm("2999-01-01T00:00:00Z"), now);
    assert_eq!(
        book.accept(PLAN, &"0".repeat(64), now),
        Err(ConsentRefusal::OtherPlan)
    );
    // The mismatch took the card out: a second try finds nothing to agree to.
    assert_eq!(
        book.accept(PLAN, PLAN_HASH, now),
        Err(ConsentRefusal::Unknown)
    );

    book.offer(&confirm("2999-01-01T00:00:00Z"), now);
    assert_eq!(book.accept(PLAN, PLAN_HASH, now), Ok(true));
    assert_eq!(
        book.accept(PLAN, PLAN_HASH, now),
        Err(ConsentRefusal::Unknown)
    );
}

#[test]
fn a_yes_after_five_minutes_or_after_the_cards_own_time_is_refused() {
    let now = SystemTime::now();
    let mut book = ConsentBook::default();
    book.offer(&confirm("2999-01-01T00:00:00Z"), now);
    let late = now + Duration::from_millis(BUILDER_CONSENT_TTL_MS);
    assert_eq!(
        book.accept(PLAN, PLAN_HASH, late),
        Err(ConsentRefusal::Expired)
    );

    book.offer(&confirm("2001-01-01T00:00:00Z"), now);
    assert_eq!(
        book.accept(PLAN, PLAN_HASH, now),
        Err(ConsentRefusal::Expired)
    );
}

#[test]
fn a_declined_card_cannot_be_agreed_to_afterwards() {
    let now = SystemTime::now();
    let mut book = ConsentBook::default();
    book.offer(&confirm("2999-01-01T00:00:00Z"), now);
    book.decline(PLAN);
    assert_eq!(
        book.accept(PLAN, PLAN_HASH, now),
        Err(ConsentRefusal::Unknown)
    );
}

#[test]
fn a_minted_token_has_the_contracts_shape_and_two_differ() {
    let a = mint_token().unwrap();
    let b = mint_token().unwrap();
    assert!(wire::is_hex64(&a));
    assert_ne!(a, b);
}

/// A stub builder: reads `hello` and `provider`, writes a log line, a foreign
/// frame, `ready` and a `confirm` card, then answers each later stdin frame
/// with a `content` naming its type and whether it carried a token (a read of
/// the conversation with an empty one), and ends when its stdin ends. Its first `content` counts the AI settings it can see.
#[cfg(unix)]
const STUB: &str = r#"
IFS= read -r hello
k=$(printf '%s' "$hello" | sed -n 's/.*"k":"\([0-9a-f]*\)".*/\1/p')
IFS= read -r provider
leaked=$(env | grep -c -e '_API_KEY=' -e '^AI_PROVIDER=' -e '^OLLAMA_BASE_URL=')
case "$provider" in *'"type":"provider"'*) p=yes;; *) p=no;; esac
printf 'starting the assistant\n'
printf '{"v":1,"k":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff","type":"done","turnId":"%s"}\n' "$TURN"
printf '{"v":1,"k":"%s","type":"ready","app":{"name":"Atelier Lune","logo":null},"locale":"fr","provider":{"kind":"ollama","model":"ministral-3:8b"},"endpoint":null}\n' "$k"
printf '{"v":1,"k":"%s","type":"content","turnId":"%s","text":"leaked=%s provider=%s"}\n' "$k" "$TURN" "$leaked" "$p"
printf '{"v":1,"k":"%s","type":"confirm","planId":"%s","planHash":"%s","kind":"data-loss","text":"Remove the phone column","losses":[{"what":"phone numbers","count":3}],"expiresAt":"2999-01-01T00:00:00Z"}\n' "$k" "$PLAN" "$PLAN_HASH"
while IFS= read -r line; do
  t=$(printf '%s' "$line" | sed -n 's/.*"type":"\([a-z_]*\)".*/\1/p')
  case "$line" in *'"what":"conversation"'*)
    id=$(printf '%s' "$line" | sed -n 's/.*"id":"\([0-9a-f-]*\)".*/\1/p')
    printf '{"v":1,"k":"%s","type":"conversation","id":"%s","entries":[]}\n' "$k" "$id"
    continue;;
  esac
  case "$line" in *'"token":"'*) tok=yes;; *) tok=no;; esac
  printf '{"v":1,"k":"%s","type":"content","turnId":"%s","text":"got %s token=%s"}\n' "$k" "$TURN" "$t" "$tok"
done
"#;

#[cfg(unix)]
fn stub_provider() -> Map<String, Value> {
    crate::keys::provider_fields(
        &crate::keys::AiChoice {
            kind: "ollama".into(),
            model: "ministral-3:8b".into(),
            base_url: Some("http://127.0.0.1:11434".into()),
        },
        None,
    )
    .unwrap()
}

/// The stub, started, with no `provider` frame given yet.
#[cfg(unix)]
fn start_stub(
    parent_env: Vec<(OsString, OsString)>,
) -> (Arc<BuilderHost>, mpsc::Receiver<(String, Value)>) {
    let mut command = Command::new("/bin/sh");
    command.args(["-c", STUB]);
    let mut env = builder_env(parent_env);
    env.push(("TURN".into(), TURN.into()));
    env.push(("PLAN".into(), PLAN.into()));
    env.push(("PLAN_HASH".into(), PLAN_HASH.into()));
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let sink: FrameSink = Box::new(move |kind, frame| {
        let _ = tx.lock().unwrap().send((kind.to_string(), frame));
    });
    let hello = Hello {
        locale: "fr".into(),
        transcript_dir: std::env::temp_dir().join("sovrium-builder-test-transcript"),
    };
    let host =
        BuilderHost::spawn(command, env, "k3d9".into(), &hello, sink).expect("the stub starts");
    (host, rx)
}

#[cfg(unix)]
fn spawn_stub(
    parent_env: Vec<(OsString, OsString)>,
) -> (Arc<BuilderHost>, mpsc::Receiver<(String, Value)>) {
    let (host, rx) = start_stub(parent_env);
    assert_eq!(
        host.provide(Stamp::settled(1), Some(&stub_provider())),
        Ok(true)
    );
    (host, rx)
}

#[cfg(unix)]
fn next(rx: &mpsc::Receiver<(String, Value)>) -> (String, Value) {
    rx.recv_timeout(Duration::from_secs(10))
        .expect("the stub answered in time")
}

#[cfg(unix)]
#[test]
fn a_stub_builder_is_greeted_relayed_and_stopped() {
    let parent = vec![
        ("PATH".into(), "/usr/bin:/bin".into()),
        ("OPENAI_API_KEY".into(), "sk-from-the-shell".into()),
    ];
    let (host, rx) = spawn_stub(parent);

    // The log line and the foreign frame are not relayed: `ready` comes first,
    // without its key.
    let (kind, ready) = next(&rx);
    assert_eq!(kind, "ready");
    assert!(ready.get("k").is_none());
    assert_eq!(ready["app"]["name"], "Atelier Lune");

    // The builder saw no AI setting of the shell, and got its provider frame.
    let (_, content) = next(&rx);
    assert_eq!(content["text"], "leaked=0 provider=yes");

    let (kind, _) = next(&rx);
    assert_eq!(kind, "confirm");

    // A panel command becomes one frame on the builder's stdin.
    let mut fields = Map::new();
    fields.insert("turnId".into(), Value::from(TURN));
    host.send("stop", fields).unwrap();
    assert_eq!(next(&rx).1["text"], "got stop token=no");

    // A rename typed in Settings is one keyed `rename` frame on the same stdin.
    let fields = crate::builders::rename_fields(PLAN, " Atelier Soleil ");
    host.send("rename", fields).unwrap();
    assert_eq!(next(&rx).1["text"], "got rename token=no");
    // A blank name is refused before anything is written.
    assert!(host
        .send("rename", crate::builders::rename_fields(PLAN, "  "))
        .is_err());

    // The panel can neither write consent itself nor choose the plan hash.
    assert!(host.send("consent", Map::new()).is_err());
    assert!(host.consent(PLAN, &"0".repeat(64)).is_err());

    // A yes on the card the builder showed: the token is minted here and goes
    // straight to the builder.
    // The mismatch above took the card out, as a replayed yes would find it;
    // the stub shows its card once, so it is offered again as the pump does
    // on a new `confirm`.
    host.consents
        .lock()
        .unwrap()
        .offer(&confirm("2999-01-01T00:00:00Z"), SystemTime::now());
    host.consent(PLAN, PLAN_HASH).unwrap();
    assert_eq!(next(&rx).1["text"], "got consent token=yes");
    // Once only.
    assert!(host.consent(PLAN, PLAN_HASH).is_err());

    // Closing the window: stdin ends, the builder exits within the grace.
    let started = Instant::now();
    host.stop();
    assert!(host.exited());
    assert!(started.elapsed() < STOP_GRACE);
    assert!(host.send("stop", Map::new()).is_err());
}

#[cfg(unix)]
#[test]
fn a_panel_that_asks_late_gets_the_ready_of_the_builder_in_its_place() {
    let env = || vec![("PATH".into(), "/usr/bin:/bin".into())];
    let place = |running: &mut std::collections::HashMap<_, _>, host: &Arc<BuilderHost>| {
        crate::builders::take_place(running, "main", host.clone(), true)
    };
    let mut running = std::collections::HashMap::new();
    let (first, rx) = start_stub(env());
    place(&mut running, &first);
    assert_eq!(running["main"].ready(), None, "it has said nothing yet");
    first
        .provide(Stamp::settled(1), Some(&stub_provider()))
        .unwrap();
    let (kind, sent) = next(&rx);
    assert_eq!(kind, "ready");
    assert_eq!(running["main"].ready(), Some(sent), "as it was sent");

    // Replaced: the new one has said nothing yet, and the old one is stopped.
    let (second, _rx) = start_stub(env());
    let replaced = place(&mut running, &second).unwrap();
    replaced.stop();
    assert_eq!(running["main"].ready(), None);
    assert_eq!(first.ready(), None, "it has ended");
    second.stop();
}

/// A frame of request `turn`, as the watch reads it.
fn of(turn: &str) -> Value {
    serde_json::json!({ "turnId": turn })
}

/// Another request than [`TURN`].
const LATER_TURN: &str = "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d";

#[test]
fn the_end_of_a_builder_is_told_only_during_a_request_it_did_not_finish() {
    // Idle: nothing to tell.
    let watch = RequestWatch::default();
    assert_eq!(watch.ended(), vec![]);
    // A request under way, then the process ends: told once.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    assert_eq!(watch.ended(), vec![]);
    // A request the builder ended: nothing to tell.
    for last in ["done", "stopped", "error"] {
        let watch = RequestWatch::default();
        watch.sending(TURN);
        watch.relayed("progress", &of(TURN));
        watch.relayed(last, &of(TURN));
        assert_eq!(watch.ended(), vec![], "{last}");
    }
    // An error of no request gives the box back too: nothing left to tell.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("error", &serde_json::json!({}));
    assert_eq!(watch.ended(), vec![]);
    // An earlier request's stop, told again at the next start, ends nothing.
    let watch = RequestWatch::default();
    watch.sending(LATER_TURN);
    watch.relayed("stopped", &of(TURN));
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    // A request sent once the end was looked at: its sender tells, once.
    let watch = RequestWatch::default();
    assert_eq!(watch.ended(), vec![]);
    watch.sending(TURN);
    assert!(!watch.missed(LATER_TURN));
    assert!(watch.missed(TURN));
    assert!(!watch.missed(TURN));
    // One the end already answered, or a builder still there: not missed.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    assert!(!watch.missed(TURN));
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    assert!(!watch.missed(TURN));
    // A message the writer refused opened nothing; a second one of a request
    // under way does not close it.
    let watch = RequestWatch::default();
    assert!(watch.sending(TURN));
    watch.not_sent(TURN);
    assert_eq!(watch.ended(), vec![]);
    let watch = RequestWatch::default();
    assert!(watch.sending(TURN));
    assert!(!watch.sending(TURN));
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    // The shell stopped it (a window closed): nothing to tell.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.stopping();
    assert_eq!(watch.ended(), vec![]);
    // Unless its message was sent at that moment: its sender is answered, once.
    assert!(watch.missed(TURN));
    assert!(!watch.missed(TURN));
}

#[test]
fn a_request_that_changed_the_app_is_never_asked_for_again_when_the_builder_ends() {
    // A change, whatever came after it: ask only for what is missing.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("change", &of(TURN));
    watch.relayed("progress", &of(TURN));
    assert_eq!(watch.ended(), vec![Say::AssistantEndedAfterChange]);
    // No change: today's sentence.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("progress", &of(TURN));
    watch.relayed("content", &of(TURN));
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
}

#[test]
fn an_earlier_request_s_change_says_nothing_of_the_one_the_builder_ended_in() {
    // The earlier request finished, then the later one changed nothing.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("change", &of(TURN));
    watch.relayed("done", &of(TURN));
    watch.sending(LATER_TURN);
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    // The earlier one was left on its question: a new request replaces it, and
    // a change of the earlier one that comes late is not the new one's.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("change", &of(TURN));
    watch.relayed("question", &of(TURN));
    watch.sending(LATER_TURN);
    watch.relayed("change", &of(TURN));
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    // A change that names no request (a going back) is nobody's.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("change", &serde_json::json!({}));
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
}

#[test]
fn an_answer_continues_its_request_so_what_it_changed_stays_known() {
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("change", &of(TURN));
    watch.relayed("question", &of(TURN));
    // The answer goes under the request's own id.
    watch.sending(TURN);
    watch.relayed("progress", &of(TURN));
    assert_eq!(watch.ended(), vec![Say::AssistantEndedAfterChange]);
}

/// A frame of no request, as the ones of a going back are.
fn of_none() -> Value {
    serde_json::json!({})
}

#[test]
fn the_end_of_a_builder_is_told_during_a_going_back_until_it_said_how_it_ended() {
    // Pressed in History, or its card agreed to: told once.
    let watch = RequestWatch::default();
    watch.sending_back();
    // A builder started for it says `ready` first: that is not its end.
    watch.relayed("ready", &of_none());
    assert_eq!(watch.ended(), vec![Say::GoingBackEnded]);
    assert_eq!(watch.ended(), vec![]);
    // Its card, its error, or its line then `ready`: over.
    for last in [vec!["confirm"], vec!["error"], vec!["change", "ready"]] {
        let watch = RequestWatch::default();
        watch.sending_back();
        last.iter().for_each(|kind| watch.relayed(kind, &of_none()));
        assert_eq!(watch.ended(), vec![], "{last:?}");
    }
    // The card of a request says nothing of it.
    let watch = RequestWatch::default();
    watch.sending_back();
    watch.relayed("confirm", &of(TURN));
    assert_eq!(watch.ended(), vec![Say::GoingBackEnded]);
    // The shell stopped the builder: nothing to tell.
    let watch = RequestWatch::default();
    watch.sending_back();
    watch.stopping();
    assert_eq!(watch.ended(), vec![]);
    assert!(watch.missed_back());
    // One sent once the end was looked at: its sender tells, once, and the
    // request beside it is not taken for it.
    let watch = RequestWatch::default();
    assert_eq!(watch.ended(), vec![]);
    watch.sending(TURN);
    watch.sending_back();
    assert!(watch.missed_back());
    assert!(!watch.missed_back());
    assert!(watch.missed(TURN));
    // One the end already answered: not missed.
    let watch = RequestWatch::default();
    watch.sending_back();
    assert!(!watch.missed_back());
    assert_eq!(watch.ended(), vec![Say::GoingBackEnded]);
    assert!(!watch.missed_back());
}

#[test]
fn an_error_of_no_request_ends_a_going_back_and_never_the_request_beside_it() {
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.sending_back();
    // Both under way: the going back is told first, as the panel reads them.
    watch.relayed("error", &of_none());
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    let watch = RequestWatch::default();
    watch.sending_back();
    watch.sending(TURN);
    assert_eq!(
        watch.ended(),
        vec![Say::GoingBackEnded, Say::AssistantEnded]
    );
    // The error of the request leaves the going back.
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.sending_back();
    watch.relayed("error", &of(TURN));
    assert_eq!(watch.ended(), vec![Say::GoingBackEnded]);
}

#[test]
fn a_yes_that_came_too_late_ends_no_request() {
    let late = serde_json::json!({ "code": "consent-expired" });
    let watch = RequestWatch::default();
    watch.sending(TURN);
    watch.relayed("error", &late);
    assert_eq!(watch.ended(), vec![Say::AssistantEnded]);
    // Naming its request, which waited on the card, it ends that one.
    let mut its_own = late;
    its_own["turnId"] = Value::from(TURN);
    watch.sending(TURN);
    watch.relayed("error", &its_own);
    assert_eq!(watch.ended(), vec![]);
}

#[test]
fn the_ended_frame_is_an_error_of_no_request_in_the_person_s_language() {
    let en = ended_frame(Say::AssistantEnded, "en");
    assert_eq!(en["type"], "error");
    assert_eq!(en["code"], "internal");
    assert!(en.get("turnId").is_none() && en.get("k").is_none());
    assert_eq!(
        en["text"],
        "Sovrium stopped working on your request. Send it again."
    );
    assert_eq!(
        ended_frame(Say::AssistantEnded, "fr")["text"],
        "Sovrium n’a pas pu aller au bout de ta demande. Envoie-la de nouveau."
    );
    // After a change, never "send it again".
    let changed = ended_frame(Say::AssistantEndedAfterChange, "en");
    assert_eq!(
        changed["text"],
        "Sovrium stopped working on your request. What was done stays in your app, but something may be missing: ask only for what is missing."
    );
    assert_eq!(
        ended_frame(Say::AssistantEndedAfterChange, "fr")["text"],
        "Sovrium n’a pas pu aller au bout de ta demande. Ce qui a été fait reste dans ton app, mais il manque peut-être quelque chose : demande seulement ce qui manque."
    );
    // The frame's shape is the contract's own `error`.
    let key = ChannelKey::from_bytes(&[1u8; 32]);
    for mut keyed in [en, changed] {
        keyed["k"] = Value::from(key.wire());
        assert_eq!(
            builder_channel::check_outbound(&keyed).as_deref(),
            Ok("error")
        );
    }
}

/// A builder that takes the request, then dies before ending it.
#[cfg(unix)]
const DYING_STUB: &str = r#"
IFS= read -r hello
IFS= read -r provider
IFS= read -r line
exit 3
"#;

/// The same, its output closed a moment before it exits.
#[cfg(unix)]
const DYING_SLOWLY_STUB: &str = r#"
IFS= read -r hello
IFS= read -r provider
IFS= read -r line
exec 1>&-
sleep 0.4
exit 3
"#;

/// A builder that changes the app, asks a question, then dies on its answer.
#[cfg(unix)]
const DYING_AFTER_A_CHANGE_STUB: &str = r#"
IFS= read -r hello
k=$(printf '%s' "$hello" | sed -n 's/.*"k":"\([0-9a-f]*\)".*/\1/p')
IFS= read -r provider
IFS= read -r line
printf '{"v":1,"k":"%s","type":"change","turnId":"%s","changeId":"%s","text":"Added the page","touchedData":false}\n' "$k" "$TURN" "$PLAN"
printf '{"v":1,"k":"%s","type":"question","turnId":"%s","questionId":"%s","text":"Which color?","choices":[]}\n' "$k" "$TURN" "$PLAN"
IFS= read -r answer
exit 3
"#;

#[cfg(unix)]
fn start_dying(script: &str, locale: &str) -> (Arc<BuilderHost>, mpsc::Receiver<(String, Value)>) {
    let mut command = Command::new("/bin/sh");
    command.args(["-c", script]);
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let sink: FrameSink = Box::new(move |kind, frame| {
        let _ = tx.lock().unwrap().send((kind.to_string(), frame));
    });
    let hello = Hello {
        locale: locale.into(),
        transcript_dir: std::env::temp_dir().join("sovrium-builder-test-dying"),
    };
    let mut env = builder_env(vec![("PATH".into(), "/usr/bin:/bin".into())]);
    env.push(("TURN".into(), TURN.into()));
    env.push(("PLAN".into(), PLAN.into()));
    env.push(("PLAN_HASH".into(), PLAN_HASH.into()));
    let host = BuilderHost::spawn(command, env, "k3d9".into(), &hello, sink).unwrap();
    assert_eq!(host.provide(Stamp::settled(1), None), Ok(true));
    (host, rx)
}

#[cfg(unix)]
fn message(text: &str) -> Map<String, Value> {
    let mut fields = Map::new();
    fields.insert("id".into(), Value::from(TURN));
    fields.insert("text".into(), Value::from(text));
    fields
}

#[cfg(unix)]
#[test]
fn a_builder_that_dies_during_a_request_gives_the_panel_an_error_and_the_box_back() {
    the_panel_is_told_once_the_builder_ended(DYING_STUB);
}

#[cfg(unix)]
#[test]
fn the_panel_is_told_after_the_builder_exited_not_when_its_output_closed() {
    the_panel_is_told_once_the_builder_ended(DYING_SLOWLY_STUB);
}

#[cfg(unix)]
fn the_panel_is_told_once_the_builder_ended(stub: &str) {
    let (host, rx) = start_dying(stub, "en");
    host.send("message", message("Add a due date to invoices"))
        .unwrap();
    let (kind, frame) = next(&rx);
    assert_eq!(kind, "error");
    assert_eq!(frame, ended_frame(Say::AssistantEnded, "en"));
    assert!(host.exited());
}

#[cfg(unix)]
#[test]
fn a_builder_that_dies_after_a_change_and_an_answer_asks_only_for_what_is_missing() {
    for locale in ["en", "fr"] {
        let (host, rx) = start_dying(DYING_AFTER_A_CHANGE_STUB, locale);
        host.send("message", message("Add a page for my prices"))
            .unwrap();
        assert_eq!(next(&rx).0, "change");
        assert_eq!(next(&rx).0, "question");
        let mut answer = message("Blue");
        answer.insert("inReplyTo".into(), Value::from(PLAN));
        host.send("message", answer).unwrap();
        let (kind, frame) = next(&rx);
        assert_eq!(kind, "error");
        assert_eq!(frame, ended_frame(Say::AssistantEndedAfterChange, locale));
    }
}

/// A builder that asks before going back, then dies on the yes.
#[cfg(unix)]
const DYING_ON_A_YES_STUB: &str = r#"
IFS= read -r hello
k=$(printf '%s' "$hello" | sed -n 's/.*"k":"\([0-9a-f]*\)".*/\1/p')
IFS= read -r provider
IFS= read -r restore
printf '{"v":1,"k":"%s","type":"confirm","planId":"%s","planHash":"%s","kind":"restore","text":"Go back?","losses":[],"expiresAt":"2999-01-01T00:00:00Z"}\n' "$k" "$PLAN" "$PLAN_HASH"
IFS= read -r consent
exit 3
"#;

#[cfg(unix)]
#[test]
fn a_builder_that_dies_during_a_going_back_sends_the_person_to_history() {
    let back = || {
        let mut fields = Map::new();
        fields.insert("checkpointId".into(), Value::from(PLAN));
        fields
    };
    for (locale, words) in [
        ("en", "Sovrium stopped while your app was going back. Look in History: the line on top says how far it went. If it has no new line, go back again."),
        ("fr", "Sovrium s’est arrêté pendant que ton app revenait en arrière. Regarde dans l’Historique : la ligne du haut dit où il en est. S’il n’y a pas de nouvelle ligne, recommence."),
    ] {
        // Before its card.
        let (host, rx) = start_dying(DYING_STUB, locale);
        host.send("restore", back()).unwrap();
        let (kind, frame) = next(&rx);
        assert_eq!((kind.as_str(), &frame["text"]), ("error", &Value::from(words)));
        assert!(frame.get("turnId").is_none());
        // After the yes to it.
        let (host, rx) = start_dying(DYING_ON_A_YES_STUB, locale);
        host.send("restore", back()).unwrap();
        assert_eq!(next(&rx).0, "confirm");
        host.consent(PLAN, PLAN_HASH).unwrap();
        assert_eq!(next(&rx).1, ended_frame(Say::GoingBackEnded, locale));
    }
}

// ---------------------------------------------------------------------------
// The queue: order, the latest AI, and a builder that stopped reading
// ---------------------------------------------------------------------------

#[cfg(unix)]
fn ready_and_first_content(rx: &mpsc::Receiver<(String, Value)>) -> Value {
    assert_eq!(next(rx).0, "ready");
    next(rx).1
}

#[cfg(unix)]
#[test]
fn nothing_after_hello_reaches_a_builder_before_its_first_ai_frame() {
    let (host, rx) = start_stub(vec![("PATH".into(), "/usr/bin:/bin".into())]);
    // A command sent before the first frame is given waits behind it.
    let mut fields = Map::new();
    fields.insert("turnId".into(), Value::from(TURN));
    host.send("stop", fields).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert!(rx.try_recv().is_err(), "the builder read only `hello`");
    assert_eq!(host.provide(Stamp::settled(1), None), Ok(true));
    // Its second line was the `provider` frame, then the command.
    assert_eq!(
        ready_and_first_content(&rx)["text"],
        "leaked=0 provider=yes"
    );
    assert_eq!(next(&rx).0, "confirm");
    assert_eq!(next(&rx).1["text"], "got stop token=no");
    host.stop();
}

#[cfg(unix)]
#[test]
fn a_builder_takes_no_ai_and_never_an_older_frame() {
    let (host, rx) = spawn_stub(vec![("PATH".into(), "/usr/bin:/bin".into())]);
    ready_and_first_content(&rx);
    assert_eq!(next(&rx).0, "confirm");
    // "No AI": written as `provider: null`.
    assert_eq!(host.provide(Stamp::withdraw(5), None), Ok(true));
    assert_eq!(next(&rx).1["text"], "got provider token=no");
    // The same again at the same place: taken, no second line.
    assert_eq!(host.provide(Stamp::settled(5), None), Ok(false));
    // An older frame, however late it comes, is dropped.
    assert_eq!(
        host.provide(Stamp::settled(4), Some(&stub_provider())),
        Ok(false)
    );
    // A later one is written.
    assert_eq!(
        host.provide(Stamp::settled(6), Some(&stub_provider())),
        Ok(true)
    );
    assert_eq!(next(&rx).1["text"], "got provider token=no");
    assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());
    // The panel cannot hand it one itself.
    assert!(host.send("provider", stub_provider()).is_err());
    host.stop();
}

#[test]
fn the_take_rule_orders_by_place_then_drop_before_read() {
    use ProviderTake::*;
    assert_eq!(provider_take(None, Stamp::settled(1), true), Write);
    let held = Some((Stamp::settled(3), false));
    assert_eq!(provider_take(held, Stamp::settled(3), false), Stale);
    assert_eq!(provider_take(held, Stamp::withdraw(3), true), Stale);
    assert_eq!(provider_take(held, Stamp::withdraw(4), true), Write);
    let none = Some((Stamp::withdraw(4), true));
    assert_eq!(provider_take(none, Stamp::settled(4), true), Unchanged);
    assert_eq!(provider_take(none, Stamp::settled(4), false), Write);
    assert!(Stamp::withdraw(4) < Stamp::settled(4));
    assert!(Stamp::settled(4) < Stamp::withdraw(5));
}

/// A builder that never reads its stdin.
#[cfg(unix)]
fn spawn_deaf() -> Arc<BuilderHost> {
    let mut command = Command::new("/bin/sh");
    command.args(["-c", "exec sleep 60"]);
    let hello = Hello {
        locale: "en".into(),
        transcript_dir: std::env::temp_dir().join("sovrium-builder-test-deaf"),
    };
    let env = builder_env(vec![("PATH".into(), "/usr/bin:/bin".into())]);
    BuilderHost::spawn(command, env, "deaf".into(), &hello, Box::new(|_, _| {})).unwrap()
}

#[cfg(unix)]
#[test]
fn a_builder_that_stops_reading_holds_up_nobody() {
    let deaf = spawn_deaf();
    let started = Instant::now();
    assert_eq!(deaf.provide(Stamp::settled(1), None), Ok(true));
    // Far more than a pipe holds: its writing thread is stuck on it.
    for _ in 0..64 {
        let mut fields = Map::new();
        fields.insert("id".into(), Value::from(TURN));
        fields.insert("text".into(), Value::from("x".repeat(8000)));
        deaf.send("message", fields).unwrap();
    }
    // A new AI for it is taken at once, in place of nothing written yet.
    assert!(deaf
        .provide(Stamp::settled(2), Some(&stub_provider()))
        .is_ok());
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "handing frames to a builder that stopped reading never waits"
    );

    // Another builder, opened now, gets its frames and answers.
    let opened = Instant::now();
    let (other, rx) = spawn_stub(vec![("PATH".into(), "/usr/bin:/bin".into())]);
    assert_eq!(
        ready_and_first_content(&rx)["text"],
        "leaked=0 provider=yes"
    );
    assert_eq!(next(&rx).0, "confirm");
    assert_eq!(other.provide(Stamp::settled(3), None), Ok(true));
    assert_eq!(next(&rx).1["text"], "got provider token=no");
    assert!(opened.elapsed() < Duration::from_secs(5));
    other.stop();

    // Stopping it is not held up either: the kill ends its writing thread.
    let stopping = Instant::now();
    deaf.stop();
    assert!(deaf.exited());
    assert!(stopping.elapsed() < STOP_GRACE + Duration::from_secs(2));
    assert!(deaf.send("stop", Map::new()).is_err());
}

// --- The order of `provider` frames in the queue ----------------------------

/// A writer as a builder starts it: `hello`, then the first frame's place.
fn started_writer() -> Writer {
    let writer = Writer::default();
    {
        let mut outbox = writer.outbox();
        outbox
            .queue
            .push_back(Pending::Line(zeroize::Zeroizing::new("hello".into())));
        outbox.queue.push_back(Pending::Provider(None));
    }
    writer
}

fn line(text: &str) -> zeroize::Zeroizing<String> {
    zeroize::Zeroizing::new(text.to_string())
}

/// Every line the writing thread would write, in order, the queue drained.
fn written(writer: &Writer) -> Vec<String> {
    let mut outbox = writer.outbox();
    std::iter::from_fn(|| outbox.next_line().map(|l| l.to_string())).collect()
}

#[test]
fn a_waiting_no_ai_reaches_the_builder_before_a_later_ai() {
    let writer = started_writer();
    assert!(writer
        .offer_provider(Stamp::withdraw(1), true, line("no AI"))
        .unwrap());
    assert!(writer
        .offer_provider(Stamp::settled(1), false, line("B"))
        .unwrap());
    assert_eq!(written(&writer), ["hello", "no AI", "B"]);
}

#[test]
fn a_waiting_no_ai_is_kept_after_a_first_ai_too() {
    let writer = started_writer();
    writer
        .offer_provider(Stamp::settled(1), false, line("A"))
        .unwrap();
    writer
        .offer_provider(Stamp::withdraw(2), true, line("no AI"))
        .unwrap();
    writer
        .offer_provider(Stamp::settled(2), false, line("B"))
        .unwrap();
    // A, never used, gives way to "no AI"; "no AI" is never given way to B.
    assert_eq!(written(&writer), ["hello", "no AI", "B"]);
}

#[test]
fn a_line_queued_under_one_ai_never_reaches_the_builder_under_a_later_one() {
    let writer = started_writer();
    writer
        .offer_provider(Stamp::settled(1), false, line("A"))
        .unwrap();
    writer.push(line("message")).unwrap();
    writer
        .offer_provider(Stamp::settled(2), false, line("B"))
        .unwrap();
    assert_eq!(written(&writer), ["hello", "A", "message", "B"]);
}

#[test]
fn two_ais_waiting_in_a_row_are_merged_into_the_latest() {
    let writer = started_writer();
    writer
        .offer_provider(Stamp::settled(1), false, line("A"))
        .unwrap();
    writer
        .offer_provider(Stamp::settled(2), false, line("B"))
        .unwrap();
    writer
        .offer_provider(Stamp::settled(3), false, line("C"))
        .unwrap();
    assert_eq!(written(&writer), ["hello", "C"]);
    // A line waits for the first frame's place, and goes after it.
    let writer = started_writer();
    writer.push(line("message")).unwrap();
    assert_eq!(written(&writer), ["hello"]);
    writer
        .offer_provider(Stamp::settled(1), false, line("A"))
        .unwrap();
    assert_eq!(written(&writer), ["A", "message"]);
}

// --- Whether it is done, as an update asks ----------------------------------

#[test]
fn only_an_answered_read_proves_the_frames_before_it_done() {
    let start = Instant::now();
    let mut work = Work::default();
    assert!(work.done(), "nothing was asked of it");
    for kind in ["stop", "decline", "read", "provider"] {
        work.sent(kind);
        assert!(work.done(), "{kind} gives it nothing to do");
    }
    for kind in ["message", "finish", "consent", "restore", "rename"] {
        let mut work = Work::default();
        work.sent(kind);
        assert!(!work.done(), "{kind}");
    }

    work.sent("restore");
    assert!(work.must_ask(start));
    work.asked("a".into(), start);
    assert!(!work.must_ask(start), "one read is enough");
    // Something more was asked meanwhile: the first read does not cover it.
    work.sent("message");
    assert!(work.must_ask(start));
    work.asked("b".into(), start);
    assert!(!work.answered("someone-else-s"));
    assert!(work.answered("a"));
    assert!(!work.done());
    assert!(work.answered("b"));
    assert!(work.done());
    assert!(!work.answered("b"), "once only");
}

#[test]
fn a_read_that_is_never_answered_is_asked_again() {
    let start = Instant::now();
    let mut work = Work::default();
    work.sent("message");
    work.asked("lost".into(), start);
    assert!(!work.must_ask(start + ASK_AGAIN / 2));
    assert!(work.must_ask(start + ASK_AGAIN));
    work.asked("again".into(), start + ASK_AGAIN);
    // The later answer clears the lost one with it.
    assert!(work.answered("again"));
    assert!(work.done() && work.asked.is_empty());
}

#[cfg(unix)]
#[test]
fn a_builder_is_idle_once_it_has_done_what_it_was_given() {
    let (host, rx) = spawn_stub(vec![("PATH".into(), "/usr/bin:/bin".into())]);
    for expected in ["ready", "content", "confirm"] {
        assert_eq!(next(&rx).0, expected);
    }
    assert!(host.idle(), "it was given nothing yet");

    let mut fields = Map::new();
    fields.insert("turnId".into(), Value::from(TURN));
    host.send("finish", fields).unwrap();
    assert!(!host.idle(), "the first look only asks");
    assert_eq!(next(&rx).1["text"], "got finish token=no");
    let deadline = Instant::now() + Duration::from_secs(10);
    while !host.idle() {
        assert!(Instant::now() < deadline, "it never said it was done");
        std::thread::sleep(Duration::from_millis(10));
    }

    // The panel did not ask: it hears nothing of it, and still gets the
    // conversation it asks for itself.
    let mut fields = Map::new();
    fields.insert("id".into(), Value::from(TURN));
    fields.insert("what".into(), Value::from("conversation"));
    host.send("read", fields).unwrap();
    let (kind, frame) = next(&rx);
    assert_eq!(
        (kind.as_str(), &frame["id"]),
        ("conversation", &Value::from(TURN))
    );

    host.stop();
    assert!(host.idle(), "a builder that ended holds nothing up");
}
