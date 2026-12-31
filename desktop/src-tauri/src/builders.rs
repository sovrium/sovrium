// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The builders of the open windows, and the commands a window's panel calls
//! (DEC-1921 point 14): one builder per window, addressed by the window's
//! label, which is also its panel's label.
//!
//! # Who can call these
//!
//! The panel, a page of the shell's own bundle. The app pane beside it is the
//! engine's page and holds no capability (`capabilities/default.json` names
//! the shell's webviews only, and never a `pane-*` label), so it reaches none
//! of these commands. A command also refuses a caller whose label is a pane's,
//! as a second lock.
//!
//! # What a panel gets
//!
//! Each frame its own builder wrote, through the event `builder:event`, sent
//! to that panel's label only: another window's panel never sees it.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, Webview};
use tauri_plugin_shell::ShellExt;

use crate::app_pane;
use crate::apps;
use crate::builder::{builder_args, builder_env, BuilderHost, FrameSink, Hello, Stamp};
use crate::builder_channel::BUILDER_PANEL_EVENT;
use crate::desktop_session;
use crate::keys::{self, AiChoice, ApiKey, ChoiceView};
use crate::settings::ProjectRef;
use crate::sidecar;
use crate::update_hold;

/// The running builders, by window label, then those taken out of their window
/// and still stopping.
#[derive(Default)]
pub struct Builders(
    Mutex<HashMap<String, Arc<BuilderHost>>>,
    Mutex<Vec<Arc<BuilderHost>>>,
);

/// What the menu of apps and the window title show of each app: its name and
/// logo, as the last `ready` of its builder said.
#[derive(Default)]
pub struct AppFaces(pub Mutex<HashMap<String, (String, Value)>>);

fn builders<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::State<'_, Builders>> {
    app.try_state::<Builders>()
}

/// Hold `host` as window `label`'s builder, as [`ensure_for_window`] does with
/// the one it starts.
#[cfg(test)]
pub(crate) fn hold<R: Runtime>(app: &AppHandle<R>, label: &str, host: Arc<BuilderHost>) {
    let state = builders(app).expect("the builders are managed");
    state.0.lock().unwrap().insert(label.to_string(), host);
}

/// The builder of the window `label`, if one runs.
pub fn for_window<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<Arc<BuilderHost>> {
    builders(app)?
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(label)
        .cloned()
}

/// The app each window's builder addresses, by window label.
pub fn open_apps<R: Runtime>(app: &AppHandle<R>) -> HashMap<String, String> {
    let Some(state) = builders(app) else {
        return HashMap::new();
    };
    let running = state.0.lock().unwrap_or_else(|e| e.into_inner());
    running
        .iter()
        .map(|(label, host)| (label.clone(), host.app_id.clone()))
        .collect()
}

/// Whether a builder of the app `app_id` runs, or has not finished stopping.
pub fn has_builder<R: Runtime>(app: &AppHandle<R>, app_id: &str) -> bool {
    let Some(state) = builders(app) else {
        return false;
    };
    let running = state.0.lock().unwrap_or_else(|e| e.into_inner());
    let stopping = state.1.lock().unwrap_or_else(|e| e.into_inner());
    running
        .values()
        .chain(stopping.iter())
        .any(|host| host.app_id == app_id)
}

/// The interface language: the one the person chose, else the computer's.
///
/// The computer's is read from the system's own list of preferred languages
/// first ([`preferred_languages`]): an app opened from the Finder, the Dock or
/// the Start menu has no `LANG`, so the environment alone would answer English
/// on a French computer while the panel's page, which reads the same system
/// list, speaks French. The environment variables come next, then English.
/// The sentences of `words.rs` follow the same rule, through this function.
pub fn locale<R: Runtime>(app: &AppHandle<R>) -> String {
    use tauri_plugin_store::StoreExt;
    // The language chosen in the editor's Settings; a choice an earlier build
    // kept in `ui.json` stands in until the person chooses again.
    let chosen = crate::settings::load(app)
        .chosen_locale()
        .map(str::to_string)
        .or_else(|| {
            app.store("ui.json")
                .ok()
                .and_then(|store| store.get("locale"))
                .and_then(|value| value.as_str().map(str::to_string))
                .filter(|locale| crate::settings::LOCALES.contains(&locale.as_str()))
        });
    chosen.unwrap_or_else(|| {
        system_locale(
            preferred_languages().into_iter().chain(
                ["LC_ALL", "LC_MESSAGES", "LANG"]
                    .iter()
                    .filter_map(|name| std::env::var(name).ok()),
            ),
        )
    })
}

/// `fr` when the computer's first language setting is French, `en` otherwise.
/// `values` is the ordered list to read: the system's preferred languages,
/// then the environment variables; the first non-empty one decides.
pub fn system_locale(values: impl IntoIterator<Item = String>) -> String {
    let first = values.into_iter().find(|value| !value.is_empty());
    match first {
        Some(value) if value.to_ascii_lowercase().starts_with("fr") => "fr".into(),
        _ => "en".into(),
    }
}

/// The system's preferred languages, most preferred first (`fr-FR`, `en`…):
/// `NSLocale.preferredLanguages` on macOS, `GetUserPreferredUILanguages` on
/// Windows. Linux has no such list beyond the environment, read after this.
#[cfg(target_os = "macos")]
pub fn preferred_languages() -> Vec<String> {
    objc2_foundation::NSLocale::preferredLanguages()
        .iter()
        .map(|language| language.to_string())
        .collect()
}

