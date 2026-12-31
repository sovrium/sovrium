// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The scripted-UI driver of the `@desktop-bundle` test tier (ADR-015 A1).
//!
//! # Why the real window needs its own driver
//!
//! The panel specs run the shell's page in a browser with the native side
//! mocked. What they cannot see is everything the native side does: the app
//! pane is a native child webview laid out beside the panel, the engine is the
//! real one, the builder is the real one, and several windows are real
//! windows. A panel that comes back from its rail at the wrong width, or a
//! long list that does not scroll, shows only there.
//!
//! macOS has no WebDriver for WKWebView, and WebDriver on Linux and Windows
//! reaches a window's top webview only, never the pane beside it. So the shell
//! drives itself: one driver on three operating systems.
//!
//! # The protocol: files in a private folder
//!
//! The harness (`specs/fixtures/desktop-bundle.ts`) writes one request per
//! file, `in/<n>.json`, numbered from 1; this module runs it and answers in
//! `out/<n>.json`, written whole (a temporary file, then a rename). Requests
//! act on the windows and webviews by label: evaluate a script in a webview
//! and return its value (a promise is awaited), wait until a script is truthy,
//! read the native geometry of a window and its webviews, resize or close a
//! window, read a webview's cookies (names and attributes, never a value), and
//! quit. The session ends on `quit`, or at its deadline with exit code 3.
//!
//! A file, not a socket: nothing listens on any port, so no other process on
//! the machine can reach it, and the folder must belong to the person running
//! it with no access for anyone else (mode 0700 on Unix), or the mode refuses
//! to start.
//!
//! # It must never take over the person's screen, keyboard or pointer
//!
//! Every action is a script in a webview or a native call on a window: no
//! synthetic pointer or key event reaches the operating system, and no
//! accessibility permission is needed. On macOS the app runs with the
//! `Prohibited` activation policy (it can never become the active app, so it
//! never takes the keyboard focus, even when a window asks for it), its
//! windows are fully transparent and let clicks through (unless
//! `SOVRIUM_DESKTOP_SCRIPT_SHOW=1`), its menu-bar icon is hidden (unless
//! `SOVRIUM_DESKTOP_SCRIPT_TRAY=1`, for a person who came to look at it: the
//! app may then take the focus, as an app with a menu does), and each
//! webview's occlusion detection is off, so a page behind another window, on
//! another Space or behind a full-screen app keeps running rather than being
//! throttled or suspended.
//!
//! # Why a shipped app can never be driven this way
//!
//! This file is compiled only with the `scripted-ui` cargo feature, which no
//! release or pull-request build enables; without it none of this code, its
//! variable names or its requests exist in the binary. Three more locks hold
//! even if the feature were turned on by mistake:
//!
//! * `desktop/tauri-cli.ts` refuses a `scripted-ui` build that would be signed
//!   or carry an updater key, and gives every `scripted-ui` build its own
//!   identifier (`com.sovrium.desktop.scripted`) and no `sovrium://` scheme;
//! * this module refuses to start under any other identifier
//!   ([`SCRIPTED_IDENTIFIER`]), so a feature build carrying the shipped one is
//!   inert;
//! * `scripts/build/smoke-desktop-app.ts`, which every desktop release and
//!   pull-request build runs, fails the build when the shell executable carries
//!   any mark of this mode: its folder variable ([`MARKER`]), its page-side
//!   slot name, or [`SCRIPTED_IDENTIFIER`]. Every scripted build the tier makes
//!   is that scan's positive control (`scripts/dev/desktop-bundle-run.ts`).
//!
//! The session folder is checked once and resolved once ([`checked_folder`]):
//! a link is refused, and the resolved path is the only one used afterwards.
//!
//! # The local-model seam
//!
//! `SOVRIUM_DESKTOP_SCRIPT_OLLAMA_URL` replaces the address the shell looks for
//! Ollama at (`machine::ollama_default`), so the tier's fake model answers in
//! place of whatever Ollama the person runs. It exists only in this build.
//!
//! # The memory seam
//!
//! `SOVRIUM_DESKTOP_SCRIPT_MEMORY_GB` replaces the memory the AI step reads
//! (`machine::facts`), so the model it proposes is the one a spec pins and not
//! the one the computer running the tier would get. A positive whole number of
//! GiB; anything else is ignored. It exists only in this build.
//!
//! # The update seams
//!
//! `SOVRIUM_DESKTOP_SCRIPT_UPDATE_URL` replaces the address the shell asks for
//! a new version (`update_check::ask_latest`), so a file served on this
//! computer decides what is on offer: a loopback address only. The key an
//! update must be signed with stays the real one, so a made-up update is
//! downloaded and then refused. `SOVRIUM_DESKTOP_SCRIPT_UPDATE_DAY_MS` replaces
//! the day between two checks and the day of Later: a whole number of
//! milliseconds, a second at least. Both exist only in this build.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, LogicalSize, Manager, Runtime, Url, Webview};

/// The string the smoke test looks for in a shell executable: present only
/// when this module is compiled in.
pub const MARKER: &str = "SOVRIUM_DESKTOP_SCRIPT_DIR";

/// Arms the mode. Anything other than `1` is off.
const VAR_ENABLED: &str = "SOVRIUM_DESKTOP_SCRIPT";
/// The session folder. Required.
const VAR_DIR: &str = MARKER;
/// How long the whole session may last before the shell gives up.
const VAR_DEADLINE_MS: &str = "SOVRIUM_DESKTOP_SCRIPT_DEADLINE_MS";
/// Show the windows as a person would see them (for a human watching).
const VAR_SHOW: &str = "SOVRIUM_DESKTOP_SCRIPT_SHOW";
/// Show the menu-bar icon and let its menu work (for a human watching).
const VAR_TRAY: &str = "SOVRIUM_DESKTOP_SCRIPT_TRAY";
/// The local-model seam.
const VAR_OLLAMA_URL: &str = "SOVRIUM_DESKTOP_SCRIPT_OLLAMA_URL";
/// The memory seam.
const VAR_MEMORY_GB: &str = "SOVRIUM_DESKTOP_SCRIPT_MEMORY_GB";
/// The update seams.
const VAR_UPDATE_URL: &str = "SOVRIUM_DESKTOP_SCRIPT_UPDATE_URL";
const VAR_UPDATE_DAY_MS: &str = "SOVRIUM_DESKTOP_SCRIPT_UPDATE_DAY_MS";

