// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! "Your apps": the list the desktop app keeps of every app the person made or
//! opened, as `apps.json` beside the shell's settings (DEC-1895).
//!
//! # Why a file of its own
//!
//! The engine's several-apps forms (`sovrium mcp --apps <file>`, `sovrium
//! assist --apps <file> --app <id>`) address an app by the id this list gives
//! it, and read the list on every call. The capped `recents` of `settings.rs`
//! is a different thing: an app the person stopped using for a while is still
//! one of theirs. The shape is the engine's: `{ "version": 1, "apps": [ { "id",
//! "folder", "name" } ] }`. The engine reads it and never writes it; this
//! module is its only writer, and every write is atomic (a temporary file in
//! the same folder, then a rename), so the engine never reads half a list.
//!
//! # The id
//!
//! Assigned once, when an app first joins the list, and never changed: moving
//! the folder ("Open an app I already have…") keeps it. Twelve lower-case
//! letters and digits from the OS's random source, so it reveals nothing about
//! the app and cannot collide with a template's name.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

/// The file name, beside the settings store.
pub const APPS_FILE: &str = "apps.json";

/// The one version of the list.
pub const APPS_VERSION: u32 = 1;

/// One app of "Your apps".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppEntry {
    pub id: String,
    /// Absolute.
    pub folder: PathBuf,
    /// The last name the desktop app saw (the app's display name, else its name).
    pub name: String,
}

/// The whole list, as the engine reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppsFile {
    pub version: u32,
    pub apps: Vec<AppEntry>,
}

impl Default for AppsFile {
    fn default() -> Self {
        Self {
            version: APPS_VERSION,
            apps: Vec::new(),
        }
    }
}

/// A fresh app id: twelve lower-case letters and digits.
pub fn new_app_id() -> Result<String, String> {
    const ALPHABET: &[u8; 36] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut bytes = [0u8; 12];
    getrandom::fill(&mut bytes).map_err(|e| format!("an app id could not be made: {e}"))?;
    // 252 is the largest multiple of 36 below 256: a byte above it would bias
    // the first letters, so it is drawn again.
    let mut out = String::with_capacity(12);
    for mut b in bytes {
        while b >= 252 {
            let mut again = [0u8; 1];
            getrandom::fill(&mut again).map_err(|e| format!("an app id could not be made: {e}"))?;
            b = again[0];
        }
        out.push(ALPHABET[(b % 36) as usize] as char);
    }
    Ok(out)
}

pub fn same_folder(a: &Path, b: &Path) -> bool {
    let canon = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    a == b || canon(a) == canon(b)
}

impl AppsFile {
    /// The entry for a folder, however it is spelled.
    pub fn by_folder(&self, folder: &Path) -> Option<&AppEntry> {
        self.apps
            .iter()
            .find(|app| same_folder(&app.folder, folder))
    }

    /// The entry with this id.
    pub fn by_id(&self, id: &str) -> Option<&AppEntry> {
        self.apps.iter().find(|app| app.id == id)
    }

    /// Record an app as made or opened, and answer its id: the existing one
    /// for a folder already listed (its name refreshed), a new one otherwise.
    pub fn upsert(&mut self, folder: &Path, name: &str) -> Result<String, String> {
        if let Some(app) = self
            .apps
            .iter_mut()
            .find(|app| same_folder(&app.folder, folder))
        {
            if !name.is_empty() {
                app.name = name.to_string();
            }
            return Ok(app.id.clone());
        }
        let mut id = new_app_id()?;
        while self.by_id(&id).is_some() {
            id = new_app_id()?;
        }
        self.apps.push(AppEntry {
            id: id.clone(),
            folder: folder.to_path_buf(),
            name: name.to_string(),
        });
        Ok(id)
    }

    /// Point an existing id at a moved folder. `false` when the id is unknown.
    pub fn repoint(&mut self, id: &str, folder: &Path) -> bool {
        match self.apps.iter_mut().find(|app| app.id == id) {
            Some(app) => {
                app.folder = folder.to_path_buf();
                true
            }
            None => false,
        }
    }

    /// Set the name an app shows under (a rename seen in `ready`).
    pub fn rename(&mut self, id: &str, name: &str) -> bool {
        match self.apps.iter_mut().find(|app| app.id == id) {
            Some(app) if app.name != name => {
                app.name = name.to_string();
                true
            }
            _ => false,
        }
    }

    /// Remove an app from the list. Its folder is not touched.
    pub fn remove(&mut self, id: &str) -> Option<AppEntry> {
        let index = self.apps.iter().position(|app| app.id == id)?;
        Some(self.apps.remove(index))
    }
}

