// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Where this window is allowed to go, and where everything else goes instead.
//!
//! # Two mechanisms, one boundary
//!
//! The page the sidecar serves is the user's own app, but it is still a page
//! this shell did not write, rendered inside a process that can spawn binaries.
//! Two independent things keep that safe, and it is worth naming both because
//! each covers what the other cannot:
//!
//! 1. **The capability file.** `capabilities/default.json` has no `remote` key,
//!    so a page loaded from `http://127.0.0.1:<port>` gets **zero** IPC
//!    permissions. It cannot call a command, open a dialog, read the store or
//!    spawn anything, because none of those are granted to a remote origin. That
//!    is the boundary; this module is not.
//! 2. **This guard.** It keeps every shell webview (`main`, Settings, each
//!    app window's panel) on the shell's own bundle: none ever shows a running
//!    instance, which lives in its window's app pane (`app_pane.rs`) under that
//!    pane's own policy. Anything else (an external link, a redirect, a
//!    phishing page) goes to the person's default browser instead, where it
//!    belongs and where the OS security model applies.
//!
//! A link the guard refuses is not an error. It is a link, and the user gets it
//! in their browser.
//!
//! # Why it is a plugin
//!
//! `tauri::Builder` has no app-wide `on_navigation`; the hook lives on
//! `WebviewWindowBuilder` (per window, and therefore absent for a window
//! declared in `tauri.conf.json`) and on `tauri::plugin::Builder` (app-wide, for
//! every webview however it was created). Registering it as a plugin is what
//! makes the guard unconditional rather than a property of one construction
//! path — a window added later cannot forget it.

use tauri::plugin::TauriPlugin;
use tauri::{Manager, Runtime, Url, Webview};
use tauri_plugin_opener::OpenerExt;

/// The loopback hosts the dev server may be reached on (a dev build only).
const LOOPBACK_HOSTS: [&str; 3] = ["127.0.0.1", "localhost", "[::1]"];

/// Is this a URL the shell's own bundle serves?
///
/// Three spellings, because Tauri's custom protocol differs by platform and by
/// build: `tauri://localhost` (macOS/Linux release), `http://tauri.localhost`
/// (Windows release), and `http://localhost:1420` (the Vite dev server). The
/// dev entry is admitted only in a dev build — shipping it would make a
/// release trust whatever is listening on 1420 on the user's machine.
fn is_shell_origin(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "asset" => true,
        "http" | "https" => {
            let host = url.host_str().unwrap_or_default();
            if host == "tauri.localhost" || host == "asset.localhost" {
                return true;
            }
            tauri::is_dev() && LOOPBACK_HOSTS.contains(&host) && url.port() == Some(1420)
        }
        _ => false,
    }
}

/// The navigation decision of a shell webview, as a pure function so it can
/// be tested without a webview, a window, or a running Tauri app: the shell's
/// own bundle only. A running instance is never shown here.
///
/// `true` lets the webview navigate; `false` cancels it (and the caller hands
/// the URL to the browser).
pub fn may_navigate(url: &Url) -> bool {
    is_shell_origin(url)
}

/// Should a refused URL be offered to the user's browser?
///
/// Only `http(s)`. A refused `file:`, `javascript:` or `data:` URL is dropped in
/// silence: handing an arbitrary scheme to the OS opener is a way to launch a
/// local handler from a remote page, which is the thing the guard exists to
/// stop — not a thing it should delegate.
pub fn may_hand_to_browser(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

/// The guard, as an app-wide plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("sovrium-nav-guard")
        .on_navigation(|webview: &Webview<R>, url: &Url| {
            // An app pane is decided on its own: its engine's exact origin and
            // nothing else, never the shell's origin (DEC-1922 condition 10),
            // and the end of the owner's first account (`app_pane.rs`,
            // `pane_navigation`). A pane's refused navigation is dropped,
            // never handed to the browser: on macOS and Linux a frame's
            // navigation reaches this handler too, and a frame's address must
            // never open the browser. A link to elsewhere leaves a pane
            // through its new-window handler (`PANE_LINK_FALLBACK`).
            if crate::app_pane::is_pane_label(webview.label()) {
                return crate::app_pane::on_pane_navigation(webview, url);
            }
            if may_navigate(url) {
                return true;
            }
            if may_hand_to_browser(url) {
                let _ = webview
                    .app_handle()
                    .opener()
                    .open_url(url.to_string(), None::<&str>);
            }
            log::info!(
                "navigation refused, handed to the browser: {}",
                url.scheme()
            );
            false
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).expect("test url parses")
    }

    #[test]
    fn allows_the_shell_bundle() {
        assert!(may_navigate(&url("tauri://localhost/index.html")));
        assert!(may_navigate(&url("http://tauri.localhost/index.html")));
    }

    #[test]
    fn a_shell_webview_never_shows_a_running_instance() {
        // The app lives in its window's pane; `main` and every panel stay on
        // the shell, whatever port an engine answers on.
        for engine in [
            "http://127.0.0.1:4321/",
            "http://127.0.0.1:4321/records",
            "http://localhost:4321/",
            "http://[::1]:4321/",
            // Lookalikes of the engine's loopback address are not it either.
            "http://127.0.0.1.evil.test:4321/",
            "http://localhost.evil.test:4321/",
            "http://evil.test:4321/#127.0.0.1",
            "http://user@evil.test:4321/",
        ] {
            assert!(!may_navigate(&url(engine)), "{engine}");
        }
    }

    #[test]
    fn refuses_the_public_internet() {
        assert!(!may_navigate(&url("https://example.com/")));
        assert!(!may_navigate(&url("http://example.com/")));
    }

    #[test]
    fn refuses_a_host_that_only_looks_like_the_shell() {
        for hostile in [
            "http://tauri.localhost.evil.test/",
            "http://evil.test/#tauri.localhost",
            "http://user@evil.test/",
        ] {
            assert!(!may_navigate(&url(hostile)), "{hostile}");
        }
    }

    #[test]
    fn only_http_urls_are_handed_to_the_browser() {
        assert!(may_hand_to_browser(&url("https://example.com/")));
        assert!(may_hand_to_browser(&url("http://example.com/")));
        assert!(!may_hand_to_browser(&url("file:///etc/passwd")));
        assert!(!may_hand_to_browser(&url("data:text/html,<h1>x</h1>")));
        assert!(!may_hand_to_browser(&url("javascript:alert(1)")));
    }

    #[test]
    fn the_dev_server_is_admitted_only_in_a_dev_build() {
        // The assertion tracks the build it runs in rather than asserting one
        // truth for both, because `cargo test` is a dev build and a release
        // bundle is not — and the property that matters is that the two differ.
        assert_eq!(
            may_navigate(&url("http://localhost:1420/")),
            tauri::is_dev()
        );
    }
}
