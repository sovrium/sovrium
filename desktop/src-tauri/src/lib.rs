// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The Sovrium desktop shell.
//!
//! The shell does not reimplement Sovrium. It supervises the existing binary as
//! a sidecar process and shows what that binary serves — so every capability
//! the desktop app has is a capability the binary already had, and a user who
//! later moves the project to a server runs the same binary on the same config.
//!
//! # The modules, and what each one owns
//!
//! | Module           | Owns                                                              |
//! | ---------------- | ----------------------------------------------------------------- |
//! | [`sidecar`]      | Spawn, port discovery, health, crash backoff, per-OS stop         |
//! | [`settings`]     | Machine-local settings and the project record                     |
//! | [`tray`]         | The tray item — what the app is while its window is closed        |
//! | [`deeplink`]     | `sovrium://` parsing, refusal, and the confirmation dialog        |
//! | [`bundle_import`] | A `bundle=` link: the engine's inspection, then one consent dialog |
//! | [`nav_guard`]    | Where the window may go, and where everything else goes instead   |
//! | [`windows`]      | The two windows, and why the settings one is separate             |
//! | [`app_windows`]  | App windows, the Welcome window, opening an app from the panel    |
//! | [`local_models`] | Downloading a proposed local model through the person's Ollama    |
//! | [`own_runtime`]  | Sovrium's own signed model runtime, downloaded on first use       |
//! | [`words`]        | A native refusal as one sentence, in French or English            |
//! | [`commands`]     | The whole IPC surface, in one readable list                       |
//! | [`computer`]     | The engine-to-desktop channel's protocol (ADR-115 D4), pure       |
//! | [`computer_host`] | What the shell does on that channel: notify, the per-app switch  |
//! | [`computer_zone`] | The computer's time zone, passed to the engine at each start      |
//! | [`folder_grants`] | The person's folder grants: refusals, the file `open` names       |
//! | [`notifications`] | Showing one: permission, delivery, the click (UserNotifications) |
//! | [`updater`]      | Sovrium's own update: its state, the windows, the tray, the bounds |
//! | [`update_status`] | What a release check comes to, and what is kept of it, pure      |
//! | [`update_check`] | The two requests of a check, shared by whoever asks               |
//! | [`update_install`] | The order an update is installed in, over a seam                |
//! | [`update_hold`]  | What waits while an update installs: a change, a quit             |
//! | [`update_live`]  | The steps of that order, on the real application                  |
//! | [`smoke`]        | The headless self-test CI runs against a built bundle             |
//!
//! # Two refusals hold throughout, and neither is a matter of scope
//!
//! * **No configuration editor.** Not a field, not a form, not a textarea. The
//!   shell reveals a folder and copies an MCP snippet; the user's own AI edits
//!   the file. The shell is right there and already knows the path, which is
//!   exactly why the refusal has to be written down rather than assumed.
//! * **No AI credential outside the keychain.** A key the person brings is
//!   kept in the operating system's keychain ([`keys`]) and handed to the
//!   assistant alone, on its own channel: never in a file, an argument, an
//!   environment variable or a log.

pub mod app_pane;
pub mod app_secrets;
pub mod app_windows;
pub mod apps;
pub mod apps_menu;
pub mod builder;
pub mod builder_channel;
pub mod builders;
pub mod bundle_import;
pub mod claude_desktop;
pub mod clipboard;
pub mod commands;
pub mod computer;
pub mod computer_host;
pub mod computer_zone;
pub mod deeplink;
pub mod desktop_session;
pub mod engine_stdin;
pub mod folder_grants;
pub mod keys;
pub mod local_models;
pub mod machine;
pub mod nav_guard;
pub mod notifications;
pub mod own_runtime;
pub mod own_runtime_catalogue;
pub mod own_runtime_fetch;
pub mod own_runtime_install;
pub mod own_runtime_process;
#[cfg(all(test, unix))]
mod own_runtime_tests;
#[cfg(test)]
mod permissions_tests;
pub mod quarantine;
pub mod quick_actions;
pub mod quick_actions_host;
#[cfg(feature = "scripted-ui")]
pub mod scripted_ui;
pub mod settings;
pub mod sidecar;
pub mod smoke;
pub mod start_doors;
pub mod tray;
pub mod update_check;
pub mod update_hold;
pub mod update_install;
pub mod update_live;
pub mod update_status;
pub mod updater;
pub mod windows;
#[cfg(all(test, not(windows)))]
mod windows_tests;
pub mod wire;
pub mod words;