/// Whether `id` is an app id the contract accepts (`apps-list.ts`): letters,
/// digits, `-` and `_`, 1 to 64. An id is joined into a folder path (the
/// app's conversation and window data), so nothing else ever reaches a join.
pub fn is_app_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Read the list at `path`; a missing or unreadable file is an empty list.
/// Entries are read one by one, as the engine reads them: one with an id the
/// contract refuses, an id already taken, a folder that is not absolute or an
/// empty name is skipped alone.
pub fn read_from(path: &Path) -> AppsFile {
    #[derive(Deserialize)]
    struct Raw {
        version: u32,
        apps: Vec<serde_json::Value>,
    }
    let Some(raw) = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Raw>(&text).ok())
    else {
        return AppsFile::default();
    };
    if raw.version != APPS_VERSION {
        return AppsFile::default();
    }
    let mut apps: Vec<AppEntry> = Vec::new();
    for value in raw.apps {
        let Ok(entry) = serde_json::from_value::<AppEntry>(value) else {
            continue;
        };
        if is_app_id(&entry.id)
            && entry.folder.is_absolute()
            && !entry.name.is_empty()
            && apps.iter().all(|seen| seen.id != entry.id)
        {
            apps.push(entry);
        }
    }
    AppsFile {
        version: APPS_VERSION,
        apps,
    }
}

/// Write the list at `path` atomically: a temporary file beside it, then a
/// rename over it, so a reader sees the old list or the new one, never half.
pub fn write_to(path: &Path, list: &AppsFile) -> Result<(), String> {
    let dir = path
        .parent()
        .ok_or_else(|| "the apps list has no folder".to_string())?;
    std::fs::create_dir_all(dir).map_err(|e| format!("the apps list folder: {e}"))?;
    let body = serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?;
    let temp = dir.join(format!(".{APPS_FILE}.{}.tmp", std::process::id()));
    std::fs::write(&temp, body).map_err(|e| format!("the apps list could not be written: {e}"))?;
    std::fs::rename(&temp, path).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        format!("the apps list could not be replaced: {e}")
    })
}

/// Where the list lives: the shell's application config folder.
pub fn path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(APPS_FILE))
        .map_err(|e| format!("the application folder could not be found: {e}"))
}

/// Read, change and write the list in one step.
pub fn update<R: Runtime, T>(
    app: &AppHandle<R>,
    change: impl FnOnce(&mut AppsFile) -> Result<T, String>,
) -> Result<T, String> {
    static WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITER.lock().unwrap_or_else(|e| e.into_inner());
    let path = path(app)?;
    let mut list = read_from(&path);
    let out = change(&mut list)?;
    write_to(&path, &list)?;
    Ok(out)
}

/// The shell's own folder for one app: its transcript and its pane's cookie
/// store live there, never inside the app's folder (DEC-1921 point 8,
/// DEC-1922 condition 4).
pub fn app_data_dir<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<PathBuf, String> {
    if !is_app_id(id) {
        return Err("this is not an app of your list".into());
    }
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("apps").join(id))
        .map_err(|e| format!("the application data folder could not be found: {e}"))
}

/// Whether `inner` is `outer` or inside it, after resolving what can be
/// resolved (a folder not yet made is compared as written).
pub fn is_within(inner: &Path, outer: &Path) -> bool {
    let resolve = |p: &Path| {
        // Resolve the longest existing ancestor, then re-append the rest, so a
        // folder that does not exist yet still compares through symlinks.
        let mut existing = p.to_path_buf();
        let mut rest = Vec::new();
        while !existing.exists() {
            match (existing.file_name(), existing.parent()) {
                (Some(name), Some(parent)) => {
                    rest.push(name.to_os_string());
                    existing = parent.to_path_buf();
                }
                _ => break,
            }
        }
        let mut out = std::fs::canonicalize(&existing).unwrap_or(existing);
        for part in rest.iter().rev() {
            out.push(part);
        }
        out
    };
    resolve(inner).starts_with(resolve(outer))
}

/// The transcript folder for an app, refused when it would sit inside the
/// app's own folder (the transcript would then travel with every copy,
/// sync and bundle of it).
pub fn transcript_dir_for(shell_app_dir: &Path, project: &Path) -> Result<PathBuf, String> {
    let dir = shell_app_dir.join("transcript");
    if is_within(&dir, project) {
        return Err("the conversation folder would be inside the app's folder".into());
    }
    Ok(dir)
}

