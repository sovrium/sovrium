// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The steps of an installation ([`Steps`]) on the real application: the
//! updater plugin, the engines, the assistants and the windows.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::Update;

use crate::settings::ProjectRef;
use crate::sidecar::ShellState;
use crate::update_check::ask_latest;
use crate::update_hold::{Gate, Quit};
use crate::update_install::{Cancel, Steps};
use crate::update_status::{Change, Step};
use crate::updater::{change, enabled, running_version, Updates};
use crate::{builders, own_runtime, sidecar, tray};

/// Between two looks at whether a change to an app has ended, and at whether
/// the person cancelled a download.
const LOOK: Duration = Duration::from_millis(150);

/// What ran before an update stopped everything.
pub struct Stopped {
    engines: Vec<(String, ProjectRef)>,
    /// The windows whose assistant ran.
    assistants: Vec<String>,
    own_runtime: bool,
}

/// The installation's steps on the real application.
pub struct Live<'a, R: Runtime> {
    pub app: &'a AppHandle<R>,
}

impl<R: Runtime> Live<'_, R> {
    fn quit(&self) -> Quit {
        self.app.state::<Updates>().writing.quit()
    }

    fn start(&self, engines: impl IntoIterator<Item = (String, ProjectRef)>) {
        for (window, project) in engines {
            if self.quit() != Quit::No {
                return;
            }
            // Its window may have been closed meanwhile.
            if self.app.get_window(&window).is_none() {
                continue;
            }
            if let Err(error) = sidecar::start_in(self.app, &window, project) {
                log::warn!("an app could not be started again: {error}");
            }
        }
    }
}

/// The engines to start after a failed installation: those that were `stopped`
/// for it, except in a window whose app the person has `paused` meanwhile, and
/// those asked for during it. The last request made for a window wins. `paused`
/// is asked as each engine's turn comes.
fn to_start_again(
    stopped: Vec<(String, ProjectRef)>,
    asked: Vec<(String, ProjectRef)>,
    paused: impl Fn(&str) -> bool,
) -> impl Iterator<Item = (String, ProjectRef)> {
    let asked_for: Vec<String> = asked.iter().map(|(window, _)| window.clone()).collect();
    stopped
        .into_iter()
        .filter(move |(window, _)| !asked_for.contains(window) && !paused(window))
        .chain(asked)
}

/// More than any package of Sovrium weighs, several times over.
const PACKAGE_LIMIT: u64 = 1 << 30;

fn is_too_big(received: u64, total: u64) -> bool {
    received.max(total) > PACKAGE_LIMIT
}

/// Whether macOS will ask for an administrator's password to replace the app.
/// The updater asks on the main thread.
#[cfg(target_os = "macos")]
fn asks_for_a_password() -> bool {
    std::env::current_exe().is_ok_and(|exe| {
        exe.ancestors()
            .find(|dir| dir.extension().is_some_and(|ext| ext == "app"))
            .is_some_and(|app| !may_replace(app))
    })
}

#[cfg(not(target_os = "macos"))]
fn asks_for_a_password() -> bool {
    false
}

/// Whether the person may write in `app` and in the folder that holds it.
#[cfg(target_os = "macos")]
fn may_replace(app: &std::path::Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    [Some(app), app.parent()].into_iter().flatten().all(|dir| {
        std::ffi::CString::new(dir.as_os_str().as_bytes())
            // SAFETY: a valid NUL-terminated string that outlives the call,
            // which only reads it.
            .is_ok_and(|path| unsafe { libc::access(path.as_ptr(), libc::W_OK) } == 0)
    })
}

/// How much of a download has arrived, in whole hundredths.
fn percent(received: u64, total: u64) -> Option<u8> {
    (total > 0).then(|| (received.saturating_mul(100) / total).min(100) as u8)
}

