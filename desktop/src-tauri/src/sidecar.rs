// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The sidecar supervisor: spawn the Sovrium binary, find out what port it got,
//! prove it is answering, and stop it without leaving an orphan.
//!
//! # What the shell adds, and what it must not
//!
//! ADR-036 D1: "The shell does not reimplement Sovrium. It supervises the
//! existing binary as a sidecar process and shows what that binary serves."
//! Everything in this file is process management and a health probe. There is
//! no request proxy, no config parsing, no database access and no second
//! implementation of anything the engine does.
//!
//! # Three contracts this code depends on
//!
//! The first two are always there and the third may not be, and the difference
//! decides how each is read:
//!
//! * **The lock file** (`<dataDir>/lock`, JSON `{pid, port, configHash,
//!   configPath}`) is how the shell learns which port the OS handed out when
//!   it passed `PORT=0`.
//! * **`SIGTERM` → exit 0 within about a second** (`installShutdownHandlers`)
//!   is why the stop path signals before it kills.
//! * **`status.json`** (ADR-036 D5) may be missing. Every read of it here
//!   treats absence as "no information" and falls back to the process state. A
//!   status channel that is trusted when it is missing is worse than none.
//!
//! The environment the shell sets (`SOVRIUM_PROJECT_DIR`,
//! `SOVRIUM_CONFIG_FILE`, `SOVRIUM_INSTALL_METHOD`,
//! `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE`) is the D3 contract. An engine ignores
//! the variables it does not know.

use std::collections::{HashMap, VecDeque};
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};

use crate::engine_stdin::{EngineStdin, Sent};
use tauri_plugin_shell::ShellExt;

use crate::computer;
use crate::computer_host;
use crate::settings::{self, ProjectRef};
use crate::update_hold;

/// How many crashes in a row the shell will restart through before it stops and
/// shows the user what happened.
///
/// Three, because a crash loop that restarts forever is indistinguishable from a
/// working app that is briefly unavailable — it hides the error it is supposed
/// to surface, and it burns a CPU doing it.
pub const MAX_RESTART_ATTEMPTS: u32 = 3;

/// Lines of engine output the shell keeps for the log view and for the tail it
/// shows on an error screen.
const LOG_CAPACITY: usize = 500;

/// Longest single line kept. A runaway log line must not become a runaway
/// allocation, and nothing useful to a user lives past this.
const LOG_LINE_MAX: usize = 2000;

/// How long to wait for the engine to write its lock file and answer.
const BOOT_TIMEOUT: Duration = Duration::from_secs(45);

/// How long a stopping engine is given to exit on its own before it is killed.
///
/// The engine's own shutdown budget is a 5 s watchdog, but the common path —
/// cron disposed, socket drained, listeners stopped — completes in well under a
/// second. Two seconds is generous for the common path and short enough that
/// quitting the app never feels stuck.
const STOP_GRACE: Duration = Duration::from_secs(2);

/// The event name the frontend listens on for state changes.
pub const STATE_EVENT: &str = "sovrium://state";

/// What the shell is doing, as the frontend sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ShellState {
    /// No project chosen yet — the first-run gallery.
    Idle,
    /// Spawned, waiting for a port and a healthy answer.
    Starting,
    /// Answering on `port`, at `origin`.
    ///
    /// `origin` is always `http://127.0.0.1:<port>`: the shell starts every
    /// engine with `SOVRIUM_BIND_HOST=127.0.0.1`, probes that literal only,
    /// and shows that literal only, so the address the window loads is the one
    /// the engine bound and no other process can answer in its place.
    Serving { port: u16, origin: String },
    /// Crashed, and about to be restarted. `attempt` counts from 1.
    Restarting { attempt: u32 },
    /// Stopped by the user from the tray.
    Paused,
    /// Stopped trying. `message` is one sentence; `tail` is the last lines of
    /// engine output, which is usually the actual answer.
    Failed { message: String, tail: Vec<String> },
}

/// The full snapshot handed to the frontend on every change.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatePayload {
    pub state: ShellState,
    pub project: Option<ProjectRef>,
    /// The engine's own `status.json`, when it exists: see the module docs.
    pub engine: Option<EngineStatus>,
}

/// The ADR-036 D5 status channel, as far as the shell reads it.
///
/// Every field is optional and every unknown field is ignored, because this
/// file is written by a binary that ships on a different cadence from the
/// shell: a newer engine must be readable by an older shell, and an older
/// engine (one that writes no such file at all) must not break a newer shell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub config_hash: Option<String>,
    #[serde(default)]
    pub last_reload: Option<serde_json::Value>,
}

/// The lock file the engine writes once it is listening.
#[derive(Debug, Clone, Deserialize)]
struct LockFile {
    pid: u32,
    #[serde(default)]
    port: Option<u16>,
}

/// Read `<dataDir>/status.json`, or `None` if it is absent or unreadable.
pub fn read_engine_status(project: &ProjectRef) -> Option<EngineStatus> {
    let raw = std::fs::read_to_string(project.status_file()).ok()?;
    serde_json::from_str(&raw).ok()
}

/// The running engine's process handle, shared with the thread that writes
/// its stdin (`engine_stdin`). That thread holds the lock only while it writes
/// one frame; [`stop`] takes the handle with `try_lock`, so it never waits on
/// an engine that stopped reading.
type ChildSlot = Arc<Mutex<Option<CommandChild>>>;

/// One supervised engine, and everything the shell remembers about it.
pub struct Supervisor {
    child: Option<ChildSlot>,
    /// The queue in front of the engine's stdin, for this spawn.
    stdin: Option<EngineStdin>,
    pid: Option<u32>,
    exited: Arc<AtomicBool>,
    /// Bumped on every spawn and every stop. Every background task captures the
    /// generation it was started for and does nothing once it no longer matches
    /// — which is how a crash watcher for a process the user already replaced
    /// or stopped is never able to restart it.
    generation: u64,
    state: ShellState,
    project: Option<ProjectRef>,
    log: VecDeque<String>,
    attempts: u32,
    /// The channel key of the running spawn, for the frames that ride its
    /// channel beside the `computer` ones (the app pane's sign-in, ADR-092
    /// A3). Set with the spawn, cleared when it stops or exits.
    channel_key: Option<computer::ChannelKey>,
    /// Its window is gone: nothing starts here any more.
    closed: bool,
}

/// An engine just started, not yet recorded in its window's supervisor.
struct Spawned {
    child: ChildSlot,
    stdin: EngineStdin,
    pid: u32,
    exited: Arc<AtomicBool>,
    channel_key: computer::ChannelKey,
}

/// What a deliberate stop has to end, and the generation it moved on to.
struct Stop {
    child: Option<ChildSlot>,
    pid: Option<u32>,
    exited: Arc<AtomicBool>,
    generation: u64,
}

impl Stop {
    /// End the engine, and answer the generation the stop moved on to. With
    /// nothing left to end, an engine that another stop is already ending is
    /// waited for: whoever stops a window finds no engine there afterwards.
    fn finish(self) -> u64 {
        match (self.child, self.pid) {
            (Some(child), Some(pid)) => terminate(child, pid, &self.exited),
            _ => {
                wait_for_exit(&self.exited, STOP_GRACE);
            }
        }
        self.generation
    }
}

impl Default for Supervisor {
    fn default() -> Self {
        Self {
            child: None,
            stdin: None,
            pid: None,
            exited: Arc::new(AtomicBool::new(true)),
            generation: 0,
            state: ShellState::Idle,
            project: None,
            log: VecDeque::with_capacity(LOG_CAPACITY),
            attempts: 0,
            channel_key: None,
            closed: false,
        }
    }
}

impl Supervisor {
    fn push_log(&mut self, stream: &str, line: String) {
        let trimmed: String = line.chars().take(LOG_LINE_MAX).collect();
        if self.log.len() == LOG_CAPACITY {
            self.log.pop_front();
        }
        self.log.push_back(format!("[{stream}] {trimmed}"));
    }

    /// The last `n` log lines, oldest first.
    pub fn tail(&self, n: usize) -> Vec<String> {
        let skip = self.log.len().saturating_sub(n);
        self.log.iter().skip(skip).cloned().collect()
    }

    pub fn logs(&self) -> Vec<String> {
        self.log.iter().cloned().collect()
    }

    pub fn state(&self) -> ShellState {
        self.state.clone()
    }

    pub fn project(&self) -> Option<ProjectRef> {
        self.project.clone()
    }

    /// Begin a deliberate stop: take what there is to stop, and move the
    /// generation on, so that an exit still to be noticed or a restart still
    /// waiting out its back-off belongs to no window.
    fn begin_stop(&mut self) -> Stop {
        self.generation = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
        self.channel_key = None;
        // Dropping the queue ends the writer thread after the frame it is
        // writing, if any; nothing waits for it.
        self.stdin = None;
        Stop {
            child: self.child.take(),
            pid: self.pid.take(),
            exited: self.exited.clone(),
            generation: self.generation,
        }
    }

    /// Begin a start of `project`: the app and the generation change in one
    /// step, so that of two starts asked for at once the window holds the app
    /// of the one that runs.
    fn begin_start(&mut self, project: &ProjectRef) -> Stop {
        if !self.closed {
            self.project = Some(project.clone());
        }
        self.attempts = 0;
        self.begin_stop()
    }

    /// Whether the window is there and its app is the one in `dir`.
    fn holds(&self, dir: &Path) -> bool {
        !self.closed && self.project.as_ref().is_some_and(|p| p.dir == dir)
    }

    /// Whether a start asked for in generation `asked` still belongs here: not
    /// once a newer start or a stop moved the window on, nor once it is gone.
    fn expects(&self, asked: u64) -> bool {
        !self.closed && self.generation == asked
    }

    /// Record the engine started for a request made in generation `asked`, and
    /// answer its own generation. `None` when it is no longer expected: nothing
    /// changes here, and the caller ends that engine.
    fn record_spawn(&mut self, asked: u64, spawned: Spawned) -> Option<u64> {
        if !self.expects(asked) {
            return None;
        }
        self.generation = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
        self.child = Some(spawned.child);
        self.stdin = Some(spawned.stdin);
        self.pid = Some(spawned.pid);
        self.exited = spawned.exited;
        self.state = ShellState::Starting;
        self.channel_key = Some(spawned.channel_key);
        Some(self.generation)
    }

