// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Quick actions on the machine: the store, the request to the app's own
//! server, the tray items and the one global shortcut (ADR-115 W5). The
//! decisions are in `quick_actions.rs`; why nothing here touches the config,
//! and whose rights a run uses, is in its module docs.
//!
//! # Threads
//!
//! Every request to the engine runs on a thread of its own: reading the
//! webview's cookies waits on the webview, and doing that on the main thread
//! waits on itself. Registering a shortcut is posted to the main thread by the
//! plugin, which runs it inline when already there.
//!
//! # One press, one run
//!
//! A run of an automation still in flight from this shell ignores a second
//! press of the same action (a held key, a double click): a person who meant
//! two runs presses again once the first notice is in.
//!
//! # What is not measured
//!
//! The shortcut was never pressed in a real session, and "taken" is read off
//! the system refusing to register it: whether macOS refuses a combination
//! another app holds, rather than accepting it silently, is owed (ADR-115 W5).

use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::str::FromStr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_store::StoreExt;

use crate::computer_host::{app_key, subtitle_for};
use crate::notifications::{self, Notice};
use crate::quick_actions::{
    self, choose_tray, cookie_header, http_request, parse_http_response, parse_origin,
    read_trigger_answer, startable_actions, trigger_path, AppQuickActions, ChoiceRefusal,
    LoopbackOrigin, QuickStore, RunOutcome, ShortcutChoice, StartableAction,
};
use crate::sidecar::{self, ShellState};

/// How long reading the list may take.
const LIST_WAIT: Duration = Duration::from_secs(5);
/// How long a start may take before the notice says it carries on. The
/// engine answers `202` on its own budget first; this is the shell's floor.
const RUN_WAIT: Duration = Duration::from_secs(60);
const CONNECT_WAIT: Duration = Duration::from_secs(2);
const NOTICE_WAIT: Duration = Duration::from_secs(5);

