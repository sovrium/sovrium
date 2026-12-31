// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Several apps open at once, each in a window of its own (ADR-092 A1).
//!
//! Window `main` is declared in `tauri.conf.json` and lives as long as the
//! process. Every other app opens in an `app-<n>` window made here: the same
//! shell page as `main` (its panel), its own engine (`sidecar::start_in`), its
//! own builder (`builders.rs`) and its own pane with its own website data
//! store (`app_pane.rs`). One app is open in one window at most: asking for
//! an app already open brings its window forward.
//!
//! The apps open in these windows open again at the next launch, each in its
//! own window (`Settings::open_apps`): an app joins the set when it opens in
//! an app window and leaves it when the person closes that window. Quitting
//! closes no window (no `CloseRequested` reaches a window on exit), so the
//! set at quit is what the next launch reopens.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, Webview, WebviewUrl, WebviewWindowBuilder};

use crate::app_pane;
use crate::apps;
use crate::settings::{self, ProjectRef};
use crate::sidecar;
use crate::windows;
use crate::words::{self, Say};

/// The prefix of every app window's label (listed in both capabilities).
pub const APP_WINDOW_PREFIX: &str = "app-";

/// Whether `label` names an app window made here (never `main`).
pub fn is_app_window(label: &str) -> bool {
    label
        .strip_prefix(APP_WINDOW_PREFIX)
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// The next app window's label. Never reused within a run, so a late event of
/// a closed window never reaches its successor.
fn next_label() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("{APP_WINDOW_PREFIX}{}", NEXT.fetch_add(1, Ordering::SeqCst))
}

/// Open `project` in a new app window, or bring forward the window that
/// already holds it. Answers that window's label.
fn open_in_new_window<R: Runtime>(
    app: &AppHandle<R>,
    project: ProjectRef,
) -> Result<String, String> {
    // The app is reserved for the new window before the window exists: the
    // check and the reservation are one step, so a second call for the same
    // folder finds this window and starts no second engine.
    let label = next_label();
    if let Err(holder) = sidecar::claim(app, &label, &project) {
        windows::bring_forward(app, &holder);
        return Ok(holder);
    }
    let opened =
        apps::update(app, |list| list.upsert(&project.dir, &project.name)).and_then(|id| {
            build_window(
                app,
                &label,
                "index.html",
                &format!("{} · Sovrium", project.name),
            )
            .map(|_| id)
        });
    match opened {
        Ok(id) => keep_open(app, &id, None),
        Err(message) => {
            sidecar::forget_window(app, &label);
            return Err(message);
        }
    }

    // Off the IPC thread: a start waits on a process.
    let (handle, window) = (app.clone(), label.clone());
    std::thread::spawn(move || {
        if let Err(message) = sidecar::start_in(&handle, &window, project) {
            log::warn!("the app could not be started: {message}");
        }
    });
    Ok(label)
}

// ---------------------------------------------------------------------------
// Coming back: the apps open in their own windows open again at launch
// ---------------------------------------------------------------------------

/// Record that the app `id` is open in an app window, in place of `replaced`
/// (the app that window held before, when it switched). A failed write is
/// logged: the app opens all the same, it only would not come back tomorrow.
fn keep_open<R: Runtime>(app: &AppHandle<R>, id: &str, replaced: Option<&str>) {
    let written = settings::update(app, |s| {
        if let Some(old) = replaced.filter(|old| *old != id) {
            s.close_open(old);
        }
        s.keep_open(id);
    });
    if let Err(message) = written {
        log::warn!("the app open in its window could not be remembered: {message}");
    }
}

/// Record the app `project` as opened in app window `window` (the in-place
/// open of `commands::open_recorded`): it joins "Your apps" and the apps to
/// reopen, in place of the app that window held before. Answers its id.
pub(crate) fn record_in_app_window<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    project: &ProjectRef,
) -> Result<String, String> {
    let before = sidecar::snapshot_in(app, window).project;
    let (id, replaced) = apps::update(app, |list| {
        let replaced = before
            .as_ref()
            .and_then(|old| list.by_folder(&old.dir))
            .map(|entry| entry.id.clone());
        Ok((list.upsert(&project.dir, &project.name)?, replaced))
    })?;
    keep_open(app, &id, replaced.as_deref());
    Ok(id)
}

/// The person is closing window `label`: an app window's app leaves the apps
/// to reopen, so closing it today does not bring it back tomorrow. Runs on
/// `CloseRequested`, which a quit never sends, while the window's supervisor
/// still names its app.
pub fn window_closing<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if !is_app_window(label) {
        return;
    }
    let Some(project) = sidecar::snapshot_in(app, label).project else {
        return; // A Welcome window: no app in it.
    };
    let Some(id) = apps::path(app)
        .ok()
        .map(|path| apps::read_from(&path))
        .and_then(|list| list.by_folder(&project.dir).map(|entry| entry.id.clone()))
    else {
        return;
    };
    if let Err(message) = settings::update(app, |s| s.close_open(&id)) {
        log::warn!("the closed app could not be forgotten: {message}");
    }
}

/// The apps to open again at launch, each with its folder as "Your apps"
/// holds it now: of `open_apps`, those still in the list whose folder still
/// holds an app, never `main`'s own app (`main_dir`, which `main` reopens),
/// each once, at most [`settings::MAX_OPEN_APPS`].
pub fn apps_to_reopen(
    open_apps: &[String],
    list: &apps::AppsFile,
    main_dir: Option<&Path>,
) -> Vec<(String, PathBuf)> {
    let mut out: Vec<(String, PathBuf)> = Vec::new();
    for id in open_apps {
        if out.len() == settings::MAX_OPEN_APPS {
            break;
        }
        if !apps::is_app_id(id) || out.iter().any(|(seen, _)| seen == id) {
            continue;
        }
        let Some(dir) = list
            .by_id(id)
            .and_then(|entry| std::fs::canonicalize(&entry.folder).ok())
            .filter(|dir| settings::detect_config_file(dir).is_some())
        else {
            continue;
        };
        let is_main = main_dir.is_some_and(|main| apps::same_folder(main, &dir));
        if !is_main && out.iter().all(|(_, seen)| !apps::same_folder(seen, &dir)) {
            out.push((id.clone(), dir));
        }
    }
    out
}

/// At launch: open again, each in its own app window, the apps that were open
/// in one at quit, exactly as "Open" opens one ([`open_in_new_window`]: the
/// app's engine and builder start, and the window takes the app's name once
/// it is ready). An app that cannot come back (gone from "Your apps", its
/// folder gone or emptied) is dropped from the set.
pub fn reopen_at_launch<R: Runtime>(app: &AppHandle<R>, main_dir: Option<&Path>) {
    let Ok(path) = apps::path(app) else {
        return;
    };
    let wanted = settings::load(app).open_apps;
    if wanted.is_empty() {
        return;
    }
    let reopen = apps_to_reopen(&wanted, &apps::read_from(&path), main_dir);
    let kept: Vec<&String> = reopen.iter().map(|(id, _)| id).collect();
    if let Err(message) = settings::update(app, |s| s.open_apps.retain(|id| kept.contains(&id))) {
        log::warn!("the apps to reopen could not be pruned: {message}");
    }
    for (_, dir) in reopen {
        if let Err(message) = open_in_new_window(app, ProjectRef::new(dir, None)) {
            log::warn!("an app open at quit could not be reopened: {message}");
        }
    }
}