    /// The engine asked for in generation `asked` could not start: say so, if it
    /// is still expected. Answers whether it was.
    fn fail_start(&mut self, asked: u64, message: String, tail: Vec<String>) -> bool {
        if !self.expects(asked) {
            return false;
        }
        self.state = ShellState::Failed { message, tail };
        true
    }

    /// The engine ended without being asked to: count it, and say what comes
    /// next, in one step, so that a stop finds the state already written and
    /// has the last word.
    fn record_crash(&mut self, code: Option<i32>) {
        self.child = None;
        self.channel_key = None;
        self.attempts += 1;
        if self.project.is_none() {
            return;
        }
        self.state = if self.attempts > MAX_RESTART_ATTEMPTS {
            ShellState::Failed {
                message: format!(
                    "Sovrium stopped {MAX_RESTART_ATTEMPTS} times in a row{}. The log below is what it said the last time.",
                    code.map(|c| format!(" (exit code {c})")).unwrap_or_default()
                ),
                tail: self.tail(25),
            }
        } else {
            ShellState::Restarting {
                attempt: self.attempts,
            }
        };
    }

    /// Whether an engine runs here, or is about to again after a crash. One
    /// that has just ended counts until [`Supervisor::record_crash`] has said
    /// what comes next.
    fn is_kept_running(&self) -> bool {
        self.child.is_some() || matches!(self.state, ShellState::Restarting { .. })
    }

    /// The generation of the latest spawn or stop (0 before any).
    pub fn generation(&self) -> u64 {
        self.generation
    }
}

/// The managed state handle.
pub type SharedSupervisor = Arc<Mutex<Supervisor>>;

/// Read the supervisor, tolerating a poisoned lock.
///
/// A panic in one command must not make the shell permanently unable to report
/// its own state — the error screen is exactly when the lock matters most.
fn lock(supervisor: &SharedSupervisor) -> std::sync::MutexGuard<'_, Supervisor> {
    supervisor.lock().unwrap_or_else(|e| e.into_inner())
}

// ---------------------------------------------------------------------------
// One supervisor per app window
// ---------------------------------------------------------------------------

/// The label of the window declared in `tauri.conf.json`.
pub const MAIN_WINDOW: &str = "main";

/// Every spawn and every stop of every window takes the next number, so a
/// generation names one spawn across all windows: a background task holding one
/// finds its own window's supervisor, and nothing once that spawn was replaced
/// or stopped.
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

/// The supervisor of every window, by label: several apps open at once, each
/// in its own window with its own engine (ADR-092 A1). `main`'s entry is the
/// managed [`SharedSupervisor`] itself, so every caller written for the one
/// window keeps reaching it.
#[derive(Default)]
pub struct WindowSupervisors(Mutex<HashMap<String, SharedSupervisor>>);

impl WindowSupervisors {
    /// The registry, holding `main`'s supervisor from the start.
    pub fn with_main(main: SharedSupervisor) -> Self {
        Self(Mutex::new(HashMap::from([(MAIN_WINDOW.to_string(), main)])))
    }

    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<String, SharedSupervisor>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Claim `project` for window `window`, as one step under the registry's
    /// lock: the check that no other window holds the app and the record that
    /// this one does cannot be split by a second call. Answers the label of
    /// the window that already holds it otherwise.
    pub fn claim(&self, window: &str, project: &ProjectRef) -> Result<SharedSupervisor, String> {
        let mut map = self.map();
        if let Some(other) = pick_by_project(
            map.iter()
                .filter(|(label, _)| label.as_str() != window)
                .map(|(label, sup)| (label.clone(), sup.clone()))
                .collect(),
            &project.dir,
        ) {
            return Err(other);
        }
        let supervisor = map
            .entry(window.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(Supervisor::default())))
            .clone();
        let mut guard = lock(&supervisor);
        if !guard.closed {
            guard.project = Some(project.clone());
        }
        drop(guard);
        Ok(supervisor)
    }

    /// Run `act` only if no window holds the app in `dir`, under the
    /// registry's lock: no window can claim the app until `act` is done, so
    /// what `act` takes away is never an open app's. Answers the label of the
    /// window that holds it otherwise. `act` must claim nothing and look no
    /// window up here: it would wait on the lock it runs under.
    pub fn unless_held<T>(&self, dir: &Path, act: impl FnOnce() -> T) -> Result<T, String> {
        let map = self.map();
        let windows = map.iter().map(|(l, sup)| (l.clone(), sup.clone()));
        match pick_by_project(windows.collect(), dir) {
            Some(holder) => Err(holder),
            None => Ok(act()),
        }
    }
}

/// The supervisor of window `window`, if it has one.
pub fn supervisor_of<R: Runtime>(app: &AppHandle<R>, window: &str) -> Option<SharedSupervisor> {
    app.try_state::<WindowSupervisors>()?
        .map()
        .get(window)
        .cloned()
}

/// The supervisor of window `window`, made on first use.
fn supervisor_or_new<R: Runtime>(app: &AppHandle<R>, window: &str) -> SharedSupervisor {
    match app.try_state::<WindowSupervisors>() {
        Some(state) => state
            .map()
            .entry(window.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(Supervisor::default())))
            .clone(),
        None => Arc::new(Mutex::new(Supervisor::default())),
    }
}

/// Claim `project` for window `window` (see [`WindowSupervisors::claim`]).
pub fn claim<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    project: &ProjectRef,
) -> Result<SharedSupervisor, String> {
    match app.try_state::<WindowSupervisors>() {
        Some(state) => state.claim(window, project),
        None => Ok(supervisor_or_new(app, window)),
    }
}

/// Every window with a supervisor, `main` first.
pub fn supervised_windows<R: Runtime>(app: &AppHandle<R>) -> Vec<(String, SharedSupervisor)> {
    let Some(state) = app.try_state::<WindowSupervisors>() else {
        return Vec::new();
    };
    let mut out: Vec<(String, SharedSupervisor)> = state
        .map()
        .iter()
        .map(|(label, sup)| (label.clone(), sup.clone()))
        .collect();
    out.sort_by(|a, b| (a.0 != MAIN_WINDOW, &a.0).cmp(&(b.0 != MAIN_WINDOW, &b.0)));
    out
}

/// The window whose latest spawn is `generation`, and its supervisor.
fn by_generation<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
) -> Option<(String, SharedSupervisor)> {
    pick_by_generation(supervised_windows(app), generation)
}

fn pick_by_generation(
    windows: Vec<(String, SharedSupervisor)>,
    generation: u64,
) -> Option<(String, SharedSupervisor)> {
    windows
        .into_iter()
        .find(|(_, sup)| lock(sup).generation == generation)
}

/// The window that holds the app in `dir`, if one does: one app, one window.
pub fn window_of_project<R: Runtime>(app: &AppHandle<R>, dir: &Path) -> Option<String> {
    pick_by_project(supervised_windows(app), dir)
}

fn pick_by_project(windows: Vec<(String, SharedSupervisor)>, dir: &Path) -> Option<String> {
    windows.into_iter().find_map(|(label, sup)| {
        lock(&sup)
            .project
            .as_ref()
            .is_some_and(|project| crate::apps::same_folder(&project.dir, dir))
            .then_some(label)
    })
}

/// Whether window `window` is there and its app is the one in `dir`.
pub fn holds<R: Runtime>(app: &AppHandle<R>, window: &str, dir: &Path) -> bool {
    supervisor_of(app, window).is_some_and(|supervisor| lock(&supervisor).holds(dir))
}

/// Window `window` is gone: no engine starts for it any more, one still being
/// started included. Labels are never used twice, so this is for good.
pub fn close_to_starts<R: Runtime>(app: &AppHandle<R>, window: &str) {
    lock(&supervisor_or_new(app, window)).closed = true;
}

/// Stop the engine of a window that is gone, then let its app be opened in
/// another one.
pub fn stop_closed<R: Runtime>(app: &AppHandle<R>, window: &str) {
    stop_in(app, window);
    if let Some(supervisor) = supervisor_of(app, window) {
        let mut guard = lock(&supervisor);
        *guard = Supervisor {
            generation: guard.generation,
            closed: true,
            ..Supervisor::default()
        };
    }
}

/// Drop the supervisor of a window that was never built (never `main`'s).
pub fn forget_window<R: Runtime>(app: &AppHandle<R>, window: &str) {
    if window == MAIN_WINDOW {
        return;
    }
    if let Some(state) = app.try_state::<WindowSupervisors>() {
        state.map().remove(window);
    }
}

/// The current snapshot of `main`, for the tray and the callers written for
/// one window.
pub fn snapshot<R: Runtime>(app: &AppHandle<R>) -> StatePayload {
    snapshot_in(app, MAIN_WINDOW)
}

/// The current snapshot of window `window`.
pub fn snapshot_in<R: Runtime>(app: &AppHandle<R>, window: &str) -> StatePayload {
    let Some(supervisor) = supervisor_of(app, window) else {
        return StatePayload {
            state: ShellState::Idle,
            project: None,
            engine: None,
        };
    };
    let guard = lock(&supervisor);
    let project = guard.project();
    StatePayload {
        state: guard.state(),
        engine: project.as_ref().and_then(read_engine_status),
        project,
    }
}

fn set_state_in<R: Runtime>(app: &AppHandle<R>, window: &str, state: ShellState) {
    {
        let supervisor = supervisor_or_new(app, window);
        let mut guard = lock(&supervisor);
        if guard.state == state {
            return;
        }
        guard.state = state;
    }
    broadcast_in(app, window);
}