/// The wording the shell writes itself. `product-surface-pilot` owns it.
mod copy {
    // The notice's title is the action's label and its subtitle the app's
    // name, so each line says only how the start went. A line used alone ends
    // on a full stop; one the caller joins to another (`FAILED`, `NOT_RUN`,
    // `RUNNING`) does not, since the caller adds it.
    pub const DONE: &str = "Done.";
    /// Followed by a space and `SEE_THE_APP`.
    pub const DONE_WITH_ERRORS: &str = "Done, but some steps failed.";
    pub const FAILED: &str = "It did not finish";
    pub const NOT_RUN: &str = "It did not run";
    pub const WAITING: &str = "Started, and waiting for an approval or a delay.";
    pub const RUNNING: &str = "Started, and still running";
    pub const NOT_FOUND: &str =
        "Not started: you can no longer start this action from here. Open the app to check.";
    pub const SIGNED_OUT: &str = "Not started: sign in to the app in Sovrium's window first.";
    pub const NOT_SERVING: &str = "Not started: the app is not running. Start it in Sovrium first.";
    pub const UNREACHABLE: &str = "Not started: the app did not answer. Try again in a moment.";
    pub const NEEDS_INPUT: &str = "It needs some information first, so Sovrium opened the app.";
    pub const SEE_THE_APP: &str = "The app's run history has the details.";
    pub const LIST_NOT_SERVING: &str = "The app is not running. Resume it, then try again.";
    pub const LIST_UNREADABLE: &str =
        "The app did not say which actions it has. Try again in a moment.";
    pub fn too_many(max: usize) -> String {
        format!("The menu holds at most {max} actions.")
    }
    pub fn not_startable(name: &str) -> String {
        format!("\"{name}\" is not an action you can start from here.")
    }
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

pub fn load_store<R: Runtime>(app: &AppHandle<R>) -> QuickStore {
    app.store(quick_actions::STORE_FILE)
        .ok()
        .and_then(|store| store.get(quick_actions::STORE_KEY))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

fn save_store<R: Runtime>(app: &AppHandle<R>, value: &QuickStore) -> Result<(), String> {
    let store = app
        .store(quick_actions::STORE_FILE)
        .map_err(|e| e.to_string())?;
    store.set(
        quick_actions::STORE_KEY,
        serde_json::to_value(value).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())
}

/// The open app's key, or `None` when no app is open.
fn open_app_key<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    sidecar::snapshot(app)
        .project
        .map(|project| app_key(&project.dir))
}

/// The open app's quick actions; empty when no app is open.
pub fn current<R: Runtime>(app: &AppHandle<R>) -> AppQuickActions {
    open_app_key(app)
        .map(|key| load_store(app).app(&key))
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// The app's own server
// ---------------------------------------------------------------------------

/// Why a request to the app could not be made or read.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Unreached {
    /// No app open, or its server is not serving.
    NotServing,
    /// It was asked and did not answer in time; `sent` when the request went
    /// out whole first.
    Silent { sent: bool },
    /// Anything else, for the log.
    Broken(String),
}

/// The serving app's origin.
fn serving_origin<R: Runtime>(app: &AppHandle<R>) -> Result<LoopbackOrigin, Unreached> {
    match sidecar::snapshot(app).state {
        ShellState::Serving { origin, .. } => {
            parse_origin(&origin).ok_or_else(|| Unreached::Broken(format!("origin {origin}")))
        }
        _ => Err(Unreached::NotServing),
    }
}

/// The `Cookie` header for the app `main` shows: the session of the person
/// signed in there, read from the app's own pane, the only webview whose store
/// holds it. Read again for each request and kept nowhere. Called off the main
/// thread only.
fn session_cookie<R: Runtime>(app: &AppHandle<R>, origin: &LoopbackOrigin) -> Option<String> {
    let project = sidecar::snapshot(app).project?;
    let (port, name, value) = crate::app_pane::session_cookie_for(app, &project.dir)?;
    // The pane of an engine since replaced: its session is not sent elsewhere.
    if port != origin.port {
        return None;
    }
    cookie_header(&[(name, value)])
}

/// One request to the app on loopback, read whole.
fn ask(origin: &LoopbackOrigin, request: &str, wait: Duration) -> Result<(u16, String), Unreached> {
    let addr = SocketAddr::new(origin.ip, origin.port);
    let mut stream = TcpStream::connect_timeout(&addr, CONNECT_WAIT)
        .map_err(|e| Unreached::Broken(format!("connect: {e}")))?;
    stream
        .set_write_timeout(Some(CONNECT_WAIT))
        .and_then(|()| stream.set_read_timeout(Some(wait)))
        .map_err(|e| Unreached::Broken(format!("socket: {e}")))?;
    stream
        .write_all(request.as_bytes())
        .map_err(|_| Unreached::Silent { sent: false })?;
    let mut raw = Vec::new();
    let read = stream
        .take(quick_actions::MAX_RESPONSE_BYTES as u64)
        .read_to_end(&mut raw);
    match read {
        Ok(_) => {}
        Err(e)
            if matches!(
                e.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
            ) =>
        {
            return Err(Unreached::Silent { sent: true })
        }
        Err(e) => return Err(Unreached::Broken(format!("read: {e}"))),
    }
    parse_http_response(&raw).ok_or_else(|| Unreached::Broken("not an HTTP answer".into()))
}

/// Whether someone is signed in to the open app in the shell's main window:
/// `None` when the app is not serving (nothing could be asked), else what the
/// app's own session route answers for the session in that window's pane.
fn signed_in<R: Runtime>(app: &AppHandle<R>) -> Option<bool> {
    let origin = serving_origin(app).ok()?;
    let Some(cookie) = session_cookie(app, &origin) else {
        return Some(false);
    };
    let request = http_request("GET", &origin, "/api/auth/get-session", Some(&cookie), None);
    match ask(&origin, &request, LIST_WAIT) {
        Ok((status, body)) => Some(quick_actions::is_signed_in_answer(status, &body)),
        Err(error) => {
            log::warn!("quick actions: the session could not be read: {error:?}");
            None
        }
    }
}

/// The automations the signed-in person may start by hand in the open app.
fn startable<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<StartableAction>, Unreached> {
    let origin = serving_origin(app)?;
    let cookie = session_cookie(app, &origin);
    let request = http_request("GET", &origin, "/api/automations", cookie.as_deref(), None);
    let (status, body) = ask(&origin, &request, LIST_WAIT)?;
    match status {
        200 => Ok(startable_actions(
            &serde_json::from_str(&body).unwrap_or(serde_json::Value::Null),
        )),
        // Signed out lists nothing rather than refusing; anything else is a
        // fault to log, never a list.
        other => Err(Unreached::Broken(format!("the list answered {other}"))),
    }
}

// ---------------------------------------------------------------------------
// The settings window
// ---------------------------------------------------------------------------

/// What the settings window shows for the open app.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickActionsView {
    /// `false` when the app is not serving, so nothing could be listed: the
    /// stored choices are still shown.
    pub listed: bool,
    /// What the signed-in person may start by hand now. Empty when signed
    /// out, or when the app has no manual automation.
    pub available: Vec<StartableAction>,
    pub tray: Vec<quick_actions::TrayItem>,
    pub shortcut: Option<ShortcutChoice>,
    pub tray_max: usize,
    /// Whether someone is signed in to the app in Sovrium's window: `true`,
    /// `false`, or `null` when the app is not serving or did not answer. With
    /// it the window tells "signed out" from "this action was removed" when a
    /// stored choice is missing from `available`.
    pub signed_in: Option<bool>,
}