/// The only bundle identifier this mode runs under.
pub const SCRIPTED_IDENTIFIER: &str = "com.sovrium.desktop.scripted";

const DEFAULT_DEADLINE_MS: u64 = 15 * 60 * 1000;
/// A request that names no timeout of its own.
const DEFAULT_STEP_TIMEOUT_MS: u64 = 30_000;
/// The longest a single request may ask for.
const MAX_STEP_TIMEOUT_MS: u64 = 10 * 60 * 1000;
/// How often the folder is read and a pending script re-read.
const POLL: Duration = Duration::from_millis(50);
/// How long one evaluation's answer may take to come back from the webview.
const EVAL_ANSWER: Duration = Duration::from_secs(10);

/// The exit code of a session that reached its deadline without `quit`.
pub const EXIT_DEADLINE: i32 = 3;

/// One configured session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptConfig {
    pub dir: PathBuf,
    pub deadline: Duration,
    pub show: bool,
    pub tray: bool,
}

impl ScriptConfig {
    pub fn inbox(&self) -> PathBuf {
        self.dir.join("in")
    }
    pub fn outbox(&self) -> PathBuf {
        self.dir.join("out")
    }
    pub fn ready_path(&self) -> PathBuf {
        self.dir.join("ready.json")
    }
}

/// Read the configuration from a variable lookup (testable without touching
/// the process environment).
pub fn config_from<F>(var: F) -> Option<ScriptConfig>
where
    F: Fn(&str) -> Option<String>,
{
    if var(VAR_ENABLED).as_deref() != Some("1") {
        return None;
    }
    let dir = var(VAR_DIR).filter(|d| !d.is_empty()).map(PathBuf::from)?;
    let deadline = var(VAR_DEADLINE_MS)
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(DEFAULT_DEADLINE_MS);
    Some(ScriptConfig {
        dir,
        deadline: Duration::from_millis(deadline),
        show: var(VAR_SHOW).as_deref() == Some("1"),
        tray: var(VAR_TRAY).as_deref() == Some("1"),
    })
}

/// The configuration from the real environment.
pub fn config() -> Option<ScriptConfig> {
    config_from(|name| std::env::var(name).ok())
}

/// The address the shell looks for Ollama at, when the harness set one: a
/// loopback `http` address only, anything else is ignored.
pub fn ollama_override() -> Option<String> {
    ollama_override_from(|name| std::env::var(name).ok())
}

fn ollama_override_from<F>(var: F) -> Option<String>
where
    F: Fn(&str) -> Option<String>,
{
    if var(VAR_ENABLED).as_deref() != Some("1") {
        return None;
    }
    var(VAR_OLLAMA_URL).filter(|url| crate::machine::loopback_endpoint(url).is_some())
}

/// The address the shell asks for a new version, when the harness set one: a
/// loopback address only, anything else is ignored.
pub fn update_url_override() -> Option<Url> {
    update_url_override_from(|name| std::env::var(name).ok())
}

fn update_url_override_from<F>(var: F) -> Option<Url>
where
    F: Fn(&str) -> Option<String>,
{
    if var(VAR_ENABLED).as_deref() != Some("1") {
        return None;
    }
    var(VAR_UPDATE_URL)
        .filter(|url| crate::machine::loopback_endpoint(url).is_some())
        .and_then(|url| Url::parse(&url).ok())
}

/// The day of the update's clock, when the harness shortened it: a second at
/// least, anything else is ignored.
pub fn update_day_override() -> Option<Duration> {
    update_day_override_from(|name| std::env::var(name).ok())
}

fn update_day_override_from<F>(var: F) -> Option<Duration>
where
    F: Fn(&str) -> Option<String>,
{
    if var(VAR_ENABLED).as_deref() != Some("1") {
        return None;
    }
    var(VAR_UPDATE_DAY_MS)?
        .parse()
        .ok()
        .filter(|ms| *ms >= 1000)
        .map(Duration::from_millis)
}

/// The memory, in GiB, the AI step reads in place of the computer's, when the
/// harness set one: a positive whole number only, anything else is ignored.
pub fn memory_override() -> Option<u64> {
    memory_override_from(|name| std::env::var(name).ok())
}

fn memory_override_from<F>(var: F) -> Option<u64>
where
    F: Fn(&str) -> Option<String>,
{
    if var(VAR_ENABLED).as_deref() != Some("1") {
        return None;
    }
    var(VAR_MEMORY_GB)
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|gb| *gb > 0)
}

/// The file a scripted run picks in place of the operating system's file
/// picker: `Some(Some(path))` for the path the harness wrote in
/// `<session>/pick.txt`, `Some(None)` (cancelled) when it wrote nothing,
/// `None` when no scripted session is armed. Read once: the file is removed,
/// so each pick takes the harness's next answer.
pub fn scripted_file_pick() -> Option<Option<PathBuf>> {
    let config = config()?;
    let dir = checked_folder(&config.dir).ok()?;
    Some(take_pick(&dir))
}

/// The file the scripted build keeps passwords and keys in, in its own data
/// folder under the test home (beside its settings), read by the harness.
pub const TEST_SECRETS_FILE: &str = "test-secrets.json";

