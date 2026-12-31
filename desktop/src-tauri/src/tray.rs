// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The tray item — what the app is while its window is closed.
//!
//! # Why there is a tray at all
//!
//! A Sovrium project is a running server. Closing the window must not stop it,
//! because the user may be editing the config in another application and
//! watching the change appear — which is the whole loop ADR-036 exists to
//! enable. So the window hides and the tray is what the app becomes: the only
//! affordance left for stopping, reopening and quitting.
//!
//! # Rebuilt rather than mutated
//!
//! Two menu entries depend on state: Pause becomes Resume, and Reveal is dead
//! without a project. Rather than hold handles to individual items and keep them
//! in step, [`refresh`] rebuilds the whole menu from the current snapshot. A
//! menu built from state cannot disagree with it; a menu patched from state can,
//! and the symptom would be a Pause item that stops nothing.

use tauri::menu::{IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Runtime};

use crate::sidecar::{self, ShellState};

/// The tray's id, so it can be found again to have its menu replaced.
const TRAY_ID: &str = "sovrium-main";

/// The macOS menu-bar icon: the brand's square mark, a full square with the
/// letters and the dot cut out of it.
///
/// It exists because a template image is masked by its ALPHA channel — AppKit
/// discards the colours and repaints the shape in the menu bar's own foreground
/// colour, which is what makes the icon follow a light or dark bar and invert
/// under the highlight. The square mark suits that by construction: its letters
/// are holes, so the bar shows through them. The app icon cannot serve: its
/// letters are filled, so its alpha is the whole tile and as a template it
/// renders as a solid rounded blob.
///
/// Rendered from `assets/logo/sovrium/mark.svg` at 72 px square, black on
/// transparent, with the mark's own canvas kept rather than re-cropped (the
/// command is in `desktop/README.md`). 72 is four times the
/// 18 pt slot `tray-icon` pins the height to
/// (`platform_impl/macos/mod.rs`, `let icon_height: f64 = 18.0`), so it
/// downsamples by exactly 4 at 1x and exactly 2 at 2x.
#[cfg(target_os = "macos")]
const TRAY_TEMPLATE_PNG: &[u8] = include_bytes!("../icons/tray-template.png");

const ID_OPEN: &str = "open";
const ID_BROWSER: &str = "browser";
const ID_REVEAL: &str = "reveal";
const ID_TOGGLE: &str = "toggle";
const ID_SETTINGS: &str = "settings";
const ID_UPDATE: &str = "update";
const ID_QUIT: &str = "quit";
/// A quick action's item: this prefix and the automation's name.
const ID_QUICK_PREFIX: &str = "quick:";

/// Build the menu that matches the shell's current state.
fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let snapshot = sidecar::snapshot(app);
    let has_project = snapshot.project.is_some();
    let running = matches!(snapshot.state, ShellState::Serving { .. });

    // In the interface's language, so a change of language rebuilds the menu.
    let locale = crate::builders::locale(app);
    let words = crate::words::tray(&locale);
    let toggle_label = if running { words.pause } else { words.resume };

    let open = MenuItem::with_id(app, ID_OPEN, words.open, true, None::<&str>)?;
    let browser = MenuItem::with_id(app, ID_BROWSER, words.browser, running, None::<&str>)?;
    let reveal = MenuItem::with_id(app, ID_REVEAL, words.reveal, has_project, None::<&str>)?;
    let toggle = MenuItem::with_id(app, ID_TOGGLE, toggle_label, has_project, None::<&str>)?;
    let settings = MenuItem::with_id(app, ID_SETTINGS, words.settings, true, None::<&str>)?;
    // The item has three states and `updater::menu_entry` owns all three, so
    // the label and the enabled flag cannot disagree: off in settings
    // (disabled, and it says so rather than greying out silently), an update
    // already known (named), or nothing known (offers a check).
    let (update_label, update_enabled) = crate::updater::menu_entry(
        crate::updater::enabled(app),
        crate::updater::available(app).as_deref(),
        crate::words::update(&locale),
    );
    let update = MenuItem::with_id(app, ID_UPDATE, update_label, update_enabled, None::<&str>)?;
    let quit = MenuItem::with_id(app, ID_QUIT, words.quit, true, None::<&str>)?;

    // The open app's quick actions, as the person chose them in settings
    // (ADR-115): greyed while the app is not serving, since a start needs
    // its server. The labels are the stored ones, so the menu never waits on
    // the engine.
    let quick: Vec<MenuItem<R>> = crate::quick_actions_host::current(app)
        .tray
        .iter()
        .map(|item| {
            MenuItem::with_id(
                app,
                format!("{ID_QUICK_PREFIX}{}", item.name),
                &item.label,
                running,
                None::<&str>,
            )
        })
        .collect::<tauri::Result<_>>()?;
    let separators = [
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
    ];
    let mut items: Vec<&dyn IsMenuItem<R>> = vec![&open, &browser, &separators[0]];
    if !quick.is_empty() {
        items.extend(quick.iter().map(|item| item as &dyn IsMenuItem<R>));
        items.push(&separators[1]);
    }
    items.extend([
        &reveal as &dyn IsMenuItem<R>,
        &toggle,
        &settings,
        &separators[2],
        &update,
        &separators[3],
        &quit,
    ]);
    Menu::with_items(app, &items)
}