/// The event the settings window listens to: the quick actions may have
/// changed (a choice was stored, or the app started, stopped or changed). No
/// payload; the window reads the view again. An edit of the app's
/// configuration while it runs is not seen by the shell and sends nothing.
pub const QUICK_ACTIONS_EVENT: &str = "sovrium://quick-actions";

pub fn read_view<R: Runtime>(app: &AppHandle<R>) -> Result<QuickActionsView, String> {
    open_app_key(app).ok_or_else(|| "No project is open.".to_string())?;
    let stored = current(app);
    let (listed, available) = match startable(app) {
        Ok(available) => (true, available),
        Err(Unreached::NotServing) => (false, Vec::new()),
        Err(other) => {
            log::warn!("quick actions: the list could not be read: {other:?}");
            (false, Vec::new())
        }
    };
    Ok(QuickActionsView {
        listed,
        available,
        tray: stored.tray,
        shortcut: stored.shortcut,
        tray_max: quick_actions::TRAY_MAX,
        signed_in: signed_in(app),
    })
}

/// Put exactly `names` in the tray, in that order. Each must be one the
/// person may start by hand now, so the app must be serving.
pub fn set_tray<R: Runtime>(
    app: &AppHandle<R>,
    names: Vec<String>,
) -> Result<QuickActionsView, String> {
    let key = open_app_key(app).ok_or_else(|| "No project is open.".to_string())?;
    let chosen = if names.is_empty() {
        Vec::new()
    } else {
        let available = startable(app).map_err(list_refusal)?;
        choose_tray(&available, &names).map_err(|refusal| match refusal {
            ChoiceRefusal::TooMany => copy::too_many(quick_actions::TRAY_MAX),
            ChoiceRefusal::NotStartable(name) => copy::not_startable(&name),
        })?
    };
    let mut store = load_store(app);
    store.set_tray(&key, chosen);
    save_store(app, &store)?;
    crate::tray::refresh(app);
    let _ = app.emit(QUICK_ACTIONS_EVENT, ());
    read_view(app)
}

/// The sentence the settings window shows when the list could not be read;
/// the cause goes to the log, never into the sentence.
fn list_refusal(error: Unreached) -> String {
    match error {
        Unreached::NotServing => copy::LIST_NOT_SERVING.to_string(),
        other => {
            log::warn!("quick actions: the list could not be read: {other:?}");
            copy::LIST_UNREADABLE.to_string()
        }
    }
}

/// How setting the shortcut went.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "outcome")]
pub enum ShortcutOutcome {
    /// Stored and registered.
    Set,
    /// Not a combination the shell reads, or one without a modifier (a bare
    /// key would be taken from every app the person types in).
    Invalid,
    /// The system refused to register it: most likely another app holds it.
    Taken,
    /// Not an automation the person may start by hand.
    NotStartable,
}

/// The combination, if it is one the shell will register.
fn parse_accelerator(accelerator: &str) -> Option<tauri_plugin_global_shortcut::Shortcut> {
    use tauri_plugin_global_shortcut::{Modifiers, Shortcut};
    let shortcut = Shortcut::from_str(accelerator.trim()).ok()?;
    let held = Modifiers::SUPER | Modifiers::CONTROL | Modifiers::ALT | Modifiers::META;
    shortcut.mods.intersects(held).then_some(shortcut)
}