fn build_window<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    page: &str,
    title: &str,
) -> Result<(), String> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title(title)
        .inner_size(1100.0, 760.0)
        .min_inner_size(720.0, 520.0)
        .resizable(true)
        .build()
        .map(|_| ())
        .map_err(|e| format!("The window could not be opened: {e}"))
}

// ---------------------------------------------------------------------------
// Welcome: "New app" (DEC-1927)
// ---------------------------------------------------------------------------

/// The page a Welcome window loads: the panel's bundle at its first-run state.
/// The hash is how the panel tells it is a Welcome window, as `#/settings`
/// tells the settings window (the shell frontend's hash router).
pub const WELCOME_PAGE: &str = "index.html#/welcome";

/// The Welcome window, while one is open: its label. An `app-<n>` window like
/// any other, so the capabilities that cover a panel cover it, and an app made
/// or opened from it starts in it; once an app is claimed for it, it is that
/// app's window and no longer the Welcome window.
#[derive(Default)]
pub struct WelcomeWindow(pub Mutex<Option<String>>);

/// Whether window `label` holds no app yet: no engine was claimed for it.
fn holds_no_app<R: Runtime>(app: &AppHandle<R>, label: &str) -> bool {
    sidecar::supervisor_of(app, label)
        .and_then(|supervisor| {
            supervisor
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .project()
        })
        .is_none()
}

/// The label of the open Welcome window, if there is one.
fn open_welcome<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let state = app.try_state::<WelcomeWindow>()?;
    let label = state.0.lock().unwrap_or_else(|e| e.into_inner()).clone()?;
    (windows::find(app, &label).is_some() && holds_no_app(app, &label)).then_some(label)
}

/// The window a `sovrium://` link starts in: the first window while it holds
/// no app (a first launch shows Welcome there), else the Welcome window,
/// opened or brought forward.
pub fn link_window<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    if windows::find(app, sidecar::MAIN_WINDOW).is_some() && holds_no_app(app, sidecar::MAIN_WINDOW)
    {
        windows::bring_forward(app, sidecar::MAIN_WINDOW);
        return Some(sidecar::MAIN_WINDOW.to_string());
    }
    open_welcome_window(app.clone()).ok()
}

/// "New app": open the Welcome window, or bring it forward when one is open.
/// Answers its label.
#[tauri::command]
pub fn open_welcome_window<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    if let Some(label) = open_welcome(&app) {
        windows::bring_forward(&app, &label);
        return Ok(label);
    }
    let label = next_label();
    build_window(&app, &label, WELCOME_PAGE, "Sovrium").map_err(|message| {
        log::warn!("{message}");
        words::say(&app, Say::WindowFailed)
    })?;
    if let Some(state) = app.try_state::<WelcomeWindow>() {
        *state.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(label.clone());
    }
    Ok(label)
}

// ---------------------------------------------------------------------------
// The menu on the app's name, and "Open an app I already have" (DEC-1927)
// ---------------------------------------------------------------------------

/// What `apps_open` and `apps_open_existing` answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub opened: bool,
    /// The app's id in "Your apps", for `apps_open_existing` when it opened.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

/// Why a folder cannot be opened as an app.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderRefusal {
    /// No app file in it (or not a folder at all).
    NoApp,
    /// An app file the desktop editor cannot open.
    NotAnApp,
}

/// The largest app file "Open an app I already have" reads to check it.
const APP_FILE_MAX_BYTES: u64 = 16 * 1024 * 1024;

/// Whether `dir` holds an app the desktop app can open, and which file.
///
/// The file is the first of [`settings::CONFIG_FILE_CANDIDATES`] the folder
/// holds. It is refused as "not an app Sovrium can open" when it is empty,
/// unreadable as text, too large, a `.json` that is not one JSON object, or a
/// `.ts` program: the desktop editor edits a document through the person's AI,
/// and ADR-036 D6 admits the document formats only.
pub fn classify_folder(dir: &Path) -> Result<&'static str, FolderRefusal> {
    if !dir.is_dir() {
        return Err(FolderRefusal::NoApp);
    }
    let file = settings::detect_config_file(dir).ok_or(FolderRefusal::NoApp)?;
    if !settings::ai_writes_supported(file) {
        return Err(FolderRefusal::NotAnApp);
    }
    let path = dir.join(file);
    let size = std::fs::metadata(&path)
        .map_err(|_| FolderRefusal::NotAnApp)?
        .len();
    if size == 0 || size > APP_FILE_MAX_BYTES {
        return Err(FolderRefusal::NotAnApp);
    }
    let text = std::fs::read_to_string(&path).map_err(|_| FolderRefusal::NotAnApp)?;
    if text.trim().is_empty() {
        return Err(FolderRefusal::NotAnApp);
    }
    if file.ends_with(".json")
        && !serde_json::from_str::<serde_json::Value>(&text).is_ok_and(|v| v.is_object())
    {
        return Err(FolderRefusal::NotAnApp);
    }
    Ok(file)
}

fn refusal_words(refusal: FolderRefusal) -> Say {
    match refusal {
        FolderRefusal::NoApp => Say::NoAppInFolder,
        FolderRefusal::NotAnApp => Say::NotAnApp,
    }
}

/// The calling panel's window label, refusing an app pane.
fn caller_label<R: Runtime>(webview: &Webview<R>) -> Result<String, String> {
    let label = webview.label();
    if app_pane::is_pane_label(label) {
        return Err("not available here".into());
    }
    Ok(label.to_string())
}

/// Open `project` from the window `caller`: bring forward the window that
/// already holds it; else start it in the calling window when that window
/// holds no app yet (the Welcome window, or `main` at first run), since that
/// window exists to become the app's; else in a new window. Answers the app's
/// id in "Your apps".
fn open_from<R: Runtime>(
    app: &AppHandle<R>,
    caller: &str,
    project: ProjectRef,
) -> Result<String, String> {
    let id = apps::update(app, |list| list.upsert(&project.dir, &project.name))?;
    if let Some(holder) = sidecar::window_of_project(app, &project.dir) {
        windows::bring_forward(app, &holder);
        return Ok(id);
    }
    let in_place =
        (caller == sidecar::MAIN_WINDOW || is_app_window(caller)) && holds_no_app(app, caller);
    if in_place {
        crate::commands::open_recorded(app, caller, project)?;
        windows::bring_forward(app, caller);
    } else {
        open_in_new_window(app, project).map_err(|message| {
            log::warn!("{message}");
            words::say(app, Say::WindowFailed)
        })?;
    }
    Ok(id)
}