/// Tell the frontend what changed.
///
/// `emit` reaches every webview, the app panes that show the engine's pages
/// included. Such a page cannot receive it: listening requires
/// `core:event:allow-listen`, and `capabilities/default.json` grants a remote
/// origin nothing at all, which matters here because the payload names a local
/// path.
///
/// `main`'s state goes to every webview (the Settings window and the tray read
/// it); an app window's goes only to that window's panel.
fn broadcast_in<R: Runtime>(app: &AppHandle<R>, window: &str) {
    let payload = snapshot_in(app, window);
    if window == MAIN_WINDOW {
        let _ = app.emit(STATE_EVENT, payload);
        crate::tray::refresh(app);
        // A project change carries its own shortcut, or none: the quick
        // actions read `main`'s app, so only its changes move the shortcut.
        // Off this thread: registering posts to the main thread, and a state
        // change can come from it or from a thread it is waiting on.
        let for_shortcut = app.clone();
        std::thread::spawn(move || crate::quick_actions_host::sync_shortcut(&for_shortcut));
    } else {
        let _ = app.emit_to(window, STATE_EVENT, payload);
    }
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/// The environment one supervised engine runs with.
///
/// Built as a plain map, and returned rather than applied, so the whole thing is
/// testable without spawning anything — the env is the part of this file most
/// likely to be silently wrong, and the part a running process hides best.
///
/// `computer_access` is the person's per-app switch for the `computer` family
/// (ADR-115 D1). Off passes `SOVRIUM_COMPUTER_ACCESS=off`; on passes NOTHING,
/// because on is already the engine's default under the desktop marker, and
/// writing `on` would override an operator who set `off` in the environment
/// the shell was launched with. The variable stays the switch's one reader: no
/// frame of the channel carries it.
pub fn engine_env(
    project: &ProjectRef,
    port: Option<u16>,
    computer_access: bool,
) -> Vec<(String, String)> {
    let mut env = vec![
        // `0` means "let the OS choose", and the shell reads back what it chose
        // from the lock file. Probing for a free port and then passing it is the
        // spelling with a race in it: another process can take the port between
        // the probe and the bind.
        ("PORT".into(), port.unwrap_or(0).to_string()),
        // Explicit and absolute even though this IS the engine's default — the
        // default is resolved against `process.cwd()`, and the shell should not
        // depend on cwd inheritance being what it assumes. See `settings.rs`
        // for why the data dir lives inside the project.
        (
            "SOVRIUM_DATA_DIR".into(),
            project.data_dir().to_string_lossy().into_owned(),
        ),
        // --- ADR-036 D3 contract: an engine that does not know a variable
        // ignores it.
        (
            "SOVRIUM_PROJECT_DIR".into(),
            project.dir.to_string_lossy().into_owned(),
        ),
        ("SOVRIUM_CONFIG_FILE".into(), project.config_file.clone()),
        // `sovrium update` must refuse and the update nag must be suppressed:
        // a self-updating shell and a self-updating binary inside it would
        // fight, and the shell owns the update (D8).
        ("SOVRIUM_INSTALL_METHOD".into(), "desktop".into()),
        // The shell decides where its own engine listens: IPv4 loopback, which
        // the health probe and the nav guard both accept. Pinned rather than
        // inherited, so a value from the shell's launch environment never
        // reaches an engine that only starts on loopback.
        ("SOVRIUM_BIND_HOST".into(), "127.0.0.1".into()),
        // Windows has no SIGTERM. The stop path closes stdin there, and this is
        // what makes that a clean exit rather than a broken pipe. It is also
        // the channel's "the desktop app is gone" (ADR-115 D4): stdin EOF ends
        // the engine, and its in-flight `computer` requests with it.
        ("SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE".into(), "1".into()),
    ];
    if !computer_access {
        env.push(("SOVRIUM_COMPUTER_ACCESS".into(), "off".into()));
    }
    env
}

/// The prefix of the engine's test seams (`SOVRIUM_TEST_COMPUTER_HOST` and its
/// kin): an engine bound to loopback honours them, and the desktop always
/// binds loopback.
pub const TEST_SEAM_PREFIX: &str = "SOVRIUM_TEST_";

/// The environment the shell was launched with, as the engine inherits it:
/// every variable but the engine's test seams ([`TEST_SEAM_PREFIX`]). A seam
/// set in the person's shell, or by whatever launched the app, must not turn
/// a desktop engine's computer actions into a recorder.
pub fn inherited_env(
    vars: impl IntoIterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
) -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    vars.into_iter()
        .filter(|(name, _)| !name.to_string_lossy().starts_with(TEST_SEAM_PREFIX))
        .collect()
}

/// The arguments for `sovrium start`.
pub fn start_args(project: &ProjectRef) -> Vec<String> {
    vec![
        "start".into(),
        project.config_file.clone(),
        // `--watch` is the whole product: the user's AI edits the file and the
        // change appears. Without it the desktop app is a launcher.
        "--watch".into(),
    ]
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

/// The one address the health probe asks: IPv4 loopback, where `engine_env`
/// pins every engine the shell starts (`SOVRIUM_BIND_HOST=127.0.0.1`).
///
/// One address and not a list: an engine pinned to `127.0.0.1` never answers
/// on `[::1]`, so whatever answers there on the same port number is some other
/// process, and the window is only ever pointed at the engine it started.
const LOOPBACK_ADDRS: [IpAddr; 1] = [IpAddr::V4(Ipv4Addr::LOCALHOST)];

/// Turn a bound address into the origin a webview should be pointed at.
///
/// An IPv6 literal needs its brackets — `http://::1:5173/` is not a URL. The
/// probe asks `127.0.0.1` only, so in practice this is always the IPv4 form.
pub fn origin_for(addr: IpAddr, port: u16) -> String {
    match addr {
        IpAddr::V4(v4) => format!("http://{v4}:{port}"),
        IpAddr::V6(v6) => format!("http://[{v6}]:{port}"),
    }
}

/// Ask one address whether it is answering HTTP.
///
/// Hand-rolled over a `TcpStream` rather than through an HTTP client: the target
/// is always loopback and always plaintext, so a client would buy TLS, redirects,
/// proxies, a connection pool and a dependency for a single request that must
/// not do any of those things.
///
/// **Any HTTP status line counts as healthy**, not only `200`. The probe's
/// question is "is a Sovrium server listening and answering on this port", and
/// `/api/health` is today registered ahead of the API auth guards — but the
/// shell must not break on the day that changes, and a `401` proves a server is
/// there just as well as a `200` does.
fn probe_addr(addr: IpAddr, port: u16, timeout: Duration) -> bool {
    let socket = SocketAddr::new(addr, port);
    let Ok(mut stream) = TcpStream::connect_timeout(&socket, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let host = match addr {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => format!("[{v6}]"),
    };
    let request = format!(
        "GET /api/health HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\nUser-Agent: sovrium-desktop\r\n\r\n"
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut head = [0u8; 16];
    let read = stream.read(&mut head).unwrap_or(0);
    let _ = stream.shutdown(Shutdown::Both);
    read >= 8 && head.starts_with(b"HTTP/1.")
}

/// Find which loopback address the instance answers on, if any.
pub fn probe_http(port: u16, timeout: Duration) -> Option<IpAddr> {
    LOOPBACK_ADDRS
        .into_iter()
        .find(|addr| probe_addr(*addr, port, timeout))
}

/// Read the lock file and decide whether it describes the process we spawned.
///
/// Two acceptance rules, in order of strength:
///
/// 1. **The pid matches.** This is the real proof, and the common case.
/// 2. **The file was written after we spawned.** A fallback for the day the
///    engine's reported pid stops being the pid the OS gave us — a re-exec, a
///    wrapper, a platform quirk. It is weaker, so it only ever produces a
///    *candidate* port: the health probe still has to answer before the shell
///    calls anything serving.
///
/// A stale lock from a previous run fails both, which is the case that matters:
/// showing a window pointed at a dead port is the failure this function exists
/// to prevent.
fn read_lock_port(lock_path: &Path, our_pid: u32, spawned_at: SystemTime) -> Option<u16> {
    let raw = std::fs::read_to_string(lock_path).ok()?;
    let parsed: LockFile = serde_json::from_str(&raw).ok()?;
    let port = parsed.port?;
    if port == 0 {
        return None;
    }
    if parsed.pid == our_pid {
        return Some(port);
    }
    let modified = std::fs::metadata(lock_path).ok()?.modified().ok()?;
    (modified >= spawned_at).then_some(port)
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

/// Start (or restart) the engine of window `main` for `project`.
pub fn start<R: Runtime>(app: &AppHandle<R>, project: ProjectRef) -> Result<(), String> {
    start_in(app, MAIN_WINDOW, project)
}

/// Start (or restart) the engine of window `window` for `project`.
///
/// Stops what that window was running first: switching a window's app is
/// stop-then-respawn. Each window has its own engine; an app already open in
/// another window is refused, since two engines on one folder would share
/// its database and lock file.
pub fn start_in<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    project: ProjectRef,
) -> Result<(), String> {
    let supervisor = claim(app, window, &project)
        .map_err(|_| "This app is already open in another window.".to_string())?;
    // While an update is being installed the start is remembered, and made if
    // the installation fails. Taken before the stop below: an update that
    // begins meanwhile waits for the engine this start replaces and for the
    // one it brings.
    let Some(pass) = update_hold::enter_to_start(app, window, &project) else {
        return Ok(());
    };
    let stop = lock(&supervisor).begin_start(&project);
    crate::app_pane::engine_stopped(app, window);
    let asked = stop.finish();
    if !spawn_engine(app, window, &supervisor, asked, project.clone(), pass)? {
        return Ok(());
    }
    // The window's builder, beside its engine: kept across engine restarts,
    // replaced when the window switches app (`builders.rs`). Not in the
    // headless self-test, which measures the engine alone.
    if crate::smoke::config().is_none() {
        if let Err(message) = crate::builders::ensure_for_window(app, window, &project) {
            log::warn!("the assistant could not be started: {message}");
        }
    }
    Ok(())
}

/// Start `project`'s engine for window `window`, asked for in generation
/// `asked` of its `supervisor`. Answers whether it started: not while Sovrium
/// quits, nor when the window has moved on since it was asked for. `pass` is
/// held until the engine is recorded or ended, so an update never begins with
/// one it does not know of.
fn spawn_engine<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    supervisor: &SharedSupervisor,
    asked: u64,
    project: ProjectRef,
    _pass: update_hold::Pass,
) -> Result<bool, String> {
    // No engine is started while Sovrium quits: the quit stops the engines it
    // finds, and one started after it looked would outlive the app.
    if quitting() || !lock(supervisor).expects(asked) {
        return Ok(false);
    }
    // The port preference is `main`'s alone, so two windows never ask for one
    // port.
    let settings = settings::load(app);
    let session = computer_host::Session::open(app, &project)?;
    let port = settings.port.filter(|_| window == MAIN_WINDOW);
    let env = engine_env(&project, port, session.access_on());
    let args = start_args(&project);

    // Raw output, not the plugin's line mode: line mode reads a line whole
    // before handing it over, so an engine printing a megabyte with no newline
    // would cost the shell a megabyte. The splitters below cap a line at the
    // channel's limit instead (ADR-115 D4).
    let command = app
        .shell()
        .sidecar("sovrium")
        .map_err(|e| format!("The Sovrium engine could not be located: {e}"))?
        .current_dir(&project.dir)
        .args(&args)
        .env_clear()
        .envs(inherited_env(std::env::vars_os()))
        .envs(crate::computer_zone::engine_zone(&project.dir))
        // The person's passwords and keys for this app, from the keychain:
        // before the shell's own variables, so none of those is replaced.
        .envs(crate::app_secrets::engine_secrets(app, &project.dir))
        .envs(env.into_iter().collect::<std::collections::HashMap<_, _>>())
        .set_raw_out(true);

    let (mut rx, child) = command
        .spawn()
        .map_err(|e| format!("The Sovrium engine could not be started: {e}"))?;
    let pid = child.pid();
    let slot: ChildSlot = Arc::new(Mutex::new(Some(child)));
    let stdin = EngineStdin::start(stdin_writer(&slot));

    let spawned_at = SystemTime::now();
    let exited = Arc::new(AtomicBool::new(false));
    let recorded = {
        let mut guard = lock(supervisor);
        let recorded = guard.record_spawn(
            asked,
            Spawned {
                child: slot.clone(),
                stdin,
                pid,
                exited: exited.clone(),
                channel_key: session.key().clone(),
            },
        );
        // The first bytes on the engine's stdin, before anything else can be
        // written there: `hello`, carrying this spawn's key, then the app's
        // folder grants (ADR-115 D4). An engine that does not speak the protocol
        // reads and discards them — `sovrium start` keeps stdin flowing only to
        // notice its end. Queued like every frame, so a slow engine never holds
        // this thread.
        if let (Some(_), Some(stdin)) = (recorded, &guard.stdin) {
            if stdin.send(session.greeting().into_bytes()) != Sent::Queued {
                log::warn!("the engine's stdin did not take the channel greeting");
            }
        }
        recorded
    };
    let Some(generation) = recorded else {
        // Nothing was written to it, so its handle is free to take.
        if let Some(child) = take_child(&slot) {
            let _ = child.kill();
        }
        return Ok(false);
    };
    // Pump the engine's output: stdout through the channel (frames are acted
    // on, everything else is log text), stderr into the ring buffer, and
    // notice the exit.
    let app_for_pump = app.clone();
    let exited_for_pump = exited.clone();
    let session = std::sync::Arc::new(session);
    computer_host::attach(app, generation, &session);
    tauri::async_runtime::spawn(async move {
        let mut out = computer::LineSplitter::new(computer::MAX_LINE_BYTES);
        let mut err = computer::LineSplitter::new(computer::MAX_LINE_BYTES);
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    for piece in out.push(&bytes) {
                        computer_host::on_stdout(&app_for_pump, generation, &session, piece);
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    for piece in err.push(&bytes) {
                        record_piece(&app_for_pump, generation, "err", piece);
                    }
                }
                CommandEvent::Error(message) => {
                    record(&app_for_pump, generation, "err", message);
                }
                CommandEvent::Terminated(payload) => {
                    // What the engine wrote without a final newline is text
                    // the stream cut off, never a frame.
                    for piece in out.end() {
                        record_piece(&app_for_pump, generation, "out", piece);
                    }
                    for piece in err.end() {
                        record_piece(&app_for_pump, generation, "err", piece);
                    }
                    exited_for_pump.store(true, Ordering::SeqCst);
                    handle_exit(&app_for_pump, generation, payload.code);
                    break;
                }
                _ => {}
            }
        }
    });

    // The quit may have begun while this engine was starting. Either the quit's
    // stop finds the engine recorded above, or this check sees the quit (the
    // flag is set before any stop looks); stopping it twice is harmless. After
    // the pump, so the engine's exit is noticed and the stop need not wait out
    // its grace period.
    if quitting() {
        stop_in(app, window);
        return Ok(false);
    }
    broadcast_in(app, window);

    // Wait for a port, then for an answer. On its own thread because both waits
    // are blocking and neither may hold the supervisor lock.
    let app_for_wait = app.clone();
    let lock_path = project.lock_file();
    std::thread::spawn(move || {
        await_healthy(&app_for_wait, generation, pid, lock_path, spawned_at);
    });

    Ok(true)
}