/// Make `dir` (and any missing parent up to it) a folder only this user can
/// open: `0700` on Unix, for the conversation's folder the shell creates. An
/// existing folder is narrowed to `0700` too. Elsewhere the folder sits in the
/// user's own profile, whose access list already keeps other users out.
pub fn make_private_dir(dir: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)
            .map_err(|e| format!("the conversation folder: {e}"))?;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("the conversation folder: {e}"))
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir_all(dir).map_err(|e| format!("the conversation folder: {e}"))
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn an_id_the_contract_refuses_never_reaches_the_list() {
        assert!(is_app_id("k3d9a1b2c3d4"));
        assert!(is_app_id(&"a".repeat(64)));
        assert!(is_app_id("A_b-9"));
        for bad in ["", "..", "../x", "a/b", "a\\b", "a b", "é", &"a".repeat(65)] {
            assert!(!is_app_id(bad), "{bad:?}");
        }
        let dir = std::env::temp_dir().join(format!(
            "sovrium-apps-read-{}-{}",
            std::process::id(),
            new_app_id().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("apps.json");
        let abs = if cfg!(windows) { "C:\\a" } else { "/a" };
        let body = serde_json::json!({
            "version": 1,
            "apps": [
                { "id": "../../escape", "folder": abs, "name": "Bad" },
                { "id": "good1", "folder": abs, "name": "Good" },
                { "id": "good1", "folder": abs, "name": "Twice" },
                { "id": "rel", "folder": "relative", "name": "Rel" },
                { "id": "noname", "folder": abs, "name": "" },
                { "oops": true }
            ]
        });
        std::fs::write(&path, body.to_string()).unwrap();
        let list = read_from(&path);
        assert_eq!(
            list.apps.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(),
            vec!["good1"]
        );
        assert_eq!(list.apps[0].name, "Good");
        let _ = std::fs::remove_dir_all(dir);
    }

    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "sovrium-apps-test-{name}-{}-{}",
            std::process::id(),
            new_app_id().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn an_id_is_twelve_lowercase_letters_and_digits_and_ids_differ() {
        let a = new_app_id().unwrap();
        let b = new_app_id().unwrap();
        assert_eq!(a.len(), 12);
        assert!(a
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
        assert_ne!(a, b);
    }

    #[test]
    fn an_app_keeps_its_id_when_opened_again_or_moved() {
        let root = temp("keep");
        let studio = root.join("atelier");
        let moved = root.join("moved");
        std::fs::create_dir_all(&studio).unwrap();
        std::fs::create_dir_all(&moved).unwrap();
        let mut list = AppsFile::default();
        let id = list.upsert(&studio, "Atelier Lune").unwrap();
        assert_eq!(list.upsert(&studio, "Atelier Lune").unwrap(), id);
        assert_eq!(list.apps.len(), 1);
        assert!(list.repoint(&id, &moved));
        assert_eq!(list.by_folder(&moved).unwrap().id, id);
        assert_eq!(list.upsert(&moved, "").unwrap(), id);
        assert_eq!(list.by_id(&id).unwrap().name, "Atelier Lune");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn the_file_is_the_engines_shape_and_written_whole() {
        let root = temp("shape");
        let path = root.join(APPS_FILE);
        let mut list = AppsFile::default();
        let id = list
            .upsert(&root.join("bakery"), "Boulangerie Martin")
            .unwrap();
        write_to(&path, &list).unwrap();
        let raw: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(raw["version"], 1);
        assert_eq!(raw["apps"][0]["id"], id.as_str());
        assert_eq!(raw["apps"][0]["name"], "Boulangerie Martin");
        assert!(raw["apps"][0]["folder"]
            .as_str()
            .unwrap()
            .ends_with("bakery"));
        // No temporary file is left beside it.
        let leftovers: Vec<_> = std::fs::read_dir(&root)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
        assert_eq!(read_from(&path), list);
        assert_eq!(read_from(&root.join("missing.json")), AppsFile::default());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn removing_an_app_forgets_it_and_leaves_its_folder() {
        let root = temp("remove");
        let mut list = AppsFile::default();
        let id = list.upsert(&root, "Atelier").unwrap();
        assert!(list.remove(&id).is_some());
        assert!(list.by_id(&id).is_none());
        assert!(root.exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn the_transcript_never_sits_inside_the_apps_folder() {
        let root = temp("transcript");
        let project = root.join("atelier");
        std::fs::create_dir_all(&project).unwrap();
        let shell = root.join("shell").join("apps").join("k3d9");
        assert!(transcript_dir_for(&shell, &project).is_ok());
        assert!(transcript_dir_for(&project.join(".sovrium"), &project).is_err());
        assert!(transcript_dir_for(&project, &project).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn the_conversation_folder_is_made_for_this_user_only() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp("private");
        let dir = root.join("apps").join("abc").join("transcript");
        make_private_dir(&dir).unwrap();
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&dir), 0o700);
        // An existing folder that was wider is narrowed.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        make_private_dir(&dir).unwrap();
        assert_eq!(mode(&dir), 0o700);
        let _ = std::fs::remove_dir_all(root);
    }
}