/// Whether a build under `identifier` keeps its values in the test store:
/// the test tier's identifier only. Any other keeps them in the keychain.
pub fn keeps_test_secrets(identifier: &str) -> bool {
    identifier == SCRIPTED_IDENTIFIER
}

/// The store the scripted build keeps "Passwords and keys" and the AI's key
/// in: [`TEST_SECRETS_FILE`] in the app's data folder, under the test home,
/// test values only. The scripted build never touches a keychain: this store
/// is its only one, armed session or not, so a relaunch with the same home
/// finds what was kept, as a keychain would.
pub fn test_secret_store<R: Runtime>(app: &AppHandle<R>) -> TestSecretStore {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join(SCRIPTED_IDENTIFIER));
    TestSecretStore(dir.join(TEST_SECRETS_FILE))
}

/// A scripted build's store of test values, one JSON object by account.
pub struct TestSecretStore(pub PathBuf);

impl TestSecretStore {
    fn read(&self) -> HashMap<String, String> {
        std::fs::read_to_string(&self.0)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    /// The whole store, readable by its owner only.
    fn write(&self, all: &HashMap<String, String>) -> Result<(), String> {
        let text = serde_json::to_string(all).map_err(|e| e.to_string())?;
        if let Some(dir) = self.0.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        use std::io::Write;
        options
            .open(&self.0)
            .and_then(|mut file| file.write_all(text.as_bytes()))
            .map_err(|e| e.to_string())
    }
}

impl crate::keys::SecretStore for TestSecretStore {
    fn get(&self, account: &str) -> Result<Option<crate::keys::ApiKey>, String> {
        Ok(self
            .read()
            .get(account)
            .cloned()
            .map(crate::keys::ApiKey::new))
    }

