// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! What an update holds back while it is installed (ADR-036 A6): the changes
//! to an app, and a quit.
//!
//! # The gate
//!
//! An update replaces the engine under every open app. Whatever changes an app
//! or starts an engine takes a [`Pass`] first and holds it while it works. The
//! update waits until no pass is out and no builder has work left, and closes
//! the gate in the same step ([`Gate::try_close`]): nothing can start between
//! the last look and the stop. While it is closed, a change is refused in the
//! person's words, and an engine asked to start is remembered, so it starts if
//! the installation fails.
//!
//! # The quit
//!
//! The process must not end while the new version is being written
//! ([`Writing`]). A quit that can be refused is, from the first engine
//! stopped, and carried out as soon as the installation has ended, installed
//! or not: Sovrium then stays closed. One that cannot (the system's own) waits
//! for the last byte, or stops the first one from being written. Neither for
//! ever: past a limit, the quit wins.

use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime};

use crate::settings::ProjectRef;
use crate::words::{self, Say};

#[derive(Default)]
struct State {
    closed: bool,
    passes: usize,
    /// The engines asked for while the gate was closed: window, then app.
    waiting: Vec<(String, ProjectRef)>,
}

/// The shell's one gate.
#[derive(Default)]
pub struct Gate(Arc<Mutex<State>>);

/// The right to change an app or start an engine, given back when dropped.
#[must_use = "the pass holds the gate open only while it is kept"]
pub struct Pass(Arc<Mutex<State>>);

fn lock(state: &Mutex<State>) -> MutexGuard<'_, State> {
    state.lock().unwrap_or_else(|e| e.into_inner())
}

impl Drop for Pass {
    fn drop(&mut self) {
        let mut state = lock(&self.0);
        state.passes = state.passes.saturating_sub(1);
    }
}

impl Gate {
    /// A pass, or `None` while an update is being installed.
    pub fn enter(&self) -> Option<Pass> {
        let mut state = lock(&self.0);
        if state.closed {
            return None;
        }
        state.passes += 1;
        drop(state);
        Some(Pass(self.0.clone()))
    }

    /// A pass to start `project`'s engine in `window`; with the gate closed,
    /// `None`, and the start is remembered for [`Gate::open`].
    pub fn enter_to_start(&self, window: &str, project: &ProjectRef) -> Option<Pass> {
        let mut state = lock(&self.0);
        if state.closed {
            state.waiting.retain(|(known, _)| known != window);
            state.waiting.push((window.to_string(), project.clone()));
            return None;
        }
        state.passes += 1;
        drop(state);
        Some(Pass(self.0.clone()))
    }

    /// `window`'s app was paused: a start remembered for it is not made.
    pub fn forget(&self, window: &str) {
        lock(&self.0).waiting.retain(|(known, _)| known != window);
    }

    /// Close the gate if nothing is under way: no pass is out and `idle`
    /// answers yes. `idle` runs while no pass can be taken, so what it reads
    /// is still true when the gate closes. It must never wait.
    pub fn try_close(&self, idle: impl FnOnce() -> bool) -> bool {
        let mut state = lock(&self.0);
        if state.closed || state.passes > 0 || !idle() {
            return false;
        }
        state.closed = true;
        true
    }

    /// Open the gate again, and take the starts asked for while it was closed.
    pub fn open(&self) -> Vec<(String, ProjectRef)> {
        let mut state = lock(&self.0);
        state.closed = false;
        std::mem::take(&mut state.waiting)
    }
}

/// Whether Sovrium has been asked to quit while a new version is written.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Quit {
    #[default]
    No,
    /// Refused for now: to be carried out when the installation has ended.
    Held,
    /// Under way: the process is ending.
    Leaving,
}

#[derive(Default)]
struct Progress {
    since: Option<Instant>,
    /// Bytes of the new version are being written, and they need nothing from
    /// the main thread.
    worth_waiting: bool,
    quit: Quit,
}

/// The time during which the process must not end.
#[derive(Default)]
pub struct Writing {
    progress: Mutex<Progress>,
    over: Condvar,
}

impl Writing {
    fn progress(&self) -> MutexGuard<'_, Progress> {
        self.progress.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn begin(&self) {
        self.progress().since = Some(Instant::now());
    }

    /// The first byte is about to be written: whether it may be. Not in a
    /// process that is already ending. `needs_main_thread` says that the
    /// installation has something to ask there: a process that ends holds that
    /// thread, so it does not wait for what could never finish.
    pub fn write(&self, needs_main_thread: bool) -> bool {
        let mut progress = self.progress();
        let may = progress.quit != Quit::Leaving;
        progress.worth_waiting = may && !needs_main_thread;
        may
    }

    pub fn end(&self) {
        let mut progress = self.progress();
        progress.since = None;
        progress.worth_waiting = false;
        drop(progress);
        self.over.notify_all();
    }

    pub fn quit(&self) -> Quit {
        self.progress().quit
    }

    /// Someone asks to quit: whether they must be refused for now. Not once
    /// the installation has lasted `limit`, so one that hangs cannot keep
    /// Sovrium open.
    pub fn holds_a_quit(&self, limit: Duration) -> bool {
        let mut progress = self.progress();
        let holds = progress.since.is_some_and(|since| since.elapsed() < limit);
        if holds {
            progress.quit = Quit::Held;
        }
        holds
    }

    /// The process is ending: wait for the last byte, `limit` at most. Not
    /// for the engines being stopped before the first one: this holds the main
    /// thread, which their stop may need.
    pub fn leave(&self, limit: Duration) {
        let mut progress = self.progress();
        progress.quit = Quit::Leaving;
        let _ = self
            .over
            .wait_timeout_while(progress, limit, |progress| progress.worth_waiting);
    }
}