impl<R: Runtime> Steps for Live<'_, R> {
    type Update = Update;
    type Package = Vec<u8>;
    type Stopped = Stopped;

    fn ask_again(&self) -> Option<Update> {
        if !enabled(self.app) {
            return None;
        }
        match ask_latest(self.app) {
            // The switch again: a download is another request.
            Ok(Some(update)) => Some(update).filter(|_| enabled(self.app)),
            Ok(None) => {
                // Taken back since it was found.
                change(self.app, |kept, _| {
                    kept.take(Change::Clear, &running_version(self.app))
                });
                None
            }
            Err(error) => {
                log::warn!("the update could not be found again: {error}");
                None
            }
        }
    }

    fn download(&self, update: &Update, cancel: &Cancel) -> Option<Vec<u8>> {
        let (received, total) = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicU64::new(0)));
        let (done, ended) = mpsc::channel();
        let task = {
            let (update, received, total) = (update.clone(), received.clone(), total.clone());
            tauri::async_runtime::spawn(async move {
                let package = update
                    .download(
                        |chunk, size| {
                            received.fetch_add(chunk as u64, Ordering::Relaxed);
                            total.store(size.unwrap_or(0), Ordering::Relaxed);
                        },
                        || {},
                    )
                    .await;
                let _ = done.send(package);
            })
        };
        loop {
            let ended = ended.recv_timeout(LOOK);
            let (received, total) = (
                received.load(Ordering::Relaxed),
                total.load(Ordering::Relaxed),
            );
            if is_too_big(received, total) {
                log::warn!("the update could not be downloaded: it is too big");
                task.abort();
                return None;
            }
            match ended {
                Ok(Ok(package)) => return Some(package),
                Ok(Err(error)) => {
                    log::warn!("the update could not be downloaded: {error}");
                    return None;
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => return None,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if cancel.cancelled() {
                task.abort();
                return None;
            }
            self.say(Step::Downloading {
                percent: percent(received, total),
            });
        }
    }

    fn close_the_gate(&self) -> bool {
        self.app
            .state::<Gate>()
            .try_close(|| builders::all_idle(self.app))
    }

    fn open_the_gate(&self) {
        let waiting = self.app.state::<Gate>().open();
        self.start(waiting);
    }

    fn pause(&self) {
        std::thread::sleep(LOOK);
    }

    /// Everything the installer would find running: on Windows it cannot
    /// replace an engine that runs, and nothing the shell started may outlive
    /// it. Not `sidecar::stop_all`, which is for a quit and is never undone.
    fn stop_everything(&self) -> Stopped {
        self.app.state::<Updates>().writing.begin();
        let stopped = Stopped {
            engines: sidecar::running_engines(self.app),
            assistants: builders::running_windows(self.app),
            own_runtime: own_runtime::running(self.app),
        };
        builders::stop_all(self.app);
        sidecar::stop_every_window(self.app);
        own_runtime::stop_for_update(self.app);
        stopped
    }

    fn install(&self, update: &Update, package: Vec<u8>) -> bool {
        let writing = &self.app.state::<Updates>().writing;
        let installed = writing.write(asks_for_a_password())
            && update
                .clone()
                // Windows' installer opens Sovrium again by itself.
                .restart_after_install(self.quit() == Quit::No)
                .install(package)
                .inspect_err(|error| log::warn!("the update could not be installed: {error}"))
                .is_ok();
        writing.end();
        installed
    }

    fn start_again(&self, stopped: Stopped) {
        if self.quit() != Quit::No {
            return;
        }
        tray::set_shown(self.app, true);
        let asked = self.app.state::<Gate>().open();
        if stopped.own_runtime {
            own_runtime::warm_start(self.app);
        }
        // Each engine brings its window's assistant with it.
        self.start(to_start_again(stopped.engines, asked, |window| {
            sidecar::snapshot_in(self.app, window).state == ShellState::Paused
        }));
        for window in stopped.assistants {
            // Left: the assistant of an app that was paused.
            let project = sidecar::snapshot_in(self.app, &window).project;
            let here = self.app.get_window(&window).is_some();
            if let (true, None, Some(project)) =
                (here, builders::for_window(self.app, &window), project)
            {
                if let Err(error) = builders::ensure_for_window(self.app, &window, &project) {
                    log::warn!("an assistant could not be started again: {error}");
                }
            }
        }
    }

    fn restart(&self) {
        if self.quit() != Quit::No {
            // The later request wins: the new version opens next time.
            return;
        }
        log::info!("the update is installed; restarting");
        self.app.restart();
    }

    fn say(&self, step: Step) {
        change(self.app, |_, now| *now = step);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_app_paused_during_a_failed_installation_stays_paused() {
        let of = |window: &str, app: &str| {
            let dir = std::path::PathBuf::from("/apps").join(app);
            (window.to_string(), ProjectRef::new(dir, None))
        };
        let stopped = || vec![of("main", "a"), of("app-1", "b"), of("app-2", "c")];
        let paused = |window: &str| window == "app-1";

        let again: Vec<_> = to_start_again(stopped(), vec![], paused).collect();
        assert_eq!(again, [of("main", "a"), of("app-2", "c")]);

        // Paused then resumed, and another app opened in a window.
        let asked = vec![of("app-1", "b"), of("app-2", "d")];
        let again: Vec<_> = to_start_again(stopped(), asked, paused).collect();
        assert_eq!(again, [of("main", "a"), of("app-1", "b"), of("app-2", "d")]);

        // Resumed then paused: the pause is the last request.
        let gate = Gate::default();
        assert!(gate.try_close(|| true));
        let (window, project) = of("app-1", "b");
        assert!(gate.enter_to_start(&window, &project).is_none());
        gate.forget(&window);
        let again: Vec<_> = to_start_again(stopped(), gate.open(), paused).collect();
        assert_eq!(again, [of("main", "a"), of("app-2", "c")]);
    }

    #[test]
    fn a_download_of_unknown_size_has_no_percentage() {
        assert_eq!(percent(10, 0), None);
        assert_eq!(percent(0, 200), Some(0));
        assert_eq!(percent(199, 200), Some(99));
        assert_eq!(percent(300, 200), Some(100));
    }

    #[test]
    fn a_package_has_a_size_limit_announced_or_not() {
        assert!(!is_too_big(0, 0));
        assert!(!is_too_big(PACKAGE_LIMIT, PACKAGE_LIMIT));
        assert!(is_too_big(0, PACKAGE_LIMIT + 1));
        assert!(is_too_big(PACKAGE_LIMIT + 1, 0));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_folder_the_person_may_not_write_in_takes_a_password() {
        use std::os::unix::fs::PermissionsExt;
        let folder = std::env::temp_dir().join(format!("sov-replace-{}", std::process::id()));
        let app = folder.join("Sovrium.app");
        std::fs::create_dir_all(&app).unwrap();
        let mode = |dir: &std::path::Path, mode| {
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(mode)).unwrap();
        };
        assert!(may_replace(&app));
        mode(&folder, 0o555);
        assert!(!may_replace(&app), "the folder that holds it");
        mode(&folder, 0o755);
        mode(&app, 0o555);
        assert!(!may_replace(&app), "the app itself");
        mode(&app, 0o755);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