    fn set(&self, account: &str, key: &crate::keys::ApiKey) -> Result<(), String> {
        let mut all = self.read();
        all.insert(account.to_string(), key.expose().to_string());
        self.write(&all)
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        let mut all = self.read();
        all.remove(account);
        self.write(&all)
    }
}

/// The `sovrium://` link a scripted run is launched with: the first line of
/// `<session>/open-link.txt`, taken. `None` when no scripted session is armed
/// or none was written.
pub fn scripted_open_link() -> Option<String> {
    let config = config()?;
    let dir = checked_folder(&config.dir).ok()?;
    take_line(&dir.join("open-link.txt"))
}

/// The first line of `file`, trimmed, the file removed: read once.
fn take_line(file: &Path) -> Option<String> {
    let text = std::fs::read_to_string(file).ok();
    let _ = std::fs::remove_file(file);
    text.and_then(|text| text.lines().next().map(|line| line.trim().to_string()))
        .filter(|line| !line.is_empty())
}

/// The answer a scripted run gives the native confirmation of a link, in
/// place of the person: `Some(true)` for `yes` in `<session>/link-answer.txt`,
/// `Some(false)` for anything else or nothing, `None` when no scripted
/// session is armed. Read once.
pub fn scripted_link_answer() -> Option<bool> {
    let config = config()?;
    let dir = checked_folder(&config.dir).ok()?;
    Some(take_link_answer(&dir))
}

/// The answer written in `<dir>/link-answer.txt`, taken: only `yes` says yes.
pub fn take_link_answer(dir: &Path) -> bool {
    let file = dir.join("link-answer.txt");
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    let _ = std::fs::remove_file(&file);
    text.trim() == "yes"
}

/// The picked path written in `<dir>/pick.txt`, taken.
pub fn take_pick(dir: &Path) -> Option<PathBuf> {
    take_line(&dir.join("pick.txt")).map(PathBuf::from)
}

/// The session folder, checked once and resolved once: the path every later
/// read and write uses, or why the folder is refused. It must be a real
/// folder (not a link to one), of its own owner's, readable by nobody else; on
/// Windows it must also sit inside the person's profile or temporary folder.
/// The resolved path is taken once, here, so nothing that changes a link
/// after the check moves where the session reads and writes.
pub fn checked_folder(dir: &Path) -> Result<PathBuf, String> {
    let link = std::fs::symlink_metadata(dir)
        .map_err(|error| format!("the session folder is unusable: {error}"))?;
    if link.file_type().is_symlink() {
        return Err("the session folder is a link, not a folder".into());
    }
    if !link.is_dir() {
        return Err("the session folder is not a folder".into());
    }
    let resolved = std::fs::canonicalize(dir)
        .map_err(|error| format!("the session folder is unusable: {error}"))?;
    let meta = std::fs::symlink_metadata(&resolved)
        .map_err(|error| format!("the session folder is unusable: {error}"))?;
    if !meta.is_dir() {
        return Err("the session folder is not a folder".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: getuid has no preconditions and cannot fail.
        let me = unsafe { libc::getuid() };
        if meta.uid() != me {
            return Err("the session folder belongs to someone else".into());
        }
        if meta.mode() & 0o077 != 0 {
            return Err("the session folder is open to other users (it must be 0700)".into());
        }
    }
    #[cfg(windows)]
    {
        let roots: Vec<PathBuf> = [std::env::var_os("USERPROFILE").map(PathBuf::from)]
            .into_iter()
            .flatten()
            .chain(std::iter::once(std::env::temp_dir()))
            .filter_map(|root| std::fs::canonicalize(root).ok())
            .collect();
        if !is_inside_any(&resolved, &roots) {
            return Err(
                "the session folder must be inside your profile or temporary folder".into(),
            );
        }
    }
    Ok(resolved)
}

/// Whether `path` is one of `roots` or lies under one, compared component by
/// component (so `C:\Users\ann2` is not inside `C:\Users\ann`). Both sides
/// are expected already resolved.
pub fn is_inside_any(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| path.starts_with(root))
}

/// Start the session: refuse loudly, or conceal the app and run the loop on a
/// thread of its own. Called from `setup`, on the main thread.
pub fn start<R: Runtime>(app: &AppHandle<R>, config: ScriptConfig) {
    let identifier = app.config().identifier.clone();
    if identifier != SCRIPTED_IDENTIFIER {
        log::warn!(
            "scripted-ui: refused under the identifier {identifier}; build the tier's bundle with `bun run test:desktop:bundle --build`"
        );
        return;
    }
    let config = match checked_folder(&config.dir) {
        Ok(dir) => ScriptConfig { dir, ..config },
        Err(refusal) => {
            log::warn!("scripted-ui: refused: {refusal}");
            return;
        }
    };
    for dir in [config.inbox(), config.outbox()] {
        if let Err(error) = std::fs::create_dir_all(&dir) {
            log::warn!("scripted-ui: refused: {dir:?} could not be made: {error}");
            return;
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(if config.tray {
            tauri::ActivationPolicy::Accessory
        } else {
            tauri::ActivationPolicy::Prohibited
        });
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let code = run(&handle, &config);
        handle.exit(code);
    });
}

/// The session loop: read the next request, run it, answer, until `quit` or
/// the deadline.
fn run<R: Runtime>(app: &AppHandle<R>, config: &ScriptConfig) -> i32 {
    let deadline = Instant::now() + config.deadline;
    let mut seen = Seen {
        // Left alone when it is to be shown.
        tray_hidden: config.tray,
        ..Seen::default()
    };
    let ready = json!({
        "pid": std::process::id(),
        "version": app.package_info().version.to_string(),
        "os": crate::computer::this_os(),
        "identifier": app.config().identifier,
    });
    seen.conceal_new(app, config.show);
    write_whole(&config.ready_path(), &ready);
    log::info!("scripted-ui: session open in {:?}", config.dir);

    let mut next: u64 = 1;
    loop {
        seen.conceal_new(app, config.show);
        let request = config.inbox().join(format!("{next}.json"));
        if request.exists() {
            let started = Instant::now();
            let (answer, quit) = match read_request(&request) {
                Ok(step) => {
                    let quit = matches!(step.op, Op::Quit);
                    (execute_bounded(app, step), quit)
                }
                Err(error) => (Err(error), false),
            };
            let body = match answer {
                Ok(value) => json!({ "n": next, "ok": true, "value": value,
                    "elapsedMs": started.elapsed().as_millis() as u64 }),
                Err(error) => json!({ "n": next, "ok": false, "error": error,
                    "elapsedMs": started.elapsed().as_millis() as u64 }),
            };
            write_whole(&config.outbox().join(format!("{next}.json")), &body);
            next += 1;
            if quit {
                log::info!("scripted-ui: quit asked; stopping");
                return 0;
            }
            continue;
        }
        if Instant::now() >= deadline {
            log::warn!(
                "scripted-ui: no quit within {} ms; stopping",
                config.deadline.as_millis()
            );
            return EXIT_DEADLINE;
        }
        std::thread::sleep(POLL);
    }
}

/// The windows and webviews already concealed, so each is handled once.
#[derive(Default)]
struct Seen {
    windows: HashSet<String>,
    webviews: HashSet<String>,
    tray_hidden: bool,
}

impl Seen {
    /// Conceal every window and webview that appeared since the last pass.
    fn conceal_new<R: Runtime>(&mut self, app: &AppHandle<R>, show: bool) {
        if !self.tray_hidden {
            if let Some(tray) = app.tray_by_id("sovrium-main") {
                let _ = tray.set_visible(false);
                self.tray_hidden = true;
            }
        }
        for (label, window) in app.windows() {
            if self.windows.insert(label) {
                present_window(&window, !show);
            }
        }
        for (label, webview) in app.webviews() {
            if self.webviews.insert(label) {
                keep_running_when_hidden(&webview);
            }
        }
    }
}

/// Order a new window in without activating the app and, unless the windows
/// are to be shown, make it invisible and let every click through it, so a
/// test never covers or catches what the person is doing.
#[cfg(target_os = "macos")]
fn present_window<R: Runtime>(window: &tauri::Window<R>, conceal: bool) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(ns_window) = target.ns_window() else {
            return;
        };
        if ns_window.is_null() {
            return;
        }
        // SAFETY: on the main thread, with a live NSWindow pointer from tao;
        // the three setters take plain values.
        unsafe {
            let ns_window = &*(ns_window as *mut objc2::runtime::AnyObject);
            if conceal {
                let _: () = objc2::msg_send![ns_window, setAlphaValue: 0.0f64];
                let _: () = objc2::msg_send![ns_window, setIgnoresMouseEvents: true];
                let _: () = objc2::msg_send![ns_window, setHasShadow: false];
            }
            // A `Prohibited` app's `makeKeyAndOrderFront` orders nothing in, so a
            // window the app opened would stay off screen, its page "hidden"
            // (no layout pass, no ResizeObserver). Ordered in without
            // activating anything; it is invisible and lets clicks through.
            let _: () = objc2::msg_send![ns_window, orderFrontRegardless];
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn present_window<R: Runtime>(_window: &tauri::Window<R>, _conceal: bool) {}

/// Keep a webview's page running while its window is hidden, covered or on
/// another Space: WKWebView otherwise throttles, then suspends, a page it
/// believes nobody sees, and a scripted step would wait forever.
#[cfg(target_os = "macos")]
fn keep_running_when_hidden<R: Runtime>(webview: &Webview<R>) {
    let _ = webview.with_webview(|platform| {
        let view = platform.inner();
        if view.is_null() {
            return;
        }
        // SAFETY: called on the main thread by `with_webview`, with the live
        // WKWebView; the selector is checked before it is sent.
        unsafe {
            let view = &*(view as *mut objc2::runtime::AnyObject);
            let selector = objc2::sel!(_setWindowOcclusionDetectionEnabled:);
            let responds: bool = objc2::msg_send![view, respondsToSelector: selector];
            if responds {
                let _: () = objc2::msg_send![view, _setWindowOcclusionDetectionEnabled: false];
            } else {
                log::warn!("scripted-ui: this WebKit cannot keep a hidden page running");
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn keep_running_when_hidden<R: Runtime>(_webview: &Webview<R>) {}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/// One request, as the harness writes it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    #[serde(flatten)]
    pub op: Op,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

/// What a request asks for.
#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Op {
    /// Every window and webview, with titles and native bounds.
    Windows,
    /// The native geometry of one window and its webviews.
    Geometry { window: String },
    /// Run `body` (a function body: `return …`, may await) in `webview`.
    Eval { webview: String, body: String },
    /// Run `body` until it returns a truthy value, or the timeout.
    Wait { webview: String, body: String },
    /// Set a window's inner size, in logical pixels.
    Resize {
        window: String,
        width: f64,
        height: f64,
    },
    /// Ask a window to close, as its close button does.
    Close { window: String },
    /// A webview's cookies for `url`: names and attributes, never a value.
    Cookies { webview: String, url: String },
    /// End the session: the shell quits as Quit Sovrium does.
    Quit,
}

fn read_request(path: &Path) -> Result<Step, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("unreadable request: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("malformed request: {e}"))
}

fn timeout_of(step: &Step) -> Duration {
    Duration::from_millis(
        step.timeout_ms
            .unwrap_or(DEFAULT_STEP_TIMEOUT_MS)
            .clamp(1, MAX_STEP_TIMEOUT_MS),
    )
}

/// How long past its own timeout a step may run before it is answered as stuck.
const STUCK_GRACE: Duration = Duration::from_secs(15);

/// Run one step on its own thread and answer within its timeout plus
/// [`STUCK_GRACE`], whatever happens. A window getter or setter waits on the
/// main thread with no deadline of its own; when that thread stalls (a heavily
/// loaded machine), the step is answered with an error naming it, instead of
/// the session going silent. The stuck thread is left to finish on its own: it
/// holds nothing the next step needs.
fn execute_bounded<R: Runtime>(app: &AppHandle<R>, step: Step) -> Result<Value, String> {
    let budget = timeout_of(&step) + STUCK_GRACE;
    let name = op_name(&step.op);
    let (tx, rx) = mpsc::channel();
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = tx.send(execute(&app, step));
    });
    rx.recv_timeout(budget).unwrap_or_else(|_| {
        log::warn!(
            "scripted-ui: the {name} step got no answer within {} ms",
            budget.as_millis()
        );
        Err(format!(
            "the {name} step got no answer within {} ms: the app's main thread did not respond",
            budget.as_millis()
        ))
    })
}

fn op_name(op: &Op) -> &'static str {
    match op {
        Op::Windows => "windows",
        Op::Geometry { .. } => "geometry",
        Op::Eval { .. } => "eval",
        Op::Wait { .. } => "wait",
        Op::Resize { .. } => "resize",
        Op::Close { .. } => "close",
        Op::Cookies { .. } => "cookies",
        Op::Quit => "quit",
    }
}

fn execute<R: Runtime>(app: &AppHandle<R>, step: Step) -> Result<Value, String> {
    let timeout = timeout_of(&step);
    match step.op {
        Op::Windows => Ok(windows(app)),
        Op::Geometry { window } => geometry(app, &window),
        Op::Eval { webview, body } => evaluate(&webview_of(app, &webview)?, &body, timeout),
        Op::Wait { webview, body } => wait_for(app, &webview, &body, timeout),
        Op::Resize {
            window,
            width,
            height,
        } => {
            if !(width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0) {
                return Err("a window size must be positive".into());
            }
            let target = app
                .get_window(&window)
                .ok_or_else(|| format!("no window {window}"))?;
            target
                .set_size(LogicalSize::new(width, height))
                .map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        Op::Close { window } => {
            let target = app
                .get_window(&window)
                .ok_or_else(|| format!("no window {window}"))?;
            target.close().map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        Op::Cookies { webview, url } => {
            let url = Url::parse(&url).map_err(|e| e.to_string())?;
            // The store read whole and filtered here, as the shell reads it
            // (`desktop_session::cookies_for`).
            let all = webview_of(app, &webview)?
                .cookies()
                .map_err(|e| e.to_string())?;
            let cookies = crate::desktop_session::cookies_for(all, &url);
            Ok(Value::Array(
                cookies
                    .iter()
                    .map(|c| {
                        json!({
                            "name": c.name(),
                            "httpOnly": c.http_only(),
                            "secure": c.secure(),
                            "sameSite": c.same_site().map(|s| s.to_string()),
                            "path": c.path(),
                            "domain": c.domain(),
                            "hasExpiry": c.expires().is_some() || c.max_age().is_some(),
                        })
                    })
                    .collect(),
            ))
        }
        Op::Quit => Ok(Value::Null),
    }
}

fn webview_of<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<Webview<R>, String> {
    app.get_webview(label)
        .ok_or_else(|| format!("no webview {label}"))
}

/// A rectangle in logical pixels.
fn rect(x: f64, y: f64, width: f64, height: f64) -> Value {
    json!({ "x": round(x), "y": round(y), "width": round(width), "height": round(height) })
}

/// Logical pixels to a hundredth, so a scale factor never reads as a defect.
fn round(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn webview_bounds<R: Runtime>(webview: &Webview<R>, scale: f64) -> Value {
    match (webview.position(), webview.size()) {
        (Ok(position), Ok(size)) => rect(
            f64::from(position.x) / scale,
            f64::from(position.y) / scale,
            f64::from(size.width) / scale,
            f64::from(size.height) / scale,
        ),
        _ => Value::Null,
    }
}

/// A webview's address as `windows` reports it: whole but for its fragment,
/// which may hold a one-time token and is nothing the reports need.
fn reported_url(url: &Url) -> String {
    let mut url = url.clone();
    url.set_fragment(None);
    url.to_string()
}

fn windows<R: Runtime>(app: &AppHandle<R>) -> Value {
    let mut by_window: HashMap<String, Vec<Value>> = HashMap::new();
    for (label, webview) in app.webviews() {
        let window = webview.window();
        let scale = window.scale_factor().unwrap_or(1.0);
        by_window
            .entry(window.label().to_string())
            .or_default()
            .push(json!({
                "label": label,
                "url": webview.url().map(|u| reported_url(&u)).unwrap_or_default(),
                "bounds": webview_bounds(&webview, scale),
            }));
    }
    let mut list: Vec<Value> = app
        .windows()
        .into_iter()
        .map(|(label, window)| {
            let scale = window.scale_factor().unwrap_or(1.0);
            let inner = window
                .inner_size()
                .map(|s| s.to_logical::<f64>(scale))
                .map(|s| json!({ "width": round(s.width), "height": round(s.height) }))
                .unwrap_or(Value::Null);
            let mut webviews = by_window.remove(&label).unwrap_or_default();
            webviews.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
            json!({
                "label": label,
                "title": window.title().unwrap_or_default(),
                "visible": window.is_visible().unwrap_or(false),
                "inner": inner,
                "scale": scale,
                "webviews": webviews,
            })
        })
        .collect();
    list.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
    Value::Array(list)
}

fn geometry<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<Value, String> {
    let window = app
        .get_window(label)
        .ok_or_else(|| format!("no window {label}"))?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let inner = window
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    let panel = app
        .get_webview(label)
        .map(|w| webview_bounds(&w, scale))
        .unwrap_or(Value::Null);
    let pane = app
        .get_webview(&crate::app_pane::pane_label(label))
        .map(|w| webview_bounds(&w, scale))
        .unwrap_or(Value::Null);
    Ok(json!({
        "window": { "width": round(inner.width), "height": round(inner.height) },
        "scale": scale,
        "panel": panel,
        "pane": pane,
    }))
}

/// The script that starts `body` and keeps its outcome under `id`, already
/// serialised: a value that is not JSON (a DOM node carries the page's own
/// circular expandos) is kept as an error saying so, never as a hang.
pub fn start_script(id: &str, body: &str) -> String {
    let id = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
    format!(
        r#"(() => {{
  const slots = (window.__sovriumScripted = window.__sovriumScripted || {{}});
  const keep = (outcome) => {{
    try {{ slots[{id}] = JSON.stringify(outcome); }}
    catch (error) {{ slots[{id}] = JSON.stringify({{ ok: false, error: 'the value is not JSON: return a plain value (' + String(error) + ')' }}); }}
  }};
  slots[{id}] = '';
  Promise.resolve()
    .then(async () => {{
{body}
    }})
    .then(
      (value) => keep({{ ok: true, value: value === undefined ? null : value }}),
      (error) => keep({{ ok: false, error: String((error && error.stack) || error) }})
    );
  return true;
}})()"#
    )
}

/// The script that reads the outcome kept under `id`: the outcome's JSON,
/// `{{"pending":true}}` while it runs, `{{"missing":true}}` when the page that
/// ran it is gone (a navigation or a reload replaced the document).
pub fn read_script(id: &str) -> String {
    let id = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
    format!(
        "(() => {{ const s = window.__sovriumScripted; if (!s || !({id} in s)) return '{{\"missing\":true}}'; return s[{id}] || '{{\"pending\":true}}'; }})()"
    )
}

/// Run a script and wait for its answer, at most `EVAL_ANSWER`.
fn eval_once<R: Runtime>(webview: &Webview<R>, script: String) -> Result<String, String> {
    let (tx, rx) = mpsc::channel::<String>();
    webview
        .eval_with_callback(script, move |answer| {
            let _ = tx.send(answer);
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(EVAL_ANSWER)
        .map_err(|_| "the webview did not answer".to_string())
}

/// The JSON value a webview's answer carries: the callback hands back the
/// expression's value serialised once more, so a string comes double-encoded.
pub fn decode_answer(raw: &str) -> Option<Value> {
    let first: Value = serde_json::from_str(raw).ok()?;
    match first {
        Value::String(inner) if inner.is_empty() => None,
        Value::String(inner) => serde_json::from_str(&inner).ok(),
        _ => None,
    }
}

fn next_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("s{}", NEXT.fetch_add(1, Ordering::SeqCst))
}

/// Run `body` in `webview` and return its value, awaiting a promise.
fn evaluate<R: Runtime>(
    webview: &Webview<R>,
    body: &str,
    timeout: Duration,
) -> Result<Value, String> {
    let id = next_id();
    let deadline = Instant::now() + timeout;
    eval_once(webview, start_script(&id, body))?;
    loop {
        match decode_answer(&eval_once(webview, read_script(&id))?) {
            Some(outcome) if outcome["missing"].as_bool() == Some(true) => {
                return Err("the page changed before the script answered".into())
            }
            Some(outcome) if outcome["pending"].as_bool() == Some(true) => {}
            Some(outcome) => {
                return if outcome["ok"].as_bool() == Some(true) {
                    Ok(outcome["value"].clone())
                } else {
                    Err(outcome["error"]
                        .as_str()
                        .unwrap_or("the script failed")
                        .to_string())
                }
            }
            None => return Err("the webview's answer could not be read".into()),
        }
        if Instant::now() >= deadline {
            return Err(format!(
                "the script gave no answer within {} ms",
                timeout.as_millis()
            ));
        }
        std::thread::sleep(POLL);
    }
}

/// Whether a script's value counts as "yes".
pub fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|v| v != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// Run `body` until it is truthy. A failing run counts as "not yet" (the
/// page may be loading); the last error or value is reported at the timeout.
fn wait_for<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    body: &str,
    timeout: Duration,
) -> Result<Value, String> {
    let deadline = Instant::now() + timeout;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let last = match webview_of(app, label) {
            Ok(webview) => match evaluate(&webview, body, remaining.max(POLL)) {
                Ok(value) if truthy(&value) => return Ok(value),
                Ok(value) => format!("last value {value}"),
                Err(error) => error,
            },
            Err(error) => error,
        };
        if Instant::now() >= deadline {
            return Err(format!(
                "not true within {} ms ({last})",
                timeout.as_millis()
            ));
        }
        std::thread::sleep(POLL * 4);
    }
}

/// Write a JSON file whole: a temporary file beside it, then a rename, so a
/// reader never sees half of it.
fn write_whole(path: &Path, value: &Value) {
    let tmp = path.with_extension("tmp");
    let text = format!(
        "{}\n",
        serde_json::to_string_pretty(value).unwrap_or_default()
    );
    if let Err(error) = std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, path)) {
        log::warn!("scripted-ui: {path:?} could not be written: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_test_tier_s_identifier_keeps_values_in_the_test_store() {
        assert!(keeps_test_secrets(SCRIPTED_IDENTIFIER));
        for identifier in ["com.sovrium.desktop", "", "com.sovrium.desktop.scripted.x"] {
            assert!(!keeps_test_secrets(identifier), "{identifier}");
        }
    }

    #[test]
    fn the_test_secret_store_keeps_takes_and_drops_values_in_its_own_file() {
        use crate::keys::{ApiKey, SecretStore};
        let dir = std::env::temp_dir().join(format!("sovrium-secrets-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // The app's data folder may not exist yet on a first launch.
        let store = TestSecretStore(dir.join("data").join(TEST_SECRETS_FILE));
        assert_eq!(store.get("app-secret/a1/X").unwrap(), None);
        store
            .set("app-secret/a1/X", &ApiKey::new("v".into()))
            .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&store.0).unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0, "readable by its owner only");
        }
        assert_eq!(
            store
                .get("app-secret/a1/X")
                .unwrap()
                .map(|k| k.expose().to_string()),
            Some("v".to_string())
        );
        store.delete("app-secret/a1/X").unwrap();
        assert_eq!(store.get("app-secret/a1/X").unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_a_written_yes_confirms_a_scripted_link_and_it_is_taken_once() {
        let dir = std::env::temp_dir().join(format!("sovrium-answer-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!take_link_answer(&dir));
        std::fs::write(dir.join("link-answer.txt"), "yes\n").unwrap();
        assert!(take_link_answer(&dir));
        assert!(!take_link_answer(&dir));
        std::fs::write(dir.join("link-answer.txt"), "Yes please").unwrap();
        assert!(!take_link_answer(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_scripted_file_pick_is_taken_once_and_nothing_written_is_a_cancel() {
        let dir = std::env::temp_dir().join(format!("sovrium-pick-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(take_pick(&dir), None);
        std::fs::write(dir.join("pick.txt"), "/x/base.zip\n").unwrap();
        assert_eq!(take_pick(&dir), Some(PathBuf::from("/x/base.zip")));
        assert_eq!(take_pick(&dir), None);
        std::fs::write(dir.join("pick.txt"), "  ").unwrap();
        assert_eq!(take_pick(&dir), None);
        std::fs::write(dir.join("open-link.txt"), "sovrium://new?template=x\nmore").unwrap();
        assert_eq!(
            take_line(&dir.join("open-link.txt")).as_deref(),
            Some("sovrium://new?template=x")
        );
        assert_eq!(take_line(&dir.join("open-link.txt")), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn vars<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| {
            pairs
                .iter()
                .find(|(k, _)| *k == name)
                .map(|(_, v)| (*v).to_string())
        }
    }

    #[test]
    fn a_reported_address_keeps_its_page_and_drops_its_fragment() {
        let url = |text: &str| Url::parse(text).unwrap();
        let reported = reported_url(&url(
            "http://127.0.0.1:4321/auth/first-account#token=abcdefghijklmnop",
        ));
        assert_eq!(reported, "http://127.0.0.1:4321/auth/first-account");
        assert!(!reported.contains('#'));
        assert_eq!(
            reported_url(&url("http://127.0.0.1:4321/invoices?page=2#row-7")),
            "http://127.0.0.1:4321/invoices?page=2"
        );
        assert_eq!(
            reported_url(&url("tauri://localhost/index.html")),
            "tauri://localhost/index.html"
        );
        assert_eq!(reported_url(&url("about:blank")), "about:blank");
    }

    #[test]
    fn is_off_unless_explicitly_armed_with_a_folder() {
        assert_eq!(config_from(vars(&[])), None);
        assert_eq!(config_from(vars(&[(VAR_DIR, "/tmp/s")])), None);
        assert_eq!(
            config_from(vars(&[(VAR_ENABLED, "true"), (VAR_DIR, "/tmp/s")])),
            None
        );
        assert_eq!(config_from(vars(&[(VAR_ENABLED, "1")])), None);
        let c = config_from(vars(&[(VAR_ENABLED, "1"), (VAR_DIR, "/tmp/s")])).expect("armed");
        assert_eq!(c.deadline, Duration::from_millis(DEFAULT_DEADLINE_MS));
        assert!(!c.show && !c.tray);
        assert_eq!(c.inbox(), PathBuf::from("/tmp/s/in"));
        assert_eq!(c.outbox(), PathBuf::from("/tmp/s/out"));
    }

    #[test]
    fn the_ollama_seam_takes_a_loopback_address_only_and_only_when_armed() {
        let url = "http://127.0.0.1:4129";
        assert_eq!(ollama_override_from(vars(&[(VAR_OLLAMA_URL, url)])), None);
        assert_eq!(
            ollama_override_from(vars(&[(VAR_ENABLED, "1"), (VAR_OLLAMA_URL, url)])),
            Some(url.to_string())
        );
        assert_eq!(
            ollama_override_from(vars(&[
                (VAR_ENABLED, "1"),
                (VAR_OLLAMA_URL, "https://ollama.example.com")
            ])),
            None
        );
    }

    #[test]
    fn the_update_seams_take_a_loopback_address_and_a_day_only_when_armed() {
        let url = "http://127.0.0.1:4130/latest.json";
        assert_eq!(
            update_url_override_from(vars(&[(VAR_UPDATE_URL, url)])),
            None
        );
        let armed = |name: &'static str, value: &'static str| {
            move |asked: &str| match asked {
                VAR_ENABLED => Some("1".to_string()),
                asked => (asked == name).then(|| value.to_string()),
            }
        };
        assert_eq!(
            update_url_override_from(armed(VAR_UPDATE_URL, url)).map(|url| url.to_string()),
            Some(url.to_string())
        );
        for bad in [
            "https://sovrium.com/latest.json",
            "http://127.0.0.1.example.com/latest.json",
            "",
        ] {
            assert_eq!(update_url_override_from(armed(VAR_UPDATE_URL, bad)), None);
        }
        assert_eq!(
            update_day_override_from(vars(&[(VAR_UPDATE_DAY_MS, "60000")])),
            None
        );
        assert_eq!(
            update_day_override_from(armed(VAR_UPDATE_DAY_MS, "60000")),
            Some(Duration::from_secs(60))
        );
        for bad in ["0", "999", "-5", "a day", ""] {
            assert_eq!(
                update_day_override_from(armed(VAR_UPDATE_DAY_MS, bad)),
                None
            );
        }
    }

    #[test]
    fn the_memory_seam_takes_a_positive_whole_number_and_only_when_armed() {
        assert_eq!(memory_override_from(vars(&[(VAR_MEMORY_GB, "16")])), None);
        assert_eq!(
            memory_override_from(vars(&[(VAR_ENABLED, "1"), (VAR_MEMORY_GB, "16")])),
            Some(16)
        );
        for bad in ["0", "-8", "16.5", "lots", ""] {
            assert_eq!(
                memory_override_from(vars(&[(VAR_ENABLED, "1"), (VAR_MEMORY_GB, bad)])),
                None,
                "{bad}"
            );
        }
        assert_eq!(memory_override_from(vars(&[(VAR_ENABLED, "1")])), None);
    }

    #[test]
    fn requests_parse_as_the_harness_writes_them() {
        let step: Step = serde_json::from_str(
            r#"{"op":"eval","webview":"main","body":"return 1","timeoutMs":5}"#,
        )
        .unwrap();
        assert_eq!(
            step.op,
            Op::Eval {
                webview: "main".into(),
                body: "return 1".into()
            }
        );
        assert_eq!(timeout_of(&step), Duration::from_millis(5));
        let quit: Step = serde_json::from_str(r#"{"op":"quit"}"#).unwrap();
        assert_eq!(quit.op, Op::Quit);
        assert_eq!(
            timeout_of(&quit),
            Duration::from_millis(DEFAULT_STEP_TIMEOUT_MS)
        );
        assert!(serde_json::from_str::<Step>(r#"{"op":"keys","text":"x"}"#).is_err());
    }

    #[test]
    fn an_answer_is_read_back_from_its_double_encoding() {
        assert_eq!(decode_answer(r#""""#), None);
        assert_eq!(decode_answer("null"), None);
        assert_eq!(
            decode_answer(r#""{\"ok\":true,\"value\":3}""#),
            Some(json!({ "ok": true, "value": 3 }))
        );
    }

    #[test]
    fn truthiness_follows_javascript_for_json_values() {
        for yes in [json!(true), json!(1), json!("a"), json!([]), json!({})] {
            assert!(truthy(&yes), "{yes}");
        }
        for no in [json!(null), json!(false), json!(0), json!("")] {
            assert!(!truthy(&no), "{no}");
        }
    }

    #[test]
    fn the_start_script_keys_its_outcome_by_a_quoted_id() {
        let script = start_script("s1\"x", "return 2");
        assert!(script.contains(r#"slots["s1\"x"]"#));
        assert!(script.contains("return 2"));
    }

    #[cfg(unix)]
    #[test]
    fn a_session_folder_open_to_others_is_refused() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("sovrium-scripted-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(checked_folder(&dir).is_err());
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(
            checked_folder(&dir),
            Ok(std::fs::canonicalize(&dir).unwrap())
        );
        assert!(checked_folder(&dir.join("missing")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_a_session_folder_is_refused_even_when_the_folder_is_fine() {
        use std::os::unix::fs::PermissionsExt;
        let base =
            std::env::temp_dir().join(format!("sovrium-scripted-link-{}", std::process::id()));
        let real = base.join("real");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o700)).unwrap();
        std::fs::set_permissions(&real, std::fs::Permissions::from_mode(0o700)).unwrap();
        let link = base.join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(checked_folder(&real).is_ok());
        assert_eq!(
            checked_folder(&link),
            Err("the session folder is a link, not a folder".to_string())
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_folder_is_inside_a_root_only_by_whole_components() {
        let roots = [PathBuf::from("/home/ann"), PathBuf::from("/tmp")];
        assert!(is_inside_any(Path::new("/home/ann/s1"), &roots));
        assert!(is_inside_any(Path::new("/tmp"), &roots));
        assert!(!is_inside_any(Path::new("/home/ann2/s1"), &roots));
        assert!(!is_inside_any(Path::new("/srv/shared"), &roots));
        assert!(!is_inside_any(Path::new("/home/ann/s1"), &[]));
    }
}
