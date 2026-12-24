// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The two windows, and why there are two.
//!
//! `main` is the app. It shows the shell's own chrome — the gallery, the splash,
//! the error panel — until the engine answers, and is then navigated to
//! `http://127.0.0.1:<port>`, where the page is the user's own app.
//!
//! `settings` is a second, always-local window, and it exists because of that
//! navigation. Once `main` is showing the engine's page, the shell has no
//! surface left: the loopback origin holds **zero** IPC permissions by design
//! (`capabilities/default.json` has no `remote` key), so nothing on that page
//! can reach a command, and it would be wrong if it could. Settings, "connect
//! your AI", the log view and the reset controls therefore live in a window that
//! never leaves the shell's own origin.
//!
//! That split is the security boundary made visible: **the window that can call
//! into Rust is the window the shell wrote**, and the window that shows someone
//! else's page cannot.

use std::path::Path;

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, Window};

/// The label of the settings window. Listed in `capabilities/default.json`
/// alongside `main`; a window absent from that list has no permissions at all.
pub const SETTINGS_LABEL: &str = "settings";

/// The window `label`, whether or not it holds an app pane.
///
/// Every lookup of a window goes through here (or `Manager::get_window`, which
/// this is). Tauri's `get_webview_window` and `webview_windows` leave out any
/// window holding a webview with another label than its own, which is every
/// window with an app pane beside its panel (`app_pane.rs`): to them, a window
/// disappears once its app is shown. A panel's own page is `get_webview`. A
/// test below refuses the two filtered calls, but for a call with
/// `// holds-no-pane: <reason>` on the line above it.
pub fn find<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<Window<R>> {
    app.get_window(label)
}

/// Bring window `label` forward: shown, out of the Dock or the taskbar, and
/// focused. Answers whether there is such a window.
pub fn bring_forward<R: Runtime>(app: &AppHandle<R>, label: &str) -> bool {
    let Some(window) = find(app, label) else {
        return false;
    };
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    true
}

/// Bring the main window forward, creating nothing — it is declared in
/// `tauri.conf.json` and exists for the process's lifetime.
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    bring_forward(app, crate::sidecar::MAIN_WINDOW);
}

/// Open the settings window, or focus it if it is already open.
pub fn show_settings<R: Runtime>(app: &AppHandle<R>) {
    // holds-no-pane: only `main` and app windows are given an app pane.
    if let Some(window) = app.get_webview_window(SETTINGS_LABEL) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(
        app,
        SETTINGS_LABEL,
        // The hash is the shell frontend's whole router. One document, one
        // bundle, two entry points.
        WebviewUrl::App("index.html#/settings".into()),
    )
    .title("Sovrium Settings")
    .inner_size(880.0, 660.0)
    .min_inner_size(600.0, 460.0)
    .resizable(true)
    .build();
    if let Err(error) = built {
        log::warn!("the settings window could not be opened: {error}");
    }
}

/// Show a folder (or a file's folder) in the OS file manager.
///
/// This is the whole of "Connect your AI" on the shell's side: reveal the
/// folder, and let the user point their own AI client at it. ADR-036 D2 — the
/// shell never stores, proxies, prompts for or transmits an AI credential, and
/// the connection is between the user's client and the user's own machine.
pub fn reveal<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    use tauri_plugin_opener::OpenerExt;
    if let Err(error) = app.opener().reveal_item_in_dir(path) {
        log::warn!("the folder could not be revealed: {error}");
    }
}

#[cfg(test)]
mod tests {
    /// The mark of a call that is right, on the line above it, with its reason.
    const HOLDS_NO_PANE: &str = "// holds-no-pane: ";

    /// The lines of `source` that look a window up in a way that misses one
    /// holding an app pane, and carry no mark.
    fn filtered_lookups(source: &str) -> Vec<usize> {
        let lines: Vec<&str> = source.lines().map(str::trim).collect();
        let marked = |at: usize| {
            at > 0
                && lines[at - 1]
                    .strip_prefix(HOLDS_NO_PANE)
                    .is_some_and(|reason| !reason.is_empty())
        };
        (0..lines.len())
            .filter(|&at| {
                !lines[at].starts_with("//")
                    && [
                        concat!("get_webview", "_window"),
                        concat!("webview", "_windows"),
                    ]
                    .iter()
                    .any(|call| lines[at].contains(call))
                    && !marked(at)
            })
            .map(|at| at + 1)
            .collect()
    }

    #[test]
    fn the_check_finds_a_filtered_lookup_and_honours_its_mark() {
        let call = concat!("app.get_webview", "_window(label)");
        let all = concat!("app.webview", "_windows()");
        assert_eq!(filtered_lookups(&format!("a\n  {call};\n{all}")), [2, 3]);
        assert_eq!(filtered_lookups(&format!("// {call}")), [0usize; 0]);
        let marked = format!("{HOLDS_NO_PANE}a reason\n{call}");
        assert_eq!(filtered_lookups(&marked), [0usize; 0]);
        let no_reason = format!("{HOLDS_NO_PANE}\n{call}");
        assert_eq!(filtered_lookups(&no_reason), [2]);
    }

    #[test]
    fn no_lookup_misses_a_window_that_holds_an_app_pane() {
        let sources = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut read = 0;
        let mut found = Vec::new();
        for entry in std::fs::read_dir(sources).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|e| e != "rs") {
                assert!(!path.is_dir(), "{path:?}: this check reads one folder");
                continue;
            }
            read += 1;
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            for line in filtered_lookups(&std::fs::read_to_string(&path).unwrap()) {
                found.push(format!("{name}:{line}"));
            }
        }
        assert!(read > 40, "only {read} source files were read");
        assert!(
            found.is_empty(),
            "use windows::find (or get_webview for a panel's page), or mark the call \
             `{HOLDS_NO_PANE}<reason>`: {found:?}"
        );
    }
}