/// Create the tray. Called once, from `setup`.
pub fn init<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<TrayIcon<R>> {
    let menu = build_menu(app)?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Sovrium")
        .on_menu_event(on_menu_event)
        .on_tray_icon_event(|tray, event| {
            // A left click opens the window on the platforms that report one.
            // macOS shows the menu instead, which is that platform's convention
            // and is left alone.
            if let TrayIconEvent::Click { button, .. } = event {
                if button == tauri::tray::MouseButton::Left {
                    crate::windows::show_main(tray.app_handle());
                }
            }
        });
    // The icon is chosen per platform, and the split is not cosmetic.
    //
    // macOS gets a TEMPLATE, because a coloured tray icon fights both light and
    // dark menu bars and template rendering is what makes it follow the system.
    // The window icon cannot be the source — see [`TRAY_TEMPLATE_PNG`].
    //
    // Windows and Linux keep the coloured app icon. They have no template
    // concept to opt into: `icon_templated` (Tauri 2.13, replacing the
    // deprecated `icon(..).icon_as_template(true)`) is a plain `icon` on every
    // other platform. Their trays also sit on a taskbar or panel whose colour
    // the app does not control and the system does not recolour for it, so a
    // one-ink black glyph would disappear on a dark one.
    #[cfg(target_os = "macos")]
    match tauri::image::Image::from_bytes(TRAY_TEMPLATE_PNG) {
        Ok(icon) => builder = builder.icon_templated(icon),
        // Decoding bytes compiled into the binary cannot fail in practice. It is
        // still handled rather than unwrapped, because a tray with no icon is an
        // invisible tray, and the tray is the only affordance left once the
        // window is closed — the window icon at least occupies the slot.
        Err(error) => {
            log::warn!("the tray template icon could not be decoded: {error}");
            if let Some(icon) = app.default_window_icon().cloned() {
                builder = builder.icon(icon);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)
}

/// Rebuild the tray menu from the current state. Cheap, and called on every
/// state change.
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    match build_menu(app) {
        Ok(menu) => {
            let _ = tray.set_menu(Some(menu));
        }
        Err(error) => log::warn!("the tray menu could not be rebuilt: {error}"),
    }
}

/// Show the icon, or hide it. On Windows an icon still there when its process
/// ends stays in the taskbar until the pointer passes over it.
pub fn set_shown<R: Runtime>(app: &AppHandle<R>, shown: bool) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(shown);
    }
}

