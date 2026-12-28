// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! What the shell DOES with the channel of `computer.rs`: one session per
//! spawned engine, the requests it carries out, the notification permission,
//! the person's per-app switch and folder grants (ADR-115 D1, D3, D4, D5).
//!
//! # The split with the engine
//!
//! The engine executes every `computer` operation it can do with its own
//! process, the file operations inside a granted folder included. The shell
//! executes only what needs the signed application's identity or puts
//! something in front of the person (ADR-115 D3): `notify`, `open` and
//! `clipboard` (a write; nothing here reads the clipboard). A
//! notification is shown by the shell, so it is credited to Sovrium and
//! governed by Sovrium's notification permission, and the person can switch it
//! off per app in one place. Showing it, with the sending app's name on its
//! subtitle line, is `notifications.rs`. `open` hands a web or email address,
//! or a document inside a granted folder, to the system, after re-checking it
//! against this shell's own grants (`folder_grants.rs`). `clipboard` puts a
//! text on the clipboard (`clipboard.rs`), under its own per-app limit.
//!
//! # Folder grants
//!
//! The person binds each folder name the app's config uses to a folder of
//! this computer, in the settings window, through the system's folder picker.
//! The shell keeps the grants in its own store and sends them to that app's
//! engine as the `grants` frame: right after `hello` on every spawn, and again
//! whenever the person grants or revokes one. It never opens a picker on the
//! engine's request.
//!
//! # What the page the engine serves can reach
//!
//! Nothing here. The requests arrive on the engine's stdout, which only this
//! process reads; `capabilities/default.json` is unchanged and still grants the
//! loopback origin no IPC at all. The two commands that read and flip the
//! switch are callable from the shell's own windows only, like every command.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_store::StoreExt;

use crate::computer::{
    self, classify, grants_line, hello_line, is_folder_name, offered_ops, reply_line, this_os,
    Answer, ChannelKey, EngineLine, FolderBinding, NotifyLimits, OpenArgs, Piece, Request,
};
use crate::folder_grants::{self, FolderList, GrantRefusal, OpenRefusal, Protected, StoredGrant};
use crate::notifications::{self, Notice};
use crate::settings::ProjectRef;
use crate::sidecar;

// ---------------------------------------------------------------------------
// The words a person or a model reads
// ---------------------------------------------------------------------------

/// The messages of the shell's refusals. They reach the engine, its run
/// history and the model that wrote the automation, so they are plain English,
/// start with their code (`Answer::refuse` adds it), name no path, and each
/// ends on what to do next: the person reads them through the assistant, and
/// the assistant decides from them whether to retry.
///
/// "Your computer" is the heading of the switch in the settings window
/// (`desktop/src/copy.ts`, `computer.title`); renaming one renames the other.
/// Only the codes are fixed (ADR-115 D2); the words are the desktop app's.
pub mod copy {
    pub const ACCESS_OFF: &str = "computer access is turned off for this app. The person can turn \
        it back on in Sovrium's settings, under Your computer; until then, do not retry";
    pub const NOT_OFFERED: &str = "the Sovrium desktop app on this computer cannot do this. \
        Remove the step, or check whether a newer version of Sovrium is available";
    /// Followed by what was wrong, from the shell's own check.
    pub fn over_caps(detail: &str) -> String {
        format!(
            "the desktop app does not accept this notification ({detail}). A title takes 1 to \
            100 characters and a body up to 500; shorten it and try again"
        )
    }
    pub const RATE_LIMITED: &str = "this app has shown 10 notifications in the last minute, the \
        most it may. This one was not shown; send fewer, or gather several events into one";
    pub const TOO_MANY_AT_ONCE: &str = "this app sent more requests to the desktop app at once \
        than it takes. This one was not carried out; try again in a moment";
    pub const PERMISSION_DENIED: &str = "notifications are turned off for Sovrium on this \
        computer. The person can turn them on in System Settings, under Notifications, then \
        Sovrium";
    pub const PERMISSION_UNDECIDED: &str = "Sovrium is waiting for permission to show \
        notifications. The person can choose Allow in the prompt on screen, or turn them on in \
        System Settings, under Notifications, then Sovrium";
    pub const NOT_SHOWN: &str = "this computer did not show the notification. Try again later";
    /// `open`: an address outside http, https and mailto.
    pub const OPEN_URL_REFUSED: &str = "the desktop app opens web addresses (http or https) and \
        email addresses (mailto) only, and this is neither. Check the address the step opens";
    /// `open`: neither an address nor a file in a folder; the engine broke the
    /// contract.
    pub const OPEN_ARGS_REFUSED: &str = "the desktop app received neither an address nor a file \
        in a folder to open. Check the step's target; if it is set, update the Sovrium desktop app";
    /// `open`, a file: no folder is chosen for the name.
    pub fn folder_not_bound(folder: &str) -> String {
        format!(
            "no folder on this computer is chosen for \"{folder}\" yet. The person can choose one \
            in Sovrium's settings, under Folders; until then, do not retry"
        )
    }
    pub fn folder_unavailable(folder: &str) -> String {
        format!(
            "the folder chosen for \"{folder}\" is not there right now: a drive may be \
            disconnected, or the folder was moved or renamed. The person can reconnect the drive, \
            or choose the folder again in Sovrium's settings, under Folders; then retry"
        )
    }
    pub fn file_not_found(folder: &str) -> String {
        format!(
            "the folder \"{folder}\" holds no file by that name. Check the file name in the step, \
            then retry"
        )
    }
    pub fn file_outside(folder: &str) -> String {
        format!(
            "the file is reached through a link that leads outside the folder \"{folder}\", so \
            the desktop app does not open it. Open a file kept in the folder itself"
        )
    }
    /// `open`, a file: the granted folder now leads, through a link, to a
    /// folder no grant may reach.
    pub fn folder_moved(folder: &str) -> String {
        format!(
            "the folder chosen for \"{folder}\" now leads, through a link, somewhere the app may \
            not reach, so the desktop app does not open anything in it. The person can choose the \
            folder again in Sovrium's settings, under Folders; until then, do not retry"
        )
    }
    pub const FILE_TYPE_REFUSED: &str = "the desktop app opens documents, spreadsheets, \
        presentations, PDFs, images, audio, video, plain text, CSV and Markdown files only, never \
        a program, a link or a folder. This file is none of those";
    pub fn folder_permission(folder: &str) -> String {
        format!(
            "this computer did not let Sovrium look in the folder \"{folder}\". The person can \
            allow it in System Settings, under Privacy & Security, Files & Folders, then Sovrium"
        )
    }
    pub const OPEN_RATE_LIMITED: &str = "this app has opened 10 things in the last minute, the \
        most it may. This one was not opened; open fewer, or try again in a minute";
    pub const NOT_OPENED: &str = "this computer could not open it. Check that an app that opens \
        this kind of file or address is installed, then retry";
    /// `open`: the system had not answered by the request's deadline.
    pub const NOT_OPENED_IN_TIME: &str = "this computer did not say in time whether it opened \
        the file or address, so it may still open. Do not retry on your own, or it could open \
        twice; the person can open it by hand if nothing appeared";
    /// `clipboard`: the text is missing, empty or over the cap. Followed by
    /// what was wrong, from the shell's own check.
    pub fn clipboard_over_caps(detail: &str) -> String {
        format!(
            "the desktop app does not copy this text ({detail}). It takes 1 to 100,000 \
            characters and never cuts a text; send a shorter one"
        )
    }
    pub const CLIPBOARD_RATE_LIMITED: &str = "this app has written to the clipboard 10 times in \
        the last minute, the most it may. This text was not copied; copy less often, or try again \
        in a minute";
    pub const NOT_COPIED: &str = "this computer did not accept the text on its clipboard, so \
        nothing was copied. Try again later";
    /// The system refused the permission request itself, with an error and
    /// no prompt ([`super::Permission::Failed`]). `reason` is the system's own
    /// sentence, cleaned by [`super::system_reason`], and may be in the Mac's
    /// language; when it is empty the parenthesis is left out.
    pub fn permission_request_failed(reason: &str) -> String {
        let said = if reason.is_empty() {
            String::new()
        } else {
            format!(" (macOS said: {reason})")
        };
        format!(
            "macOS could not ask whether Sovrium may show notifications{said}. No prompt \
            appeared, and nothing in System Settings needs turning on. The person can reinstall the \
            Sovrium desktop app, or update it to the latest version; until then, do not retry"
        )
    }
}