/// Bind `accelerator` to `automation` for the open app, or clear the
/// shortcut when `choice` is `None`.
pub fn set_shortcut<R: Runtime>(
    app: &AppHandle<R>,
    choice: Option<ShortcutChoice>,
) -> Result<ShortcutOutcome, String> {
    let key = open_app_key(app).ok_or_else(|| "No project is open.".to_string())?;
    let Some(choice) = choice else {
        let mut store = load_store(app);
        store.set_shortcut(&key, None);
        save_store(app, &store)?;
        sync_shortcut(app);
        let _ = app.emit(QUICK_ACTIONS_EVENT, ());
        return Ok(ShortcutOutcome::Set);
    };
    let Some(shortcut) = parse_accelerator(&choice.accelerator) else {
        return Ok(ShortcutOutcome::Invalid);
    };
    let available = startable(app).map_err(list_refusal)?;
    let Some(action) = available.iter().find(|a| a.name == choice.automation) else {
        return Ok(ShortcutOutcome::NotStartable);
    };
    let label = Some(action.label.clone());
    if !register(app, Some(shortcut)) {
        sync_shortcut(app);
        return Ok(ShortcutOutcome::Taken);
    }
    let mut store = load_store(app);
    store.set_shortcut(
        &key,
        Some(ShortcutChoice {
            accelerator: choice.accelerator.trim().to_string(),
            automation: choice.automation,
            label,
        }),
    );
    save_store(app, &store)?;
    let _ = app.emit(QUICK_ACTIONS_EVENT, ());
    Ok(ShortcutOutcome::Set)
}

// ---------------------------------------------------------------------------
// The one registered shortcut
// ---------------------------------------------------------------------------

/// The combination registered now, if any, so a state change that keeps it
/// does not unregister and register it again.
#[derive(Default)]
pub struct RegisteredShortcut(Mutex<Option<tauri_plugin_global_shortcut::Shortcut>>);

/// Make the registered shortcut the open app's, whatever it was: none when no
/// app is open or it has none. Called on every shell state change.
pub fn sync_shortcut<R: Runtime>(app: &AppHandle<R>) {
    // Every shell state change passes here: the window reads its view again.
    let _ = app.emit(QUICK_ACTIONS_EVENT, ());
    let wanted = current(app)
        .shortcut
        .and_then(|choice| parse_accelerator(&choice.accelerator));
    let registered = app
        .try_state::<RegisteredShortcut>()
        .and_then(|state| state.0.lock().ok().map(|guard| *guard))
        .flatten();
    if registered != wanted && !register(app, wanted) {
        log::warn!("quick actions: the open app's shortcut could not be registered");
    }
}

/// Replace the registered shortcut by `wanted`. `false` when the system
/// refused it; the shell then holds none.
fn register<R: Runtime>(
    app: &AppHandle<R>,
    wanted: Option<tauri_plugin_global_shortcut::Shortcut>,
) -> bool {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let Some(state) = app.try_state::<RegisteredShortcut>() else {
        return false;
    };
    let Ok(mut held) = state.0.lock() else {
        return false;
    };
    let shortcuts = app.global_shortcut();
    if let Some(old) = held.take() {
        if let Err(error) = shortcuts.unregister(old) {
            log::warn!("quick actions: the previous shortcut could not be released: {error}");
        }
    }
    let Some(new) = wanted else {
        return true;
    };
    match shortcuts.register(new) {
        Ok(()) => {
            *held = Some(new);
            true
        }
        Err(error) => {
            log::warn!("quick actions: the system refused the shortcut: {error}");
            false
        }
    }
}

/// The plugin's handler: a press of the registered combination starts the
/// open app's bound automation.
pub fn on_shortcut<R: Runtime>(
    app: &AppHandle<R>,
    pressed: &tauri_plugin_global_shortcut::Shortcut,
    event: tauri_plugin_global_shortcut::ShortcutEvent,
) {
    if event.state != tauri_plugin_global_shortcut::ShortcutState::Pressed {
        return;
    }
    let Some(choice) = current(app).shortcut else {
        return;
    };
    if parse_accelerator(&choice.accelerator).as_ref() == Some(pressed) {
        start(app, choice.automation);
    }
}

// ---------------------------------------------------------------------------
// One start
// ---------------------------------------------------------------------------

/// The automations started from this shell and not yet answered.
#[derive(Default)]
pub struct InFlight(Mutex<HashSet<String>>);

/// Start `name` in the open app, as the person signed in to it, and tell the
/// outcome in a notice. Returns at once; the work runs on its own thread.
pub fn start<R: Runtime>(app: &AppHandle<R>, name: String) {
    if let Some(flight) = app.try_state::<InFlight>() {
        let Ok(mut running) = flight.0.lock() else {
            return;
        };
        if !running.insert(name.clone()) {
            log::info!("quick actions: \"{name}\" is still running; the press is ignored");
            return;
        }
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let (label, line) = start_now(&app, &name);
        tell(&app, &label, &line);
        if let Some(flight) = app.try_state::<InFlight>() {
            if let Ok(mut running) = flight.0.lock() {
                running.remove(&name);
            }
        }
    });
}