/// "Open an app I already have": the operating system's folder picker, then
/// the app in that folder opens. The panel never sees the path: it gets the
/// app's id, or `{ opened: false }` when the person cancels.
#[tauri::command]
pub async fn apps_open_existing<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
) -> Result<Opened, String> {
    use tauri_plugin_dialog::DialogExt;
    let caller = caller_label(&webview)?;
    let mut picker = app.dialog().file();
    if let Some(window) = windows::find(&app, &caller) {
        picker = picker.set_parent(&window);
    }
    // The blocking picker runs off the main thread, which it would otherwise
    // wait on.
    let picked = tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_folder())
        .await
        .map_err(|e| e.to_string())?;
    let Some(dir) = picked.and_then(|path| path.into_path().ok()) else {
        return Ok(Opened {
            opened: false,
            id: None,
        });
    };
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    classify_folder(&dir).map_err(|refusal| words::say(&app, refusal_words(refusal)))?;
    let id = open_from(&app, &caller, ProjectRef::new(dir, None))?;
    Ok(Opened {
        opened: true,
        id: Some(id),
    })
}

/// Another app in the menu on the app's name: bring its window forward, else
/// open it.
#[tauri::command]
pub fn apps_open<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    id: String,
) -> Result<Opened, String> {
    let caller = caller_label(&webview)?;
    let folder = apps::is_app_id(&id)
        .then(|| apps::path(&app).ok())
        .flatten()
        .and_then(|path| apps::read_from(&path).by_id(&id).map(|e| e.folder.clone()))
        .ok_or_else(|| words::say(&app, Say::NotInList))?;
    let dir = std::fs::canonicalize(&folder)
        .ok()
        .filter(|dir| settings::detect_config_file(dir).is_some())
        .ok_or_else(|| words::say(&app, Say::FolderGone))?;
    open_from(&app, &caller, ProjectRef::new(dir, None))?;
    Ok(Opened {
        opened: true,
        id: None,
    })
}

// ---------------------------------------------------------------------------
// "Start from a description": the first app (DEC-1933 point 1)
// ---------------------------------------------------------------------------

/// The doors to a first app (DEC-1955 point 2): a description, a ready-made
/// app, a tool used today. A link's door is the ready-made one, or `link`.
pub const APP_CREATE_DOORS: [&str; 4] = ["description", "template", "tool", "link"];

/// The folder under Documents every app made here goes into.
pub const APPS_FOLDER: &str = "Sovrium";

/// How many placeholder names are tried before giving up.
const NAME_TRIES: u32 = 10_000;

/// What `app_create` answers: the app's id in "Your apps", never a path;
/// for the tool door also what came across and what did not, in plain words;
/// also what comes next, there even when empty for an app of the catalogue,
/// there and always empty for a link's, and for a tool's only when its
/// records are on pages of their own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Created {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<crate::start_doors::StartReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<crate::start_doors::Next>,
}

/// Whether `door` is one the shell opens.
pub fn door_open(door: &str) -> bool {
    APP_CREATE_DOORS.contains(&door)
}

/// The placeholder name of a new app's folder, in the interface's language.
pub fn placeholder_name(locale: &str) -> &'static str {
    if locale == "fr" {
        "Nouvelle app"
    } else {
        "New app"
    }
}

/// The `n`th candidate: the placeholder, then ` 2`, ` 3`...
pub fn candidate_name(base: &str, n: u32) -> String {
    if n <= 1 {
        base.to_string()
    } else {
        format!("{base} {n}")
    }
}

/// Where the apps made here live: `<Documents>/Sovrium`, the home folder
/// standing in when the system names no Documents folder (a Linux without
/// XDG user folders). `None` when neither is known.
pub fn apps_parent(documents: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    documents.or(home).map(|dir| dir.join(APPS_FOLDER))
}

/// Why making the folder failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MakeFailure {
    NoFolder,
    NoSpace,
}

fn is_no_space(error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::StorageFull || error.raw_os_error() == Some(28)
    // ENOSPC, on macOS and Linux alike
}

/// Make a new, empty folder for an app under `parent` (made if missing): the
/// first free placeholder name. Each name is claimed by creating it, so two
/// calls never share a folder and nothing already there is reused.
pub fn make_app_folder(parent: &Path, base: &str) -> Result<PathBuf, MakeFailure> {
    let fail = |error: std::io::Error| {
        if is_no_space(&error) {
            MakeFailure::NoSpace
        } else {
            MakeFailure::NoFolder
        }
    };
    std::fs::create_dir_all(parent).map_err(fail)?;
    for n in 1..=NAME_TRIES {
        let dir = parent.join(candidate_name(base, n));
        match std::fs::create_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(fail(error)),
        }
    }
    Err(MakeFailure::NoFolder)
}

/// The engine's bare scaffold of a new app in `dir`, in the interface's
/// language: the app's description is written in it and the app declares it,
/// so the engine's own home page of a blank app reads in it (DEC-1956 point 7,
/// `CLI-INIT-032`).
pub fn blank_init_args(dir: &Path, locale: &str) -> Vec<String> {
    let language = if crate::settings::LOCALES.contains(&locale) {
        locale
    } else {
        "en"
    };
    vec![
        "init".into(),
        dir.to_string_lossy().into_owned(),
        "--language".into(),
        language.into(),
    ]
}

/// Whether the engine's output says the disk is full.
pub fn output_says_no_space(output: &str) -> bool {
    let lower = output.to_ascii_lowercase();
    lower.contains("enospc") || lower.contains("no space left")
}