#[cfg(windows)]
pub fn preferred_languages() -> Vec<String> {
    // kernel32's own declaration, so no crate or feature is added for it.
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserPreferredUILanguages(
            flags: u32,
            count: *mut u32,
            buffer: *mut u16,
            size: *mut u32,
        ) -> i32;
    }
    const MUI_LANGUAGE_NAME: u32 = 0x8;
    let (mut count, mut size) = (0u32, 0u32);
    // SAFETY: a null buffer asks for the size the list needs, in u16 units.
    let sized = unsafe {
        GetUserPreferredUILanguages(
            MUI_LANGUAGE_NAME,
            &mut count,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if sized == 0 || size == 0 {
        return Vec::new();
    }
    let mut buffer = vec![0u16; size as usize];
    // SAFETY: the buffer holds the `size` units the first call asked for.
    let filled = unsafe {
        GetUserPreferredUILanguages(
            MUI_LANGUAGE_NAME,
            &mut count,
            buffer.as_mut_ptr(),
            &mut size,
        )
    };
    if filled == 0 {
        return Vec::new();
    }
    parse_multi_string(&buffer)
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn preferred_languages() -> Vec<String> {
    Vec::new()
}

/// A Windows multi-string (`fr-FR\0en-US\0\0`), as its strings.
pub fn parse_multi_string(units: &[u16]) -> Vec<String> {
    units
        .split(|unit| *unit == 0)
        .take_while(|part| !part.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}

/// Start the builder of window `label` for `project`, unless one already runs
/// for that app there. A builder for another app in that window is stopped
/// first: one window, one app, one builder. Two starts may come here at once,
/// in any order: only the app the window holds gets a builder there, and one
/// that gives up its place is stopped.
pub fn ensure_for_window<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    project: &ProjectRef,
) -> Result<(), String> {
    let _pass = update_hold::enter(app)?;
    let app_id = apps::update(app, |list| list.upsert(&project.dir, &project.name))?;
    let Some(state) = builders(app) else {
        return Ok(());
    };
    let replaced = {
        let mut running = state.0.lock().unwrap_or_else(|e| e.into_inner());
        let here = running.get(label);
        if !sidecar::holds(app, label, &project.dir)
            || here.is_some_and(|host| host.app_id == app_id && !host.exited())
        {
            return Ok(());
        }
        running.remove(label)
    };
    if let Some(host) = replaced {
        host.stop();
    }

    let shell_dir = apps::app_data_dir(app, &app_id)?;
    let hello = Hello {
        locale: locale(app),
        transcript_dir: private_transcript_dir(&shell_dir, &project.dir)?,
    };
    let command: std::process::Command = app
        .shell()
        .sidecar("sovrium")
        .map_err(|e| format!("The Sovrium engine could not be located: {e}"))?
        .args(builder_args(&apps::path(app)?, &app_id))
        .current_dir(&project.dir)
        .into();

    // Nothing here waits on the order of the kept choice, a keychain, a
    // server on this computer or another builder: the process starts, joins
    // the running builders, and only then takes its place in the order, so
    // every frame handed out from that place on reaches it too.
    // Started and given its place in one step: a panel that asks for its
    // `ready` meanwhile (`builder_ready`) waits, and finds it.
    let (host, left_over) = {
        let mut running = state.0.lock().unwrap_or_else(|e| e.into_inner());
        let host = BuilderHost::spawn(
            command,
            builder_env(std::env::vars_os()),
            app_id.clone(),
            &hello,
            sink(app, label, &app_id),
        )?;
        let held = sidecar::holds(app, label, &project.dir);
        let left_over = take_place(&mut running, label, host.clone(), held);
        (host, left_over)
    };
    if let Some(left_over) = left_over {
        left_over.stop();
        if Arc::ptr_eq(&left_over, &host) {
            return Ok(());
        }
    }
    let place = in_order(|place| place);
    // Its first frame, read on a thread of its own: the keychain may ask the
    // person, and the checks of a server on this computer take time. Until it
    // is given, nothing after `hello` is written to this builder. A choice
    // whose key the keychain will not give, or whose server on this computer
    // is not the person's own, is not an error: the frame says no AI may be
    // used, and the builder answers `no-provider` in the person's words.
    let app = app.clone();
    std::thread::spawn(move || {
        let fields = trusted_provider(&app);
        // A frame the contract refuses is never written: "no AI" stands in,
        // since every later frame to this builder waits on its first one.
        let taken = host
            .provide(Stamp::settled(place), fields.as_ref())
            .or_else(|_| host.provide(Stamp::settled(place), None));
        if let Err(error) = taken {
            log::warn!("a builder did not take its first AI frame: {error}");
        }
    });
    Ok(())
}

/// Give `host` its place in window `label`, if that window still holds its app
/// (`held`). Answers the one left without a place, which is to be stopped.
pub(crate) fn take_place<T>(
    running: &mut HashMap<String, T>,
    label: &str,
    host: T,
    held: bool,
) -> Option<T> {
    if held {
        running.insert(label.to_string(), host)
    } else {
        Some(host)
    }
}

/// Where a builder's frames go: that window's panel only. `ready` also names
/// the window and the app's entry in "Your apps".
fn sink<R: Runtime>(app: &AppHandle<R>, label: &str, app_id: &str) -> FrameSink {
    let app = app.clone();
    let label = label.to_string();
    let app_id = app_id.to_string();
    Box::new(move |kind, frame| {
        if kind == "ready" {
            on_ready(&app, &label, &app_id, &frame);
        }
        if let Err(error) = app.emit_to(label.as_str(), BUILDER_PANEL_EVENT, frame) {
            log::warn!("a builder frame did not reach its panel: {error}");
        }
    })
}

/// What one `ready` frame names: the app's display name and its logo. `None`
/// for a frame without a name, which changes nothing.
pub fn ready_face(frame: &Value) -> Option<(String, Value)> {
    let name = frame["app"]["name"].as_str().unwrap_or_default();
    if name.is_empty() {
        return None;
    }
    Some((name.to_string(), frame["app"]["logo"].clone()))
}

/// Take one `ready` into what the shell owns: the face the menu of apps shows
/// and the name in the apps list. Answers the window title to set. A rename
/// by hand (DEC-1939) arrives here as the `ready` the builder sends after it,
/// so the title and the list follow it; the shell writes no file of the app's.
pub fn take_ready(
    list: &mut apps::AppsFile,
    faces: &mut HashMap<String, (String, Value)>,
    app_id: &str,
    frame: &Value,
) -> Option<String> {
    let (name, logo) = ready_face(frame)?;
    faces.insert(app_id.to_string(), (name.clone(), logo));
    list.rename(app_id, &name);
    Some(name)
}

fn on_ready<R: Runtime>(app: &AppHandle<R>, label: &str, app_id: &str, frame: &Value) {
    let Some(face) = ready_face(frame) else {
        return;
    };
    let mut seen = HashMap::new();
    if let Err(error) = apps::update(app, |list| Ok(take_ready(list, &mut seen, app_id, frame))) {
        log::warn!("the apps list could not take the app's new name: {error}");
    }
    let (name, logo) = seen.remove(app_id).unwrap_or(face);
    // The window title is the app's name; the Dock and the taskbar keep
    // Sovrium's name and icon (ADR-092 A1).
    if let Some(window) = app.get_window(label) {
        let _ = window.set_title(&name);
    }
    if let Some(faces) = app.try_state::<AppFaces>() {
        faces
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(app_id.to_string(), (name, logo));
    }
}

/// Stop the builder of window `label`: the window closed (a stop, DEC-1894).
pub fn stop_for_window<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let Some(state) = builders(app) else {
        return;
    };
    let stopping = || state.1.lock().unwrap_or_else(|e| e.into_inner());
    let host = {
        // One step under the running builders' lock, so `has_builder` never
        // finds this one in neither place.
        let mut running = state.0.lock().unwrap_or_else(|e| e.into_inner());
        let Some(host) = running.remove(label) else {
            return;
        };
        stopping().push(host.clone());
        host
    };
    host.stop();
    stopping().retain(|other| !Arc::ptr_eq(other, &host));
}

/// The running builders, by window.
fn running<R: Runtime>(app: &AppHandle<R>) -> Vec<(String, Arc<BuilderHost>)> {
    builders(app)
        .map(|state| {
            state
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .iter()
                .filter(|(_, host)| !host.exited())
                .map(|(label, host)| (label.clone(), host.clone()))
                .collect()
        })
        .unwrap_or_default()
}

/// The windows whose builder runs.
pub fn running_windows<R: Runtime>(app: &AppHandle<R>) -> Vec<String> {
    running(app).into_iter().map(|(label, _)| label).collect()
}

/// Whether no builder has anything left to do ([`BuilderHost::idle`]). Every
/// one is asked, so the wait is the longest of them and not their sum.
pub fn all_idle<R: Runtime>(app: &AppHandle<R>) -> bool {
    running(app)
        .iter()
        .fold(true, |idle, (_, host)| host.idle() && idle)
}

/// Stop every builder: Sovrium is quitting, or an update is being installed.
pub fn stop_all<R: Runtime>(app: &AppHandle<R>) {
    let hosts: Vec<Arc<BuilderHost>> = builders(app)
        .map(|state| {
            state
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .drain()
                .map(|(_, host)| host)
                .collect()
        })
        .unwrap_or_default();
    // In parallel, so quitting with several windows takes one grace, not one each.
    let stopping: Vec<_> = hosts
        .into_iter()
        .map(|host| std::thread::spawn(move || host.stop()))
        .collect();
    for handle in stopping {
        let _ = handle.join();
    }
}

/// Whether the server a choice sends words to on this computer is the
/// person's own (DEC-1921 point 5): a local model must be served by a process
/// of theirs and answer as a model server; an `openai-compatible` server on a
/// loopback literal must be served by a process of theirs. A choice that
/// leaves the computer has nothing to check here.
pub fn endpoint_trusted(choice: &AiChoice) -> bool {
    endpoint_refusal(choice).is_none()
}

/// Why the server a choice sends words to on this computer may not receive
/// them, in the person's words: `None` when it may ([`endpoint_trusted`]).
/// The engine's rule, word for word: a server on this computer named
/// `localhost` (or the wildcard) is reached at the address its owner listens
/// on, so in `http` one address held by the person's own listener, and no
/// other user's on the port, is enough; in `https` the name is not rewritten
/// (its certificate is checked against it), so both loopback addresses must
/// be the person's, with words of their own otherwise. The address is handed
/// to the builder as it was kept: the engine resolves the name itself, at
/// the moment it sends.
pub fn endpoint_refusal(choice: &AiChoice) -> Option<crate::words::Say> {
    use crate::machine::EndpointOwner;
    use crate::words::Say;
    let trusted = match (choice.kind.as_str(), choice.loopback_endpoint()) {
        (_, None) => return None,
        ("ollama", Some(url)) => crate::machine::check_local_model(url).trusted,
        (_, Some(url)) => match crate::machine::loopback_endpoint_owner(url) {
            EndpointOwner::Mine => true,
            EndpointOwner::NameNotSure => return Some(Say::AddressNotOnlyYours),
            EndpointOwner::NotMine | EndpointOwner::Nobody => false,
        },
    };
    (!trusted).then_some(Say::LocalAiNotYours)
}

/// The `provider` frame fields for the current choice, checked again at this
/// moment: `None` (the builders then hold no AI) when there is no choice, its
/// key is missing, or its server on this computer is not the person's own. The check runs
/// every time a frame is about to be written, since whoever listens on a port
/// can change between the choice and the next window.
fn trusted_provider<R: Runtime>(app: &AppHandle<R>) -> Option<Map<String, Value>> {
    provider_where(keys::load_choice(app), crate::machine::LOCAL_AI, |choice| {
        provider_of(app, choice)
    })
}

/// The frame of `kept`, read by `read`, on a system that can (`local_ai`) or
/// cannot name a listener's owner: an AI on this computer there is never
/// read (nothing is started, nothing on this computer is asked) and yields
/// no frame (DEC-1971). The choice stays kept: the person chooses another.
pub fn provider_where(
    kept: Option<AiChoice>,
    local_ai: bool,
    read: impl FnOnce(AiChoice) -> Option<Map<String, Value>>,
) -> Option<Map<String, Value>> {
    let choice = kept?;
    if !choice.allowed_here(local_ai) {
        log::warn!("an AI on this computer is not handed to the assistant on this system");
        return None;
    }
    read(choice)
}

/// The frame of a choice allowed on this system, checked now.
fn provider_of<R: Runtime>(app: &AppHandle<R>, choice: AiChoice) -> Option<Map<String, Value>> {
    // Sovrium's own runtime: started now if it is not running, and handed
    // over as the `openai-compatible` server it is (ADR-166 D6).
    if choice.kind == crate::own_runtime::OWN_RUNTIME_KIND {
        return crate::own_runtime::provider_for(app, &choice.model);
    }
    if !endpoint_trusted(&choice) {
        log::warn!("the AI on this computer could not be confirmed as the person's own; no AI was handed to the assistant");
        return None;
    }
    keys::current_provider(app, &*keys::secret_store(app)).unwrap_or_else(|error| {
        log::warn!("the AI choice could not be read: {error}");
        None
    })
}

// ---------------------------------------------------------------------------
// The order in which the builders and the windows learn the kept AI
// ---------------------------------------------------------------------------

/// The event every window but an app pane receives each time the kept AI
/// choice is written or removed (ADR-166 D7): `{ "choice": { "kind",
/// "model" } | null, "onThisComputer": bool }`, and nothing else.
pub const CHOICE_EVENT: &str = "ai-choice:changed";

/// The payload of [`CHOICE_EVENT`]: the kept choice's kind and model, or
/// `null` when none is kept, and whether it is an AI on this computer (as
/// [`ChoiceView::on_this_computer`]). Never its address, never its key.
pub fn choice_changed_payload(choice: Option<&AiChoice>) -> Value {
    serde_json::json!({
        "choice": choice.map(|c| serde_json::json!({ "kind": c.kind, "model": c.model })),
        "onThisComputer": choice.is_some_and(AiChoice::on_this_computer),
    })
}

/// Who learns the kept AI, and from where it is read: the app's builders and
/// windows ([`AppHolders`]), or a test's.
pub trait ChoiceHolders {
    /// The kept choice, read now.
    fn kept(&self) -> Option<AiChoice>;
    /// The `provider` frame fields for the kept choice, checked now. May wait
    /// (a keychain, a server on this computer): never called in the order.
    fn provider(&self) -> Option<Map<String, Value>>;
    /// Hand one `provider` frame to every running builder, `None` for "no AI
    /// may be used". Never waits on a builder.
    fn send_provider(&self, stamp: Stamp, fields: Option<&Map<String, Value>>);
    /// Tell every window but an app pane the kept choice ([`CHOICE_EVENT`]).
    fn tell_windows(&self, payload: &Value);
}

/// One order for everything that reads the kept choice and hands it on. The
/// lock gives each step its place (the number it holds, moved by one per
/// step), and every `provider` frame carries its place ([`Stamp`]): a builder
/// never takes a frame older than the last it took, so the frame it holds
/// last is always the choice kept last, whichever frame was read faster.
///
/// Only what must be read in order runs under it: the kept choice from the
/// store, the event to the windows, a start's re-checks, and handing frames
/// to the builders' queues, which never wait. What may wait runs outside it:
/// the keychain (which can wait on the person), a server on this computer
/// (a connection, `lsof`), starting a builder, and writing to one.
///
/// Tauri's `tracing` feature must never be enabled: its `eval_script` waits
/// on the main thread, and a sync command running there (`open_project`)
/// reaches this lock, so a step holding it while the main thread waits on it
/// would never end (ADR-166 D7).
static CHOICE_ORDER: Mutex<u64> = Mutex::new(0);

/// Run `step` in the order of [`CHOICE_ORDER`] with its place. Never call it
/// from inside another step: the lock is not re-entrant.
fn in_order<T>(step: impl FnOnce(u64) -> T) -> T {
    let mut place = CHOICE_ORDER.lock().unwrap_or_else(|e| e.into_inner());
    *place += 1;
    step(*place)
}

/// Run `step` in the order of [`CHOICE_ORDER`]. Never call it from inside
/// another step: the lock is not re-entrant.
pub(crate) fn in_choice_order<T>(step: impl FnOnce() -> T) -> T {
    in_order(|_| step())
}

/// The kept choice was written or removed: in order, every builder drops the
/// AI it held and then every window is told it, so a window cannot send on
/// the new choice before the builders hold no AI; then the kept choice's frame is
/// read, outside the order, and handed to every builder at the same place. A
/// choice that yields no frame (none kept, the own runtime not running yet,
/// a server on this computer not confirmed as the person's, a key the
/// keychain does not give) leaves every builder holding no AI: nothing is
/// ever sent to the AI kept before.
pub fn announce_choice_to(holders: &impl ChoiceHolders) {
    let place = in_order(|place| {
        let kept = holders.kept();
        holders.send_provider(Stamp::withdraw(place), None);
        holders.tell_windows(&choice_changed_payload(kept.as_ref()));
        place
    });
    let fields = holders.provider();
    holders.send_provider(Stamp::settled(place), fields.as_ref());
}

/// A start of the own runtime for `model_id` finished: its frame is handed to
/// every builder only if, in the order of [`CHOICE_ORDER`], the start is still
/// wanted and the kept choice is still that model of the own runtime. `then`
/// runs in the same order with whether the frame was sent. Answers that too.
pub fn hand_over_start_to(
    holders: &impl ChoiceHolders,
    still_wanted: impl FnOnce() -> bool,
    model_id: &str,
    fields: &Map<String, Value>,
    then: impl FnOnce(bool),
) -> bool {
    in_order(|place| {
        let kept_here = holders.kept().is_some_and(|choice| {
            choice.kind == crate::own_runtime::OWN_RUNTIME_KIND && choice.model == model_id
        });
        let send = kept_here && still_wanted();
        if send {
            holders.send_provider(Stamp::settled(place), Some(fields));
        }
        then(send);
        send
    })
}

/// The app's builders and windows.
pub struct AppHolders<'a, R: Runtime>(pub &'a AppHandle<R>);