/// A pass for one change or one run of the engine, or the refusal the panel
/// shows as is.
pub fn enter<R: Runtime>(app: &AppHandle<R>) -> Result<Pass, String> {
    match app.try_state::<Gate>() {
        Some(gate) => gate
            .enter()
            .ok_or_else(|| words::say(app, Say::UpdateInstalling)),
        None => Ok(Pass(Arc::default())),
    }
}

/// [`Gate::enter_to_start`] on the shell's gate.
pub fn enter_to_start<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    project: &ProjectRef,
) -> Option<Pass> {
    match app.try_state::<Gate>() {
        Some(gate) => gate.enter_to_start(window, project),
        None => Some(Pass(Arc::default())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(name: &str) -> ProjectRef {
        ProjectRef::new(std::path::PathBuf::from("/tmp").join(name), None)
    }

    #[test]
    fn a_change_under_way_keeps_the_gate_open() {
        let gate = Gate::default();
        let undo = gate.enter().unwrap();
        let rename = gate.enter().unwrap();
        assert!(!gate.try_close(|| true));
        drop(undo);
        assert!(!gate.try_close(|| true));
        drop(rename);
        assert!(gate.try_close(|| true));
    }

    #[test]
    fn a_builder_at_work_keeps_the_gate_open() {
        let gate = Gate::default();
        assert!(!gate.try_close(|| false));
        assert!(gate.enter().is_some());
    }

    #[test]
    fn nothing_starts_between_the_last_look_and_the_close() {
        let gate = Arc::new(Gate::default());
        let (asking, asked) = std::sync::mpsc::channel();
        let mut late = None;
        let closed = gate.try_close(|| {
            // A request that arrives during the look waits for its verdict.
            let gate = gate.clone();
            late = Some(std::thread::spawn(move || {
                asking.send(()).unwrap();
                gate.enter().is_some()
            }));
            asked.recv().unwrap();
            true
        });
        assert!(closed);
        assert!(
            !late.unwrap().join().unwrap(),
            "the request must be refused"
        );
    }

    #[test]
    fn a_closed_gate_refuses_until_it_opens_again() {
        let gate = Gate::default();
        assert!(gate.try_close(|| true));
        assert!(gate.enter().is_none());
        assert!(!gate.try_close(|| true), "one update at a time");
        gate.open();
        assert!(gate.enter().is_some());
    }

    #[test]
    fn an_engine_asked_for_while_closed_is_remembered_once_per_window() {
        let gate = Gate::default();
        assert!(gate.enter_to_start("main", &project("a")).is_some());
        assert!(gate.try_close(|| true));
        assert!(gate.enter_to_start("main", &project("a")).is_none());
        assert!(gate.enter_to_start("app-2", &project("b")).is_none());
        assert!(gate.enter_to_start("main", &project("c")).is_none());
        let waiting: Vec<_> = gate.open().into_iter().map(|(w, p)| (w, p.name)).collect();
        assert_eq!(
            waiting,
            [("app-2".into(), "b".into()), ("main".into(), "c".into())]
        );
        assert!(gate.open().is_empty());
    }

    const LONG: Duration = Duration::from_secs(60);

    #[test]
    fn a_quit_is_refused_only_while_a_version_is_written() {
        let writing = Writing::default();
        assert!(!writing.holds_a_quit(LONG));
        assert_eq!(writing.quit(), Quit::No);
        writing.begin();
        assert!(writing.holds_a_quit(LONG));
        assert_eq!(writing.quit(), Quit::Held, "and remembered");
        writing.end();
        assert!(!writing.holds_a_quit(LONG));
        assert_eq!(writing.quit(), Quit::Held);
    }

    #[test]
    fn an_installation_that_hangs_cannot_keep_sovrium_open() {
        let writing = Writing::default();
        writing.begin();
        assert!(!writing.holds_a_quit(Duration::ZERO));
        assert!(writing.write(false));
        let started = Instant::now();
        writing.leave(Duration::from_millis(50));
        assert!(started.elapsed() < LONG);
        assert_eq!(writing.quit(), Quit::Leaving);
    }

    #[test]
    fn a_process_that_ends_before_the_first_byte_does_not_wait() {
        let writing = Writing::default();
        writing.begin();
        let started = Instant::now();
        writing.leave(LONG);
        assert!(started.elapsed() < LONG);
        assert!(!writing.write(false), "and nothing is written after it");
    }

    #[test]
    fn a_refused_quit_lets_the_version_be_written() {
        let writing = Writing::default();
        writing.begin();
        assert!(writing.holds_a_quit(LONG));
        assert!(writing.write(false));
        writing.end();
        assert_eq!(writing.quit(), Quit::Held, "still to be carried out");
    }

    #[test]
    fn a_process_that_ends_does_not_wait_for_what_needs_its_main_thread() {
        let writing = Writing::default();
        writing.begin();
        assert!(writing.write(true));
        let started = Instant::now();
        writing.leave(LONG);
        assert!(started.elapsed() < LONG);
    }

    #[test]
    fn a_process_that_ends_waits_for_the_last_byte() {
        let writing = Arc::new(Writing::default());
        writing.begin();
        assert!(writing.write(false));
        let (ending, ended) = std::sync::mpsc::channel();
        let leaving = {
            let writing = writing.clone();
            std::thread::spawn(move || {
                writing.leave(LONG);
                ending.send(()).unwrap();
            })
        };
        let early = ended.recv_timeout(Duration::from_millis(50));
        assert!(early.is_err(), "it must wait");
        writing.end();
        ended.recv_timeout(LONG).unwrap();
        leaving.join().unwrap();
    }
}