fn on_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        ID_OPEN => crate::windows::show_main(app),
        ID_BROWSER => {
            // `origin` is `http://127.0.0.1:<port>`, the one address the shell
            // starts the engine on and probes.
            if let ShellState::Serving { origin, .. } = sidecar::snapshot(app).state {
                use tauri_plugin_opener::OpenerExt;
                let _ = app.opener().open_url(format!("{origin}/"), None::<&str>);
            }
        }
        ID_REVEAL => {
            if let Some(project) = sidecar::snapshot(app).project {
                crate::windows::reveal(app, &project.dir);
            }
        }
        ID_TOGGLE => {
            let app = app.clone();
            std::thread::spawn(move || {
                if matches!(sidecar::snapshot(&app).state, ShellState::Serving { .. }) {
                    sidecar::pause(&app);
                } else if let Err(error) = sidecar::resume(&app) {
                    log::warn!("resume from the tray failed: {error}");
                }
            });
        }
        ID_SETTINGS => crate::windows::show_settings(app),
        // Spawns its own thread and re-reads the setting there, so a settings
        // window left open across a change cannot turn a disabled item into a
        // request.
        ID_UPDATE => crate::updater::check_manually(app),
        ID_QUIT => {
            // Stop the engine before the process goes away. `exit` runs
            // `RunEvent::Exit`, and the handler there is what actually stops
            // the sidecar — this is the ordinary quit path, not a second one.
            app.exit(0);
        }
        id => {
            if let Some(name) = id.strip_prefix(ID_QUICK_PREFIX) {
                crate::quick_actions_host::start(app, name.to_string());
            }
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::TRAY_TEMPLATE_PNG;
    use tauri::image::Image;

    /// The app icon: a filled tile, the picture a template must not be.
    const APP_ICON_PNG: &[u8] = include_bytes!("../icons/icon.png");

    fn decode(png: &'static [u8]) -> Image<'static> {
        Image::from_bytes(png).expect("a compiled-in icon must decode as a PNG")
    }

    fn alpha(image: &Image<'_>) -> Vec<u8> {
        image.rgba().chunks_exact(4).map(|pixel| pixel[3]).collect()
    }

    /// The holes of a shape: how many separate see-through areas it encloses.
    ///
    /// An area that reaches the edge of the canvas is the ground AROUND the
    /// shape, not a hole in it. That is what tells the mark, whose letters are
    /// cut out, from the app icon, which is as see-through at its corners and
    /// has filled letters.
    fn holes(alpha: &[u8], width: usize) -> usize {
        let height = alpha.len() / width;
        let mut seen: Vec<bool> = alpha.iter().map(|&a| a > 250).collect();
        let mut count = 0;
        for start in 0..alpha.len() {
            if seen[start] {
                continue;
            }
            seen[start] = true;
            let mut pending = vec![start];
            let (mut on_the_edge, mut see_through) = (false, false);
            while let Some(at) = pending.pop() {
                let (x, y) = (at % width, at / width);
                see_through |= alpha[at] < 5;
                let mut visit = |inside: bool, next: usize| {
                    if !inside {
                        on_the_edge = true;
                    } else if !seen[next] {
                        seen[next] = true;
                        pending.push(next);
                    }
                };
                visit(x > 0, at.wrapping_sub(1));
                visit(x + 1 < width, at + 1);
                visit(y > 0, at.wrapping_sub(width));
                visit(y + 1 < height, at + width);
            }
            if see_through && !on_the_edge {
                count += 1;
            }
        }
        count
    }

    /// The one property that decides whether a template image works at all: its
    /// ALPHA must draw the mark, a square with the S, the v and the dot cut out.
    ///
    /// Asserted here because a wrong one is invisible in a diff and obvious
    /// only in a screenshot: a filled icon is a valid PNG, decodes fine, and
    /// renders as a featureless blob.
    #[test]
    fn the_tray_template_is_a_square_with_the_letters_cut_out() {
        let image = decode(TRAY_TEMPLATE_PNG);
        assert_eq!(
            image.width(),
            image.height(),
            "the menu bar slot is square; a non-square source is scaled by HEIGHT and \
             silently widens the item"
        );
        assert_eq!(
            holes(&alpha(&image), image.width() as usize),
            3,
            "the S, the v and the dot must each be a hole the menu bar shows through"
        );
    }

    /// The mistakes a regeneration can make, on the real images: reaching for the
    /// app icon, or flattening the template onto a background. Neither has a
    /// hole, and nor has an empty canvas.
    #[test]
    fn a_picture_with_nothing_cut_out_of_it_has_no_hole() {
        let app_icon = decode(APP_ICON_PNG);
        let app_icon_alpha = alpha(&app_icon);
        assert!(
            app_icon_alpha.contains(&0) && app_icon_alpha.contains(&255),
            "the app icon is a tile on a see-through ground"
        );
        assert_eq!(holes(&app_icon_alpha, app_icon.width() as usize), 0);

        let template = decode(TRAY_TEMPLATE_PNG);
        let width = template.width() as usize;
        // Laid on an opaque ground, every pixel is opaque, whatever it was before.
        let flattened: Vec<u8> = alpha(&template).iter().map(|_| 255).collect();
        assert_eq!(holes(&flattened, width), 0);

        let empty = vec![0; flattened.len()];
        assert_eq!(holes(&empty, width), 0);
    }
}
