// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Windows that hold an app pane beside their panel, on Tauri's mock runtime:
//! each one is still found, listed, brought forward and protected. The app's
//! folders are a temporary folder of the test, never the person's own.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::utils::config::AppDirectoriesOverride;
use tauri::webview::WebviewBuilder;
use tauri::{App, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindowBuilder};

use crate::app_pane::pane_label;
use crate::app_windows::{self, WelcomeWindow};
use crate::apps;
use crate::apps_menu;
use crate::builder::{builder_env, BuilderHost, Hello};
use crate::builders::{self, Builders};
use crate::computer_host::{app_key, bring_sender_forward};
use crate::settings::ProjectRef;
use crate::sidecar::{self, ShellUrl, Supervisor, WindowSupervisors, MAIN_WINDOW};
use crate::windows;

const HOME: &str = "tauri://localhost/index.html";

/// A shell with no window yet, its own folders under `root`.
struct Shell {
    app: App<MockRuntime>,
    root: PathBuf,
}

impl Drop for Shell {
    fn drop(&mut self) {
        builders::stop_all(self.app.handle());
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

impl Shell {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "sovrium-windows-test-{}-{}",
            std::process::id(),
            apps::new_app_id().unwrap()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let mut context = mock_context(noop_assets());
        context.config_mut().app.app_directories_override =
            Some(AppDirectoriesOverride::Root(root.join("shell")));
        let main = Arc::new(Mutex::new(Supervisor::default()));
        let app = mock_builder()
            .manage(WindowSupervisors::with_main(main))
            .manage(Builders::default())
            .manage(WelcomeWindow::default())
            .manage(ShellUrl(Url::parse(HOME).unwrap()))
            .build(context)
            .unwrap();
        Self { app, root }
    }

    /// Window `label`, its panel at `address`.
    fn window_at(&self, label: &str, address: &str) {
        let address = WebviewUrl::External(Url::parse(address).unwrap());
        WebviewWindowBuilder::new(&self.app, label, address)
            .build()
            .unwrap();
    }

    /// The app pane of window `label`, added as `app_pane::build_pane` does.
    fn pane_in(&self, label: &str) {
        let blank = WebviewUrl::External(Url::parse("about:blank").unwrap());
        self.app
            .get_window(label)
            .unwrap()
            .add_child(
                WebviewBuilder::new(pane_label(label), blank),
                LogicalPosition::new(400.0, 0.0),
                LogicalSize::new(400.0, 600.0),
            )
            .unwrap();
    }

    fn window_with_pane(&self, label: &str) {
        self.window_at(label, HOME);
        self.pane_in(label);
    }

    /// An app in "Your apps" with a conversation: its id and its folder.
    fn listed_app(&self, name: &str) -> (String, ProjectRef) {
        let dir = self.root.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let handle = self.app.handle();
        let id = apps::update(handle, |list| list.upsert(&dir, name)).unwrap();
        std::fs::create_dir_all(self.conversation_of(&id)).unwrap();
        (id, ProjectRef::new(dir, None))
    }

    fn conversation_of(&self, id: &str) -> PathBuf {
        apps::app_data_dir(self.app.handle(), id)
            .unwrap()
            .join("transcript")
    }

    /// A builder that runs until it is stopped, for window `label`.
    fn builder_in(&self, label: &str, app_id: &str) {
        self.spawn_builder(label, app_id, "exec cat >/dev/null");
    }

    /// A builder that never reads its stop, so stopping it takes its whole
    /// grace period.
    fn stubborn_builder_in(&self, label: &str, app_id: &str) {
        self.spawn_builder(label, app_id, "exec sleep 60");
    }

    fn spawn_builder(&self, label: &str, app_id: &str, script: &str) {
        let mut command = std::process::Command::new("/bin/sh");
        command.args(["-c", script]);
        let hello = Hello {
            locale: "en".into(),
            transcript_dir: self.root.join("transcript"),
        };
        let env = builder_env(vec![("PATH".into(), "/usr/bin:/bin".into())]);
        let host =
            BuilderHost::spawn(command, env, app_id.into(), &hello, Box::new(|_, _| {})).unwrap();
        builders::hold(self.app.handle(), label, host);
    }

    fn is_listed(&self, id: &str) -> bool {
        apps::read_from(&apps::path(self.app.handle()).unwrap())
            .by_id(id)
            .is_some()
    }

    /// The app `id` cannot be removed now, and nothing of it went.
    fn assert_kept(&self, id: &str, when: &str) {
        assert_eq!(
            apps_menu::remove_unopened(self.app.handle(), id),
            Err("Close this app's window first.".into()),
            "{when}"
        );
        assert!(self.is_listed(id), "{when}: still in the list");
        assert!(self.conversation_of(id).exists(), "{when}: conversation");
    }
}

#[test]
fn a_window_holding_a_pane_is_brought_forward() {
    let shell = Shell::new();
    shell.window_with_pane("main");
    assert!(windows::bring_forward(shell.app.handle(), "main"));
    assert!(windows::find(shell.app.handle(), "main").is_some());
    assert!(!windows::bring_forward(shell.app.handle(), "app-9"));
}

#[test]
fn the_menu_marks_apps_open_in_windows_that_hold_a_pane() {
    let shell = Shell::new();
    let (first, _) = shell.listed_app("atelier");
    let (second, _) = shell.listed_app("bakery");
    let (third, _) = shell.listed_app("garage");
    for (label, id) in [("main", &first), ("app-1", &second)] {
        shell.window_with_pane(label);
        shell.builder_in(label, id);
    }
    let handle = shell.app.handle();
    let list = apps::read_from(&apps::path(handle).unwrap());
    let open = builders::open_apps(handle);
    let marks = |window: &str| -> Vec<(String, bool, bool)> {
        apps_menu::rows(&list, &open, &Default::default(), window)
            .into_iter()
            .map(|row| (row.id, row.here, row.open_elsewhere))
            .collect()
    };
    assert_eq!(
        marks("main"),
        [
            (first.clone(), true, false),
            (second.clone(), false, true),
            (third.clone(), false, false)
        ]
    );
    assert_eq!(
        marks("app-1"),
        [
            (first, false, true),
            (second, true, false),
            (third, false, false)
        ]
    );
}

#[test]
fn an_app_open_beside_its_pane_is_not_removed() {
    let shell = Shell::new();
    let (id, project) = shell.listed_app("atelier");
    assert!(sidecar::claim(shell.app.handle(), "app-1", &project).is_ok());
    shell.window_with_pane("app-1");
    shell.builder_in("app-1", &id);
    shell.assert_kept(&id, "open with its pane");
}

#[test]
fn an_app_is_not_removed_while_its_window_starts_or_closes() {
    let shell = Shell::new();
    let handle = shell.app.handle();
    let (id, project) = shell.listed_app("atelier");

    // Reserved for a window that is not made yet: no window, no builder.
    assert!(sidecar::claim(handle, "app-1", &project).is_ok());
    shell.assert_kept(&id, "its window is starting");

    // Closing: the builder is stopped first, the engine next, and the window
    // lets its app go last.
    shell.window_with_pane("app-1");
    shell.builder_in("app-1", &id);
    builders::stop_for_window(handle, "app-1");
    shell.assert_kept(&id, "its builder has stopped, its engine has not");

    sidecar::forget_window(handle, "app-1");
    assert_eq!(apps_menu::remove_unopened(handle, &id), Ok(true));
    assert!(!shell.is_listed(&id));
    assert!(!shell.conversation_of(&id).exists());
    assert_eq!(apps_menu::remove_unopened(handle, &id), Ok(false));
}

#[test]
fn an_app_is_not_removed_while_a_window_that_left_it_still_stops_its_builder() {
    let shell = Shell::new();
    let handle = shell.app.handle().clone();
    let (left, before) = shell.listed_app("atelier");
    let (_, after) = shell.listed_app("bakery");
    assert!(sidecar::claim(&handle, MAIN_WINDOW, &before).is_ok());
    shell.window_with_pane(MAIN_WINDOW);
    shell.stubborn_builder_in(MAIN_WINDOW, &left);

    // The window switches app: it holds the next one at once, and the
    // builder of the app it left is still stopping.
    assert!(sidecar::claim(&handle, MAIN_WINDOW, &after).is_ok());
    shell.assert_kept(&left, "its builder still runs");
    let stopping = {
        let handle = handle.clone();
        std::thread::spawn(move || builders::stop_for_window(&handle, MAIN_WINDOW))
    };
    while builders::for_window(&handle, MAIN_WINDOW).is_some() {
        std::thread::yield_now();
    }
    assert!(!stopping.is_finished());
    shell.assert_kept(&left, "its builder is stopping");
    stopping.join().unwrap();
    assert_eq!(apps_menu::remove_unopened(&handle, &left), Ok(true));
}

#[test]
fn a_link_starts_in_the_first_window_even_when_it_holds_a_pane() {
    let shell = Shell::new();
    shell.window_with_pane(MAIN_WINDOW);
    assert_eq!(
        app_windows::link_window(shell.app.handle()).as_deref(),
        Some(MAIN_WINDOW)
    );
}

#[test]
fn an_open_welcome_window_holding_a_pane_is_not_opened_twice() {
    let shell = Shell::new();
    let handle = shell.app.handle();
    let label = app_windows::open_welcome_window(handle.clone()).unwrap();
    shell.pane_in(&label);
    assert_eq!(
        app_windows::open_welcome_window(handle.clone()),
        Ok(label.clone())
    );
}

#[test]
fn the_panel_goes_back_to_the_shells_page_while_the_pane_is_open() {
    let shell = Shell::new();
    shell.window_at(MAIN_WINDOW, "http://127.0.0.1:4321/");
    shell.pane_in(MAIN_WINDOW);
    sidecar::show_shell(shell.app.handle());
    let panel = shell.app.get_webview(MAIN_WINDOW).unwrap();
    assert_eq!(panel.url().unwrap().as_str(), HOME);
}

#[test]
fn a_notification_click_brings_the_senders_window_forward() {
    let shell = Shell::new();
    let handle = shell.app.handle();
    let (_, first) = shell.listed_app("atelier");
    let (_, second) = shell.listed_app("bakery");
    for (label, project) in [(MAIN_WINDOW, &first), ("app-1", &second)] {
        assert!(sidecar::claim(handle, label, project).is_ok());
        shell.window_with_pane(label);
    }
    let click = |project: &ProjectRef| bring_sender_forward(handle, Some(&app_key(&project.dir)));
    assert_eq!(click(&second), "app-1");
    assert_eq!(click(&first), MAIN_WINDOW);
}

#[test]
fn a_notification_click_with_no_window_to_show_brings_the_first_one() {
    let shell = Shell::new();
    let handle = shell.app.handle();
    let (_, project) = shell.listed_app("bakery");
    let key = app_key(&project.dir);
    shell.window_at(MAIN_WINDOW, HOME);
    assert_eq!(bring_sender_forward(handle, None), MAIN_WINDOW);
    assert_eq!(bring_sender_forward(handle, Some(&key)), MAIN_WINDOW);

    // Claimed for a window that is not made yet.
    assert!(sidecar::claim(handle, "app-1", &project).is_ok());
    assert_eq!(bring_sender_forward(handle, Some(&key)), MAIN_WINDOW);
    shell.window_with_pane("app-1");
    assert_eq!(bring_sender_forward(handle, Some(&key)), "app-1");

    // Closed since: Sovrium comes forward and the app is not reopened.
    sidecar::forget_window(handle, "app-1");
    assert_eq!(bring_sender_forward(handle, Some(&key)), MAIN_WINDOW);
    assert_eq!(sidecar::window_of_project(handle, &project.dir), None);
}
