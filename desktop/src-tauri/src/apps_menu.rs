// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The commands behind the menu on the app's name: the list of the person's
//! apps, which one is in this window and which are open elsewhere, showing an
//! app's folder, and removing an app from the list.

use std::collections::HashMap;
use std::path::PathBuf;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, Webview};

use crate::app_pane;
use crate::apps::{self, AppsFile};
use crate::builders::{self, AppFaces};
use crate::sidecar::WindowSupervisors;

/// One row of the menu of apps.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRow {
    pub id: String,
    pub name: String,
    /// The logo its builder's last `ready` carried, or `null`.
    pub logo: Value,
    /// The app of the window that asked.
    pub here: bool,
    /// Open in another window.
    pub open_elsewhere: bool,
}

/// The rows of the menu, in the list's order.
///
/// `open` maps each window label to the app id its builder addresses;
/// `faces` maps an app id to the name and logo its builder last reported.
pub fn rows(
    list: &AppsFile,
    open: &HashMap<String, String>,
    faces: &HashMap<String, (String, Value)>,
    window: &str,
) -> Vec<AppRow> {
    let here = open.get(window);
    list.apps
        .iter()
        .map(|app| {
            let face = faces.get(&app.id);
            AppRow {
                id: app.id.clone(),
                name: face
                    .map(|(name, _)| name.clone())
                    .unwrap_or_else(|| app.name.clone()),
                logo: face.map(|(_, logo)| logo.clone()).unwrap_or(Value::Null),
                here: here == Some(&app.id),
                open_elsewhere: open
                    .iter()
                    .any(|(label, id)| label != window && *id == app.id),
            }
        })
        .collect()
}

fn caller_label<R: Runtime>(webview: &Webview<R>) -> Result<String, String> {
    let label = webview.label();
    if app_pane::is_pane_label(label) {
        return Err("not available here".into());
    }
    Ok(label.to_string())
}

/// The menu of apps, as the calling window sees it.
#[tauri::command]
pub fn apps_list<R: Runtime>(webview: Webview<R>) -> Result<Vec<AppRow>, String> {
    let window = caller_label(&webview)?;
    let app = webview.app_handle();
    let list = apps::read_from(&apps::path(app)?);
    let faces = app
        .try_state::<AppFaces>()
        .map(|faces| faces.0.lock().unwrap_or_else(|e| e.into_inner()).clone())
        .unwrap_or_default();
    Ok(rows(&list, &builders::open_apps(app), &faces, &window))
}

/// Show an app's folder in the computer's file browser: the one named, or the
/// calling window's app.
#[tauri::command]
pub fn reveal_app_folder<R: Runtime>(
    webview: Webview<R>,
    id: Option<String>,
) -> Result<(), String> {
    let window = caller_label(&webview)?;
    let app = webview.app_handle();
    let id = match id {
        Some(id) => id,
        None => builders::for_window(app, &window)
            .map(|host| host.app_id.clone())
            .ok_or("No app is open in this window.")?,
    };
    let folder: PathBuf = apps::read_from(&apps::path(app)?)
        .by_id(&id)
        .map(|entry| entry.folder.clone())
        .ok_or("This app is not in your list.")?;
    if !folder.exists() {
        return Err("This app's folder was moved or deleted.".into());
    }
    crate::windows::reveal(app, &folder);
    Ok(())
}

/// Remove an app from "Your apps": its conversation, its window's stored
/// data and its pane's website data store go with it (they live in the
/// shell's own folders and the system's WebKit storage); the app's folder is
/// not touched. An app open in a window is not removed ([`remove_unopened`]).
#[tauri::command]
pub async fn apps_remove<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    if remove_unopened(&app, &id)? {
        remove_pane_store(&app, &id).await;
    }
    Ok(())
}