/// "Start from a description": make a blank app in the person's Documents,
/// add it to "Your apps", and start its engine and builder in the calling
/// window. Answers `{ id }`; the folder never crosses into the panel.
///
/// The other doors (DEC-1955 point 2): `template` makes the app `template` of
/// the catalogue (its slug), from Welcome or from a confirmed link to it, and
/// answers `next` too; `tool` makes the app a tool's data lands
/// in and brings that data over from the export file picked with
/// `start_tool_file` (`source: "file"`), or by connecting to it with an
/// access token and the id of what to bring over (`source: "token"`,
/// `token`, `sourceId`), answering what came across. A door or a source this
/// build does not offer answers "This way to start is not available yet." The
/// access token is handed to that one import run, in its environment, and
/// kept nowhere: no file, no keychain, no log, no app folder.
// One argument per field of the panel's `app_create` call: the contract is
// flat, so the arguments are too.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn app_create<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    door: String,
    template: Option<String>,
    tool: Option<String>,
    source: Option<String>,
    token: Option<String>,
    source_id: Option<String>,
    sha256: Option<String>,
) -> Result<Created, String> {
    let caller = caller_label(&webview)?;
    // Never logged, never kept: dropped (and its bytes overwritten) here.
    let token = token.map(zeroize::Zeroizing::new);
    // Held until the app is made: an update waits for it.
    let _pass = crate::update_hold::enter(&app)?;
    if !door_open(&door) {
        return Err(words::say(&app, Say::DoorNotAvailable));
    }
    match door.as_str() {
        "template" => {
            let slug = template
                .filter(|slug| crate::start_doors::is_template(slug))
                .ok_or_else(|| words::say(&app, Say::DoorNotAvailable))?;
            return make_through_door(app, caller, Making::Template(slug)).await;
        }
        "tool" => {
            let tool = tool
                .filter(|id| crate::start_doors::tool_by_id(id).is_some())
                .ok_or_else(|| words::say(&app, Say::DoorNotAvailable))?;
            if source.as_deref() == Some("token") {
                let found = crate::start_doors::tool_by_id(&tool)
                    .filter(|found| found.connect.is_some())
                    .ok_or_else(|| words::say(&app, Say::DoorNotAvailable))?;
                let unreachable =
                    || words::could_not_reach(found.name, &crate::builders::locale(&app));
                let uri = source_id
                    .as_deref()
                    .and_then(|id| crate::start_doors::fetch_source(found, id))
                    .ok_or_else(unreachable)?;
                let token = token
                    .filter(|token| !token.trim().is_empty())
                    .ok_or_else(unreachable)?;
                let making = Making::ToolFetch { tool, uri, token };
                return make_through_door(app, caller, making).await;
            }
            if source.as_deref() != Some("file") || token.is_some() {
                return Err(words::say(&app, Say::DoorNotAvailable));
            }
            let file = app
                .try_state::<crate::start_doors::PickedFiles>()
                .and_then(|picked| picked.take(&caller, &tool))
                .ok_or_else(|| words::say(&app, Say::NotAnExport))?;
            return make_through_door(app, caller, Making::ToolFile { tool, file }).await;
        }
        "link" => return make_from_link(app, caller, sha256).await,
        _ => {}
    }
    let locale = crate::builders::locale(&app);
    let parent = apps_parent(app.path().document_dir().ok(), app.path().home_dir().ok())
        .ok_or_else(|| words::say(&app, Say::NoFolderInDocuments))?;
    let base = placeholder_name(&locale);
    let dir = tauri::async_runtime::spawn_blocking(move || make_app_folder(&parent, base))
        .await
        .unwrap_or(Err(MakeFailure::NoFolder))
        .map_err(|failure| {
            words::say(
                &app,
                match failure {
                    MakeFailure::NoSpace => Say::NoSpace,
                    MakeFailure::NoFolder => Say::NoFolderInDocuments,
                },
            )
        })?;

    // The engine's bare scaffold: no template, no sample data. Its output is
    // logged, never shown (DEC-1933 point 1).
    let made = sidecar::run_engine_once(&app, blank_init_args(&dir, &locale), None).await;
    let failure = match &made {
        Ok((true, _, _)) if settings::detect_config_file(&dir).is_some() => None,
        Ok((_, stdout, stderr)) => {
            log::warn!("the new app's scaffold failed: {stderr} {stdout}");
            Some(
                if output_says_no_space(stderr) || output_says_no_space(stdout) {
                    Say::NoSpace
                } else {
                    Say::AppNotMade
                },
            )
        }
        Err(error) => {
            log::warn!("the new app's scaffold could not run: {error}");
            Some(Say::AppNotMade)
        }
    };
    if let Some(say) = failure {
        // The folder was made by this call a moment ago and holds only what
        // the failed scaffold left: removed, so a retry takes the same name.
        let _ = std::fs::remove_dir_all(&dir);
        return Err(words::say(&app, say));
    }
    open_made(&app, &caller, dir, None)
}

/// Open an app just made in `dir` from the window `caller`, and answer it.
fn open_made<R: Runtime>(
    app: &AppHandle<R>,
    caller: &str,
    dir: PathBuf,
    report: Option<crate::start_doors::StartReport>,
) -> Result<Created, String> {
    let id = open_from(app, caller, ProjectRef::new(dir, None)).map_err(|message| {
        log::warn!("the new app could not be opened: {message}");
        words::say(app, Say::AppNotMade)
    })?;
    Ok(Created {
        id,
        report,
        next: None,
    })
}

/// The folder name a link's app takes: the name the inspection suggested,
/// when it is a plain name, else the placeholder.
pub fn link_folder_base<'a>(suggestion: Option<&'a str>, locale: &str) -> &'a str {
    suggestion
        .filter(|name| crate::commands::is_safe_folder_name(name))
        .unwrap_or_else(|| placeholder_name(locale))
}

/// The engine's import of what a confirmed link holds into `dir`. It never
/// asks for the samples a package may carry: a link's app opens empty.
pub fn link_import_args(ready: &crate::bundle_import::ReadyImport, dir: &Path) -> Vec<String> {
    let dir = dir.to_string_lossy().into_owned();
    match ready {
        crate::bundle_import::ReadyImport::Bundle(inspection) => vec![
            "init".into(),
            "--from-bundle".into(),
            inspection
                .file
                .as_ref()
                .map(|file| file.to_string_lossy().into_owned())
                .unwrap_or_default(),
            dir,
            "--expect-sha256".into(),
            inspection.sha256.clone(),
        ],
        crate::bundle_import::ReadyImport::Document { url, inspection } => vec![
            "init".into(),
            "--from-url".into(),
            url.clone(),
            dir,
            "--expect-sha256".into(),
            inspection.sha256.clone(),
        ],
    }
}

/// Whether the inspection held now is the one the window showed: `approved`
/// is the sha256 the window sends back with the `link` door. None, or another
/// one (the link was replaced since), is not.
pub fn link_still_approved(
    ready: &crate::bundle_import::ReadyImport,
    approved: Option<&str>,
) -> bool {
    let held = match ready {
        crate::bundle_import::ReadyImport::Bundle(inspection)
        | crate::bundle_import::ReadyImport::Document { inspection, .. } => &inspection.sha256,
    };
    approved.is_some_and(|approved| !held.is_empty() && approved == held)
}

/// The answer for the app `made` from a link: what comes next is there, so the
/// chat says the app has no records yet, and empty for a package and for a
/// published app alike, since Sovrium does not know which page of someone
/// else's app would bring records in.
fn link_answer(ready: &crate::bundle_import::ReadyImport, made: Created) -> Created {
    let next = match ready {
        crate::bundle_import::ReadyImport::Bundle(_)
        | crate::bundle_import::ReadyImport::Document { .. } => crate::start_doors::Next::default(),
    };
    Created {
        next: Some(next),
        ..made
    }
}