/// Keep one line of engine output in the ring buffer.
pub(crate) fn record<R: Runtime>(app: &AppHandle<R>, generation: u64, stream: &str, line: String) {
    let line = line.trim_end().to_string();
    if line.is_empty() {
        return;
    }
    let Some((_, supervisor)) = by_generation(app, generation) else {
        return;
    };
    let mut guard = lock(&supervisor);
    if guard.generation != generation {
        return;
    }
    guard.push_log(stream, line);
}

/// Keep one piece of a split stream: a line as it is, an oversize one as a
/// note of its size (its bytes were never held, see `computer::LineSplitter`).
pub(crate) fn record_piece<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    stream: &str,
    piece: computer::Piece,
) {
    match piece {
        computer::Piece::Line(line) => record(app, generation, stream, line),
        computer::Piece::Oversize(bytes) => record(
            app,
            generation,
            stream,
            format!("(a line of {bytes} bytes was too long to keep)"),
        ),
    }
}

/// The writer thread's half of the engine's stdin: write one frame through
/// the process handle, holding its lock for that frame only.
fn stdin_writer(slot: &ChildSlot) -> impl FnMut(&[u8]) -> bool + Send + 'static {
    let slot = Arc::clone(slot);
    move |frame| {
        let mut guard = slot.lock().unwrap_or_else(|e| e.into_inner());
        match guard.as_mut() {
            Some(child) => child.write(frame).is_ok(),
            None => false,
        }
    }
}

/// Queue one channel frame for the engine's stdin, if `generation` is still
/// the running spawn. Answers whether it was queued; the writer thread writes
/// it after the frames before it (`engine_stdin`).
///
/// Never waits on the engine: an engine that stops reading cannot hold the
/// caller, the supervisor lock or the shell. When its queue fills, the
/// channel is treated as dead (nothing more is written to that engine, and
/// its requests fail `computer_unavailable` on its side), and the log says
/// so once.
///
/// The generation check is what keeps a late reply away from a newer engine:
/// that engine has another key and would drop it anyway, but it should not
/// have to.
pub(crate) fn write_to_engine<R: Runtime>(app: &AppHandle<R>, generation: u64, line: &str) -> bool {
    let sent = {
        // The window whose latest spawn is `generation`: each window has its
        // own engine and its own queue.
        let Some((_, supervisor)) = by_generation(app, generation) else {
            return false;
        };
        let guard = lock(&supervisor);
        if guard.generation != generation || guard.exited.load(Ordering::SeqCst) {
            return false;
        }
        match guard.stdin.as_ref() {
            Some(stdin) => stdin.send(line.as_bytes().to_vec()),
            None => return false,
        }
    };
    match sent {
        Sent::Queued => true,
        Sent::Full => {
            log::warn!(
                "the engine stopped reading its stdin; the desktop app writes nothing more to it"
            );
            record(
                app,
                generation,
                "out",
                "(computer channel) the engine stopped reading what the desktop app sends; \
                 nothing more is sent to it until it restarts"
                    .into(),
            );
            false
        }
        Sent::Dead => false,
    }
}

/// Block until the instance answers, or give up and say so.
fn await_healthy<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    pid: u32,
    lock_path: PathBuf,
    spawned_at: SystemTime,
) {
    let Some((window, supervisor)) = by_generation(app, generation) else {
        return;
    };
    let deadline = Instant::now() + BOOT_TIMEOUT;
    let mut port: Option<u16> = None;
    while Instant::now() < deadline {
        {
            let guard = lock(&supervisor);
            if guard.generation != generation {
                return; // superseded — a newer spawn owns the window now
            }
            if guard.exited.load(Ordering::SeqCst) {
                return; // the exit handler owns the outcome
            }
        }
        if port.is_none() {
            port = read_lock_port(&lock_path, pid, spawned_at);
        }
        if let Some(p) = port {
            if let Some(addr) = probe_http(p, Duration::from_secs(3)) {
                become_serving(app, generation, p, addr);
                return;
            }
        }
        std::thread::sleep(Duration::from_millis(150));
    }

    let message = match port {
        Some(p) => format!(
            "Sovrium started on port {p} but never answered. The log below is what it said."
        ),
        None => "Sovrium did not finish starting. The log below is what it said.".into(),
    };
    {
        let mut guard = lock(&supervisor);
        let tail = guard.tail(25);
        if !guard.fail_start(generation, message, tail) {
            return;
        }
    }
    broadcast_in(app, &window);
    show_shell_in(app, &window);
}

fn become_serving<R: Runtime>(app: &AppHandle<R>, generation: u64, port: u16, addr: IpAddr) {
    let origin = origin_for(addr, port);
    let Some((window, supervisor)) = by_generation(app, generation) else {
        return;
    };
    let (project, key) = {
        let mut guard = lock(&supervisor);
        if guard.generation != generation {
            return;
        }
        guard.attempts = 0;
        guard.state = ShellState::Serving {
            port,
            origin: origin.clone(),
        };
        (guard.project.clone(), guard.channel_key.clone())
    };
    broadcast_in(app, &window);
    // The app is shown in the window's pane, signed in (`app_pane.rs`), and
    // only there: no panel webview ever navigates to the engine's origin.
    let in_pane = match (project, key) {
        (Some(project), Some(key)) => crate::app_pane::show_serving(
            app,
            &window,
            crate::app_pane::Serving {
                project_dir: project.dir,
                port,
                key,
                generation,
            },
        ),
        _ => false,
    };
    if !in_pane {
        open_in_browser_if_chosen(app, &origin);
    }
}