use std::sync::{Arc, Mutex};

use tauri::{Manager, RunEvent, WindowEvent};

/// Build and run the shell.
///
/// Kept in the library rather than in `main.rs` so that the Windows binary can
/// stay a three-line shim — a bin and a lib of the same name collide there, and
/// the shim is what lets the lib keep the crate's own name.
pub fn run() {
    #[allow(unused_mut)]
    // `main`'s supervisor: managed on its own for the callers written for one
    // window, and the first entry of the per-window registry.
    let main_supervisor: sidecar::SharedSupervisor =
        Arc::new(Mutex::new(sidecar::Supervisor::default()));
    let mut builder = tauri::Builder::default();

    // FIRST, and this ordering is the one thing in this file that is not
    // cosmetic. `single-instance` is the plugin that decides whether this
    // process lives at all: a second launch must hand its arguments to the
    // running instance and exit. Registering it after a plugin that allocates a
    // resource means the doomed second process allocates it first — most
    // visibly a `store` file handle and a log file, both of which the surviving
    // instance already holds.
    //
    // It sits in a `cfg` BLOCK rather than as an attribute on a chained call,
    // because a `#[cfg]` attribute cannot be applied to a method call in a
    // builder chain — that is a parse error, not a no-op. Splitting the chain
    // here is what keeps a future mobile target compiling against a plugin that
    // has no mobile implementation.
    //
    // The callback is where a second launch's argv arrives — and on Windows and
    // Linux, a deep link IS an argv entry of that second launch. Argv and deep
    // links are therefore one attack surface, which is why both go through the
    // same parser and the same confirmation dialog.
    //
    // The plugin's `deep-link` feature has already handed a lone-argument argv
    // to the deep-link plugin by the time this runs, and that plugin emits the
    // event `setup` listens on. So the callback only picks up the link the
    // plugin skipped — one that arrived beside other arguments — or the same
    // link would be confirmed twice.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            windows::show_main(app);
            if let Some(link) = deeplink::forwarded_link_the_plugin_skipped(argv) {
                deeplink::handle(app, link);
            }
        }));
        // The person's one global shortcut for a manual automation of the open
        // app (quick_actions_host.rs). Rust only: no JS package and no
        // capability, so no page can register or listen to a shortcut. It
        // registers nothing by itself; `sync_shortcut` does, per app.
        builder = builder.plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(quick_actions_host::on_shortcut)
                .build(),
        );
    }

    builder
        // Deep links, second: the plugin's own registration has to happen after
        // single-instance so that `sovrium://` opens the running window instead
        // of a second one. Every URL it delivers is untrusted input — the
        // handler allowlists the scheme's one verb, accepts https targets only,
        // and always confirms with a dialog. A deep link never runs anything on
        // its own.
        .plugin(tauri_plugin_deep_link::init())
        // Where this window may navigate. Registered as a plugin because
        // `tauri::Builder` has no app-wide `on_navigation` — see nav_guard.rs.
        .plugin(nav_guard::init())
        // Spawns the sidecar (`externalBin` in tauri.conf.json). No shell
        // permission is granted to the webview — the scope in
        // capabilities/default.json is empty, and the sidecar is launched from
        // Rust.
        .plugin(tauri_plugin_shell::init())
        // Machine-local settings only: which project is open, the port, whether
        // updates are checked. Never configuration of the app the sidecar
        // serves — that lives in the config file and nowhere else.
        .plugin(tauri_plugin_store::Builder::default().build())
        // External links leave for the user's default browser rather than
        // navigating this window, which may only ever be at the loopback
        // origin.
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // `Info`, not the default. The default is `Trace` in a debug build,
        // where `tao` and `wry` narrate every `viewDidMoveToWindow` — which
        // buries the shell's own lines in a dev run and, in a release build,
        // fills a user's log file with window-manager callbacks nobody reading
        // it is looking for.
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .build(),
        )
        // The updater is the shell's, never the engine's: it is the one thing
        // that installs a new version of either. Three bounds hold its request:
        // it belongs to the shell only (a server has its own check and its own
        // switch), it must be disableable in settings, and it carries no
        // identity, no telemetry and no configuration content.
        //
        // It requires a `plugins.updater` block in tauri.conf.json — `pubkey`
        // has no serde default, so WITHOUT one this plugin panics the process
        // at launch with "invalid type: null, expected struct Config". That is
        // invisible to `cargo check` and to `desktop:check`; only running the
        // app finds it.
        //
        // `pubkey` holds the public half of the project's Ed25519 key. It is
        // read only when a downloaded update is verified, so a wrong one never
        // shows at launch: every update would FAIL verification, none would
        // skip it. A test in updater_tests.rs pins it. `updater.rs` calls
        // `check()` once a day and when the person asks, while the setting
        // allows it.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage::<sidecar::SharedSupervisor>(main_supervisor.clone())
        .manage(sidecar::WindowSupervisors::with_main(main_supervisor))
        .manage(updater::Updates::default())
        .manage(update_hold::Gate::default())
        .manage(commands::PendingClientWrite::default())
        .manage(bundle_import::PendingBundle::default())
        .manage(computer_host::SharedNotifyLimits::default())
        .manage(computer_host::SharedSession::default())
        .manage(computer_host::SharedFolderNames::default())
        .manage(quick_actions_host::RegisteredShortcut::default())
        .manage(quick_actions_host::InFlight::default())
        .manage(builders::Builders::default())
        .manage(builders::AppFaces::default())
        .manage(app_pane::Panes::default())
        .manage(app_windows::WelcomeWindow::default())
        .manage(local_models::Pulls::default())
        .manage(own_runtime::OwnRuntime::default())
        .manage(start_doors::StartRuns::default())
        .manage(start_doors::PickedFiles::default())
        .manage(start_doors::PendingLink::default())
        .invoke_handler(tauri::generate_handler![
            commands::shell_snapshot,
            commands::shell_logs,
            commands::shell_versions,
            commands::settings_read,
            commands::settings_write,
            commands::create_project,
            commands::inspect_from_url,
            commands::bundle_pending,
            commands::bundle_import,
            commands::bundle_discard,
            commands::open_project,
            commands::forget_project,
            commands::restart_engine,
            commands::pause_engine,
            commands::reveal_project,
            commands::reveal_settings_folder,
            commands::open_app_in_browser,
            commands::open_settings_window,
            commands::mcp_snippet,
            commands::set_ai_writes,
            commands::claude_desktop_preview,
            commands::claude_desktop_apply,
            commands::reset_to_template,
            commands::validate_config,
            commands::computer_access_read,
            commands::set_computer_access,
            commands::computer_folders_read,
            commands::computer_folder_grant,
            commands::computer_folder_revoke,
            commands::quick_actions_read,
            commands::set_quick_actions_tray,
            commands::set_quick_actions_shortcut,
            builders::builder_ready,
            builders::builder_send,
            builders::builder_stop,
            builders::builder_finish,
            builders::builder_consent,
            builders::builder_decline,
            builders::builder_restore,
            builders::builder_read,
            builders::builder_rename,
            builders::ai_choice_read,
            builders::ai_choice_write,
            builders::ai_key_forget,
            builders::ui_locale_write,
            app_pane::app_pane_show,
            app_pane::app_pane_layout,
            app_pane::app_pane_sign_in_retry,
            machine::machine_facts,
            machine::local_model_check,
            machine::open_external,
            apps_menu::apps_list,
            apps_menu::reveal_app_folder,
            apps_menu::apps_remove,
            app_windows::open_welcome_window,
            app_windows::apps_open_existing,
            app_windows::apps_open,
            app_windows::app_create,
            local_models::local_model_pull,
            local_models::local_model_cancel,
            own_runtime::own_runtime_status,
            own_runtime::own_model_install,
            own_runtime::own_model_cancel,
            start_doors::start_tools_list,
            start_doors::start_ready_list,
            start_doors::start_catalogue_list,
            start_doors::start_tool_file,
            start_doors::start_cancel,
            start_doors::start_link_pending,
            app_secrets::app_secrets_list,
            app_secrets::app_secret_write,
            app_secrets::app_secret_remove,
            updater::update_read,
            updater::update_check,
            updater::update_install,
            updater::update_later,
            updater::update_cancel,
        ])
        .setup(setup)
        .on_window_event(|window, event| {
            // Closing the main window hides it instead of stopping the app. A
            // Sovrium project is a running server, and the user may be editing
            // its config in another application and watching the change appear
            // — which is the whole loop this product exists for. The tray is
            // what the app becomes, and Quit is how it ends.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    // The person closed an app window: its app is not
                    // reopened tomorrow. A quit sends no `CloseRequested`, so
                    // what is open at quit comes back.
                    app_windows::window_closing(window.app_handle(), window.label());
                }
            }
            // A panel-and-pane window keeps its two webviews side by side.
            if let WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } = event {
                app_pane::layout(window.app_handle(), window.label());
            }
            // A window that is gone stops its builder: a stop, so what is done
            // is kept and listed the next time the app opens.
            // An app window that is gone also stops its engine and forgets
            // its pane; `main` lives as long as the process.
            if let WindowEvent::Destroyed = event {
                let app = window.app_handle().clone();
                let label = window.label().to_string();
                std::thread::spawn(move || {
                    let is_app_window = app_windows::is_app_window(&label);
                    if is_app_window {
                        sidecar::close_to_starts(&app, &label);
                    }
                    builders::stop_for_window(&app, &label);
                    if is_app_window {
                        sidecar::stop_closed(&app, &label);
                    }
                    app_pane::window_closed(&app, &label);
                });
            }
        })
        .build(tauri::generate_context!())
        .expect("the Sovrium shell failed to start")
        .run(|app, event| {
            // A quit while a new version of Sovrium is being written waits for
            // the end of it. ⌘Q and a logout never ask: they come straight to
            // `Exit` below, where they wait too.
            if let RunEvent::ExitRequested { code, api, .. } = &event {
                if updater::holds_a_quit(app, *code) {
                    api.prevent_exit();
                }
            }
            // The one place the engine is guaranteed to be stopped. Quit from
            // the tray, ⌘Q, a system logout and a crash-free `exit(0)` all
            // arrive here, so there is one stop path rather than one per
            // entry point — and an orphaned `sovrium start` holding a port is
            // exactly what a second launch would then fail against.
            //
            // `single-instance` keeps its lock until Tauri's cleanup, which runs
            // after this handler returns. So a launch that arrives during the
            // stop is forwarded to this exiting process and starts nothing; it
            // cannot start beside an engine that still holds the port.
            if matches!(event, RunEvent::Exit) {
                updater::before_leaving(app);
                builders::stop_all(app);
                sidecar::stop_all(app);
                // After the builders: nothing is left to ask it for a model,
                // and once closed it is never started again.
                own_runtime::stop_all(app);
            }
        });
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();

    // Capture where the shell's own chrome lives, once. The answer differs by
    // platform and by build (`tauri://localhost`, `http://tauri.localhost`,
    // `http://localhost:1420`), and re-deriving it later is how the shell would
    // fail to find its way home on exactly one OS.
    // holds-no-pane: no app is open yet, so no pane was made.
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(url) = window.url() {
            app.manage(sidecar::ShellUrl(url));
        }
    }

    // The headless self-test, and it returns EARLY rather than folding itself
    // into the ordinary boot. Everything below this point exists to make the
    // shell usable by a person — a tray, a deep-link listener, a remembered
    // project — and a CI run has none of those things to be usable by. Running
    // them anyway would put a tray icon and an argv parser between the test and
    // the one thing it is measuring, which is whether the BUNDLED engine runs.
    //
    // The window is hidden for the same reason: the self-test asserts nothing
    // about rendering, and a headless runner is exactly where a webview is
    // least dependable.
    if let Some(config) = smoke::config() {
        log::info!(
            "SOVRIUM_DESKTOP_SMOKE is set; running the self-test in {:?}",
            config.dir
        );
        // holds-no-pane: the self-test opens no app pane.
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
        smoke::spawn(&handle, config);
        return Ok(());
    }

    // Before anything reads or saves the settings.
    settings::settle(&handle);

    // The `@desktop-bundle` test tier's driver: compiled only with the
    // `scripted-ui` feature, which no shipped build enables (scripted_ui.rs).
    #[cfg(feature = "scripted-ui")]
    if let Some(config) = scripted_ui::config() {
        scripted_ui::start(&handle, config);
    }

    tray::init(&handle)?;
    computer_host::listen_for_clicks(&handle);

    {
        use tauri_plugin_deep_link::DeepLinkExt;

        // The OS learns the scheme from the installer: `CFBundleURLTypes` in
        // the macOS Info.plist, a protocol key written by the Windows
        // installer, `x-scheme-handler/sovrium` in the Linux `.desktop` file —
        // all generated from `plugins.deep-link.desktop` in tauri.conf.json.
        // Registering again at runtime covers the installs that skip that step,
        // an AppImage most of all. macOS has no runtime registration (the
        // plugin returns `UnsupportedPlatform`), so it is not asked.
        #[cfg(any(windows, target_os = "linux"))]
        {
            if let Err(error) = app.deep_link().register_all() {
                log::warn!("the sovrium:// scheme could not be registered at runtime: {error}");
            }
        }

        // Links that arrive while the app runs: an Apple event on macOS, a
        // second launch forwarded by `single-instance` on Windows and Linux.
        let for_links = handle.clone();
        app.deep_link().on_open_url(move |event| {
            for url in event.urls() {
                deeplink::handle(&for_links, url.to_string());
            }
        });

        // The link that LAUNCHED this process, if one did. The plugin recorded
        // it before this listener existed, so its event is already gone and
        // `get_current()` is the only copy; argv covers the shape the plugin
        // skips. One reader per channel, so no link is confirmed twice.
        let current = app
            .deep_link()
            .get_current()
            .ok()
            .flatten()
            .map(|urls| urls.iter().map(|u| u.to_string()).collect());
        if let Some(link) = deeplink::cold_start_link(current, std::env::args()) {
            deeplink::handle(&handle, link);
        }
    }

    // A scripted run is handed its launching link through its session folder,
    // never through the operating system, whose handler may be another copy
    // of the app.
    #[cfg(feature = "scripted-ui")]
    if let Some(link) = scripted_ui::scripted_open_link() {
        deeplink::handle(&handle, link);
    }

    // Reopen whatever was open last. A desktop app that forgets which project
    // it was running is a launcher, and the user would have to re-pick a folder
    // every morning.
    let last = settings::load(&handle).active_project;
    if let Some(project) = last.clone() {
        if project.config_path().exists() {
            let for_boot = handle.clone();
            std::thread::spawn(move || {
                if let Err(message) = sidecar::start(&for_boot, project) {
                    log::warn!("the last project could not be reopened: {message}");
                }
            });
        } else {
            log::info!("the last project's config file is gone; starting on the gallery");
        }
    }
    // And every app that was open in a window of its own, each in its own
    // window again: a person who works on two apps side by side finds both.
    app_windows::reopen_at_launch(&handle, last.as_ref().map(|p| p.dir.as_path()));
    // A model download running at quit resumes by itself, and every window
    // draws its steps (DEC-1955 point 5).
    local_models::resume_at_launch(&handle);
    // A runtime that ends on its own is withdrawn and said (ADR-166 D5);
    // set before anything can start one.
    own_runtime::watch_exits(&handle);
    // The own runtime, when it is the kept choice, starts in the background
    // so it listens by the first message (ADR-166 D5).
    own_runtime::warm_start(&handle);

    // Version parity, per ADR-036's "two runtimes to keep in step". A warning
    // in the log and a line in the settings window — never a block, because the
    // two halves ship as one installer and a mismatch means something unusual
    // happened, not that the app should refuse to open.
    let for_versions = handle.clone();
    tauri::async_runtime::spawn(async move {
        let _ = sidecar::version_parity(&for_versions).await;
    });

    // Off the boot path by construction: `check_daily` spawns its own thread
    // and returns, it reads `settings.check_updates` before contacting anything,
    // and it asks nothing when the last check is less than a day old. All it can
    // come to is a message in the windows and a tray label. A network that is
    // down, an endpoint that 404s and a manifest that does not parse all leave
    // the app opening exactly as it would have (ADR-036 D8, A6).
    updater::check_daily(&handle);

    Ok(())
}