/// Take the app `id` out of the list with its conversation, unless it is open.
/// Answers whether it was in the list.
///
/// Open is what the shell reserved or runs for the app, not which windows
/// exist: a window claims its app before it is made and lets it go once its
/// engine has stopped (`sidecar.rs`), and a builder counts until it has
/// stopped (`builders.rs`). So an app whose window is starting or closing is
/// open, and no window can open this one while it is being removed.
pub(crate) fn remove_unopened<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<bool, String> {
    const OPEN: &str = "Close this app's window first.";
    if !apps::is_app_id(id) {
        return Err("This app is not in your list.".into());
    }
    let list = apps::read_from(&apps::path(app)?);
    let Some(entry) = list.by_id(id) else {
        return Ok(false);
    };
    let windows = app
        .try_state::<WindowSupervisors>()
        .ok_or("The apps that are open could not be read.")?;
    let removed = windows.unless_held(&entry.folder, || {
        if builders::has_builder(app, id) {
            return Err(OPEN.to_string());
        }
        if apps::update(app, |list| Ok(list.remove(id)))?.is_none() {
            return Ok(false);
        }
        let shell_dir = apps::app_data_dir(app, id)?;
        if shell_dir.exists() {
            std::fs::remove_dir_all(&shell_dir)
                .map_err(|e| format!("This app's conversation could not be removed: {e}"))?;
        }
        Ok(true)
    });
    removed.unwrap_or_else(|_holder| Err(OPEN.to_string()))
}

/// Remove the website data store the app's pane used on macOS 14 and later
/// (cookies, local storage, caches). A store that was never made is not an
/// error; on Windows and Linux the pane's data lives in the folder removed
/// above, and on older macOS it was never kept.
#[cfg(target_os = "macos")]
async fn remove_pane_store<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let identifier = app_pane::store_identifier(id);
    let known = app
        .fetch_profile_identifiers()
        .await
        .map(|ids| ids.contains(&identifier))
        .unwrap_or(true);
    if known {
        if let Err(error) = app.remove_profile(identifier).await {
            log::warn!("the app's website data could not be removed: {error}");
        }
    }
}

#[cfg(not(target_os = "macos"))]
async fn remove_pane_store<R: Runtime>(_app: &AppHandle<R>, _id: &str) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::AppEntry;

    fn list() -> AppsFile {
        AppsFile {
            version: 1,
            apps: vec![
                AppEntry {
                    id: "atelier".into(),
                    folder: "/a".into(),
                    name: "Atelier".into(),
                },
                AppEntry {
                    id: "bakery".into(),
                    folder: "/b".into(),
                    name: "Boulangerie Martin".into(),
                },
                AppEntry {
                    id: "garage".into(),
                    folder: "/c".into(),
                    name: "Garage".into(),
                },
            ],
        }
    }

    #[test]
    fn each_window_sees_its_own_app_here_and_the_others_elsewhere() {
        let open: HashMap<String, String> = [
            ("main".to_string(), "atelier".to_string()),
            ("app-2".to_string(), "bakery".to_string()),
        ]
        .into();
        let mut faces = HashMap::new();
        faces.insert(
            "atelier".to_string(),
            (
                "Atelier Lune".to_string(),
                serde_json::json!({"mediaType": "image/png", "base64": "AA=="}),
            ),
        );
        let rows = rows(&list(), &open, &faces, "main");
        assert_eq!(rows[0].name, "Atelier Lune");
        assert!(rows[0].here && !rows[0].open_elsewhere);
        assert!(rows[0].logo.is_object());
        assert!(!rows[1].here && rows[1].open_elsewhere);
        assert_eq!(rows[1].logo, Value::Null);
        assert!(!rows[2].here && !rows[2].open_elsewhere);

        let from_bakery = super::rows(&list(), &open, &faces, "app-2");
        assert!(from_bakery[1].here);
        assert!(from_bakery[0].open_elsewhere);
    }

    #[test]
    fn a_row_serialises_as_the_panel_reads_it() {
        let row = AppRow {
            id: "x".into(),
            name: "X".into(),
            logo: Value::Null,
            here: true,
            open_elsewhere: false,
        };
        let json = serde_json::to_value(&row).unwrap();
        assert_eq!(json["openElsewhere"], false);
        assert_eq!(json["here"], true);
    }
}