/// The `link` door: what the confirmation showed, imported into a new folder
/// of Documents/Sovrium and opened in the calling window. The archive or the
/// address and its sha256 are the ones held natively since the inspection, and
/// the window sends back the sha256 it showed, so what is written is what the
/// person said yes to. With nothing inspected, or another inspection than the
/// one shown (the link was answered or replaced since), it answers "This link
/// has expired. Open it again." The app comes with no record and no account:
/// its owner makes theirs on the app's own page, as after every other door.
async fn make_from_link<R: Runtime>(
    app: AppHandle<R>,
    caller: String,
    approved: Option<String>,
) -> Result<Created, String> {
    use crate::bundle_import::{self as bundle, BundleView, ReadyImport};
    let ready = bundle::ready_import(&app)
        .filter(|ready| link_still_approved(ready, approved.as_deref()))
        .ok_or_else(|| words::say(&app, Say::LinkExpired))?;
    if let ReadyImport::Bundle(inspection) = &ready {
        let kept = inspection
            .file
            .as_ref()
            .is_some_and(|file| bundle::is_engine_download(file, &bundle::temp_root()));
        if !kept {
            return Err(words::say(&app, Say::LinkExpired));
        }
    }
    let suggestion = match bundle::current(&app) {
        Some(BundleView::Ready {
            folder_suggestion, ..
        }) => Some(folder_suggestion),
        _ => None,
    };
    let locale = crate::builders::locale(&app);
    let parent = apps_parent(app.path().document_dir().ok(), app.path().home_dir().ok())
        .ok_or_else(|| words::say(&app, Say::NoFolderInDocuments))?;
    let base = link_folder_base(suggestion.as_deref(), &locale).to_string();
    let dir = make_app_folder(&parent, &base).map_err(|failure| {
        words::say(
            &app,
            match failure {
                MakeFailure::NoSpace => Say::NoSpace,
                MakeFailure::NoFolder => Say::NoFolderInDocuments,
            },
        )
    })?;
    let data_dir = ProjectRef::new(dir.clone(), None).data_dir();
    let env = crate::bundle_import::import_env(
        std::env::vars_os(),
        vec![("SOVRIUM_DATA_DIR".into(), data_dir.into_os_string())],
    );
    let ran =
        sidecar::run_engine_once_with_env(&app, link_import_args(&ready, &dir), None, env).await;
    let written = settings::detect_config_file(&dir).is_some();
    let failure = match &ran {
        _ if written => None,
        Ok((_, out, err)) if output_says_no_space(out) || output_says_no_space(err) => {
            Some(Say::NoSpace)
        }
        _ => Some(Say::AppNotMade),
    };
    if let Some(say) = failure {
        log::warn!("a link's app was not written");
        let _ = std::fs::remove_dir_all(&dir);
        return Err(words::say(&app, say));
    }
    bundle::finish(&app);
    open_made(&app, &caller, dir, None).map(|made| link_answer(&ready, made))
}

/// The engine's scaffold of the catalogue's app `slug` in `dir`: its lists, its
/// pages and its rules. No record is loaded: the scaffold only ships the
/// template's demo files, which nothing here seeds.
pub fn template_init_args(dir: &Path, slug: &str) -> Vec<String> {
    vec![
        "init".into(),
        dir.to_string_lossy().into_owned(),
        "--template".into(),
        slug.into(),
    ]
}

/// The scaffold a tool's data lands in: its template, without its demo files,
/// as the engine's own `init --from` makes it.
pub fn tool_init_args(dir: &Path, slug: &str) -> Vec<String> {
    let mut args = template_init_args(dir, slug);
    args.push("--no-demo".into());
    args
}

/// The import of the export file `file` of `tool` into the app just made,
/// written and seeded, its report on stdout as one JSON document.
pub fn tool_import_args(file: &Path, tool: &str, pages: bool) -> Vec<String> {
    let mut args = vec![
        "import".into(),
        file.to_string_lossy().into_owned(),
        "--from".into(),
        tool.into(),
        "--write".into(),
        "--apply".into(),
        "--json".into(),
    ];
    if pages {
        args.push("--pages".into());
    }
    args
}

/// The engine as a process of its own, run from `cwd`.
fn engine_command<R: Runtime>(
    app: &AppHandle<R>,
    args: &[String],
    cwd: Option<&Path>,
) -> Result<std::process::Command, String> {
    use tauri_plugin_shell::ShellExt;
    let mut command = app
        .shell()
        .sidecar("sovrium")
        .map_err(|e| format!("The Sovrium engine could not be located: {e}"))?
        .args(args);
    if let Some(dir) = cwd {
        command = command.current_dir(dir);
    }
    Ok(command.into())
}

/// The import of a tool's data, read by connecting to it: the engine's own
/// fetch of `uri`, then its conversion, written and seeded, its report on
/// stdout as one JSON document. The token is read from [`TOKEN_ENV`], set on
/// this run alone.
///
/// [`TOKEN_ENV`]: crate::start_doors::TOKEN_ENV
pub fn tool_fetch_args(uri: &str, pages: bool) -> Vec<String> {
    let mut args = vec![
        "import".into(),
        uri.into(),
        "--token-env".into(),
        crate::start_doors::TOKEN_ENV.into(),
        "--write".into(),
        "--apply".into(),
        "--json".into(),
    ];
    if pages {
        args.push("--pages".into());
    }
    args
}

/// What one door makes: the steps after its folder exists.
enum Making {
    Template(String),
    ToolFile {
        tool: String,
        file: PathBuf,
    },
    ToolFetch {
        tool: String,
        uri: String,
        token: zeroize::Zeroizing<String>,
    },
}

/// What a tool door brings over, once the scaffold is made.
enum Import {
    File(String, PathBuf),
    Fetch(String, String),
}

/// Why a door's making stopped: one of the sentences, or a tool that could
/// not be reached by connecting, named in the sentence.
enum Refused {
    Say(Say),
    Unreachable(String),
}

impl From<Say> for Refused {
    fn from(say: Say) -> Self {
        Refused::Say(say)
    }
}