// ---------------------------------------------------------------------------
// The app key
// ---------------------------------------------------------------------------

/// The key an app is known by in everything per-app here: the switch, the
/// rate limit and (W2) the folder grants. Its canonical project folder, so two
/// spellings of one folder are one app; the path as given when it cannot be
/// resolved (a folder that is gone keeps its record until it is forgotten).
pub fn app_key(dir: &Path) -> String {
    std::fs::canonicalize(dir)
        .unwrap_or_else(|_| dir.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

// ---------------------------------------------------------------------------
// The per-app switch
// ---------------------------------------------------------------------------

/// The store file, in the shell's application config directory: per machine,
/// per OS user, never in the project folder (ADR-115 D5). A project may be
/// synced or committed, and the engine must never be able to write its own
/// permissions. W2's folder grants join each app's entry in this same file.
const STORE_FILE: &str = "computer.json";
const STORE_KEY: &str = "apps";

/// One app's entry. Unknown fields are kept as they were, so a shell that
/// predates a field never erases it on a write.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppEntry {
    /// The person's switch. Absent means on, which is the family's default in
    /// the desktop app (ADR-115 D1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access: Option<bool>,
    /// The person's folder grants, by folder name (ADR-115 D5).
    #[serde(
        default,
        skip_serializing_if = "BTreeMap::is_empty",
        deserialize_with = "folder_grants::lenient"
    )]
    pub folders: BTreeMap<String, StoredGrant>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// Every app's entry, by [`app_key`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ComputerStore(pub BTreeMap<String, AppEntry>);

impl ComputerStore {
    pub fn access_on(&self, app: &str) -> bool {
        self.0.get(app).and_then(|e| e.access).unwrap_or(true)
    }

    pub fn set_access(&mut self, app: &str, on: bool) {
        self.0.entry(app.to_string()).or_default().access = Some(on);
    }

    /// The app's folder grants.
    pub fn grants(&self, app: &str) -> BTreeMap<String, StoredGrant> {
        self.0
            .get(app)
            .map(|e| e.folders.clone())
            .unwrap_or_default()
    }

    /// What the app's engine is sent: its grants, or none while the person's
    /// switch is off (the engine then has the family off and needs none).
    pub fn bindings(&self, app: &str) -> Vec<FolderBinding> {
        if self.access_on(app) {
            folder_grants::bindings(&self.grants(app))
        } else {
            Vec::new()
        }
    }

    /// What the app's engine is sent now: [`Self::bindings`], less any grant
    /// that no longer holds where its folder leads ([`folder_grants::still_grantable`]).
    /// A set too long for one line of the channel is never sent, since the
    /// engine would drop it and keep the set it had: it is sent empty instead,
    /// which fails closed (every folder unbound until the person removes one).
    /// The settings window refuses the grant that would cause it
    /// ([`GrantRefusal::TooMany`]); only a store from an older shell can hold one.
    pub fn sendable(&self, app: &str, protected: &Protected) -> Vec<FolderBinding> {
        let grants: BTreeMap<String, StoredGrant> = self
            .grants(app)
            .into_iter()
            .filter(|(_, grant)| folder_grants::still_grantable(grant, protected))
            .collect();
        let bindings = if self.access_on(app) {
            folder_grants::bindings(&grants)
        } else {
            Vec::new()
        };
        if computer::grants_fit(&bindings) {
            bindings
        } else {
            log::warn!(
                "computer channel: {} folder grant(s) do not fit in one line; sending none",
                bindings.len()
            );
            Vec::new()
        }
    }

    /// The other apps this store knows, by their project folder.
    pub fn app_dirs(&self) -> Vec<PathBuf> {
        self.0.keys().map(PathBuf::from).collect()
    }

    pub fn grant(&mut self, app: &str, name: &str, path: &Path) {
        let entry = self.0.entry(app.to_string()).or_default();
        let grant = entry.folders.entry(name.to_string()).or_default();
        grant.path = path.to_string_lossy().into_owned();
    }

    /// Answers whether there was a grant to revoke.
    pub fn revoke(&mut self, app: &str, name: &str) -> bool {
        self.0
            .get_mut(app)
            .is_some_and(|e| e.folders.remove(name).is_some())
    }
}

/// Read the store. Missing or unreadable reads as empty: every app on. A
/// corrupt file must not stop an app from opening; the switch it held is
/// then lost, and the settings screen shows the switch as it now is.
pub fn load_store<R: Runtime>(app: &AppHandle<R>) -> ComputerStore {
    app.store(STORE_FILE)
        .ok()
        .and_then(|store| store.get(STORE_KEY))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

fn save_store<R: Runtime>(app: &AppHandle<R>, value: &ComputerStore) -> Result<(), String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    store.set(
        STORE_KEY,
        serde_json::to_value(value).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())
}

/// The switch for the open project.
pub fn read_access<R: Runtime>(app: &AppHandle<R>, window: &str) -> Result<bool, String> {
    let project = open_project(app, window)?;
    Ok(load_store(app).access_on(&app_key(&project.dir)))
}

/// Flip the switch for the open project, and restart that app's engine if it
/// is running, so the new value takes effect (ADR-115 D1: the window reloads,
/// durable runs resume). A paused or failed engine is left as it is; it reads
/// the switch when it next starts.
pub fn set_access<R: Runtime>(app: &AppHandle<R>, window: &str, on: bool) -> Result<bool, String> {
    let project = open_project(app, window)?;
    let key = app_key(&project.dir);
    let mut store = load_store(app);
    if store.access_on(&key) == on {
        return Ok(on);
    }
    store.set_access(&key, on);
    save_store(app, &store)?;
    let running = matches!(
        sidecar::snapshot_in(app, window).state,
        sidecar::ShellState::Starting
            | sidecar::ShellState::Serving { .. }
            | sidecar::ShellState::Restarting { .. }
    );
    if running {
        let (app, window) = (app.clone(), window.to_string());
        std::thread::spawn(move || {
            if let Err(message) = sidecar::start_in(&app, &window, project) {
                log::warn!("the engine did not restart after the computer switch: {message}");
            }
        });
    }
    Ok(on)
}

fn open_project<R: Runtime>(app: &AppHandle<R>, window: &str) -> Result<ProjectRef, String> {
    sidecar::snapshot_in(app, window)
        .project
        .ok_or_else(|| "No project is open.".to_string())
}

// ---------------------------------------------------------------------------
// One session per spawned engine
// ---------------------------------------------------------------------------

/// How many requests of one engine may be in hand at once. A request holds a
/// thread for at most [`computer::REQUEST_DEADLINE`]; an engine that floods the
/// channel gets `computer_rate_limited` beyond this rather than a thread each.
const MAX_IN_FLIGHT: usize = 16;

/// What the shell knows about one spawned engine's channel.
#[derive(Debug)]
pub struct Session {
    key: ChannelKey,
    app: String,
    access_on: bool,
    ops: Vec<&'static str>,
    /// The line under every notification's title: [`subtitle_for`].
    subtitle: Option<String>,
    in_flight: AtomicUsize,
    /// The grants this engine was last sent, so a change is sent once.
    sent: Mutex<Vec<FolderBinding>>,
    /// What no grant of this app may reach, built once per spawn.
    protected: Protected,
}

impl Session {
    /// A fresh key and the switch as it stands, for a spawn of `project`.
    pub fn open<R: Runtime>(app: &AppHandle<R>, project: &ProjectRef) -> Result<Self, String> {
        let key = ChannelKey::generate()?;
        let app_key = app_key(&project.dir);
        let store = load_store(app);
        let protected = protected_for(app, &project.dir, &store);
        Ok(Self {
            key,
            access_on: store.access_on(&app_key),
            sent: Mutex::new(store.sendable(&app_key, &protected)),
            protected,
            app: app_key,
            ops: usable_ops(offered_ops(this_os()), notifications::available()),
            subtitle: subtitle_for(project),
            in_flight: AtomicUsize::new(0),
        })
    }

    pub fn access_on(&self) -> bool {
        self.access_on
    }

    /// This spawn's channel key, kept by its supervisor for the frames that
    /// ride the same channel (the app pane's sign-in), and dropped with it.
    pub(crate) fn key(&self) -> &ChannelKey {
        &self.key
    }

