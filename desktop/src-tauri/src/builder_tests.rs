// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The builder host against a stub child: a small POSIX shell script that
//! speaks the contract the way `sovrium assist` will, so the plumbing is
//! proven before the verb exists.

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
    assert_eq!(book.accept(PLAN, PLAN_HASH, now), Ok(()));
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
/// with a `content` naming its type and whether it carried a token, and ends
/// when its stdin ends. Its first `content` counts the AI settings it can see.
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

#[test]
fn the_end_of_a_builder_is_told_only_during_a_request_it_did_not_finish() {
    // Idle: nothing to tell.
    let watch = RequestWatch::default();
    assert!(!watch.ended());
    // A request under way, then the process ends: told once.
    let watch = RequestWatch::default();
    watch.sent("message");
    assert!(watch.ended());
    assert!(!watch.ended());
    // A request the builder ended: nothing to tell.
    for last in ["done", "stopped", "error"] {
        let watch = RequestWatch::default();
        watch.sent("message");
        watch.relayed("progress");
        watch.relayed(last);
        assert!(!watch.ended(), "{last}");
    }
    // A read is not a request.
    let watch = RequestWatch::default();
    watch.sent("read");
    assert!(!watch.ended());
    // A request sent once the end was looked at: its sender tells, once.
    let watch = RequestWatch::default();
    assert!(!watch.ended());
    watch.sent("message");
    assert!(watch.missed());
    assert!(!watch.missed());
    // One the end already answered, or a builder still there: not missed.
    let watch = RequestWatch::default();
    watch.sent("message");
    assert!(!watch.missed());
    assert!(watch.ended());
    assert!(!watch.missed());
    // A message the writer refused opened nothing; a second one of a request
    // under way does not close it.
    let watch = RequestWatch::default();
    assert!(watch.sent("message"));
    watch.refused();
    assert!(!watch.ended());
    let watch = RequestWatch::default();
    assert!(watch.sent("message"));
    assert!(!watch.sent("message"));
    // The shell stopped it (a window closed): nothing to tell.
    let watch = RequestWatch::default();
    watch.sent("message");
    watch.stopping();
    assert!(!watch.ended());
}

#[test]
fn the_ended_frame_is_an_error_of_no_request_in_the_person_s_language() {
    let en = ended_frame("en");
    assert_eq!(en["type"], "error");
    assert_eq!(en["code"], "internal");
    assert!(en.get("turnId").is_none() && en.get("k").is_none());
    assert!(en["text"].as_str().unwrap().contains("Send it again"));
    let fr = ended_frame("fr");
    assert_ne!(fr["text"], en["text"]);
    // The frame's shape is the contract's own `error`.
    let key = ChannelKey::from_bytes(&[1u8; 32]);
    let mut keyed = en.clone();
    keyed["k"] = Value::from(key.wire());
    assert_eq!(
        builder_channel::check_outbound(&keyed).as_deref(),
        Ok("error")
    );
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
    let mut command = Command::new("/bin/sh");
    command.args(["-c", stub]);
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let sink: FrameSink = Box::new(move |kind, frame| {
        let _ = tx.lock().unwrap().send((kind.to_string(), frame));
    });
    let hello = Hello {
        locale: "en".into(),
        transcript_dir: std::env::temp_dir().join("sovrium-builder-test-dying"),
    };
    let env = builder_env(vec![("PATH".into(), "/usr/bin:/bin".into())]);
    let host = BuilderHost::spawn(command, env, "k3d9".into(), &hello, sink).unwrap();
    assert_eq!(host.provide(Stamp::settled(1), None), Ok(true));
    let mut fields = Map::new();
    fields.insert("id".into(), Value::from(TURN));
    fields.insert("text".into(), Value::from("Add a due date to invoices"));
    host.send("message", fields).unwrap();
    let (kind, frame) = next(&rx);
    assert_eq!(kind, "error");
    assert_eq!(frame["code"], "internal");
    assert!(frame.get("turnId").is_none());
    assert!(host.exited());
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

// --- The order of `provider` frames in the queue (R8 J) -------------------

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