impl<R: Runtime> ChoiceHolders for AppHolders<'_, R> {
    fn kept(&self) -> Option<AiChoice> {
        keys::load_choice(self.0)
    }

    fn provider(&self) -> Option<Map<String, Value>> {
        trusted_provider(self.0)
    }

    fn send_provider(&self, stamp: Stamp, fields: Option<&Map<String, Value>>) {
        let hosts: Vec<Arc<BuilderHost>> = builders(self.0)
            .map(|state| {
                state
                    .0
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .values()
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        for host in hosts {
            if let Err(error) = host.provide(stamp, fields) {
                log::warn!("a builder did not take the new AI choice: {error}");
            }
        }
    }

    fn tell_windows(&self, payload: &Value) {
        crate::local_models::send_to_every_panel(self.0, CHOICE_EVENT, payload);
    }
}

/// The kept AI choice was written or removed: every window is told it, and
/// every running builder is handed it for its next request (DEC-1921 point 3).
pub fn announce_choice<R: Runtime>(app: &AppHandle<R>) {
    announce_choice_to(&AppHolders(app));
}

/// A start of the own runtime finished: see [`hand_over_start_to`].
pub fn hand_over_start<R: Runtime>(
    app: &AppHandle<R>,
    still_wanted: impl FnOnce() -> bool,
    model_id: &str,
    fields: &Map<String, Value>,
    then: impl FnOnce(bool),
) -> bool {
    hand_over_start_to(&AppHolders(app), still_wanted, model_id, fields, then)
}

// ---------------------------------------------------------------------------
// The panel's commands
// ---------------------------------------------------------------------------

/// The builder behind the panel that called, refusing an app pane.
fn caller<R: Runtime>(webview: &Webview<R>) -> Result<Arc<BuilderHost>, String> {
    let label = webview.label();
    if app_pane::is_pane_label(label) {
        return Err("not available here".into());
    }
    let app = webview.app_handle();
    let host = for_window(app, label).ok_or_else(|| "The assistant is not running.".to_string())?;
    if !host.exited() {
        return Ok(host);
    }
    // The builder ended (the panel was told, DEC-1956 point 3): the person's
    // next message starts it again for the app this window holds.
    let project = crate::sidecar::snapshot_in(app, label)
        .project
        .ok_or_else(|| "The assistant is not running.".to_string())?;
    ensure_for_window(app, label, &project)?;
    for_window(app, label).ok_or_else(|| "The assistant is not running.".into())
}

fn one(name: &str, value: Value) -> Map<String, Value> {
    let mut fields = Map::new();
    fields.insert(name.into(), value);
    fields
}

/// The last `ready` frame of the builder that runs in the calling panel's
/// window, or `null`: for a panel that began to listen after it was sent.
/// Starts nothing.
#[tauri::command]
pub fn builder_ready<R: Runtime>(webview: Webview<R>) -> Result<Option<Value>, String> {
    let label = webview.label();
    if app_pane::is_pane_label(label) {
        return Err("not available here".into());
    }
    Ok(for_window(webview.app_handle(), label).and_then(|host| host.ready()))
}

/// The person's words, or a chosen answer (`inReplyTo`). Answers the request id.
#[tauri::command]
pub fn builder_send<R: Runtime>(
    webview: Webview<R>,
    text: String,
    in_reply_to: Option<String>,
    id: Option<String>,
) -> Result<String, String> {
    let _pass = update_hold::enter(webview.app_handle())?;
    let host = caller(&webview)?;
    let id = match id {
        Some(id) => id,
        None => desktop_session::new_request_id()?,
    };
    let mut fields = one("id", Value::from(id.as_str()));
    fields.insert("text".into(), Value::from(text));
    if let Some(question) = in_reply_to {
        fields.insert("inReplyTo".into(), Value::from(question));
    }
    host.send("message", fields)?;
    Ok(id)
}

#[tauri::command]
pub fn builder_stop<R: Runtime>(webview: Webview<R>, turn_id: String) -> Result<(), String> {
    caller(&webview)?.send("stop", one("turnId", Value::from(turn_id)))
}

#[tauri::command]
pub fn builder_finish<R: Runtime>(webview: Webview<R>, turn_id: String) -> Result<(), String> {
    let _pass = update_hold::enter(webview.app_handle())?;
    caller(&webview)?.send("finish", one("turnId", Value::from(turn_id)))
}

/// The person clicked yes on a card. The token is minted here, written to the
/// builder, and returned to no one.
#[tauri::command]
pub fn builder_consent<R: Runtime>(
    webview: Webview<R>,
    plan_id: String,
    plan_hash: String,
) -> Result<(), String> {
    let _pass = update_hold::enter(webview.app_handle())?;
    caller(&webview)?.consent(&plan_id, &plan_hash)
}

#[tauri::command]
pub fn builder_decline<R: Runtime>(webview: Webview<R>, plan_id: String) -> Result<(), String> {
    caller(&webview)?.send("decline", one("planId", Value::from(plan_id)))
}

#[tauri::command]
pub fn builder_restore<R: Runtime>(
    webview: Webview<R>,
    checkpoint_id: String,
) -> Result<(), String> {
    let _pass = update_hold::enter(webview.app_handle())?;
    caller(&webview)?.send("restore", one("checkpointId", Value::from(checkpoint_id)))
}

/// Read what the Context or History tab shows. Answers the read's id, which
/// the `history` or `context` frame carries back.
#[tauri::command]
pub fn builder_read<R: Runtime>(
    webview: Webview<R>,
    what: String,
    id: Option<String>,
) -> Result<String, String> {
    let host = caller(&webview)?;
    let id = match id {
        Some(id) => id,
        None => desktop_session::new_request_id()?,
    };
    let mut fields = one("id", Value::from(id.as_str()));
    fields.insert("what".into(), Value::from(what));
    host.send("read", fields)?;
    Ok(id)
}

/// The person typed a new name for the app in Settings (DEC-1939). The name
/// is trimmed and written as one `rename` frame, checked against the contract
/// first (an id of the wrong shape, a blank name or one over the channel's
/// limit is refused here and nothing is written). Answers the rename's id,
/// which the builder's `renamed` frame carries back; on success the builder
/// sends `ready` again, and the window title and the apps list follow it.
#[tauri::command]
pub fn builder_rename<R: Runtime>(
    webview: Webview<R>,
    name: String,
    id: Option<String>,
) -> Result<String, String> {
    let _pass = update_hold::enter(webview.app_handle())?;
    let host = caller(&webview)?;
    let id = match id {
        Some(id) => id,
        None => desktop_session::new_request_id()?,
    };
    host.send("rename", rename_fields(&id, &name))?;
    Ok(id)
}

/// The fields of a `rename` frame: the id, and the name as typed, trimmed.
pub fn rename_fields(id: &str, name: &str) -> Map<String, Value> {
    let mut fields = one("id", Value::from(id));
    fields.insert("name".into(), Value::from(name.trim()));
    fields
}

// ---------------------------------------------------------------------------
// The AI choice, entered once for every app
// ---------------------------------------------------------------------------

/// The AI choice as the screens may see it: never the key.
#[tauri::command]
pub fn ai_choice_read<R: Runtime>(app: AppHandle<R>) -> Result<ChoiceView, String> {
    let choice = keys::load_choice(&app);
    let has_key = match &choice {
        Some(choice) if choice.needs_key() => {
            keys::secret_store(&app).get(&choice.account())?.is_some()
        }
        _ => false,
    };
    Ok(ChoiceView::of(choice, has_key))
}

/// Keep a new AI choice (and its key, in the keychain), then hand it to every
/// open window's builder. A local model is first checked to be served by a
/// process of this person's own (DEC-1921 point 5).
#[tauri::command]
pub async fn ai_choice_write<R: Runtime>(
    app: AppHandle<R>,
    choice: AiChoice,
    api_key: Option<String>,
) -> Result<ChoiceView, String> {
    // No AI on this computer is kept where a listener's owner cannot be
    // named (DEC-1971). A choice already kept is left as it is.
    if let Some(say) = refusal_here(&choice, crate::machine::LOCAL_AI) {
        return Err(crate::words::say(&app, say));
    }
    // An address Sovrium cannot use is refused as such, before any owner check
    // reads it.
    if let Some(say) = keys::address_refusal(&choice) {
        return Err(crate::words::say(&app, say));
    }
    if choice.loopback_endpoint().is_some() {
        let probe = choice.clone();
        let refusal = tauri::async_runtime::spawn_blocking(move || endpoint_refusal(&probe))
            .await
            .map_err(|e| e.to_string())?;
        if let Some(say) = refusal {
            return Err(crate::words::say(&app, say));
        }
    }
    if choice.kind == crate::own_runtime::OWN_RUNTIME_KIND {
        let (probe, model) = (app.clone(), choice.model.clone());
        let ready = tauri::async_runtime::spawn_blocking(move || {
            crate::own_runtime::choosable(&probe, &model)
        })
        .await
        .map_err(|e| e.to_string())?;
        if !ready {
            return Err(crate::words::say(&app, crate::words::Say::ModelNotOffered));
        }
    }
    let api_key = api_key.map(ApiKey::new);
    check_account_before_keeping(&app, &choice, api_key.as_ref()).await?;
    let view = keys::write_choice(&app, &*keys::secret_store(&app), choice, api_key)?;
    // A choice kept again ("Try again"): a runtime that stopped on its own may
    // start again.
    crate::own_runtime::forget_exit(&app);
    // Every builder drops the AI it held before the own runtime can stop, so
    // none holds the address of a runtime that is gone.
    announce_choice(&app);
    // Another AI kept: the own runtime's memory is given back. On a thread of
    // its own, since a stop may wait for the runtime to end; it reads the
    // kept choice when it runs, so a later choice of the own runtime stands.
    let for_stop = app.clone();
    std::thread::spawn(move || crate::own_runtime::stop_unless_chosen(&for_stop));
    Ok(view)
}

/// Why a choice may not be kept on a system that can (`local_ai`) or cannot
/// name a listener's owner: an AI on this computer there (DEC-1971).
pub fn refusal_here(choice: &AiChoice, local_ai: bool) -> Option<crate::words::Say> {
    (!choice.allowed_here(local_ai)).then_some(crate::words::Say::LocalAiNotOnThisSystem)
}

/// Where a person's own account is checked before its key is kept (DEC-1926
/// point 6, `APP-DESKTOP-CHOOSE-PROVIDER-003`), before the keychain is
/// touched. This build asks nothing of any provider and lets every choice
/// through here; an error answered here would be shown to the person as this
/// command's error. The shape check of [`keys::check_choice`] runs first in
/// `write_choice`, so an address on a first-party key is refused either way.
async fn check_account_before_keeping<R: Runtime>(
    _app: &AppHandle<R>,
    _choice: &AiChoice,
    _key: Option<&ApiKey>,
) -> Result<(), String> {
    Ok(())
}

/// Forget the key of a provider: it leaves the keychain.
#[tauri::command]
pub fn ai_key_forget<R: Runtime>(app: AppHandle<R>, kind: String) -> Result<ChoiceView, String> {
    // The current choice's account when it is this provider (an
    // `openai-compatible` key is filed under its server), else the provider's.
    let probe = match keys::load_choice(&app) {
        Some(current) if current.kind == kind => current,
        _ => AiChoice {
            kind,
            model: String::new(),
            base_url: None,
        },
    };
    keys::secret_store(&app).delete(&probe.account())?;
    ai_choice_read(app)
}

/// Keep the interface language the person picked (`en` or `fr`).
/// Kept in the shell's settings (`Settings::locale`), as `settings_write`
/// keeps it.
#[tauri::command]
pub fn ui_locale_write<R: Runtime>(app: AppHandle<R>, locale: String) -> Result<(), String> {
    crate::settings::Settings::default().set_locale(Some(&locale))?;
    crate::settings::update(&app, |s| {
        let _ = s.set_locale(Some(&locale));
    })?;
    forget_legacy_locale(&app);
    // The tray's menu is in the interface's language.
    crate::tray::refresh(&app);
    Ok(())
}

/// Drop the choice an earlier build kept in `ui.json`, once the settings hold
/// the person's choice (or their "follow the computer"), so it never comes back.
pub fn forget_legacy_locale<R: Runtime>(app: &AppHandle<R>) {
    use tauri_plugin_store::StoreExt;
    if let Ok(store) = app.store("ui.json") {
        if store.delete("locale") {
            let _ = store.save();
        }
    }
}

/// The app's conversation folder, made by the shell for this user only.
fn private_transcript_dir(
    shell_dir: &std::path::Path,
    project: &std::path::Path,
) -> Result<std::path::PathBuf, String> {
    let dir = apps::transcript_dir_for(shell_dir, project)?;
    apps::make_private_dir(&dir)?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: &str = "k3d9a1b2c3d4";

    #[test]
    fn a_builder_without_a_place_is_handed_back_to_be_stopped() {
        let mut running = HashMap::new();
        assert_eq!(take_place(&mut running, "main", "first", true), None);
        let replaced = take_place(&mut running, "main", "second", true);
        assert_eq!(replaced, Some("first"));
        // The window took another app, or closed, while this one was started.
        let late = take_place(&mut running, "main", "late", false);
        assert_eq!((late, running["main"]), (Some("late"), "second"));
    }

    fn ready(name: &str) -> Value {
        serde_json::json!({
            "v": 1, "type": "ready",
            "app": {"name": name, "logo": {"mediaType": "image/png", "base64": "iVBO"}},
            "locale": "fr", "provider": null, "endpoint": null
        })
    }

    fn listed(name: &str) -> apps::AppsFile {
        let mut list = apps::AppsFile::default();
        let id = list
            .upsert(std::path::Path::new("/Users/camille/atelier"), name)
            .unwrap();
        list.apps[0].id = APP.into();
        assert_ne!(id, "");
        list
    }

    #[test]
    fn a_ready_with_a_new_name_renames_the_window_the_list_and_the_menu() {
        let mut list = listed("Atelier Lune");
        let mut faces = HashMap::new();
        let title = take_ready(&mut list, &mut faces, APP, &ready("Atelier Soleil"));
        assert_eq!(title.as_deref(), Some("Atelier Soleil"));
        assert_eq!(list.by_id(APP).unwrap().name, "Atelier Soleil");
        assert_eq!(faces[APP].0, "Atelier Soleil");
        assert_eq!(faces[APP].1["mediaType"], "image/png");
        // The folder is the app's own and is not touched.
        assert_eq!(
            list.by_id(APP).unwrap().folder,
            std::path::Path::new("/Users/camille/atelier")
        );
        // The menu of apps shows the new name.
        let rows = crate::apps_menu::rows(&list, &HashMap::new(), &faces, "app-1");
        assert_eq!(rows[0].name, "Atelier Soleil");
    }

    #[test]
    fn a_ready_without_a_name_changes_nothing() {
        let mut list = listed("Atelier Lune");
        let mut faces = HashMap::new();
        assert_eq!(take_ready(&mut list, &mut faces, APP, &ready("")), None);
        assert_eq!(
            take_ready(
                &mut list,
                &mut faces,
                APP,
                &serde_json::json!({"type": "ready"})
            ),
            None
        );
        assert_eq!(list.by_id(APP).unwrap().name, "Atelier Lune");
        assert!(faces.is_empty());
    }

    #[test]
    fn a_ready_for_an_app_no_longer_listed_adds_nothing_to_the_list() {
        let mut list = listed("Atelier Lune");
        let mut faces = HashMap::new();
        take_ready(&mut list, &mut faces, "gone", &ready("Atelier Soleil"));
        assert_eq!(list.apps.len(), 1);
        assert_eq!(list.by_id(APP).unwrap().name, "Atelier Lune");
    }

    #[test]
    fn a_rename_sends_the_name_trimmed_and_the_panel_cannot_choose_the_type() {
        let fields = rename_fields(
            "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b",
            "  Atelier Soleil \n",
        );
        assert_eq!(fields["name"], "Atelier Soleil");
        assert_eq!(fields.len(), 2);
        let key = crate::computer::ChannelKey::from_bytes(&[2u8; 32]);
        let line = crate::builder_channel::inbound_line(&key, "rename", fields).unwrap();
        let value: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(value["type"], "rename");
        // Only blanks: nothing is written.
        let blank = rename_fields("3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b", "   ");
        assert!(crate::builder_channel::inbound_line(&key, "rename", blank).is_err());
    }

    #[test]
    fn the_language_follows_the_computer_french_or_english() {
        assert_eq!(system_locale(["fr_FR.UTF-8".to_string()]), "fr");
        assert_eq!(system_locale(["FR".to_string()]), "fr");
        assert_eq!(system_locale(["de_DE.UTF-8".to_string()]), "en");
        assert_eq!(system_locale([String::new(), "fr_CA".to_string()]), "fr");
        assert_eq!(system_locale(Vec::<String>::new()), "en");
        // The system's list comes first: a French Mac opened from the Dock
        // has no LANG, and a stray `LANG=en_US` does not outvote it.
        assert_eq!(
            system_locale(["fr-FR".to_string(), "en_US.UTF-8".to_string()]),
            "fr"
        );
        assert_eq!(
            system_locale(["en-GB".to_string(), "fr_FR.UTF-8".to_string()]),
            "en"
        );
    }

    #[test]
    fn a_windows_language_list_is_read_in_order() {
        let units: Vec<u16> = "fr-FR\0en-US\0\0".encode_utf16().collect();
        assert_eq!(parse_multi_string(&units), vec!["fr-FR", "en-US"]);
        assert!(parse_multi_string(&[0, 0]).is_empty());
        assert!(parse_multi_string(&[]).is_empty());
    }

    // -----------------------------------------------------------------------
    // The order of the kept choice
    // -----------------------------------------------------------------------

    use std::sync::mpsc;

    const OWN_MODEL: &str = "ministral-3:8b";

    fn own() -> AiChoice {
        AiChoice {
            kind: crate::own_runtime::OWN_RUNTIME_KIND.into(),
            model: OWN_MODEL.into(),
            base_url: None,
        }
    }

    fn account() -> AiChoice {
        AiChoice {
            kind: "openai-compatible".into(),
            model: "mistral-small".into(),
            base_url: Some("https://api.example.test/v1".into()),
        }
    }

    fn frame_of(kind: &str, model: &str) -> Map<String, Value> {
        one(
            "provider",
            serde_json::json!({ "kind": kind, "model": model }),
        )
    }

    type Pause = Mutex<Option<(mpsc::Sender<()>, mpsc::Receiver<()>)>>;

    /// Builders and windows in memory: what each was handed, in one log. A
    /// builder here takes a `provider` frame by the queue's own rule
    /// ([`crate::builder::provider_take`]), and only a frame it takes is logged.
    #[derive(Default)]
    struct Holders {
        kept: Mutex<Option<AiChoice>>,
        log: Mutex<Vec<String>>,
        told: Mutex<Vec<Value>>,
        /// The last `provider` frame the builders took.
        took: Mutex<Option<(Stamp, bool)>>,
        /// The own runtime runs: its choice yields a frame.
        running: Mutex<bool>,
        /// The keychain does not give the key: an account yields no frame.
        no_key: Mutex<bool>,
        /// The first `provider` frame handed out waits here: it says it was
        /// reached, then waits for the word to go on.
        pause: Pause,
        /// The first read of the kept choice's frame waits here, as a
        /// keychain asking the person would.
        pause_read: Pause,
    }

    impl Holders {
        fn keeping(choice: Option<AiChoice>) -> Self {
            Self {
                kept: Mutex::new(choice),
                ..Self::default()
            }
        }
        fn note(&self, line: String) {
            self.log.lock().unwrap().push(line);
        }
        fn log(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
        }
    }

    fn wait_at(pause: &Pause) {
        let paused = pause.lock().unwrap().take();
        if let Some((reached, go)) = paused {
            reached.send(()).unwrap();
            go.recv().unwrap();
        }
    }

    /// Arm `pause`: answers "it was reached" and "go on".
    fn arm(pause: &Pause) -> (mpsc::Receiver<()>, mpsc::Sender<()>) {
        let (reached, at) = mpsc::channel();
        let (go, wait) = mpsc::channel();
        *pause.lock().unwrap() = Some((reached, wait));
        (at, go)
    }

    impl ChoiceHolders for Holders {
        fn kept(&self) -> Option<AiChoice> {
            self.kept.lock().unwrap().clone()
        }
        fn provider(&self) -> Option<Map<String, Value>> {
            let choice = self.kept();
            wait_at(&self.pause_read);
            let choice = choice?;
            let yields = if choice.kind == crate::own_runtime::OWN_RUNTIME_KIND {
                *self.running.lock().unwrap()
            } else {
                !*self.no_key.lock().unwrap()
            };
            let kind = if choice.kind == crate::own_runtime::OWN_RUNTIME_KIND {
                "openai-compatible"
            } else {
                choice.kind.as_str()
            };
            yields.then(|| frame_of(kind, &choice.model))
        }
        fn send_provider(&self, stamp: Stamp, fields: Option<&Map<String, Value>>) {
            wait_at(&self.pause);
            let mut took = self.took.lock().unwrap();
            match crate::builder::provider_take(*took, stamp, fields.is_none()) {
                crate::builder::ProviderTake::Stale => {}
                crate::builder::ProviderTake::Unchanged => *took = Some((stamp, true)),
                crate::builder::ProviderTake::Write => {
                    *took = Some((stamp, fields.is_none()));
                    drop(took);
                    match fields {
                        Some(fields) => {
                            let provider = &fields["provider"];
                            self.note(format!("frame {} {}", provider["kind"], provider["model"]));
                        }
                        None => self.note("frame null".into()),
                    }
                }
            }
        }
        fn tell_windows(&self, payload: &Value) {
            self.told.lock().unwrap().push(payload.clone());
            self.note(format!("told {}", payload["choice"]["kind"]));
        }
    }

    #[test]
    fn a_start_that_finishes_while_another_ai_is_kept_leaves_the_builders_holding_the_new_ai() {
        let holders = Arc::new(Holders::keeping(Some(own())));
        let (at_send, go) = arm(&holders.pause);

        // The start's thread: its re-check passes, and it is about to send.
        let start = {
            let holders = holders.clone();
            std::thread::spawn(move || {
                hand_over_start_to(
                    &*holders,
                    || true,
                    OWN_MODEL,
                    &frame_of("openai-compatible", OWN_MODEL),
                    |sent| holders.note(format!("running {sent}")),
                )
            })
        };
        at_send.recv().unwrap();

        // Meanwhile the person keeps an account (`ai_choice_write`): the
        // choice is written, then announced.
        let (written, wait_written) = mpsc::channel();
        let write = {
            let holders = holders.clone();
            std::thread::spawn(move || {
                *holders.kept.lock().unwrap() = Some(account());
                written.send(()).unwrap();
                announce_choice_to(&*holders);
            })
        };
        wait_written.recv().unwrap();
        go.send(()).unwrap();
        assert!(start.join().unwrap(), "the start's frame was sent");
        write.join().unwrap();

        // The start's frame and `running` come first, then the runtime is
        // dropped at once, and the new AI comes last.
        assert_eq!(
            holders.log(),
            [
                format!("frame \"openai-compatible\" \"{OWN_MODEL}\""),
                "running true".to_string(),
                "frame null".to_string(),
                "told \"openai-compatible\"".to_string(),
                "frame \"openai-compatible\" \"mistral-small\"".to_string(),
            ]
        );
    }

    #[test]
    fn a_start_finished_after_another_ai_was_kept_sends_no_frame_and_no_running() {
        let holders = Holders::keeping(Some(account()));
        let sent = hand_over_start_to(
            &holders,
            || true,
            OWN_MODEL,
            &frame_of("openai-compatible", OWN_MODEL),
            |sent| holders.note(format!("running {sent}")),
        );
        assert!(!sent);
        assert_eq!(holders.log(), ["running false"]);

        // Another model of the own runtime kept: not this start's frame either.
        let other = Holders::keeping(Some(AiChoice {
            model: "qwen3:4b".into(),
            ..own()
        }));
        assert!(!hand_over_start_to(
            &other,
            || true,
            OWN_MODEL,
            &frame_of("openai-compatible", OWN_MODEL),
            |_| {}
        ));
        assert!(other.log().is_empty());
    }

    #[test]
    fn a_start_no_longer_wanted_sends_no_frame() {
        let holders = Holders::keeping(Some(own()));
        assert!(!hand_over_start_to(
            &holders,
            || false,
            OWN_MODEL,
            &frame_of("openai-compatible", OWN_MODEL),
            |sent| holders.note(format!("running {sent}")),
        ));
        assert_eq!(holders.log(), ["running false"]);
    }

    #[test]
    fn every_window_is_told_the_kept_choice_by_kind_and_model_only_then_the_builders_get_it() {
        let holders = Holders::keeping(Some(account()));
        announce_choice_to(&holders);
        let told = holders.told.lock().unwrap().clone();
        assert_eq!(
            told,
            [serde_json::json!({
                "choice": { "kind": "openai-compatible", "model": "mistral-small" },
                "onThisComputer": false,
            })]
        );
        // No address, no key, nothing else.
        let text = told[0].to_string();
        assert!(!text.contains("baseUrl") && !text.contains("example.test"));
        assert!(!text.contains("apiKey"));
        assert_eq!(told[0]["choice"].as_object().unwrap().len(), 2);
        // The choice, and whether it is on this computer.
        assert_eq!(told[0].as_object().unwrap().len(), 2);
        assert_eq!(
            holders.log(),
            [
                "frame null",
                "told \"openai-compatible\"",
                "frame \"openai-compatible\" \"mistral-small\""
            ]
        );

        // No choice kept: `null` to the windows, and no AI to the builders.
        let none = Holders::keeping(None);
        announce_choice_to(&none);
        assert_eq!(
            none.told.lock().unwrap().clone(),
            [serde_json::json!({ "choice": null, "onThisComputer": false })]
        );
        assert_eq!(none.log(), ["frame null", "told null"]);
    }

    /// Keep `choice`, as a write of the kept choice does, and announce it.
    fn keep(holders: &Holders, choice: AiChoice) {
        *holders.kept.lock().unwrap() = Some(choice);
        announce_choice_to(holders);
    }

    const ACCOUNT_FRAME: &str = "frame \"openai-compatible\" \"mistral-small\"";

    #[test]
    fn a_choice_that_yields_no_frame_leaves_every_builder_holding_no_ai() {
        // The own runtime, not running yet.
        let holders = Holders::keeping(None);
        keep(&holders, account());
        keep(&holders, own());
        let log = holders.log();
        let after = log.iter().position(|line| line == ACCOUNT_FRAME).unwrap();
        assert_eq!(log[after + 1..], ["frame null", "told \"sovrium-local\""]);

        // An account whose key the keychain does not give.
        let holders = Holders::keeping(None);
        keep(&holders, account());
        *holders.no_key.lock().unwrap() = true;
        keep(
            &holders,
            AiChoice {
                kind: "anthropic".into(),
                model: "claude".into(),
                base_url: None,
            },
        );
        let log = holders.log();
        let after = log.iter().position(|line| line == ACCOUNT_FRAME).unwrap();
        assert_eq!(log[after + 1..], ["frame null", "told \"anthropic\""]);

        // A local model the shell cannot confirm reads the same as a key not
        // given: `provider` answers none, and the builders hold no AI.
        let holders = Holders::keeping(None);
        keep(&holders, account());
        *holders.no_key.lock().unwrap() = true;
        keep(
            &holders,
            AiChoice {
                kind: "ollama".into(),
                model: "ministral-3:8b".into(),
                base_url: Some("http://127.0.0.1:11434".into()),
            },
        );
        assert_eq!(
            holders.log()[holders.log().len() - 2..],
            ["frame null", "told \"ollama\""]
        );
    }

    #[test]
    fn the_own_runtime_being_started_leaves_no_ai_until_its_start_hands_it_over() {
        let holders = Holders::keeping(None);
        keep(&holders, account());
        keep(&holders, own());
        // Nothing after the "no AI" (and the windows told) while it starts.
        assert_eq!(
            holders.log()[holders.log().len() - 2..],
            ["frame null", "told \"sovrium-local\""]
        );
        // The start hands it over: the builders hold it, and `running` follows.
        *holders.running.lock().unwrap() = true;
        assert!(hand_over_start_to(
            &holders,
            || true,
            OWN_MODEL,
            &frame_of("openai-compatible", OWN_MODEL),
            |sent| holders.note(format!("running {sent}")),
        ));
        let log = holders.log();
        let after = log.iter().position(|line| line == ACCOUNT_FRAME).unwrap();
        assert_eq!(
            log[after + 1..],
            [
                "frame null".to_string(),
                "told \"sovrium-local\"".to_string(),
                format!("frame \"openai-compatible\" \"{OWN_MODEL}\""),
                "running true".to_string(),
            ]
        );
    }

    #[test]
    fn a_no_ai_read_before_a_start_handed_over_never_replaces_the_start_s_frame() {
        // The own runtime is kept; its frame is read slowly (not running at
        // that moment), and the start hands it over before that read ends.
        let holders = Arc::new(Holders::keeping(None));
        keep(&holders, account());
        let (at_read, go) = arm(&holders.pause_read);
        let announce = {
            let holders = holders.clone();
            std::thread::spawn(move || keep(&holders, own()))
        };
        at_read.recv().unwrap();
        // While that read waits, nothing holds the order: the start hands
        // its frame over.
        *holders.running.lock().unwrap() = true;
        assert!(hand_over_start_to(
            &*holders,
            || true,
            OWN_MODEL,
            &frame_of("openai-compatible", OWN_MODEL),
            |sent| holders.note(format!("running {sent}")),
        ));
        // The read ends answering a frame of its moment: dropped, older.
        go.send(()).unwrap();
        announce.join().unwrap();
        let log = holders.log();
        let after = log.iter().position(|line| line == ACCOUNT_FRAME).unwrap();
        assert_eq!(
            log[after + 1..],
            [
                "frame null".to_string(),
                "told \"sovrium-local\"".to_string(),
                format!("frame \"openai-compatible\" \"{OWN_MODEL}\""),
                "running true".to_string(),
            ]
        );
    }

    #[test]
    fn a_read_that_waits_on_the_person_never_holds_the_order() {
        // An account is kept, and the keychain asks the person: the read of
        // its frame waits.
        let holders = Arc::new(Holders::keeping(None));
        let (at_read, go) = arm(&holders.pause_read);
        let announce = {
            let holders = holders.clone();
            std::thread::spawn(move || keep(&holders, account()))
        };
        at_read.recv().unwrap();
        // A window opens meanwhile: it takes its place in the order at once.
        let (opened, done) = mpsc::channel();
        std::thread::spawn(move || {
            let place = in_order(|place| place);
            opened.send(place).unwrap();
        });
        let place = done
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("opening a window does not wait on the keychain");
        assert!(place > 0);
        // The earlier AI was dropped at once, before the read ended.
        assert_eq!(holders.log(), ["frame null", "told \"openai-compatible\""]);
        go.send(()).unwrap();
        announce.join().unwrap();
        assert_eq!(holders.log().last().unwrap(), ACCOUNT_FRAME);
    }

    #[test]
    fn the_choice_event_is_named_and_shaped_as_the_windows_read_it() {
        assert_eq!(CHOICE_EVENT, "ai-choice:changed");
        assert_eq!(
            choice_changed_payload(Some(&own())),
            serde_json::json!({
                "choice": { "kind": "sovrium-local", "model": OWN_MODEL },
                "onThisComputer": true,
            })
        );
        assert_eq!(
            choice_changed_payload(None),
            serde_json::json!({ "choice": null, "onThisComputer": false })
        );
    }

    fn compatible(url: &str) -> AiChoice {
        AiChoice {
            kind: "openai-compatible".into(),
            model: "m".into(),
            base_url: Some(url.into()),
        }
    }

    #[test]
    fn the_window_is_told_whether_the_kept_choice_is_on_this_computer_never_its_address() {
        let on_this_computer = [
            ollama(),
            own(),
            compatible("http://127.0.0.1:1234/v1"),
            compatible("https://localhost:8443/v1"),
            compatible("https://0.0.0.0:8443/v1"),
        ];
        for choice in on_this_computer {
            let payload = choice_changed_payload(Some(&choice));
            assert_eq!(payload["onThisComputer"], true, "{choice:?}");
            let view = ChoiceView::of(Some(choice.clone()), false);
            assert!(view.on_this_computer, "{choice:?}");
            let read = serde_json::to_value(&view).unwrap();
            assert_eq!(read["onThisComputer"], true, "{choice:?}");
            // The event never carries the address.
            assert!(!payload.to_string().contains("baseUrl"), "{payload}");
            assert!(!payload.to_string().contains("://"), "{payload}");
        }
        for (case, choice) in [
            ("a provider's own service", account()),
            (
                "an address elsewhere",
                compatible("https://api.example.com/v1"),
            ),
        ] {
            assert_eq!(
                choice_changed_payload(Some(&choice))["onThisComputer"],
                false,
                "{case}"
            );
            assert!(
                !ChoiceView::of(Some(choice.clone()), true).on_this_computer,
                "{case}"
            );
        }
        let none = serde_json::to_value(ChoiceView::of(None, false)).unwrap();
        assert_eq!(
            none,
            serde_json::json!({ "choice": null, "hasKey": false, "onThisComputer": false })
        );
    }

    #[cfg(unix)]
    #[test]
    fn keeping_a_name_on_this_computer_follows_the_engine_s_rule() {
        use crate::words::Say;
        let Ok(listener) = std::net::TcpListener::bind("127.0.0.1:0") else {
            return;
        };
        let port = listener.local_addr().unwrap().port();
        if !crate::machine::LOCAL_AI || std::net::TcpListener::bind(("::1", port)).is_err() {
            return;
        }
        // The person's own listener on 127.0.0.1 only.
        let at = |url: String| endpoint_refusal(&compatible(&url));
        assert_eq!(at(format!("http://127.0.0.1:{port}/v1")), None);
        assert_eq!(at(format!("https://127.0.0.1:{port}/v1")), None);
        assert_eq!(at(format!("http://localhost:{port}/v1")), None);
        assert_eq!(at(format!("http://0.0.0.0:{port}/v1")), None);
        assert_eq!(
            at(format!("https://localhost:{port}/v1")),
            Some(Say::AddressNotOnlyYours)
        );
        assert_eq!(
            at(format!("https://[::]:{port}/v1")),
            Some(Say::AddressNotOnlyYours)
        );
        assert!(endpoint_trusted(&compatible(&format!(
            "http://localhost:{port}/v1"
        ))));
        assert!(!endpoint_trusted(&compatible(&format!(
            "https://localhost:{port}/v1"
        ))));
        // Nobody listening: the existing words, in either scheme.
        crate::machine::close_for_good(listener);
        for scheme in ["http", "https"] {
            assert_eq!(
                at(format!("{scheme}://localhost:{port}/v1")),
                Some(Say::LocalAiNotYours)
            );
        }
        // A server that leaves the computer has nothing to check here.
        assert_eq!(at("https://api.example.com/v1".into()), None);
    }

    fn ollama() -> AiChoice {
        AiChoice {
            kind: "ollama".into(),
            model: "ministral-3:8b".into(),
            base_url: Some("http://127.0.0.1:11434".into()),
        }
    }

    #[test]
    fn where_no_owner_can_be_named_no_ai_on_this_computer_is_read_or_handed_over() {
        // The own runtime and Ollama: never read (nothing started, nothing on
        // this computer asked), no frame.
        for local in [own(), ollama()] {
            let read = std::cell::Cell::new(false);
            let frame = provider_where(Some(local.clone()), false, |choice| {
                read.set(true);
                Some(frame_of(&choice.kind, &choice.model))
            });
            assert_eq!(frame, None, "{local:?}");
            assert!(!read.get(), "{local:?} was read");
        }
        // An account is unchanged there, and an AI on this computer elsewhere.
        assert!(provider_where(Some(account()), false, |c| Some(frame_of(
            &c.kind, &c.model
        )))
        .is_some());
        assert!(
            provider_where(Some(ollama()), true, |c| Some(frame_of(&c.kind, &c.model))).is_some()
        );
        assert_eq!(provider_where(None, true, |_| unreachable!()), None);
    }

    #[test]
    fn a_local_choice_kept_where_no_owner_can_be_named_leaves_every_builder_holding_no_ai() {
        // The kept choice is Ollama; the builders' frame is read as the shell
        // reads it there.
        struct There(Holders);
        impl ChoiceHolders for There {
            fn kept(&self) -> Option<AiChoice> {
                self.0.kept()
            }
            fn provider(&self) -> Option<Map<String, Value>> {
                provider_where(self.0.kept(), false, |c| Some(frame_of(&c.kind, &c.model)))
            }
            fn send_provider(&self, stamp: Stamp, fields: Option<&Map<String, Value>>) {
                self.0.send_provider(stamp, fields)
            }
            fn tell_windows(&self, payload: &Value) {
                self.0.tell_windows(payload)
            }
        }
        let there = There(Holders::keeping(Some(ollama())));
        announce_choice_to(&there);
        assert_eq!(there.0.log(), ["frame null", "told \"ollama\""]);
        // The kept choice is not erased.
        assert_eq!(there.kept(), Some(ollama()));
    }

    #[test]
    fn keeping_an_ai_on_this_computer_is_refused_where_no_owner_can_be_named() {
        use crate::words::Say;
        for local in [own(), ollama()] {
            assert_eq!(
                refusal_here(&local, false),
                Some(Say::LocalAiNotOnThisSystem)
            );
            assert_eq!(refusal_here(&local, true), None);
        }
        assert_eq!(refusal_here(&account(), false), None);
    }

    #[test]
    fn this_computer_s_preferred_languages_are_read() {
        // On macOS the list is never empty; elsewhere it may be.
        if cfg!(target_os = "macos") {
            assert!(!preferred_languages().is_empty());
        }
    }
}