    /// The first bytes on this engine's stdin: `hello`, then the app's
    /// `grants` (an empty set included), in one write (ADR-115 D4).
    pub fn greeting(&self) -> String {
        let sent = self.sent.lock().unwrap_or_else(|e| e.into_inner());
        format!(
            "{}{}",
            hello_line(&self.key, this_os(), &self.ops),
            grants_line(&self.key, &sent)
        )
    }
}

// ---------------------------------------------------------------------------
// The running engine's session, and the names its config uses
// ---------------------------------------------------------------------------

/// The session of each app's running engine, with its spawn generation, by
/// [`app_key`], so a grant made in the settings window reaches the engine of
/// the app it was made for. Each app window runs its own engine (ADR-092 A1),
/// and one app is open in at most one window, so the app names the engine. An
/// entry outlives its engine harmlessly: [`sidecar::write_to_engine`] refuses
/// a generation that is no longer running, and the next spawn replaces it.
#[derive(Default)]
pub struct SharedSession(pub Mutex<HashMap<String, (u64, Arc<Session>)>>);

/// The folder names each app's config uses, as its engine last said, by
/// [`app_key`]. Kept after the engine stops, so the settings window still
/// lists them for a paused app.
#[derive(Default)]
pub struct SharedFolderNames(pub Mutex<HashMap<String, Vec<String>>>);

/// The event the settings window listens to: the folder list changed (the
/// engine named its folders, or a grant was made or revoked). No payload; the
/// window reads the list again.
pub const FOLDERS_EVENT: &str = "sovrium://computer-folders";

/// Record the session of a fresh spawn, then send it the grants again if the
/// person changed them between the spawn's greeting and now.
pub fn attach<R: Runtime>(app: &AppHandle<R>, generation: u64, session: &Arc<Session>) {
    {
        let shared = app.state::<SharedSession>();
        let mut guard = shared.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(session.app.clone(), (generation, Arc::clone(session)));
    }
    push_grants(app, &session.app);
}

/// Send the engine of the app `app_key` its grants, if they changed since it
/// was last sent them. That app's engine is not running: nothing to do; the
/// next spawn's greeting carries them.
fn push_grants<R: Runtime>(app: &AppHandle<R>, app_key: &str) {
    let current = {
        let shared = app.state::<SharedSession>();
        let guard = shared.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.get(app_key).cloned()
    };
    let Some((generation, session)) = current else {
        return;
    };
    let now = load_store(app).sendable(&session.app, &session.protected);
    let mut sent = session.sent.lock().unwrap_or_else(|e| e.into_inner());
    if *sent == now {
        return;
    }
    if sidecar::write_to_engine(app, generation, &grants_line(&session.key, &now)) {
        *sent = now;
    }
}

/// What this build offers the engine: the OS's operations, less `notify`
/// when the shell cannot show a notification (an unbundled build, M7), so the
/// engine answers `computer_unsupported` itself rather than asking for one the
/// shell would refuse.
pub fn usable_ops(ops: Vec<&'static str>, can_notify: bool) -> Vec<&'static str> {
    ops.into_iter()
        .filter(|op| can_notify || *op != "notify")
        .collect()
}

/// The per-app notification count, shared by every session.
#[derive(Default)]
pub struct SharedNotifyLimits(pub Mutex<NotifyLimits>);

/// One piece of the engine's stdout.
pub fn on_stdout<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    session: &Arc<Session>,
    piece: Piece,
) {
    let line = match piece {
        Piece::Line(line) => line,
        Piece::Oversize(bytes) => {
            return protocol_note(
                app,
                generation,
                &format!(
                    "dropped a line of {bytes} bytes, over the {} byte limit",
                    computer::MAX_LINE_BYTES
                ),
            );
        }
    };
    // The app pane's sign-in answer rides this channel too; it is read (or
    // dropped whole) before anything else, so it never reaches the log.
    if crate::app_pane::on_engine_line(app, &session.key, &line) {
        return;
    }
    match classify(&line, &session.key) {
        // Log text, as stdout was before the channel: an engine that does not
        // speak the protocol keeps its log, and an unkeyed frame is recorded
        // and never acted on (ADR-115 D4).
        // A line that carries this spawn's key without being a frame the
        // shell reads (a field missing, the JSON cut off) is text too, and the
        // key never reaches the log with it.
        EngineLine::Text | EngineLine::Unkeyed => {
            sidecar::record(app, generation, "out", session.key.redact(&line))
        }
        EngineLine::Malformed(reason) => protocol_note(
            app,
            generation,
            &session.key.redact(&format!("dropped a frame: {reason}")),
        ),
        // The names are display text for the settings window, never acted
        // on: a name is the app's word, and granting is the person's gesture.
        EngineLine::Folders(names) => remember_names(app, generation, &session.app, names),
        EngineLine::Request(request) => dispatch(app, generation, session, request),
    }
}

fn remember_names<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    app_key: &str,
    names: Vec<String>,
) {
    let (names, dropped) = folder_grants::usable_names(names);
    if dropped > 0 {
        protocol_note(
            app,
            generation,
            &format!("dropped {dropped} folder name(s) that are not folder names or repeat one"),
        );
    }
    log::info!(
        "the open app's config uses {} computer folder name(s)",
        names.len()
    );
    {
        let shared = app.state::<SharedFolderNames>();
        let mut guard = shared.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(app_key.to_string(), names);
    }
    let _ = app.emit(FOLDERS_EVENT, ());
}

fn protocol_note<R: Runtime>(app: &AppHandle<R>, generation: u64, note: &str) {
    log::warn!("computer channel: {note}");
    sidecar::record(app, generation, "out", format!("(computer channel) {note}"));
}

/// Answer one request off the pump, which must keep reading the engine.
fn dispatch<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    session: &Arc<Session>,
    request: Request,
) {
    if session.in_flight.fetch_add(1, Ordering::SeqCst) >= MAX_IN_FLIGHT {
        session.in_flight.fetch_sub(1, Ordering::SeqCst);
        let answer = Answer::refuse("computer_rate_limited", copy::TOO_MANY_AT_ONCE);
        reply(app, generation, session, &request.id, &answer);
        return;
    }
    let app = app.clone();
    let session = Arc::clone(session);
    std::thread::spawn(move || {
        let answer = answer_request(&app, &session, &request);
        reply(&app, generation, &session, &request.id, &answer);
        session.in_flight.fetch_sub(1, Ordering::SeqCst);
    });
}

fn reply<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    session: &Session,
    id: &str,
    answer: &Answer,
) {
    if !sidecar::write_to_engine(app, generation, &reply_line(&session.key, id, answer)) {
        log::info!("a computer reply was not delivered: the engine it answers has stopped");
    }
}

// ---------------------------------------------------------------------------
// Deciding, then doing
// ---------------------------------------------------------------------------

/// The code of a permission request the system itself refused, with an
/// error ([`Permission::Failed`]).
pub const AUTHORIZATION_FAILED_CODE: &str = "computer_unsupported";

/// Where the notification permission stands, as far as the shell can tell.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Permission {
    /// Allowed, or this build cannot ask (see `notifications::ensure_permission`).
    Allowed,
    /// The person or the OS turned notifications off for Sovrium.
    Denied,
    /// A prompt is in front of the person, unanswered within the deadline.
    Undecided,
    /// The system refused the request itself, with an error and usually
    /// without a prompt: nobody turned anything off. Carries the system's
    /// own description, raw; [`system_reason`] cleans it for the run step.
    Failed(String),
}

/// Everything about a request except showing it, with the two effects
/// (asking the OS for the permission, counting against the app's limit)
/// passed in, so the order of the checks and every code are testable.
///
/// The order: the switch, then what this build offers and its caps, then the
/// permission, then the limit. Nothing is asked of the OS for a request that
/// would be refused anyway, and a notification the OS would not show does not
/// use one of the app's slots.
pub fn decide(
    access_on: bool,
    offered: &[&str],
    request: &Request,
    permission: impl FnOnce() -> Permission,
    admit: impl FnOnce() -> bool,
) -> Result<(String, Option<String>), Answer> {
    precheck(access_on, offered, request)?;
    match permission() {
        Permission::Allowed => {}
        Permission::Denied => {
            return Err(Answer::refuse(
                "computer_permission_denied",
                copy::PERMISSION_DENIED,
            ))
        }
        Permission::Undecided => {
            return Err(Answer::refuse(
                "computer_permission_denied",
                copy::PERMISSION_UNDECIDED,
            ))
        }
        Permission::Failed(raw) => {
            return Err(Answer::refuse(
                AUTHORIZATION_FAILED_CODE,
                &copy::permission_request_failed(&system_reason(&raw)),
            ))
        }
    }
    if !admit() {
        return Err(Answer::refuse("computer_rate_limited", copy::RATE_LIMITED));
    }
    Ok(computer::notify_text(request))
}