/// Run one start; the label of the action and the line of its notice.
fn start_now<R: Runtime>(app: &AppHandle<R>, name: &str) -> (String, String) {
    let fallback = current(app)
        .tray
        .into_iter()
        .find(|item| item.name == name)
        .map(|item| item.label)
        .unwrap_or_else(|| quick_actions::clean_label(name));
    let available = match startable(app) {
        Ok(available) => available,
        Err(error) => return (fallback, unreached_line(&error)),
    };
    let Some(action) = available.into_iter().find(|a| a.name == name) else {
        return (fallback, copy::NOT_FOUND.into());
    };
    if action.needs_input {
        crate::windows::show_main(app);
        return (action.label, copy::NEEDS_INPUT.into());
    }
    let outcome = match serving_origin(app) {
        Ok(origin) => {
            let cookie = session_cookie(app, &origin);
            let request = http_request(
                "POST",
                &origin,
                &trigger_path(name),
                cookie.as_deref(),
                Some("{}"),
            );
            match ask(&origin, &request, RUN_WAIT) {
                Ok((status, body)) => read_trigger_answer(status, &body),
                Err(Unreached::Silent { sent: true }) => RunOutcome::NoAnswerYet,
                Err(error) => return (action.label, unreached_line(&error)),
            }
        }
        Err(error) => return (action.label, unreached_line(&error)),
    };
    (action.label, outcome_line(&outcome))
}

fn unreached_line(error: &Unreached) -> String {
    match error {
        Unreached::NotServing => copy::NOT_SERVING.into(),
        Unreached::Silent { .. } => copy::UNREACHABLE.into(),
        Unreached::Broken(reason) => {
            log::warn!("quick actions: the app could not be asked: {reason}");
            copy::UNREACHABLE.into()
        }
    }
}

fn outcome_line(outcome: &RunOutcome) -> String {
    match outcome {
        RunOutcome::Done { with_errors: false } => copy::DONE.into(),
        RunOutcome::Done { with_errors: true } => {
            format!("{} {}", copy::DONE_WITH_ERRORS, copy::SEE_THE_APP)
        }
        RunOutcome::Failed { reason } => match reason {
            Some(reason) => format!("{}: {}", copy::FAILED, quick_actions::clean_label(reason)),
            None => format!("{}. {}", copy::FAILED, copy::SEE_THE_APP),
        },
        RunOutcome::NotRun => format!("{}. {}", copy::NOT_RUN, copy::SEE_THE_APP),
        RunOutcome::Waiting => copy::WAITING.into(),
        RunOutcome::Running { .. } | RunOutcome::NoAnswerYet => {
            format!("{}. {}", copy::RUNNING, copy::SEE_THE_APP)
        }
        RunOutcome::NotFound => copy::NOT_FOUND.into(),
        RunOutcome::SignedOut => copy::SIGNED_OUT.into(),
        RunOutcome::Unexpected(reason) => {
            log::warn!("quick actions: an answer the shell does not read: {reason}");
            format!("{}. {}", copy::FAILED, copy::SEE_THE_APP)
        }
    }
}

/// The notice for one start. Only from a bundle on macOS, like `notify`;
/// elsewhere the line goes to the log, and the person sees the run in the app.
fn tell<R: Runtime>(app: &AppHandle<R>, label: &str, line: &str) {
    let project = sidecar::snapshot(app).project;
    let notice = Notice {
        title: label.to_string(),
        subtitle: project.as_ref().and_then(subtitle_for),
        body: Some(line.to_string()),
        app_key: project.map(|p| app_key(&p.dir)).unwrap_or_default(),
    };
    if !notifications::available() {
        log::info!("quick actions: {label}: {line}");
        return;
    }
    let deadline = Instant::now() + NOTICE_WAIT;
    // Asked at first use, as `notify` asks; a refusal is the person's.
    if notifications::ensure_permission(deadline) != crate::computer_host::Permission::Allowed {
        log::info!("quick actions: notices are off for Sovrium: {label}: {line}");
        return;
    }
    if let Err(reason) = notifications::show(&notice, deadline) {
        log::info!("quick actions: the notice was not shown ({reason}): {label}: {line}");
    }
}