/// A crash, or a clean exit we did not ask for.
fn handle_exit<R: Runtime>(app: &AppHandle<R>, generation: u64, code: Option<i32>) {
    let Some((window, supervisor)) = by_generation(app, generation) else {
        return;
    };
    let (project, state) = {
        let mut guard = lock(&supervisor);
        if guard.generation != generation {
            return; // we asked for this, or a newer spawn owns the window
        }
        guard.record_crash(code);
        (guard.project.clone(), guard.state())
    };
    crate::app_pane::engine_stopped(app, &window);

    let Some(project) = project else { return };
    broadcast_in(app, &window);
    show_shell_in(app, &window);
    let ShellState::Restarting { attempt } = state else {
        return;
    };

    // Back off 1 s, 2 s, 4 s. A restart that is instant turns a config the
    // engine refuses into a spin, and gives the user no window in which to read
    // the reason.
    let delay = Duration::from_secs(1u64 << (attempt.saturating_sub(1)).min(4));
    let app_for_retry = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(delay);
        // Sovrium may have begun quitting while this thread slept: the quit
        // found no engine to stop here, so none may be started now.
        if !retry_still_wanted(quitting(), lock(&supervisor).generation, generation) {
            return;
        }
        // An update under way knows this restart is due, and makes it if the
        // installation fails.
        let Ok(pass) = update_hold::enter(&app_for_retry) else {
            return;
        };
        let started = spawn_engine(
            &app_for_retry,
            &window,
            &supervisor,
            generation,
            project,
            pass,
        );
        if let Err(message) = started {
            if lock(&supervisor).fail_start(generation, message, Vec::new()) {
                broadcast_in(&app_for_retry, &window);
            }
        }
    });
}

/// Whether a restart that waited out its back-off should still start an
/// engine: not while Sovrium quits, and not once a newer spawn (or a stop)
/// has moved the window on from the generation that crashed.
fn retry_still_wanted(quitting: bool, current: u64, crashed: u64) -> bool {
    !quitting && current == crashed
}

/// Stop the engine: ask, then wait, then insist.
///
/// Per-OS, because the two platforms have different words for "please stop":
///
/// * **Unix** — `SIGTERM`, which the engine handles: it disposes the cron
///   scheduler, drains in-flight requests, stops the listeners, flushes
///   telemetry and exits 0, having already unlinked its lock file. Then
///   `SIGKILL` if it is still there after [`STOP_GRACE`].
/// * **Windows** — there is no SIGTERM. Dropping the child closes its stdin,
///   which `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1` turns into the same clean exit.
///   Then `taskkill /T /F`, with `/T` because a console process can leave a
///   process tree behind where a signal would not.
///
/// Idempotent, and safe to call when nothing is running.
pub fn stop<R: Runtime>(app: &AppHandle<R>) {
    stop_in(app, MAIN_WINDOW);
}

/// [`stop`], for window `window`'s engine.
pub fn stop_in<R: Runtime>(app: &AppHandle<R>, window: &str) {
    let Some(supervisor) = supervisor_of(app, window) else {
        return;
    };
    let stop = lock(&supervisor).begin_stop();
    crate::app_pane::engine_stopped(app, window);
    stop.finish();
}

/// Set once Sovrium is quitting, and never cleared: the process ends.
static QUITTING: AtomicBool = AtomicBool::new(false);

/// Whether Sovrium is quitting ([`stop_all`] has begun).
///
/// The quit runs on the main thread, inside `RunEvent::Exit`, and waits there
/// for every engine's stop. A stop that asked a webview anything that answers
/// through the main thread (its address, for one) would wait on that same
/// thread for ever, and the process would never exit. So nothing a stop does
/// at quit touches a webview: the windows go with the process.
pub fn quitting() -> bool {
    QUITTING.load(Ordering::SeqCst)
}

/// The windows whose engine runs, or is about to again after a crash, with
/// their app.
pub fn running_engines<R: Runtime>(app: &AppHandle<R>) -> Vec<(String, ProjectRef)> {
    supervised_windows(app)
        .into_iter()
        .filter_map(|(window, supervisor)| {
            let guard = lock(&supervisor);
            let project = guard.project.clone().filter(|_| guard.is_kept_running())?;
            Some((window, project))
        })
        .collect()
}

/// Stop every window's engine for good: Sovrium is quitting.
pub fn stop_all<R: Runtime>(app: &AppHandle<R>) {
    QUITTING.store(true, Ordering::SeqCst);
    stop_every_window(app);
}

/// Stop every window's engine, in parallel. They may be started again.
pub fn stop_every_window<R: Runtime>(app: &AppHandle<R>) {
    let stopping: Vec<_> = supervised_windows(app)
        .into_iter()
        .map(|(window, _)| {
            let app = app.clone();
            std::thread::spawn(move || stop_in(&app, &window))
        })
        .collect();
    for handle in stopping {
        let _ = handle.join();
    }
}

/// The process handle, unless the writer thread is inside a write right now
/// (an engine that stopped reading holds it there): then `None`, never a wait.
fn take_child(slot: &ChildSlot) -> Option<CommandChild> {
    match slot.try_lock() {
        Ok(mut guard) => guard.take(),
        Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner().take(),
        Err(std::sync::TryLockError::WouldBlock) => None,
    }
}

#[cfg(unix)]
fn terminate(slot: ChildSlot, pid: u32, exited: &Arc<AtomicBool>) {
    if exited.load(Ordering::SeqCst) {
        return;
    }
    // SAFETY: `kill` with a signal number and the pid of an engine this shell
    // started and has not seen end.
    unsafe {
        libc::kill(pid as libc::pid_t, libc::SIGTERM);
    }
    if wait_for_exit(exited, STOP_GRACE) {
        return;
    }
    log::warn!("the engine did not stop within the grace period; killing pid {pid}");
    match take_child(&slot) {
        Some(child) => {
            let _ = child.kill();
        }
        // The writer thread is blocked writing into the engine's stdin: the
        // engine is alive and not reading. Kill it by pid, as SIGTERM was
        // sent above and with the same safety; its death ends the write.
        None if !exited.load(Ordering::SeqCst) => {
            // SAFETY: as above.
            unsafe {
                libc::kill(pid as libc::pid_t, libc::SIGKILL);
            }
        }
        None => {}
    }
}

#[cfg(windows)]
fn terminate(slot: ChildSlot, pid: u32, exited: &Arc<AtomicBool>) {
    // Dropping the child drops its stdin pipe, and a closed stdin is what
    // `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1` turns into a clean exit. This is the
    // only way to close it: `CommandChild` exposes `write` but no way to close
    // the writer short of dropping the value. When the writer thread is inside
    // a write the engine does not read, the handle cannot be taken without
    // waiting; the grace period then runs out and `taskkill` ends it.
    drop(take_child(&slot));
    if wait_for_exit(exited, STOP_GRACE) {
        return;
    }
    log::warn!("the engine did not stop within the grace period; killing pid {pid}");
    let _ = std::process::Command::new("taskkill")
        .args(["/T", "/F", "/PID", &pid.to_string()])
        .status();
}

/// Poll the exit flag rather than sleeping the whole grace period: a clean stop
/// takes well under a second, and quitting the app should feel like quitting.
fn wait_for_exit(exited: &Arc<AtomicBool>, grace: Duration) -> bool {
    let deadline = Instant::now() + grace;
    while Instant::now() < deadline {
        if exited.load(Ordering::SeqCst) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    exited.load(Ordering::SeqCst)
}

/// Stop, and mark the state as a deliberate pause rather than a failure.
pub fn pause<R: Runtime>(app: &AppHandle<R>) {
    pause_in(app, MAIN_WINDOW);
}

/// [`pause`], for window `window`'s engine.
pub fn pause_in<R: Runtime>(app: &AppHandle<R>, window: &str) {
    stop_in(app, window);
    // Paused while an update is being installed: it stays so if that fails.
    if let Some(gate) = app.try_state::<update_hold::Gate>() {
        gate.forget(window);
    }
    set_state_in(app, window, ShellState::Paused);
    show_shell_in(app, window);
}

/// Start the active project again after a pause or a failure.
pub fn resume<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    resume_in(app, MAIN_WINDOW)
}