/// The checks every request passes first, whatever its operation: the
/// person's switch, then what this build offers and its caps.
pub fn precheck(access_on: bool, offered: &[&str], request: &Request) -> Result<(), Answer> {
    if !access_on {
        // The engine was started with the family off and should not have
        // sent this; refused all the same.
        return Err(Answer::refuse("computer_unavailable", copy::ACCESS_OFF));
    }
    let Some(refusal) = computer::check_request(request, offered) else {
        return Ok(());
    };
    log::warn!(
        "computer channel: the engine broke the contract ({}): {}",
        refusal.rule,
        refusal.detail
    );
    let message = match (refusal.code, refusal.rule) {
        ("computer_unsupported", _) => copy::NOT_OFFERED.to_string(),
        (_, "open-url") => copy::OPEN_URL_REFUSED.to_string(),
        (_, "open-args" | "open-path") => copy::OPEN_ARGS_REFUSED.to_string(),
        (_, "clipboard-args") => copy::clipboard_over_caps(&refusal.detail),
        _ => copy::over_caps(&refusal.detail),
    };
    Err(Answer::refuse(refusal.code, &message))
}

/// What an `open` request opens, once checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenTarget {
    /// A web or email address, in the form handed to the system
    /// (`computer::open_url_target`: the parser's own spelling).
    Address(String),
    /// A document, by its real path inside a granted folder.
    File(PathBuf),
}

/// Everything about an `open` except opening, with the two effects (finding
/// the file in the grants, counting against the app's limit) passed in.
///
/// The order: the switch, what this build offers and the arguments, then the
/// file in its folder, then the limit, so a refused target uses no slot.
pub fn decide_open(
    access_on: bool,
    offered: &[&str],
    request: &Request,
    resolve: impl FnOnce(&str, &str) -> Result<PathBuf, OpenRefusal>,
    admit: impl FnOnce() -> bool,
) -> Result<OpenTarget, Answer> {
    precheck(access_on, offered, request)?;
    // `precheck` passed, so the arguments read; the value carried out is the
    // one `open_args` checked, never a second reading of the request.
    let checked = computer::open_args(&request.args)
        .map_err(|refusal| Answer::refuse(refusal.code, copy::OPEN_ARGS_REFUSED))?;
    let target = match checked {
        OpenArgs::Url(url) => OpenTarget::Address(url),
        OpenArgs::File { folder, path } => match resolve(&folder, &path) {
            Ok(path) => OpenTarget::File(path),
            Err(refusal) => {
                let message = match refusal {
                    OpenRefusal::NotBound => copy::folder_not_bound(&folder),
                    OpenRefusal::Unavailable => copy::folder_unavailable(&folder),
                    OpenRefusal::NotFound => copy::file_not_found(&folder),
                    OpenRefusal::Outside => copy::file_outside(&folder),
                    OpenRefusal::Moved => copy::folder_moved(&folder),
                    OpenRefusal::Type => copy::FILE_TYPE_REFUSED.to_string(),
                    OpenRefusal::Permission => copy::folder_permission(&folder),
                };
                return Err(Answer::refuse(refusal.code(), &message));
            }
        },
    };
    if !admit() {
        return Err(Answer::refuse(
            "computer_rate_limited",
            copy::OPEN_RATE_LIMITED,
        ));
    }
    Ok(target)
}

/// Everything about a `clipboard` write except writing, with the count
/// against the app's limit passed in: the switch, what this build offers and
/// the text's caps, then the limit, so a refused text uses no slot.
pub fn decide_clipboard(
    access_on: bool,
    offered: &[&str],
    request: &Request,
    admit: impl FnOnce() -> bool,
) -> Result<String, Answer> {
    precheck(access_on, offered, request)?;
    if !admit() {
        return Err(Answer::refuse(
            "computer_rate_limited",
            copy::CLIPBOARD_RATE_LIMITED,
        ));
    }
    Ok(computer::clipboard_text(request))
}

fn answer_request<R: Runtime>(app: &AppHandle<R>, session: &Session, request: &Request) -> Answer {
    match request.op.as_str() {
        "open" => return answer_open(app, session, request),
        "clipboard" => return answer_clipboard(app, session, request),
        _ => {}
    }
    let deadline = Instant::now() + computer::REQUEST_DEADLINE;
    let decided = decide(
        session.access_on,
        &session.ops,
        request,
        || notifications::ensure_permission(deadline),
        || {
            let limits = app.state::<SharedNotifyLimits>();
            let mut guard = limits.0.lock().unwrap_or_else(|e| e.into_inner());
            guard.admit(&session.app, Instant::now())
        },
    );
    let (title, body) = match decided {
        Ok(text) => text,
        Err(answer) => return answer,
    };
    let notice = Notice {
        title,
        subtitle: session.subtitle.clone(),
        body,
        app_key: session.app.clone(),
    };
    match notifications::show(&notice, deadline) {
        Ok(()) => Answer::Done,
        Err(reason) => {
            log::warn!("a notification could not be shown: {reason}");
            Answer::refuse("computer_unsupported", copy::NOT_SHOWN)
        }
    }
}

fn answer_clipboard<R: Runtime>(
    app: &AppHandle<R>,
    session: &Session,
    request: &Request,
) -> Answer {
    let deadline = Instant::now() + computer::REQUEST_DEADLINE;
    let decided = decide_clipboard(session.access_on, &session.ops, request, || {
        let limits = app.state::<SharedNotifyLimits>();
        let mut guard = limits.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.admit_clipboard(&session.app, Instant::now())
    });
    let text = match decided {
        Ok(text) => text,
        Err(answer) => return answer,
    };
    // The length only, never the text (ADR-115 D6: a clipboard write keeps
    // its length and nothing else).
    let length = text.chars().count();
    match crate::clipboard::write_text(app, text, deadline) {
        Ok(()) => {
            log::info!("an automation put {length} character(s) on the clipboard");
            Answer::Done
        }
        Err(reason) => {
            log::warn!("the clipboard did not take an automation's text: {reason}");
            Answer::refuse("computer_unsupported", copy::NOT_COPIED)
        }
    }
}

fn answer_open<R: Runtime>(app: &AppHandle<R>, session: &Session, request: &Request) -> Answer {
    let deadline = Instant::now() + computer::REQUEST_DEADLINE;
    // The grants as they stand now, not as they stood at the spawn: a folder
    // the person revoked a second ago is revoked for `open` already. Each is
    // judged again by where it leads now (`folder_grants::resolve_open_file`).
    let grants = load_store(app).grants(&session.app);
    let protected = session.protected.clone();
    let decided = decide_open(
        session.access_on,
        &session.ops,
        request,
        |folder, path| folder_grants::resolve_open_file(&grants, &protected, folder, path),
        || {
            let limits = app.state::<SharedNotifyLimits>();
            let mut guard = limits.0.lock().unwrap_or_else(|e| e.into_inner());
            guard.admit_open(&session.app, Instant::now())
        },
    );
    let target = match decided {
        Ok(target) => target,
        Err(answer) => return answer,
    };
    match within_deadline(deadline, move || match target {
        OpenTarget::Address(url) => tauri_plugin_opener::open_url(url, None::<&str>),
        OpenTarget::File(path) => tauri_plugin_opener::open_path(path, None::<&str>),
    }) {
        Some(Ok(())) => Answer::Done,
        Some(Err(reason)) => {
            log::warn!("the system did not open what an automation asked for: {reason}");
            Answer::refuse("computer_unsupported", copy::NOT_OPENED)
        }
        None => {
            log::warn!("the system did not say within the deadline whether it opened something");
            Answer::refuse("computer_unsupported", copy::NOT_OPENED_IN_TIME)
        }
    }
}