/// A start through the ready-made or the tool door: the folder, then the
/// engine's own scaffold and import, each step stoppable by `start_cancel`,
/// each told to the calling panel as `start:progress`. A stop or a failure
/// removes the folder this call made, so nothing half-made stays in "Your
/// apps" or in Documents.
async fn make_through_door<R: Runtime>(
    app: AppHandle<R>,
    caller: String,
    making: Making,
) -> Result<Created, String> {
    use crate::start_doors::{self as doors, Counts, StartRuns};
    let runs = app
        .try_state::<StartRuns>()
        .ok_or_else(|| words::say(&app, Say::AppNotMade))?;
    let run = runs
        .begin(&caller)
        .ok_or_else(|| words::say(&app, Say::AppNotMade))?;
    let locale = crate::builders::locale(&app);
    let parent = apps_parent(app.path().document_dir().ok(), app.path().home_dir().ok());
    let (handle, label, worker) = (app.clone(), caller.clone(), run.clone());
    let outcome = tauri::async_runtime::spawn_blocking(move || -> Result<_, Refused> {
        let progress = |phase: &str, counts: Counts| {
            if !matches!(making, Making::Template(_)) {
                doors::send_progress(&handle, &label, phase, counts);
            }
        };
        progress("reading", Counts::default());
        let parent = parent.ok_or(Say::NoFolderInDocuments)?;
        let dir = make_app_folder(&parent, placeholder_name(&locale)).map_err(|f| match f {
            MakeFailure::NoSpace => Say::NoSpace,
            MakeFailure::NoFolder => Say::NoFolderInDocuments,
        })?;
        *worker.dir.lock().unwrap_or_else(|e| e.into_inner()) = Some(dir.clone());
        let fail = |say: Say| {
            let _ = std::fs::remove_dir_all(&dir);
            say
        };
        let template_of = |tool: &str| {
            doors::tool_by_id(tool)
                .map(|found| found.template.to_string())
                .ok_or(Say::DoorNotAvailable)
        };
        let (slug, import) = match &making {
            Making::Template(slug) => (slug.clone(), None),
            Making::ToolFile { tool, file } => (
                template_of(tool)?,
                Some(Import::File(tool.clone(), file.clone())),
            ),
            Making::ToolFetch { tool, uri, .. } => (
                template_of(tool)?,
                Some(Import::Fetch(tool.clone(), uri.clone())),
            ),
        };
        let scaffold = if import.is_some() {
            tool_init_args(&dir, &slug)
        } else {
            template_init_args(&dir, &slug)
        };
        let made = engine_command(&handle, &scaffold, None)
            .map_err(|message| {
                log::warn!("{message}");
                Say::AppNotMade
            })
            .and_then(|command| worker.run(command).map_err(|_| Say::AppNotMade));
        match made {
            Ok((true, _)) if settings::detect_config_file(&dir).is_some() => {}
            Ok((_, out)) if output_says_no_space(&out) => return Err(fail(Say::NoSpace).into()),
            _ => {
                log::warn!("the new app's scaffold did not finish");
                return Err(fail(Say::AppNotMade).into());
            }
        }
        let Some(import) = import else {
            return Ok((dir, None, Some(doors::next_of(&slug))));
        };
        progress("bringing", Counts::default());
        let pages = doors::imports_with_pages(&slug);
        let (args, refused) = match &import {
            Import::File(tool, file) => (
                tool_import_args(file, doors::import_tool_for_file(tool, file), pages),
                Refused::Say(Say::NotAnExport),
            ),
            Import::Fetch(tool, uri) => (
                tool_fetch_args(uri, pages),
                Refused::Unreachable(tool.clone()),
            ),
        };
        let imported = engine_command(&handle, &args, Some(&dir))
            .map(|mut command| {
                if let Making::ToolFetch { token, .. } = &making {
                    command.env(doors::TOKEN_ENV, token.as_str());
                }
                command
            })
            .map_err(|_| Refused::Say(Say::AppNotMade))
            .and_then(|command| {
                worker
                    .run(command)
                    .map_err(|_| Refused::Say(Say::AppNotMade))
            });
        let report = match imported {
            Ok((true, out)) => serde_json::from_str::<serde_json::Value>(&out).ok(),
            _ => None,
        };
        let Some(report) = report else {
            log::warn!("the import of the tool's data did not finish");
            let _ = std::fs::remove_dir_all(&dir);
            return Err(if worker.is_cancelled() {
                Refused::Say(Say::AppNotMade)
            } else {
                refused
            });
        };
        progress("checking", Counts::default());
        let (said, counts) = doors::report_of(&report);
        progress("done", counts);
        Ok((dir, Some(said), doors::next_after_import(&report)))
    })
    .await
    .unwrap_or(Err(Refused::Say(Say::AppNotMade)));
    runs.end(&caller);
    match outcome {
        Ok((dir, report, next)) if !run.is_cancelled() => {
            open_made(&app, &caller, dir, report).map(|made| Created { next, ..made })
        }
        Ok((dir, ..)) => {
            let _ = std::fs::remove_dir_all(&dir);
            Err(words::say(&app, Say::AppNotMade))
        }
        Err(refused) => {
            crate::start_doors::send_progress(&app, &caller, "failed", Default::default());
            Err(match refused {
                Refused::Say(say) => words::say(&app, say),
                Refused::Unreachable(tool) => words::could_not_reach(
                    crate::start_doors::tool_by_id(&tool).map_or(tool.as_str(), |t| t.name),
                    &crate::builders::locale(&app),
                ),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_numbered_app_window_is_an_app_window() {
        assert!(is_app_window("app-1"));
        assert!(is_app_window("app-42"));
        assert!(!is_app_window("main"));
        assert!(!is_app_window("settings"));
        assert!(!is_app_window("app-"));
        assert!(!is_app_window("app-x"));
        assert!(!is_app_window("pane-app-1"));
    }

    #[test]
    fn labels_are_never_reused() {
        let (a, b) = (next_label(), next_label());
        assert_ne!(a, b);
        assert!(is_app_window(&a) && is_app_window(&b));
    }

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("sovrium-app-windows-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_folder_without_an_app_file_holds_no_app() {
        let dir = scratch("empty");
        assert_eq!(classify_folder(&dir), Err(FolderRefusal::NoApp));
        assert_eq!(
            classify_folder(&dir.join("missing")),
            Err(FolderRefusal::NoApp)
        );
        std::fs::write(dir.join("notes.txt"), "hello").unwrap();
        assert_eq!(classify_folder(&dir), Err(FolderRefusal::NoApp));
        // A file picked where a folder was expected is no folder of an app.
        assert_eq!(
            classify_folder(&dir.join("notes.txt")),
            Err(FolderRefusal::NoApp)
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn an_app_file_the_editor_cannot_open_is_named_as_such() {
        for (name, body) in [
            ("app.yaml", ""),
            ("app.yaml", "   \n"),
            ("app.json", "not json"),
            ("app.json", "[1, 2]"),
            ("app.ts", "export default { name: 'x' }"),
        ] {
            let dir = scratch("bad");
            std::fs::write(dir.join(name), body).unwrap();
            assert_eq!(
                classify_folder(&dir),
                Err(FolderRefusal::NotAnApp),
                "{name}: {body:?}"
            );
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn a_folder_with_an_app_document_opens_on_that_file() {
        for (name, body) in [
            ("app.yaml", "name: bakery\n"),
            ("app.yml", "name: bakery\n"),
            ("app.json", "{\"name\": \"bakery\"}"),
        ] {
            let dir = scratch("good");
            std::fs::write(dir.join(name), body).unwrap();
            assert_eq!(classify_folder(&dir), Ok(name), "{name}");
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn each_refusal_has_its_sentence() {
        assert_eq!(
            crate::words::text(refusal_words(FolderRefusal::NoApp), "en"),
            "This folder holds no Sovrium app."
        );
        assert_eq!(
            crate::words::text(refusal_words(FolderRefusal::NotAnApp), "en"),
            "This file is not an app Sovrium can open."
        );
    }

    #[test]
    fn the_answers_serialise_as_the_panel_reads_them() {
        let cancelled = serde_json::to_value(Opened {
            opened: false,
            id: None,
        })
        .unwrap();
        assert_eq!(cancelled, serde_json::json!({ "opened": false }));
        let opened = serde_json::to_value(Opened {
            opened: true,
            id: Some("a1b2c3d4e5f6".into()),
        })
        .unwrap();
        assert_eq!(
            opened,
            serde_json::json!({ "opened": true, "id": "a1b2c3d4e5f6" })
        );
    }

    #[test]
    fn the_welcome_window_is_an_app_window_on_the_welcome_route() {
        // An `app-<n>` label, so the panel capabilities cover it and an app
        // made or opened from it starts in it.
        assert!(WELCOME_PAGE.starts_with("index.html#/welcome"));
        assert!(is_app_window(&next_label()));
    }

    #[test]
    fn the_three_doors_and_a_link_open_and_nothing_else() {
        for door in ["description", "template", "tool", "link"] {
            assert!(door_open(door), "{door}");
        }
        for door in ["ready-made", "", "Description", "file"] {
            assert!(!door_open(door), "{door}");
        }
    }

    #[test]
    fn a_link_s_app_takes_the_suggested_name_only_when_it_is_plain() {
        assert_eq!(
            link_folder_base(Some("Suivi clients"), "en"),
            "Suivi clients"
        );
        assert_eq!(link_folder_base(Some("../x"), "en"), placeholder_name("en"));
        assert_eq!(link_folder_base(None, "fr"), placeholder_name("fr"));
    }

    #[test]
    fn a_link_imports_what_was_inspected_pinned_to_its_sha256() {
        use crate::bundle_import::{Inspection, ReadyImport};
        let inspection: Inspection = serde_json::from_value(serde_json::json!({
            "host": "apps.example.fr", "name": "Suivi", "size": 10, "sha256": "ab12",
            "verdict": "verified", "containsDemoData": true, "file": "/tmp/sovrium-bundle-1/a.zip"
        }))
        .expect("an inspection");
        let dir = Path::new("/Users/c/Documents/Sovrium/Suivi");
        let bundle = link_import_args(&ReadyImport::Bundle(inspection.clone()), dir);
        assert_eq!(
            bundle,
            [
                "init",
                "--from-bundle",
                "/tmp/sovrium-bundle-1/a.zip",
                "/Users/c/Documents/Sovrium/Suivi",
                "--expect-sha256",
                "ab12"
            ]
        );
        let document = link_import_args(
            &ReadyImport::Document {
                url: "https://apps.example.fr/app.yaml".into(),
                inspection,
            },
            dir,
        );
        assert_eq!(document[1], "--from-url");
        assert_eq!(document.last().map(String::as_str), Some("ab12"));
    }

    #[test]
    fn a_link_s_app_always_answers_an_empty_next() {
        use crate::bundle_import::{Inspection, ReadyImport};
        let inspection: Inspection = serde_json::from_value(serde_json::json!({
            "host": "apps.example.fr", "name": "Suivi", "size": 10, "sha256": "ab12",
            "verdict": "verified", "containsDemoData": true, "file": "/tmp/sovrium-bundle-1/a.zip"
        }))
        .expect("an inspection");
        let package = ReadyImport::Bundle(inspection.clone());
        let published = ReadyImport::Document {
            url: "https://apps.example.fr/app.yaml".into(),
            inspection,
        };
        for ready in [package, published] {
            let made = Created {
                id: "a1b2c3d4e5f6".into(),
                report: None,
                next: None,
            };
            assert_eq!(
                serde_json::to_value(link_answer(&ready, made)).unwrap(),
                serde_json::json!({ "id": "a1b2c3d4e5f6", "next": {} })
            );
        }
    }

    #[test]
    fn a_link_imports_only_the_inspection_the_window_showed() {
        use crate::bundle_import::{Inspection, ReadyImport};
        let inspection = |sha256: &str| -> Inspection {
            serde_json::from_value(serde_json::json!({
                "host": "apps.example.fr", "name": "Suivi", "size": 10, "sha256": sha256,
                "verdict": "verified", "containsDemoData": true, "file": "/tmp/sovrium-bundle-1/a.zip"
            }))
            .expect("an inspection")
        };
        let bundle = ReadyImport::Bundle(inspection("ab12"));
        assert!(link_still_approved(&bundle, Some("ab12")));
        // Another link was inspected since the window showed its dialog.
        assert!(!link_still_approved(&bundle, Some("cd34")));
        // A window that sends nothing approved nothing.
        assert!(!link_still_approved(&bundle, None));
        assert!(!link_still_approved(
            &ReadyImport::Bundle(inspection("")),
            Some("")
        ));
        let document = ReadyImport::Document {
            url: "https://apps.example.fr/app.yaml".into(),
            inspection: inspection("ef56"),
        };
        assert!(link_still_approved(&document, Some("ef56")));
        assert!(!link_still_approved(&document, Some("ab12")));
    }

    #[test]
    fn a_door_runs_the_engine_s_own_scaffold_and_import() {
        let dir = Path::new("/Users/camille/Documents/Sovrium/New app");
        assert_eq!(
            template_init_args(dir, "projects"),
            [
                "init",
                "/Users/camille/Documents/Sovrium/New app",
                "--template",
                "projects"
            ]
        );
        assert_eq!(
            tool_init_args(dir, "crm").last().map(String::as_str),
            Some("--no-demo")
        );
        let args = tool_import_args(Path::new("/tmp/base.zip"), "airtable", true);
        assert_eq!(
            args,
            [
                "import",
                "/tmp/base.zip",
                "--from",
                "airtable",
                "--write",
                "--apply",
                "--json",
                "--pages"
            ]
        );
        assert!(
            !tool_import_args(Path::new("/tmp/f.csv"), "typeform", false)
                .contains(&"--pages".to_string())
        );
        // By connecting: the engine's one-command fetch and import, the token
        // named by its variable and never an argument.
        assert_eq!(
            tool_fetch_args("airtable:appX9kQ2vLmN7", true),
            [
                "import",
                "airtable:appX9kQ2vLmN7",
                "--token-env",
                crate::start_doors::TOKEN_ENV,
                "--write",
                "--apply",
                "--json",
                "--pages"
            ]
        );
    }

    #[test]
    fn a_new_app_s_folder_takes_the_first_free_placeholder_name() {
        assert_eq!(placeholder_name("en"), "New app");
        assert_eq!(placeholder_name("fr"), "Nouvelle app");
        assert_eq!(placeholder_name("de"), "New app");
        assert_eq!(candidate_name("New app", 1), "New app");
        assert_eq!(candidate_name("New app", 2), "New app 2");

        let documents = scratch("documents");
        let parent = apps_parent(Some(documents.clone()), None).unwrap();
        assert_eq!(parent, documents.join("Sovrium"));
        let first = make_app_folder(&parent, "New app").unwrap();
        assert_eq!(first, parent.join("New app"));
        // A file holding the next name is skipped too, never reused.
        std::fs::write(parent.join("New app 2"), "x").unwrap();
        let third = make_app_folder(&parent, "New app").unwrap();
        assert_eq!(third, parent.join("New app 3"));
        let fr = make_app_folder(&parent, "Nouvelle app").unwrap();
        assert_eq!(fr, parent.join("Nouvelle app"));
        assert!(std::fs::read_dir(&first).unwrap().next().is_none());
        std::fs::remove_dir_all(&documents).ok();
    }

    #[test]
    fn the_home_folder_stands_in_for_a_missing_documents_folder() {
        let home = PathBuf::from("/home/ada");
        assert_eq!(
            apps_parent(None, Some(home.clone())),
            Some(home.join("Sovrium"))
        );
        assert_eq!(apps_parent(None, None), None);
    }

    #[test]
    fn a_parent_that_cannot_be_made_is_no_folder() {
        let documents = scratch("blocked");
        // A file where the Sovrium folder should go.
        std::fs::write(documents.join("Sovrium"), "x").unwrap();
        assert_eq!(
            make_app_folder(&documents.join("Sovrium"), "New app"),
            Err(MakeFailure::NoFolder)
        );
        std::fs::remove_dir_all(&documents).ok();
    }

    #[test]
    fn a_full_disk_is_read_from_the_engine_s_output() {
        assert!(output_says_no_space(
            "Error: ENOSPC: no space left on device, write"
        ));
        assert!(!output_says_no_space("Error: app.yaml already exists"));
        assert!(is_no_space(&std::io::Error::from_raw_os_error(28)));
    }

    #[test]
    fn a_blank_app_is_made_in_the_interface_s_language() {
        let dir = Path::new("/Users/camille/Documents/Sovrium/Nouvelle app");
        assert_eq!(
            blank_init_args(dir, "fr"),
            [
                "init",
                "/Users/camille/Documents/Sovrium/Nouvelle app",
                "--language",
                "fr"
            ]
        );
        assert_eq!(blank_init_args(dir, "en")[3], "en");
        // A language the interface does not speak is never passed on.
        assert_eq!(blank_init_args(dir, "de")[3], "en");
        assert_eq!(blank_init_args(dir, "--force")[3], "en");
    }

    #[test]
    fn app_create_answers_an_id_and_nothing_else() {
        assert_eq!(
            serde_json::to_value(Created {
                id: "a1b2c3d4e5f6".into(),
                report: None,
                next: None,
            })
            .unwrap(),
            serde_json::json!({ "id": "a1b2c3d4e5f6" })
        );
    }

    #[test]
    fn a_new_app_answers_what_comes_next_the_import_page_or_the_records_brought_in() {
        let answered = |next| {
            serde_json::to_value(Created {
                id: "a1b2c3d4e5f6".into(),
                report: None,
                next,
            })
            .unwrap()
        };
        let page = crate::start_doors::Next {
            bring_in: Some("/bring-in"),
            records: None,
        };
        assert_eq!(
            answered(Some(page)),
            serde_json::json!({ "id": "a1b2c3d4e5f6", "next": { "bringIn": "/bring-in" } })
        );
        assert_eq!(
            answered(Some(crate::start_doors::Next::default())),
            serde_json::json!({ "id": "a1b2c3d4e5f6", "next": {} })
        );
        let records = crate::start_doors::next_after_import(&serde_json::json!({
            "data": { "tables": [{ "table": "clients", "records": 8 }] },
            "starterPages": [{ "table": "clients", "path": "/clients" }]
        }));
        assert_eq!(
            answered(records),
            serde_json::json!({
                "id": "a1b2c3d4e5f6",
                "next": { "records": { "path": "/clients", "all": true } }
            })
        );
    }

    fn listed(entries: &[(&str, &Path)]) -> apps::AppsFile {
        apps::AppsFile {
            version: apps::APPS_VERSION,
            apps: entries
                .iter()
                .map(|(id, folder)| apps::AppEntry {
                    id: id.to_string(),
                    folder: folder.to_path_buf(),
                    name: id.to_string(),
                })
                .collect(),
        }
    }

    fn app_folder(root: &Path, name: &str) -> PathBuf {
        let dir = root.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("app.yaml"), "name: x\n").unwrap();
        std::fs::canonicalize(dir).unwrap()
    }

    fn ids(reopen: &[(String, PathBuf)]) -> Vec<&str> {
        reopen.iter().map(|(id, _)| id.as_str()).collect()
    }

    #[test]
    fn every_app_open_in_its_own_window_at_quit_comes_back_in_order() {
        let root = scratch("reopen-order");
        let (bakery, florist) = (app_folder(&root, "bakery"), app_folder(&root, "florist"));
        let list = listed(&[("bakery1", &bakery), ("florist1", &florist)]);
        let open = ["florist1".to_string(), "bakery1".to_string()];
        let reopen = apps_to_reopen(&open, &list, None);
        assert_eq!(ids(&reopen), ["florist1", "bakery1"]);
        assert_eq!(reopen[0].1, florist);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn main_s_own_app_is_never_reopened_in_a_second_window() {
        let root = scratch("reopen-main");
        let (bakery, florist) = (app_folder(&root, "bakery"), app_folder(&root, "florist"));
        let list = listed(&[("bakery1", &bakery), ("florist1", &florist)]);
        let open = ["bakery1".to_string(), "florist1".to_string()];
        assert_eq!(
            ids(&apps_to_reopen(&open, &list, Some(&bakery))),
            ["florist1"]
        );
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn an_app_that_cannot_come_back_is_left_out() {
        let root = scratch("reopen-gone");
        let kept = app_folder(&root, "kept");
        let emptied = app_folder(&root, "emptied");
        std::fs::remove_file(emptied.join("app.yaml")).unwrap();
        let list = listed(&[
            ("kept1", &kept),
            ("emptied1", &emptied),
            ("moved1", &root.join("nowhere")),
        ]);
        let open = [
            "removed1".to_string(), // no longer in "Your apps"
            "emptied1".to_string(), // its folder holds no app any more
            "moved1".to_string(),   // its folder is gone
            "../etc".to_string(),   // not an id at all
            "kept1".to_string(),
            "kept1".to_string(), // twice in a hand-edited file
        ];
        assert_eq!(ids(&apps_to_reopen(&open, &list, None)), ["kept1"]);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn two_ids_on_one_folder_open_one_window() {
        let root = scratch("reopen-same");
        let bakery = app_folder(&root, "bakery");
        let list = listed(&[("bakery1", &bakery), ("bakery2", &bakery)]);
        let open = ["bakery1".to_string(), "bakery2".to_string()];
        assert_eq!(ids(&apps_to_reopen(&open, &list, None)), ["bakery1"]);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn one_launch_opens_a_bounded_number_of_windows() {
        let root = scratch("reopen-bound");
        let folders: Vec<(String, PathBuf)> = (0..(settings::MAX_OPEN_APPS + 4))
            .map(|i| (format!("app{i}"), app_folder(&root, &format!("app{i}"))))
            .collect();
        let entries: Vec<(&str, &Path)> = folders
            .iter()
            .map(|(id, dir)| (id.as_str(), dir.as_path()))
            .collect();
        let open: Vec<String> = folders.iter().map(|(id, _)| id.clone()).collect();
        let reopen = apps_to_reopen(&open, &listed(&entries), None);
        assert_eq!(reopen.len(), settings::MAX_OPEN_APPS);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn every_app_window_label_is_covered_by_both_capabilities() {
        let label = next_label();
        for file in [
            include_str!("../capabilities/default.json"),
            include_str!("../capabilities/panel.json"),
        ] {
            let cap: serde_json::Value = serde_json::from_str(file).unwrap();
            let covered = cap["webviews"].as_array().unwrap().iter().any(|w| {
                w.as_str().is_some_and(|p| match p.strip_suffix('*') {
                    Some(prefix) => label.starts_with(prefix),
                    None => p == label,
                })
            });
            assert!(covered, "{label} is not covered");
        }
    }
}