/// [`resume`], for window `window`'s engine: the app that window holds. Only
/// `main` falls back to the project the shell opened last.
pub fn resume_in<R: Runtime>(app: &AppHandle<R>, window: &str) -> Result<(), String> {
    let held = supervisor_of(app, window).and_then(|sup| lock(&sup).project.clone());
    let project = match held {
        Some(project) => Some(project),
        None if window == MAIN_WINDOW => settings::load(app).active_project,
        None => None,
    }
    .ok_or_else(|| "No project is open.".to_string())?;
    start_in(app, window, project)
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------

/// The URL the shell's own chrome lives at, captured once at startup.
///
/// Captured rather than derived, because the answer differs by platform and by
/// build (`tauri://localhost`, `http://tauri.localhost`, `http://localhost:1420`)
/// and re-deriving it is how the shell would fail to find its way home on
/// exactly one OS.
#[derive(Debug, Clone)]
pub struct ShellUrl(pub tauri::Url);

/// Open the running app in the person's browser when that is what they chose
/// ("open in browser"). Otherwise nothing: the app is shown in its window's
/// pane, never in a panel webview.
pub(crate) fn open_in_browser_if_chosen<R: Runtime>(app: &AppHandle<R>, origin: &str) {
    if settings::load(app).open_in_browser {
        use tauri_plugin_opener::OpenerExt;
        let _ = app.opener().open_url(format!("{origin}/"), None::<&str>);
    }
}

/// Bring the main window back from a dialog of the shell's own (a bundle
/// link's consent dialog) that the person declined: its page goes back to the
/// shell's chrome, and the app it holds is shown again in its pane, which the
/// dialog never touched.
pub fn return_to_app<R: Runtime>(app: &AppHandle<R>) {
    show_shell(app);
}

/// Point window `window` back at the shell's own chrome. Only `main`'s page
/// is ever borrowed (by a dialog of the shell's); an app window's panel never
/// leaves the shell's page, so there is nothing to bring back.
fn show_shell_in<R: Runtime>(app: &AppHandle<R>, window: &str) {
    if window == MAIN_WINDOW {
        show_shell(app);
    }
}

/// Point the main window back at the shell's own chrome.
pub fn show_shell<R: Runtime>(app: &AppHandle<R>) {
    // The panel's own webview: its window may hold an app pane beside it.
    let Some(panel) = app.get_webview(MAIN_WINDOW) else {
        return;
    };
    let Some(home) = app.try_state::<ShellUrl>() else {
        return;
    };
    // Only navigate if we are away: re-navigating a page the user is already on
    // would throw away whatever they had typed into the gallery.
    let away = panel
        .url()
        .map(|current| current.origin() != home.0.origin())
        .unwrap_or(true);
    if away {
        let _ = panel.navigate(home.0.clone());
    }
}

// ---------------------------------------------------------------------------
// One-shot engine invocations
// ---------------------------------------------------------------------------

/// Run the engine once and collect its output — `init`, `--version`, `validate`.
///
/// Distinct from the supervised path on purpose: these are short, they are not
/// restarted, and they have no lock file, no port and no health probe.
pub async fn run_engine_once<R: Runtime>(
    app: &AppHandle<R>,
    args: Vec<String>,
    cwd: Option<PathBuf>,
) -> Result<(bool, String, String), String> {
    let _pass = update_hold::enter(app)?;
    let mut command = app
        .shell()
        .sidecar("sovrium")
        .map_err(|e| format!("The Sovrium engine could not be located: {e}"))?
        .args(&args);
    if let Some(dir) = cwd {
        command = command.current_dir(dir);
    }
    collect(command).await
}

/// [`run_engine_once`], with the child's WHOLE environment given rather than
/// inherited: the inherited one is cleared first and `env` is all the child
/// sees. The bundle flow builds it with `bundle_import::import_env` — the
/// shell's environment minus what would redirect the project's storage, plus
/// its own `SOVRIUM_DATA_DIR`. `tauri-plugin-shell` has no `env_remove`, so a
/// variable can only be withheld by clearing and re-adding the rest.
///
/// The output is returned, never logged here: it can quote a stranger's
/// bundle, so each caller decides what of it may be shown or logged.
pub async fn run_engine_once_with_env<R: Runtime>(
    app: &AppHandle<R>,
    args: Vec<String>,
    cwd: Option<PathBuf>,
    env: Vec<(OsString, OsString)>,
) -> Result<(bool, String, String), String> {
    let _pass = update_hold::enter(app)?;
    let mut command = app
        .shell()
        .sidecar("sovrium")
        .map_err(|e| format!("The Sovrium engine could not be located: {e}"))?
        .args(&args)
        .env_clear()
        .envs(env);
    if let Some(dir) = cwd {
        command = command.current_dir(dir);
    }
    collect(command).await
}

/// The most output [`run_engine_briefly`] reads.
const BRIEF_OUTPUT_LIMIT: u64 = 4 * 1024 * 1024;

/// Run the engine once in `cwd`, with `env` as its whole environment, for
/// `limit` at most, and answer what it wrote on stdout: whatever its exit
/// code, and `None` when it could not run, did not end in time or wrote too
/// much. Blocks.
pub fn run_engine_briefly<R: Runtime>(
    app: &AppHandle<R>,
    args: &[String],
    cwd: &Path,
    env: Vec<(OsString, OsString)>,
    limit: Duration,
) -> Option<Vec<u8>> {
    let _pass = update_hold::enter(app).ok()?;
    let mut command: std::process::Command = app
        .shell()
        .sidecar("sovrium")
        .ok()?
        .args(args)
        .current_dir(cwd)
        .into();
    command.env_clear().envs(env);
    output_within(command, limit)
}

/// The stdout of `command`, killed if it is still writing after `limit`.
fn output_within(mut command: std::process::Command, limit: Duration) -> Option<Vec<u8>> {
    use std::process::Stdio;
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let (done, output) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let read = stdout.take(BRIEF_OUTPUT_LIMIT + 1).read_to_end(&mut bytes);
        let _ = done.send(read.is_ok().then_some(bytes));
    });
    let bytes = output.recv_timeout(limit).ok().flatten();
    // It has said all it had to, or it is out of time.
    let _ = child.kill();
    let _ = child.wait();
    bytes.filter(|bytes| bytes.len() as u64 <= BRIEF_OUTPUT_LIMIT)
}

/// Run a prepared one-shot command and collect its exit and trimmed output.
async fn collect(
    command: tauri_plugin_shell::process::Command,
) -> Result<(bool, String, String), String> {
    let output = command
        .output()
        .await
        .map_err(|e| format!("The Sovrium engine could not be run: {e}"))?;
    Ok((
        output.status.success(),
        String::from_utf8_lossy(&output.stdout).trim().to_string(),
        String::from_utf8_lossy(&output.stderr).trim().to_string(),
    ))
}

/// Absolute path of the bundled engine, for the "connect your AI" snippet.
///
/// Mirrors `relative_command_path` in `tauri-plugin-shell`: the bundler copies
/// `sovrium-<triple>` next to the shell's own executable, WITHOUT the triple,
/// and adds `.exe` on Windows. Reproduced rather than imported because the
/// plugin resolves the path privately and hands back only a `Command` — and the
/// snippet needs the path as text, to be pasted into a file the shell does not
/// own. If a Tauri release ever changes where a sidecar lands, this is the line
/// that has to move with it.
pub fn engine_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let mut path = dir.join("sovrium");
    if cfg!(windows) {
        path.set_extension("exe");
    }
    Some(path)
}

/// Remembers the answer to [`has_mcp_verb`] for the life of the process.
///
/// Only a probe that actually RAN is recorded. A probe that could not spawn the
/// engine teaches nothing about the engine, and caching its answer would make a
/// transient failure permanent for the session.
static MCP_VERB: OnceLock<bool> = OnceLock::new();

/// Does the bundled engine understand `sovrium mcp`?
///
/// Asked rather than assumed, and asked of `--help` rather than of `mcp` itself.
/// The sidecar travels in the same installer as this shell, so "assume yes"
/// would be right almost always, but almost always is the wrong bar here. A
/// user whose engine half
/// was replaced by hand, or whose update reached one half only, would be told
/// their AI is connected when it is not, and an assistant that believes it is
/// connected reports success on edits that never happened. That is the single
/// failure mode this design cannot absorb, so the answer is read off the binary
/// that is actually installed.
///
/// `--help` and not `mcp --help`: the help listing is a stable, side-effect-free
/// surface, while invoking the verb on an engine that does not know it is an
/// error path whose shape is not pinned anywhere. Exit status is ignored for the
/// same reason — the evidence is the line, not the code.
pub async fn has_mcp_verb<R: Runtime>(app: &AppHandle<R>) -> bool {
    if let Some(known) = MCP_VERB.get() {
        return *known;
    }
    let Ok((_, stdout, stderr)) = run_engine_once(app, vec!["--help".into()], None).await else {
        return false;
    };
    let listed = format!("{stdout}\n{stderr}")
        .lines()
        .any(|line| line.trim_start().starts_with("sovrium mcp"));
    let _ = MCP_VERB.set(listed);
    listed
}

/// Compare the engine's version with the shell's, and say so if they differ.
///
/// A warning, never a block. The two halves ship as one installer, so a
/// mismatch means something unusual happened — a partially applied update, a
/// hand-swapped sidecar — and the useful response is a line in the log and a
/// note in the settings window, not a refusal to start the app the user came
/// for. Returns `(shell_version, engine_version)`.
pub async fn version_parity<R: Runtime>(app: &AppHandle<R>) -> (String, Option<String>) {
    let shell = env!("CARGO_PKG_VERSION").to_string();
    let engine = run_engine_once(app, vec!["--version".into()], None)
        .await
        .ok()
        .and_then(|(ok, stdout, _)| ok.then_some(stdout))
        .map(|v| parse_version(&v));
    if let Some(engine_version) = &engine {
        if engine_version != &shell {
            log::warn!(
                "version mismatch: the shell is {shell}, the engine is {engine_version}. \
                 They ship together, so this usually means an update was applied to one half only."
            );
        }
    }
    (shell, engine)
}