/// Run `work` on its own thread and wait for it until `deadline`: its result,
/// or `None` when it had not finished by then. The thread is left to finish on
/// its own; what it does after the deadline is not reported (the engine was
/// already answered), only logged by the caller's own wording.
pub fn within_deadline<T, E>(
    deadline: Instant,
    work: impl FnOnce() -> Result<T, E> + Send + 'static,
) -> Option<Result<T, String>>
where
    T: Send + 'static,
    E: std::fmt::Display,
{
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(work().map_err(|e| e.to_string()));
    });
    rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .ok()
}

// ---------------------------------------------------------------------------
// Granting and revoking, from the settings window
// ---------------------------------------------------------------------------

/// The folder list of the app open in window `window`, for the settings window.
pub fn read_folders<R: Runtime>(app: &AppHandle<R>, window: &str) -> Result<FolderList, String> {
    let project = open_project(app, window)?;
    let key = app_key(&project.dir);
    let grants = load_store(app).grants(&key);
    let names = app.state::<SharedFolderNames>();
    let guard = names.0.lock().unwrap_or_else(|e| e.into_inner());
    Ok(folder_grants::folder_rows(
        guard.get(&key).map(Vec::as_slice),
        &grants,
    ))
}

/// What a grant came to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "kebab-case")]
pub enum GrantOutcome {
    /// The folder is granted; `path` is where it is.
    Granted { path: String },
    /// The person closed the picker: nothing changed.
    Cancelled,
    /// The folder may not be granted; nothing changed. `path` is the folder
    /// the person picked, for the sentence that says why.
    Refused { reason: GrantRefusal, path: String },
}

/// What no grant of the app in `project` may reach: the shell's directories
/// and bundle, and every other app this computer knows (the recent projects,
/// and the apps of the grant store).
fn protected_for<R: Runtime>(
    app: &AppHandle<R>,
    project: &Path,
    store: &ComputerStore,
) -> Protected {
    let mut others: Vec<PathBuf> = crate::settings::load(app)
        .recents
        .into_iter()
        .map(|recent| recent.dir)
        .collect();
    others.extend(store.app_dirs());
    Protected::here(project, &shell_dirs(app), &others)
}

/// The shell's own directories, which no grant may reach.
fn shell_dirs<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    let paths = app.path();
    [
        paths.app_config_dir(),
        paths.app_data_dir(),
        paths.app_local_data_dir(),
    ]
    .into_iter()
    .filter_map(Result::ok)
    .collect()
}

/// Bind `name`, for the app open in window `engine_window`, to a folder the
/// person picks now, in the system's folder picker, over `parent`. Blocks
/// until the picker closes: call it off the main thread (the command is
/// `async`).
pub fn grant_folder<R: Runtime>(
    app: &AppHandle<R>,
    engine_window: &str,
    parent: &tauri::Window<R>,
    name: &str,
    title: &str,
) -> Result<GrantOutcome, String> {
    use tauri_plugin_dialog::DialogExt;

    if !is_folder_name(name) {
        return Err(format!("\"{name}\" is not a folder name."));
    }
    let project = open_project(app, engine_window)?;
    let key = app_key(&project.dir);
    let mut dialog = app
        .dialog()
        .file()
        .set_parent(parent)
        .set_title(title)
        .set_can_create_directories(true);
    if let Some(current) = load_store(app).grants(&key).get(name) {
        dialog = dialog.set_directory(&current.path);
    }
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(GrantOutcome::Cancelled);
    };
    let picked = picked
        .into_path()
        .map_err(|e| format!("The folder picked could not be read: {e}"))?;
    let mut store = load_store(app);
    let protected = protected_for(app, &project.dir, &store);
    let refused = |reason| GrantOutcome::Refused {
        reason,
        path: picked.to_string_lossy().into_owned(),
    };
    let folder = match folder_grants::check_picked(&picked, &protected) {
        Ok(folder) => folder,
        Err(reason) => return Ok(refused(reason)),
    };
    let mut after = store.clone();
    after.grant(&key, name, &folder);
    if !computer::grants_fit(&folder_grants::bindings(&after.grants(&key))) {
        return Ok(refused(GrantRefusal::TooMany));
    }
    store.grant(&key, name, &folder);
    save_store(app, &store)?;
    push_grants(app, &key);
    let _ = app.emit(FOLDERS_EVENT, ());
    Ok(GrantOutcome::Granted {
        path: folder.to_string_lossy().into_owned(),
    })
}

/// Unbind `name` for the app open in window `window`. Answers whether there
/// was a grant.
pub fn revoke_folder<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    name: &str,
) -> Result<bool, String> {
    let project = open_project(app, window)?;
    let key = app_key(&project.dir);
    let mut store = load_store(app);
    if !store.revoke(&key, name) {
        return Ok(false);
    }
    save_store(app, &store)?;
    push_grants(app, &key);
    let _ = app.emit(FOLDERS_EVENT, ());
    Ok(true)
}

// ---------------------------------------------------------------------------
// The subtitle: which app sent it
// ---------------------------------------------------------------------------

/// The most characters of an app's name the subtitle carries. macOS shows
/// one line of it; past this the name is cut with an ellipsis.
pub const SUBTITLE_MAX_CHARS: usize = 60;

/// The subtitle of every notification an app sends: its display name, else
/// its folder's name. macOS credits all of them to Sovrium, and several apps
/// can run in the shell, so this line is how the person tells which one
/// spoke. `None` only when neither yields a visible character.
///
/// The name is the person's word, but it reaches a system surface: control
/// characters become spaces and the bidirectional controls are dropped (they
/// can make a name read as another), runs of white space close up, and the
/// result is cut to [`SUBTITLE_MAX_CHARS`].
pub fn subtitle_for(project: &ProjectRef) -> Option<String> {
    let folder = project
        .dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let name = clean_display_name(&project.name);
    if !name.is_empty() {
        return Some(name);
    }
    Some(clean_display_name(&folder)).filter(|name| !name.is_empty())
}

fn is_bidi_control(c: char) -> bool {
    computer::is_bidi_control(c)
}

fn clean_display_name(raw: &str) -> String {
    clean_line(raw, SUBTITLE_MAX_CHARS)
}

/// One line of text from elsewhere, made safe to show: control characters
/// become spaces, bidirectional controls are dropped, runs of white space
/// close up, and the result is cut to `max` characters with an ellipsis.
fn clean_line(raw: &str, max: usize) -> String {
    let spaced: String = raw
        .chars()
        .filter(|c| !is_bidi_control(*c))
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let joined = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    if joined.chars().count() <= max {
        return joined;
    }
    let kept: String = joined.chars().take(max - 1).collect();
    format!("{}…", kept.trim_end())
}

/// The most characters of the system's own reason a run step carries.
pub const SYSTEM_REASON_MAX_CHARS: usize = 200;

/// The system's description of an error, as a run step may carry it: one
/// clean line of at most [`SYSTEM_REASON_MAX_CHARS`], with no closing full
/// stop; empty when the system gave no reason.
///
/// A message names no path, not even in pieces: every word that holds a path
/// separator (`/` or `\`) is left out whole, so a home folder's name never
/// reaches the run step through a path the system quoted.
/// It is the framework's sentence about the request, never a value of the
/// person's, so it holds nothing else of hers.
pub fn system_reason(raw: &str) -> String {
    let unpathed = raw
        .split_whitespace()
        .filter(|word| !word.contains(['/', '\\']))
        .collect::<Vec<_>>()
        .join(" ");
    let line = clean_line(&unpathed, SYSTEM_REASON_MAX_CHARS);
    line.trim_end_matches(['.', ' ']).to_string()
}

/// A click on a notification brings forward the window of the app that sent
/// it. Registered once, at setup.
pub fn listen_for_clicks<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    notifications::listen_for_clicks(move |sender| {
        bring_sender_forward(&handle, sender.as_deref());
    });
}

