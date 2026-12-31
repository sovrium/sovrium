# Desktop app pane containment: packaging-tier checks

The `@packaging` tier (ADR-015) is the authority for what the shipped artefact does. These
checks concern the desktop app's pane (ADR-092, DEC-1922): they need a built, installed desktop
bundle and its real webview on each OS, so they cannot run in Playwright against a server, nor in
`cargo test`, which has no webview. They are run by hand on a packaged build of each OS before a
desktop release, and their result is recorded in the release notes of that cut.

What `cargo test --locked` proves today, without a webview, is listed under each check.

## PKG-DESKTOP-PANE-001: the session cookie is HttpOnly, host-only, SameSite=Lax

- **Given** an app open in the desktop app, its pane signed in.
- **When** the native side reads the pane's cookies back with `cookies_for_url` on the engine's
  origin, and the pane's own page evaluates `document.cookie`.
- **Then** the session cookie is present natively with `HttpOnly`, `Path=/`, `SameSite=Lax`, no
  `Domain` (host-only `127.0.0.1`), no expiry, not `Secure`; and `document.cookie` does not
  contain its name.
- Per OS: macOS (WKWebView), Windows (WebView2), Linux (WebKitGTK).
- Proved without a webview: `desktop_session.rs` test of `pane_cookie` (the attributes the shell
  hands to the store).

## PKG-DESKTOP-PANE-002: two apps keep separate sessions

- **Given** two apps, each open in its own window and signed in.
- **When** each pane's cookies are read back natively.
- **Then** each pane holds only its own app's session; signing out of one leaves the other signed
  in; removing one app from "Your apps" removes its website data store (macOS 14 and later) and
  the other's session survives.
- Proved without a webview: `app_pane.rs` tests of `store_identifier` (one store per app id,
  ids sharing a long prefix included) and of the store kind read from the same version source
  wry reads.

## PKG-DESKTOP-PANE-003: the pane can call no command

- **Given** an app open in its pane.
- **When** the pane's page calls `window.__TAURI_INTERNALS__.invoke` for any shell command
  (`builder_send`, `app_pane_show`, `settings_read`).
- **Then** every call is refused, and the pane has no `__TAURI__` global.
- Proved without a webview: `permissions_tests.rs` (no capability names a `pane-*` webview,
  `windows` or a `remote` origin; panel-only commands granted to `main` and `app-*` only).

## PKG-DESKTOP-PANE-004: a download carries the mark of the web

- **Given** an app whose page offers a file to download.
- **When** the file is downloaded from the pane.
- **Then** on macOS it lands in Downloads with the `com.apple.quarantine` attribute
  (`xattr -p com.apple.quarantine <file>` starts `0081;` and names `Sovrium`); on Windows it
  carries the `Zone.Identifier` alternate data stream with `ZoneId=3`
  (`Get-Content <file> -Stream Zone.Identifier`), written by WebView2.
- Proved without a webview: `quarantine.rs` test (the attribute is set on a file and read back),
  and `app_pane.rs` test that a finished download is matched to the path it was sent to.

## PKG-DESKTOP-PANE-005: a frame of another origin never loads, on every OS

- **Given** an app whose page holds an `<iframe>` pointing at another origin (`https://example.com/`)
  and one at its own origin.
- **When** the page is shown in the pane.
- **Then** the other-origin frame stays empty, the same-origin frame loads, and the person's
  browser opens nothing. The decision is native: the navigation guard for every frame on macOS
  (WKWebView's navigation delegate) and Linux (WebKitGTK's `decide-policy`), and
  `FrameNavigationStarting` on Windows (WebView2).
- Proved without a webview: `app_pane.rs` test `a_frame_loads_only_its_panes_engine_origin` (the
  decision both paths call), and a Windows-target compile of the `FrameNavigationStarting` handler.

## PKG-DESKTOP-PANE-006: an external link opens the browser only on a real click

- **Given** an app whose page links to `https://example.com/`.
- **When** the person clicks the link; then a script of the page calls `link.click()` and
  `location.assign()` towards the same address.
- **Then** the real click opens the person's browser once; the scripted click and the scripted
  navigation open nothing and leave the pane where it was.
- Proved without a webview: `app_pane.rs` tests `only_a_web_address_leaves_a_pane_for_the_browser`
  and `the_link_fallback_acts_on_real_clicks_and_assumes_no_document`.

## PKG-DESKTOP-PANE-007: the app opens in its pane, never in the window's own webview

- **Given** a shell page that never reports a panel layout.
- **When** the engine starts serving.
- **Then** the app appears in the `pane-main` webview at the window's full width, and the `main`
  webview's address stays on the shell's own bundle.
- Proved without a webview: `app_pane.rs` test `with_no_panel_width_the_pane_fills_the_window`
  and `nav_guard.rs` test `a_shell_webview_never_shows_a_running_instance`.