/// Pull a bare version out of whatever `--version` prints.
///
/// The banner's shape is no contract; taking the last whitespace-separated
/// token of the first line reads `0.25.0`, `sovrium 0.25.0` and `Sovrium
/// v0.25.0` alike.
pub fn parse_version(raw: &str) -> String {
    raw.lines()
        .next()
        .unwrap_or("")
        .split_whitespace()
        .next_back()
        .unwrap_or("")
        .trim_start_matches('v')
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_restart_after_its_back_off_starts_no_engine_while_the_app_quits() {
        assert!(retry_still_wanted(false, 7, 7));
        // The app began quitting while the restart slept.
        assert!(!retry_still_wanted(true, 7, 7));
        // A newer spawn, or a stop, moved the window on.
        assert!(!retry_still_wanted(false, 8, 7));
        assert!(!retry_still_wanted(true, 8, 7));
    }

    fn project() -> ProjectRef {
        ProjectRef::new(PathBuf::from("/tmp/demo"), Some("crm".into()))
    }

    fn env_map(port: Option<u16>) -> std::collections::HashMap<String, String> {
        engine_env(&project(), port, true).into_iter().collect()
    }

    #[test]
    fn an_unset_port_becomes_zero_not_a_guess() {
        // Passing a port the shell probed for is the spelling with a race in
        // it; `0` plus a read-back from the lock file has none.
        assert_eq!(env_map(None)["PORT"], "0");
        assert_eq!(env_map(Some(4321))["PORT"], "4321");
    }

    #[test]
    fn the_whole_desktop_env_contract_is_set() {
        let env = env_map(None);
        // Built the way the shell builds them, so the expectation carries the
        // platform's own separator: `join` writes `\` on Windows.
        let dir = Path::new("/tmp/demo");
        assert_eq!(
            env["SOVRIUM_DATA_DIR"],
            dir.join(".sovrium").to_string_lossy()
        );
        assert_eq!(env["SOVRIUM_PROJECT_DIR"], dir.to_string_lossy());
        assert_eq!(env["SOVRIUM_CONFIG_FILE"], "app.yaml");
        assert_eq!(env["SOVRIUM_INSTALL_METHOD"], "desktop");
        assert_eq!(env["SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE"], "1");
    }

    #[test]
    fn the_env_carries_no_ai_credential_and_no_config() {
        // ADR-036 D2: the shell never stores, proxies, prompts for or transmits
        // an AI credential, and no configuration of the app enters the
        // environment. Asserted as a shape rather than trusted as a habit.
        let env = env_map(None);
        for key in env.keys() {
            let upper = key.to_uppercase();
            assert!(
                !upper.contains("API_KEY")
                    && !upper.contains("TOKEN")
                    && !upper.contains("SECRET")
                    && !upper.contains("ANTHROPIC")
                    && !upper.contains("OPENAI"),
                "{key} must not be in the engine environment"
            );
        }
        assert_eq!(env.len(), 7, "every variable is accounted for above");
    }

    #[test]
    fn the_computer_switch_passes_off_and_never_on() {
        // On is the engine's own default under the desktop marker; writing it
        // would override an operator's `off` from the inherited environment.
        assert!(!env_map(None).contains_key("SOVRIUM_COMPUTER_ACCESS"));
        let off: std::collections::HashMap<String, String> =
            engine_env(&project(), None, false).into_iter().collect();
        assert_eq!(off["SOVRIUM_COMPUTER_ACCESS"], "off");
        assert_eq!(off.len(), 8);
    }

    #[test]
    fn the_engine_is_pinned_to_ipv4_loopback() {
        // Set by the shell, not inherited: `.envs` overrides whatever bind the
        // shell's own environment carried. 127.0.0.1 is the one address the
        // probe asks and the nav guard shows, so the window finds the engine.
        assert_eq!(env_map(None)["SOVRIUM_BIND_HOST"], "127.0.0.1");
        assert_eq!(LOOPBACK_ADDRS, [IpAddr::V4(Ipv4Addr::LOCALHOST)]);
    }

    #[test]
    fn the_engine_never_inherits_a_test_seam() {
        let os = |s: &str| std::ffi::OsString::from(s);
        let kept = inherited_env([
            (os("PATH"), os("/usr/bin")),
            (os("SOVRIUM_TEST_COMPUTER_HOST"), os("/tmp/seam")),
            (os("SOVRIUM_TEST_RESOLVE_HOST"), os("x")),
            (os("SOVRIUM_DATA_DIR"), os("/elsewhere")),
            (os("HOME"), os("/Users/ada")),
        ]);
        let names: Vec<String> = kept
            .iter()
            .map(|(n, _)| n.to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["PATH", "SOVRIUM_DATA_DIR", "HOME"]);
    }

    #[test]
    fn start_args_watch() {
        assert_eq!(
            start_args(&project()),
            vec![
                "start".to_string(),
                "app.yaml".to_string(),
                "--watch".to_string()
            ]
        );
    }

    #[test]
    fn the_log_ring_is_bounded_in_both_directions() {
        let mut s = Supervisor::default();
        for i in 0..(LOG_CAPACITY + 50) {
            s.push_log("out", format!("line {i}"));
        }
        assert_eq!(s.logs().len(), LOG_CAPACITY);
        assert!(s.logs()[0].contains(&format!("line {}", 50)));

        s.push_log("err", "x".repeat(LOG_LINE_MAX * 3));
        let last = s.logs().last().cloned().unwrap();
        assert!(
            last.len() <= LOG_LINE_MAX + 8,
            "a runaway line is truncated"
        );
    }

    #[test]
    fn tail_asks_for_more_than_exists_without_panicking() {
        let mut s = Supervisor::default();
        s.push_log("out", "only one".into());
        assert_eq!(s.tail(25).len(), 1);
        assert!(Supervisor::default().tail(25).is_empty());
    }

    fn write_lock(dir: &Path, body: &str) -> PathBuf {
        let path = dir.join("lock");
        std::fs::write(&path, body).expect("write lock");
        path
    }

    #[test]
    fn a_lock_file_for_our_pid_yields_its_port() {
        let dir = std::env::temp_dir().join(format!("sov-lock-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = write_lock(
            &dir,
            r#"{"pid":4242,"port":5123,"configHash":"abc","configPath":"/x/app.yaml"}"#,
        );
        assert_eq!(
            read_lock_port(&path, 4242, SystemTime::now() + Duration::from_secs(60)),
            Some(5123)
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_stale_lock_from_another_run_is_refused() {
        // The failure this prevents: showing a window pointed at a dead port
        // because a previous run left its lock file behind.
        let dir = std::env::temp_dir().join(format!("sov-stale-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = write_lock(
            &dir,
            r#"{"pid":1,"port":5123,"configHash":"a","configPath":"x"}"#,
        );
        let in_the_future = SystemTime::now() + Duration::from_secs(3600);
        assert_eq!(read_lock_port(&path, 4242, in_the_future), None);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_lock_written_after_we_spawned_is_accepted_even_on_a_pid_mismatch() {
        let dir = std::env::temp_dir().join(format!("sov-mtime-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = write_lock(
            &dir,
            r#"{"pid":1,"port":5123,"configHash":"a","configPath":"x"}"#,
        );
        let long_ago = SystemTime::UNIX_EPOCH;
        assert_eq!(read_lock_port(&path, 4242, long_ago), Some(5123));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_lock_without_a_port_is_not_ready() {
        let dir = std::env::temp_dir().join(format!("sov-noport-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for body in [
            r#"{"pid":4242,"configHash":"a","configPath":"x"}"#,
            r#"{"pid":4242,"port":0,"configHash":"a","configPath":"x"}"#,
            "not json at all",
        ] {
            let path = write_lock(&dir, body);
            assert_eq!(
                read_lock_port(&path, 4242, SystemTime::UNIX_EPOCH),
                None,
                "{body}"
            );
        }
        assert_eq!(
            read_lock_port(&dir.join("absent"), 4242, SystemTime::UNIX_EPOCH),
            None
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn probing_a_port_nothing_listens_on_finds_nothing_and_is_fast() {
        let started = Instant::now();
        // Port 1 is privileged and unbound; the connect fails immediately on
        // both families.
        assert_eq!(probe_http(1, Duration::from_millis(400)), None);
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn an_ipv6_origin_carries_its_brackets() {
        // `http://::1:5173/` is not a URL. The shell probes IPv4 only today,
        // but `origin_for` stays correct for either family.
        assert_eq!(
            origin_for(IpAddr::V6(std::net::Ipv6Addr::LOCALHOST), 5173),
            "http://[::1]:5173"
        );
        assert_eq!(
            origin_for(IpAddr::V4(Ipv4Addr::LOCALHOST), 5173),
            "http://127.0.0.1:5173"
        );
    }

    #[test]
    fn the_probe_and_the_guard_use_only_the_engines_ipv4_address() {
        // The engine is pinned to 127.0.0.1. Something answering HTTP on
        // `[::1]` at the same port number is another process: the probe does
        // not take it for the engine, and the app pane does not show it.
        use std::io::{Read as _, Write as _};
        use std::net::TcpListener;
        let Ok(listener) = TcpListener::bind("[::1]:0") else {
            return; // a machine without IPv6 loopback has nothing to check
        };
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().take(2).flatten() {
                let mut buf = [0u8; 256];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
            }
        });
        assert_eq!(probe_http(port, Duration::from_millis(500)), None);
        let url = tauri::Url::parse(&format!("http://[::1]:{port}/")).expect("parses");
        assert!(!crate::app_pane::pane_may_navigate(&url, Some(port)));
    }

    #[test]
    fn the_probe_finds_a_listener_on_either_family() {
        use std::net::TcpListener;
        // A bare TCP listener answers the connect but not with HTTP, so the
        // probe must refuse it — proving the probe checks for a Sovrium server
        // rather than for an open port.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(2) {
                drop(stream);
            }
        });
        assert_eq!(probe_http(port, Duration::from_millis(500)), None);
    }

    #[test]
    fn version_parsing_survives_every_banner_shape_the_engine_has_had() {
        assert_eq!(parse_version("0.25.0"), "0.25.0");
        assert_eq!(parse_version("sovrium 0.25.0"), "0.25.0");
        assert_eq!(parse_version("Sovrium v0.25.0"), "0.25.0");
        assert_eq!(parse_version("Sovrium v0.25.0\nsomething else"), "0.25.0");
        assert_eq!(parse_version(""), "");
    }

    #[test]
    fn an_engine_status_file_from_a_newer_engine_still_decodes() {
        // The shell and the engine ship on one installer but are built by two
        // toolchains and evolve separately; an unknown field must be ignored
        // rather than failing the read.
        let status: EngineStatus = serde_json::from_str(
            r#"{"state":"serving","port":5123,"configHash":"abc","somethingNew":{"a":1}}"#,
        )
        .expect("decodes");
        assert_eq!(status.state.as_deref(), Some("serving"));
        assert_eq!(status.port, Some(5123));

        let empty: EngineStatus = serde_json::from_str("{}").expect("decodes");
        assert_eq!(empty.state, None);
    }

    #[test]
    fn shell_states_round_trip_as_tagged_json() {
        // The frontend switches on `kind`; a rename here is a silent blank
        // screen there, so pin the wire shape.
        let json = serde_json::to_string(&ShellState::Serving {
            port: 5123,
            origin: "http://127.0.0.1:5123".into(),
        })
        .unwrap();
        assert_eq!(
            json,
            r#"{"kind":"serving","port":5123,"origin":"http://127.0.0.1:5123"}"#
        );
        assert_eq!(
            serde_json::to_string(&ShellState::Restarting { attempt: 2 }).unwrap(),
            r#"{"kind":"restarting","attempt":2}"#
        );
        assert_eq!(
            serde_json::to_string(&ShellState::Idle).unwrap(),
            r#"{"kind":"idle"}"#
        );
    }

    fn supervising(project_dir: &str, generation: u64) -> SharedSupervisor {
        Arc::new(Mutex::new(Supervisor {
            generation,
            project: Some(ProjectRef::new(PathBuf::from(project_dir), None)),
            ..Default::default()
        }))
    }

    #[test]
    fn a_generation_names_one_spawn_across_every_window() {
        let windows = vec![
            ("main".to_string(), supervising("/apps/one", 3)),
            ("app-1".to_string(), supervising("/apps/two", 4)),
        ];
        let (label, _) = pick_by_generation(windows.clone(), 4).unwrap();
        assert_eq!(label, "app-1");
        assert!(pick_by_generation(windows, 5).is_none());
    }

    #[test]
    fn a_stop_leaves_no_restart_waiting_and_no_exit_to_read() {
        let crashed = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
        let window = supervising("/apps/one", crashed);
        assert!(retry_still_wanted(false, lock(&window).generation, crashed));
        lock(&window).begin_stop();
        assert!(!retry_still_wanted(
            false,
            lock(&window).generation,
            crashed
        ));
        let windows = vec![("app-1".to_string(), window)];
        assert!(pick_by_generation(windows, crashed).is_none());
    }

    fn just_spawned() -> Spawned {
        Spawned {
            child: Arc::new(Mutex::new(None)),
            stdin: EngineStdin::start(|_| true),
            pid: 1,
            exited: Arc::new(AtomicBool::new(false)),
            channel_key: computer::ChannelKey::generate().unwrap(),
        }
    }

    #[test]
    fn an_engine_is_recorded_only_while_its_start_is_still_expected() {
        let window = supervising("/apps/one", 1);
        let mut engine = lock(&window);
        let asked = engine.begin_stop().generation;
        engine.begin_stop();
        engine.state = ShellState::Paused;
        assert_eq!(engine.record_spawn(asked, just_spawned()), None);
        assert_eq!(engine.state(), ShellState::Paused);
        assert!(engine.child.is_none() && engine.stdin.is_none() && engine.pid.is_none());

        let asked = engine.begin_stop().generation;
        let recorded = engine.record_spawn(asked, just_spawned()).unwrap();
        assert!(recorded > asked && engine.generation() == recorded);
        assert!(engine.is_kept_running());
        assert_eq!(engine.state(), ShellState::Starting);
        assert_eq!(engine.record_spawn(asked, just_spawned()), None, "once");
    }

    #[test]
    fn of_two_starts_at_once_the_window_holds_the_app_that_runs() {
        let project = |name: &str| ProjectRef::new(Path::new("/apps").join(name), None);
        let window = supervising("/apps/one", 1);
        // "two" was asked for last, but its turn comes first.
        let mut engine = lock(&window);
        engine.project = Some(project("two"));
        let two = engine.begin_start(&project("two")).generation;
        let one = engine.begin_start(&project("one")).generation;
        assert_eq!(engine.record_spawn(two, just_spawned()), None);
        assert!(engine.record_spawn(one, just_spawned()).is_some());
        assert_eq!(engine.project(), Some(project("one")));
        assert!(engine.holds(Path::new("/apps/one")));
        assert!(!engine.holds(Path::new("/apps/two")), "no assistant for it");
        engine.closed = true;
        assert!(!engine.holds(Path::new("/apps/one")));
    }

    #[test]
    fn a_start_that_fails_says_so_only_while_it_is_still_expected() {
        let window = supervising("/apps/one", 1);
        let mut engine = lock(&window);
        let fail = |engine: &mut Supervisor, asked| engine.fail_start(asked, "no".into(), vec![]);
        let asked = engine.begin_stop().generation;
        let now = engine.begin_stop().generation;
        engine.state = ShellState::Paused;
        assert!(!fail(&mut engine, asked));
        assert_eq!(engine.state(), ShellState::Paused);

        engine.record_crash(None);
        assert!(!fail(&mut engine, asked));
        assert_eq!(engine.state(), ShellState::Restarting { attempt: 1 });
        assert!(engine.is_kept_running());

        assert!(fail(&mut engine, now));
        assert!(matches!(engine.state(), ShellState::Failed { .. }));
    }

    #[test]
    fn nothing_starts_for_a_window_that_is_gone() {
        let registry = WindowSupervisors::default();
        let project = ProjectRef::new(PathBuf::from("/apps/one"), None);
        let window = registry.claim("app-1", &project).ok().unwrap();
        *lock(&window) = Supervisor {
            closed: true,
            ..Supervisor::default()
        };
        // A start that comes late finds the same window, and holds no app.
        let late = registry.claim("app-1", &project).ok().unwrap();
        let asked = lock(&late).begin_stop().generation;
        assert_eq!(lock(&late).record_spawn(asked, just_spawned()), None);
        assert!(registry.claim("app-2", &project).is_ok());
    }

    #[test]
    fn an_engine_that_has_just_ended_counts_until_its_crash_is_recorded() {
        let window = supervising("/apps/one", 1);
        let mut engine = lock(&window);
        let asked = engine.begin_stop().generation;
        engine.record_spawn(asked, just_spawned()).unwrap();
        engine.exited.store(true, Ordering::SeqCst);
        assert!(engine.is_kept_running(), "not recorded yet");
        engine.attempts = MAX_RESTART_ATTEMPTS;
        engine.record_crash(Some(1));
        assert!(!engine.is_kept_running(), "it gave up");
    }

    #[test]
    fn a_stop_waits_for_the_engine_another_stop_is_ending() {
        let window = supervising("/apps/one", 1);
        let idle = Instant::now();
        lock(&window).begin_stop().finish();
        assert!(idle.elapsed() < Duration::from_millis(500), "nothing ran");

        let first = {
            let mut engine = lock(&window);
            let asked = engine.begin_stop().generation;
            engine.record_spawn(asked, just_spawned()).unwrap();
            engine.begin_stop()
        };
        let exited = first.exited.clone();
        let ending = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            first.exited.store(true, Ordering::SeqCst);
        });
        let second = lock(&window).begin_stop();
        second.finish();
        assert!(exited.load(Ordering::SeqCst));
        ending.join().unwrap();
    }

    #[test]
    fn a_crash_is_a_restart_to_come_as_soon_as_it_is_recorded() {
        let window = supervising("/apps/one", 1);
        let mut engine = lock(&window);
        assert!(!engine.is_kept_running());
        for attempt in 1..=MAX_RESTART_ATTEMPTS {
            engine.record_crash(Some(1));
            assert_eq!(engine.state(), ShellState::Restarting { attempt });
            assert!(engine.is_kept_running(), "an update brings it back");
        }
        engine.push_log("err", "the reason".into());
        engine.record_crash(Some(1));
        let ShellState::Failed { message, tail } = engine.state() else {
            panic!("it gives up");
        };
        assert!(message.contains("(exit code 1)"));
        assert_eq!(tail, ["[err] the reason"]);
        assert!(!engine.is_kept_running());
    }

    #[test]
    fn an_app_is_held_by_one_window_found_by_its_folder() {
        let windows = vec![
            ("main".to_string(), supervising("/apps/one", 1)),
            ("app-2".to_string(), supervising("/apps/two", 2)),
        ];
        assert_eq!(
            pick_by_project(windows.clone(), Path::new("/apps/two")).as_deref(),
            Some("app-2")
        );
        assert!(pick_by_project(windows, Path::new("/apps/three")).is_none());
    }

    #[test]
    fn generations_are_unique_across_windows() {
        let a = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
        let b = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
        assert!(b > a && a >= 1);
    }

    #[test]
    fn a_new_supervisor_holds_no_channel_key() {
        assert!(Supervisor::default().channel_key.is_none());
    }

    #[test]
    fn two_claims_on_one_folder_leave_one_window_holding_it() {
        let registry = Arc::new(WindowSupervisors::default());
        let dir = std::env::temp_dir();
        let claims: Vec<_> = (1..=8)
            .map(|n| {
                let registry = registry.clone();
                let project = ProjectRef::new(dir.clone(), None);
                std::thread::spawn(move || registry.claim(&format!("app-{n}"), &project).is_ok())
            })
            .collect();
        let won = claims
            .into_iter()
            .map(|t| t.join().unwrap())
            .filter(|ok| *ok)
            .count();
        assert_eq!(won, 1, "exactly one window holds the app");
        let holders = registry
            .map()
            .values()
            .filter(|sup| lock(sup).project.is_some())
            .count();
        assert_eq!(
            holders, 1,
            "and exactly one supervisor would start an engine"
        );
    }

    #[test]
    fn a_window_may_claim_again_the_app_it_holds() {
        let registry = WindowSupervisors::with_main(Arc::new(Mutex::new(Supervisor::default())));
        let project = ProjectRef::new(PathBuf::from("/apps/one"), None);
        assert!(registry.claim("main", &project).is_ok());
        assert!(registry.claim("main", &project).is_ok());
        assert_eq!(
            registry.claim("app-1", &project).err().as_deref(),
            Some("main")
        );
    }

    #[cfg(unix)]
    fn sh(script: &str) -> std::process::Command {
        let mut command = std::process::Command::new("/bin/sh");
        command.args(["-c", script]);
        command
    }

    #[cfg(unix)]
    #[test]
    fn only_an_engine_that_still_runs_is_signalled() {
        // `cat` ends by itself, with 0, once its stdin closes; a signal sent
        // before that leaves it no exit code.
        let code_after_a_stop = |ended: bool| {
            let mut child = std::process::Command::new("cat")
                .stdin(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            let (pid, stdin) = (child.id(), child.stdin.take());
            let exited = Arc::new(AtomicBool::new(ended));
            let seen = exited.clone();
            let waiting = std::thread::spawn(move || {
                let code = child.wait().unwrap().code();
                seen.store(true, Ordering::SeqCst);
                code
            });
            terminate(Arc::new(Mutex::new(None)), pid, &exited);
            drop(stdin);
            waiting.join().unwrap()
        };
        assert_eq!(code_after_a_stop(false), None, "stopped");
        assert_eq!(code_after_a_stop(true), Some(0), "left alone");
    }

    #[cfg(unix)]
    #[test]
    fn a_brief_run_is_read_whatever_its_exit_code() {
        let limit = Duration::from_secs(10);
        let read = |script| output_within(sh(script), limit);
        assert_eq!(read("printf said; exit 2").as_deref(), Some(&b"said"[..]));
        assert_eq!(read("printf hidden >&2").as_deref(), Some(&b""[..]));
        let missing = std::process::Command::new("/nowhere/sovrium");
        assert_eq!(output_within(missing, limit), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_brief_run_that_does_not_end_is_stopped() {
        let started = Instant::now();
        let read = output_within(sh("printf half; exec sleep 60"), Duration::from_millis(200));
        assert_eq!(read, None);
        assert!(started.elapsed() < Duration::from_secs(10));
    }
}