/// Bring forward the window holding the app with key `sender` ([`app_key`]),
/// and answer its label.
///
/// A notification from an app no longer open, or that names none, brings
/// Sovrium's first window forward and changes nothing else: it does not reopen
/// the app, because a click on a stale notification is not a request to switch
/// apps. So does one whose window is claimed and not made yet.
pub(crate) fn bring_sender_forward<R: Runtime>(app: &AppHandle<R>, sender: Option<&str>) -> String {
    let window = sender.and_then(|key| sidecar::window_of_project(app, Path::new(key)));
    match window {
        Some(label) if crate::windows::bring_forward(app, &label) => label,
        _ => {
            crate::windows::show_main(app);
            sidecar::MAIN_WINDOW.to_string()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn notify(title: &str) -> Request {
        let mut args = Map::new();
        args.insert("title".into(), Value::String(title.into()));
        Request {
            id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
            op: "notify".into(),
            args,
        }
    }

    fn code(result: &Result<(String, Option<String>), Answer>) -> Option<&'static str> {
        match result {
            Err(Answer::Refused { code, .. }) => Some(code),
            _ => None,
        }
    }

    #[test]
    fn a_valid_notify_with_permission_and_room_is_shown() {
        let got = decide(
            true,
            &["notify"],
            &notify("Paid"),
            || Permission::Allowed,
            || true,
        );
        assert_eq!(got, Ok(("Paid".into(), None)));
    }

    #[test]
    fn the_switch_off_refuses_before_anything_is_asked() {
        let asked = Cell::new(false);
        let got = decide(
            false,
            &["notify"],
            &notify("Paid"),
            || {
                asked.set(true);
                Permission::Allowed
            },
            || true,
        );
        assert_eq!(code(&got), Some("computer_unavailable"));
        assert!(!asked.get(), "no permission prompt for a refused request");
    }

    #[test]
    fn an_operation_not_offered_is_unsupported_without_a_prompt() {
        let asked = Cell::new(false);
        let mut request = notify("x");
        request.op = "clipboard".into();
        let got = decide(
            true,
            &["notify"],
            &request,
            || {
                asked.set(true);
                Permission::Allowed
            },
            || true,
        );
        assert_eq!(code(&got), Some("computer_unsupported"));
        assert!(!asked.get());
        let got = decide(true, &[], &notify("x"), || Permission::Allowed, || true);
        assert_eq!(code(&got), Some("computer_unsupported"));
    }

    #[test]
    fn a_title_over_its_cap_is_refused_without_a_prompt_or_a_slot() {
        let used = Cell::new(false);
        let got = decide(
            true,
            &["notify"],
            &notify(&"t".repeat(101)),
            || Permission::Allowed,
            || {
                used.set(true);
                true
            },
        );
        assert_eq!(code(&got), Some("text_too_large"));
        assert!(!used.get());
    }

    #[test]
    fn denied_and_undecided_are_permission_denied_and_use_no_slot() {
        for permission in [Permission::Denied, Permission::Undecided] {
            let used = Cell::new(false);
            let got = decide(
                true,
                &["notify"],
                &notify("x"),
                || permission.clone(),
                || {
                    used.set(true);
                    true
                },
            );
            assert_eq!(code(&got), Some("computer_permission_denied"));
            assert!(
                !used.get(),
                "{permission:?} must not count against the limit"
            );
        }
    }

    #[test]
    fn a_refusal_by_the_person_keeps_its_copy() {
        let got = decide(
            true,
            &["notify"],
            &notify("x"),
            || Permission::Denied,
            || true,
        );
        let Err(Answer::Refused { message, .. }) = got else {
            panic!("a refusal")
        };
        assert!(message.ends_with(copy::PERMISSION_DENIED), "{message}");
    }

    #[test]
    fn a_request_the_system_refused_is_not_the_persons_refusal() {
        // Seen live 2026-12-18: a bundle whose signature did not bind its
        // Info.plist; macOS answered with an error and showed no prompt.
        let used = Cell::new(false);
        let got = decide(
            true,
            &["notify"],
            &notify("x"),
            || Permission::Failed("Notifications are not allowed for this application".into()),
            || {
                used.set(true);
                true
            },
        );
        let Err(Answer::Refused { code, message }) = got else {
            panic!("a refusal")
        };
        assert_eq!(code, AUTHORIZATION_FAILED_CODE);
        assert_ne!(code, "computer_permission_denied");
        assert!(
            message.contains("Notifications are not allowed for this application"),
            "{message}"
        );
        assert!(!message.contains(copy::PERMISSION_DENIED), "{message}");
        assert!(
            !used.get(),
            "a failed request must not count against the limit"
        );
    }

    #[test]
    fn a_failed_request_without_a_reason_leaves_the_parenthesis_out() {
        let with = copy::permission_request_failed("Notifications are not allowed");
        assert!(
            with.starts_with(
                "macOS could not ask whether Sovrium may show notifications (macOS said: \
                 Notifications are not allowed). No prompt appeared"
            ),
            "{with}"
        );
        let without = copy::permission_request_failed(&system_reason(" . "));
        assert!(
            without.starts_with("macOS could not ask whether Sovrium may show notifications. No"),
            "{without}"
        );
        assert!(!without.contains("macOS said"), "{without}");
    }

    #[test]
    fn the_systems_reason_is_one_bounded_line_naming_no_path() {
        assert_eq!(
            system_reason("Notifications are not allowed for this application."),
            "Notifications are not allowed for this application"
        );
        assert_eq!(
            system_reason("line one\nline\t two\u{202E}"),
            "line one line two"
        );
        assert_eq!(
            system_reason("the file /Users/someone/x and C:\\y could not be read."),
            "the file and could not be read"
        );
        assert_eq!(system_reason("/Users/someone"), "");
        assert_eq!(system_reason(""), "");
        assert_eq!(system_reason(" \n. "), "");
        let long = system_reason(&"a".repeat(1000));
        assert_eq!(long.chars().count(), SYSTEM_REASON_MAX_CHARS);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn a_full_window_is_rate_limited() {
        let got = decide(
            true,
            &["notify"],
            &notify("x"),
            || Permission::Allowed,
            || false,
        );
        assert_eq!(code(&got), Some("computer_rate_limited"));
    }

    #[test]
    fn every_message_starts_with_its_code_and_names_no_path() {
        let cases = [
            decide(
                false,
                &["notify"],
                &notify("x"),
                || Permission::Allowed,
                || true,
            ),
            decide(true, &[], &notify("x"), || Permission::Allowed, || true),
            decide(
                true,
                &["notify"],
                &notify(""),
                || Permission::Allowed,
                || true,
            ),
            decide(
                true,
                &["notify"],
                &notify("x"),
                || Permission::Denied,
                || true,
            ),
            decide(
                true,
                &["notify"],
                &notify("x"),
                || Permission::Undecided,
                || true,
            ),
            decide(
                true,
                &["notify"],
                &notify("x"),
                || Permission::Failed("a reason from C:\\ and /tmp".into()),
                || true,
            ),
            decide(
                true,
                &["notify"],
                &notify("x"),
                || Permission::Allowed,
                || false,
            ),
        ];
        for case in cases {
            let Err(Answer::Refused { code, message }) = case else {
                panic!("each case is a refusal")
            };
            assert!(computer::FAILURE_CODES.contains(&code));
            assert!(message.starts_with(code), "{message}");
            assert!(
                !message.contains('/') && !message.contains('\\'),
                "{message}"
            );
        }
    }

    fn open_request(args: serde_json::Value) -> Request {
        Request {
            id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
            op: "open".into(),
            args: args.as_object().unwrap().clone(),
        }
    }

    fn open_code(result: &Result<OpenTarget, Answer>) -> Option<&'static str> {
        match result {
            Err(Answer::Refused { code, .. }) => Some(code),
            _ => None,
        }
    }

    #[test]
    fn an_address_opens_without_looking_at_any_folder() {
        let got = decide_open(
            true,
            &["open"],
            &open_request(serde_json::json!({ "url": "https://example.com/a" })),
            |_, _| panic!("no folder for an address"),
            || true,
        );
        assert_eq!(got, Ok(OpenTarget::Address("https://example.com/a".into())));
    }

    #[test]
    fn a_file_opens_by_its_real_path() {
        let got = decide_open(
            true,
            &["open"],
            &open_request(serde_json::json!({ "folder": "invoices", "path": "a.pdf" })),
            |folder, path| {
                assert_eq!((folder, path), ("invoices", "a.pdf"));
                Ok(PathBuf::from("/real/a.pdf"))
            },
            || true,
        );
        assert_eq!(got, Ok(OpenTarget::File(PathBuf::from("/real/a.pdf"))));
    }

    #[test]
    fn open_refusals_come_before_the_limit_and_use_no_slot() {
        for refusal in [
            OpenRefusal::NotBound,
            OpenRefusal::Unavailable,
            OpenRefusal::NotFound,
            OpenRefusal::Outside,
            OpenRefusal::Type,
            OpenRefusal::Permission,
        ] {
            let used = Cell::new(false);
            let got = decide_open(
                true,
                &["open"],
                &open_request(serde_json::json!({ "folder": "invoices", "path": "a.pdf" })),
                |_, _| Err(refusal),
                || {
                    used.set(true);
                    true
                },
            );
            assert_eq!(open_code(&got), Some(refusal.code()));
            assert!(!used.get(), "{refusal:?} must not count against the limit");
        }
    }

    #[test]
    fn open_is_checked_like_every_request_first() {
        let resolve = |_: &str, _: &str| -> Result<PathBuf, OpenRefusal> {
            panic!("nothing is looked at for a refused request")
        };
        let file = serde_json::json!({ "folder": "invoices", "path": "a.pdf" });
        let got = decide_open(
            false,
            &["open"],
            &open_request(file.clone()),
            resolve,
            || true,
        );
        assert_eq!(open_code(&got), Some("computer_unavailable"));
        let got = decide_open(true, &["notify"], &open_request(file), resolve, || true);
        assert_eq!(open_code(&got), Some("computer_unsupported"));
        let bad = serde_json::json!({ "url": "javascript:alert(1)" });
        let got = decide_open(true, &["open"], &open_request(bad), resolve, || true);
        assert_eq!(open_code(&got), Some("path_refused"));
        let bad = serde_json::json!({ "folder": "invoices", "path": "../x.pdf" });
        let got = decide_open(true, &["open"], &open_request(bad), resolve, || true);
        assert_eq!(open_code(&got), Some("path_refused"));
    }

    #[test]
    fn a_full_open_window_is_rate_limited() {
        let got = decide_open(
            true,
            &["open"],
            &open_request(serde_json::json!({ "url": "https://example.com/" })),
            |_, _| Ok(PathBuf::new()),
            || false,
        );
        assert_eq!(open_code(&got), Some("computer_rate_limited"));
    }

    #[test]
    fn every_open_message_starts_with_its_code_and_names_no_path() {
        let request = |args| open_request(args);
        let file = serde_json::json!({ "folder": "invoices", "path": "2026/a.pdf" });
        let mut cases = vec![
            decide_open(
                true,
                &["open"],
                &request(serde_json::json!({ "url": "file:///etc" })),
                |_, _| Ok(PathBuf::new()),
                || true,
            ),
            decide_open(
                true,
                &["open"],
                &request(serde_json::json!({ "path": "a.pdf" })),
                |_, _| Ok(PathBuf::new()),
                || true,
            ),
            decide_open(
                true,
                &["open"],
                &request(file.clone()),
                |_, _| Ok(PathBuf::new()),
                || false,
            ),
        ];
        for refusal in [
            OpenRefusal::NotBound,
            OpenRefusal::Unavailable,
            OpenRefusal::NotFound,
            OpenRefusal::Outside,
            OpenRefusal::Type,
            OpenRefusal::Permission,
        ] {
            cases.push(decide_open(
                true,
                &["open"],
                &request(file.clone()),
                |_, _| Err(refusal),
                || true,
            ));
        }
        for case in cases {
            let Err(Answer::Refused { code, message }) = case else {
                panic!("each case is a refusal")
            };
            assert!(computer::FAILURE_CODES.contains(&code));
            assert!(message.starts_with(code), "{message}");
            assert!(
                !message.contains('/') && !message.contains('\\'),
                "{message}"
            );
        }
    }

    #[test]
    fn grants_are_kept_per_app_and_sent_only_while_the_switch_is_on() {
        let mut store = ComputerStore::default();
        store.grant("/apps/crm", "invoices", Path::new("/Users/a/Invoices"));
        assert_eq!(store.grants("/apps/invoices").len(), 0);
        let sent = store.bindings("/apps/crm");
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].path, "/Users/a/Invoices");
        store.set_access("/apps/crm", false);
        assert!(store.bindings("/apps/crm").is_empty());
        assert_eq!(
            store.grants("/apps/crm").len(),
            1,
            "off sends none, keeps all"
        );
        store.set_access("/apps/crm", true);
        assert!(store.revoke("/apps/crm", "invoices"));
        assert!(!store.revoke("/apps/crm", "invoices"));
        assert!(store.bindings("/apps/crm").is_empty());
        let back = serde_json::to_value(&store).unwrap();
        assert!(
            back["/apps/crm"].get("folders").is_none(),
            "an empty set is not written"
        );
    }

    #[test]
    fn the_grant_outcomes_are_the_wire() {
        let granted = serde_json::to_value(GrantOutcome::Granted { path: "/a".into() }).unwrap();
        assert_eq!(
            granted,
            serde_json::json!({ "outcome": "granted", "path": "/a" })
        );
        let cancelled = serde_json::to_value(GrantOutcome::Cancelled).unwrap();
        assert_eq!(cancelled, serde_json::json!({ "outcome": "cancelled" }));
        let refused = serde_json::to_value(GrantOutcome::Refused {
            reason: GrantRefusal::Home,
            path: "/Users/a".into(),
        })
        .unwrap();
        assert_eq!(
            refused,
            serde_json::json!({ "outcome": "refused", "reason": "home", "path": "/Users/a" })
        );
    }

    fn project(dir: &str, name: &str) -> ProjectRef {
        let mut project = ProjectRef::new(std::path::PathBuf::from(dir), None);
        project.name = name.into();
        project
    }

    #[test]
    fn the_subtitle_is_the_display_name_else_the_folder_name() {
        assert_eq!(
            subtitle_for(&project("/apps/invoices", "Acme invoices")).as_deref(),
            Some("Acme invoices")
        );
        assert_eq!(
            subtitle_for(&project("/apps/invoices", "")).as_deref(),
            Some("invoices")
        );
        assert_eq!(
            subtitle_for(&project("/apps/invoices", " \t\u{202E}\n ")).as_deref(),
            Some("invoices"),
            "a name with nothing visible falls back to the folder"
        );
        assert_eq!(subtitle_for(&project("/", "")), None);
    }

    #[test]
    fn the_subtitle_drops_control_and_direction_characters() {
        let got = subtitle_for(&project(
            "/apps/x",
            "Acme\n\tCRM\u{0007} \u{202E}gnp.exe\u{2066}",
        ));
        assert_eq!(got.as_deref(), Some("Acme CRM gnp.exe"));
        let got = subtitle_for(&project("/apps/x", "a\u{200F}b\u{061C}c\u{0085}d")).unwrap();
        assert_eq!(got, "abc d");
        assert!(got.chars().all(|c| !c.is_control() && !is_bidi_control(c)));
    }

    #[test]
    fn the_subtitle_is_cut_to_its_limit_with_an_ellipsis() {
        let at_limit = "n".repeat(SUBTITLE_MAX_CHARS);
        assert_eq!(
            subtitle_for(&project("/a", &at_limit)),
            Some(at_limit.clone())
        );
        let long = "é".repeat(SUBTITLE_MAX_CHARS * 3);
        let got = subtitle_for(&project("/a", &long)).unwrap();
        assert_eq!(got.chars().count(), SUBTITLE_MAX_CHARS);
        assert!(got.ends_with('…'));
        let spaced = format!("{} tail", "w".repeat(SUBTITLE_MAX_CHARS - 2));
        let got = subtitle_for(&project("/a", &spaced)).unwrap();
        assert!(got.ends_with("w…"), "no space before the ellipsis: {got}");
    }

    #[test]
    fn notify_is_offered_only_when_the_shell_can_show_one() {
        assert_eq!(usable_ops(vec!["notify"], true), vec!["notify"]);
        assert!(usable_ops(vec!["notify"], false).is_empty());
        assert!(usable_ops(Vec::new(), true).is_empty());
    }

    #[test]
    fn the_switch_defaults_to_on_and_remembers_off_per_app() {
        let mut store = ComputerStore::default();
        assert!(store.access_on("/apps/crm"));
        store.set_access("/apps/crm", false);
        assert!(!store.access_on("/apps/crm"));
        assert!(store.access_on("/apps/invoices"));
        store.set_access("/apps/crm", true);
        assert!(store.access_on("/apps/crm"));
    }

    #[test]
    fn a_field_this_shell_does_not_know_survives_a_write() {
        // A whole path on the system the test runs on: a grant whose path is
        // not one is dropped on purpose.
        let folder = if cfg!(windows) {
            "C:\\Users\\a\\Invoices"
        } else {
            "/Users/a/Invoices"
        };
        let raw = serde_json::json!({
            "/apps/crm": {
                "access": false,
                "clipboard": [{ "kept": true }],
                "folders": { "invoices": { "path": folder, "note": "later" } }
            }
        });
        let mut store: ComputerStore = serde_json::from_value(raw).unwrap();
        store.set_access("/apps/crm", true);
        let back = serde_json::to_value(&store).unwrap();
        assert_eq!(back["/apps/crm"]["clipboard"][0]["kept"], true);
        assert_eq!(back["/apps/crm"]["folders"]["invoices"]["note"], "later");
        assert_eq!(back["/apps/crm"]["access"], true);
    }

    #[test]
    fn an_unreadable_entry_reads_as_on() {
        let store: ComputerStore =
            serde_json::from_value(serde_json::json!({ "/apps/crm": {} })).unwrap();
        assert!(store.access_on("/apps/crm"));
    }

    fn clipboard(text: Option<&str>) -> Request {
        let mut args = Map::new();
        if let Some(text) = text {
            args.insert("text".into(), Value::String(text.into()));
        }
        Request {
            id: "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b".into(),
            op: "clipboard".into(),
            args,
        }
    }

    fn refusal_code<T>(result: &Result<T, Answer>) -> Option<&'static str> {
        match result {
            Err(Answer::Refused { code, .. }) => Some(code),
            _ => None,
        }
    }

    #[test]
    fn a_clipboard_text_within_its_caps_and_room_is_written_as_sent() {
        let got = decide_clipboard(true, &["clipboard"], &clipboard(Some("FR76 3000")), || true);
        assert_eq!(got, Ok("FR76 3000".to_string()));
    }

    #[test]
    fn the_switch_off_refuses_a_clipboard_write_before_counting_it() {
        let counted = Cell::new(false);
        let got = decide_clipboard(false, &["clipboard"], &clipboard(Some("x")), || {
            counted.set(true);
            true
        });
        assert_eq!(refusal_code(&got), Some("computer_unavailable"));
        assert!(!counted.get());
    }

    #[test]
    fn a_clipboard_write_this_build_does_not_offer_is_unsupported() {
        let got = decide_clipboard(true, &["notify", "open"], &clipboard(Some("x")), || true);
        assert_eq!(refusal_code(&got), Some("computer_unsupported"));
    }

    #[test]
    fn a_text_over_the_cap_is_refused_whole_and_uses_no_slot() {
        let counted = Cell::new(false);
        let long = "x".repeat(computer::CLIPBOARD_TEXT_MAX + 1);
        let got = decide_clipboard(true, &["clipboard"], &clipboard(Some(&long)), || {
            counted.set(true);
            true
        });
        assert_eq!(refusal_code(&got), Some("text_too_large"));
        assert!(!counted.get());
        let Err(Answer::Refused { message, .. }) = got else {
            unreachable!()
        };
        assert!(message.starts_with("text_too_large: "), "{message}");
        assert!(message.contains("never cuts"), "{message}");
    }

    #[test]
    fn a_missing_or_empty_text_is_refused_text_too_large() {
        for request in [clipboard(None), clipboard(Some(""))] {
            let got = decide_clipboard(true, &["clipboard"], &request, || true);
            assert_eq!(refusal_code(&got), Some("text_too_large"));
        }
    }

    #[test]
    fn a_clipboard_write_past_the_limit_is_rate_limited() {
        let got = decide_clipboard(true, &["clipboard"], &clipboard(Some("x")), || false);
        assert_eq!(refusal_code(&got), Some("computer_rate_limited"));
        let Err(Answer::Refused { message, .. }) = got else {
            unreachable!()
        };
        assert!(message.contains("clipboard"), "{message}");
    }

    #[test]
    fn open_carries_out_the_value_it_checked() {
        // The address is opened in the parser's spelling.
        let got = decide_open(
            true,
            &["open"],
            &open_request(serde_json::json!({ "url": "https://b\u{fc}cher.example/" })),
            |_, _| panic!("no folder for an address"),
            || true,
        );
        assert_eq!(
            got,
            Ok(OpenTarget::Address("https://xn--bcher-kva.example/".into()))
        );
        // A `url` that is not text beside a valid file: refused, and neither
        // the file nor an address is looked at or opened.
        let got = decide_open(
            true,
            &["open"],
            &open_request(serde_json::json!({ "url": 5, "folder": "invoices", "path": "a.pdf" })),
            |_, _| panic!("nothing is resolved for a refused request"),
            || panic!("no slot for a refused request"),
        );
        assert_eq!(open_code(&got), Some("path_refused"));
    }

    #[test]
    fn a_folder_that_moved_is_refused_naming_the_folder_only() {
        let got = decide_open(
            true,
            &["open"],
            &open_request(serde_json::json!({ "folder": "invoices", "path": "a.pdf" })),
            |_, _| Err(OpenRefusal::Moved),
            || true,
        );
        let Err(Answer::Refused { code, message }) = got else {
            panic!("a refusal")
        };
        assert_eq!(code, "path_refused");
        assert!(message.contains("\"invoices\""), "{message}");
        assert!(
            !message.contains('/') && !message.contains('\\'),
            "{message}"
        );
    }

    #[test]
    fn work_past_its_deadline_is_answered_without_waiting_for_it() {
        let deadline = Instant::now() + std::time::Duration::from_millis(50);
        let started = Instant::now();
        let got = within_deadline(deadline, || {
            std::thread::sleep(std::time::Duration::from_secs(3));
            Ok::<(), String>(())
        });
        assert_eq!(got, None);
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        let quick = within_deadline(Instant::now() + std::time::Duration::from_secs(5), || {
            Err::<(), _>("refused")
        });
        assert_eq!(quick, Some(Err("refused".to_string())));
    }

    #[test]
    fn only_grants_that_still_hold_and_fit_are_sent() {
        let base = std::env::temp_dir().join(format!("sovrium-sendable-{}", std::process::id()));
        let invoices = base.join("Invoices");
        std::fs::create_dir_all(&invoices).unwrap();
        let invoices = std::fs::canonicalize(&invoices).unwrap();
        let protected = Protected {
            project: base.join("apps/crm"),
            ..Protected::default()
        };
        let mut store = ComputerStore::default();
        store.grant("/apps/crm", "invoices", &invoices);
        // A folder that is not there (a drive unplugged) is still sent.
        store.grant("/apps/crm", "archive", Path::new("/Volumes/Gone/Archive"));
        // A grant that now leads into the project is not.
        std::fs::create_dir_all(base.join("apps/crm/inside")).unwrap();
        store.grant(
            "/apps/crm",
            "inside",
            &std::fs::canonicalize(base.join("apps/crm/inside")).unwrap(),
        );
        let protected = Protected {
            project: std::fs::canonicalize(base.join("apps/crm")).unwrap(),
            ..protected
        };
        let sent: Vec<String> = store
            .sendable("/apps/crm", &protected)
            .into_iter()
            .map(|b| b.name)
            .collect();
        assert_eq!(sent, ["archive", "invoices"]);
        // A set too long for one line is sent empty, never dropped by the
        // engine with the old set kept.
        for i in 0..80 {
            store.grant(
                "/apps/crm",
                &format!("folder-{i}"),
                &PathBuf::from(format!(
                    "/Volumes/Gone/{}/{i}",
                    "deep-folder-name".repeat(60)
                )),
            );
        }
        assert!(store.sendable("/apps/crm", &protected).is_empty());
        store.set_access("/apps/crm", false);
        assert!(store.sendable("/apps/crm", &protected).is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn two_spellings_of_one_folder_are_one_app() {
        let dir = std::env::temp_dir().join(format!("sovrium-app-key-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let direct = app_key(&dir);
        let roundabout = app_key(&dir.join("sub").join(".."));
        assert_eq!(direct, roundabout);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
