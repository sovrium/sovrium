// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The person's folder grants (ADR-115 D5): a config names a folder, never a
//! path, and the person binds each name to a real folder of this computer
//! through the system's folder picker, in the shell's own settings window.
//!
//! # Where a grant lives
//!
//! In each app's entry of the shell's `computer.json` store (`computer_host`),
//! in the application config directory: per machine, per OS user, keyed by the
//! app's canonical project folder, never in the project. The engine never
//! writes it; it receives the app's grants as the `grants` frame of the
//! channel (ADR-115 D4), right after `hello` on every spawn and again on every
//! change.
//!
//! # What this file decides
//!
//! - which folders a person may not grant ([`refusal`]): the filesystem root,
//!   the home folder and any folder holding it, system folders, hidden folders
//!   of the home folder, any folder that holds or sits inside the project (its
//!   data folder included) or another Sovrium app's project, and the shell's
//!   own settings and application (the grant store included, so the engine can
//!   never be handed its own permissions);
//! - whether a grant still holds where it leads now ([`still_grantable`]): a
//!   granted folder later replaced by a link is judged by where the link goes;
//! - which file an `open` request names ([`resolve_open_file`]): granted,
//!   present, inside its folder once links are resolved, a regular file with
//!   no execute bit, of a type on the allowlist (ADR-115 D6);
//! - what the settings window lists ([`folder_rows`]).
//!
//! The picker and the store are reached through `computer_host`; everything
//! here is a pure function of paths and the filesystem, tested against real
//! temporary folders.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::computer::{is_folder_name, is_open_file_type, FolderBinding};

// ---------------------------------------------------------------------------
// The stored grant
// ---------------------------------------------------------------------------

/// One grant as the store keeps it, under its folder name.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredGrant {
    /// The folder the person picked, canonical at the time of the grant.
    pub path: String,
    /// Fields a later shell may add, kept as they were.
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// Read an app's `folders` leniently: an entry whose name is not a folder name
/// or whose value is not a grant is dropped, so one bad entry never makes the
/// whole store unreadable (which would turn every app's switch back on).
pub fn lenient<'de, D>(deserializer: D) -> Result<BTreeMap<String, StoredGrant>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = Value::deserialize(deserializer)?;
    let Value::Object(entries) = raw else {
        return Ok(BTreeMap::new());
    };
    Ok(entries
        .into_iter()
        .filter(|(name, _)| is_folder_name(name))
        .filter_map(|(name, value)| {
            serde_json::from_value::<StoredGrant>(value)
                .ok()
                .filter(|grant| Path::new(&grant.path).is_absolute())
                .map(|grant| (name, grant))
        })
        .collect())
}

/// The bindings an engine receives, in name order.
pub fn bindings(grants: &BTreeMap<String, StoredGrant>) -> Vec<FolderBinding> {
    grants
        .iter()
        .map(|(name, grant)| FolderBinding {
            name: name.clone(),
            path: grant.path.clone(),
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Folders a person may not grant
// ---------------------------------------------------------------------------

/// Why a picked folder is refused. The settings window words each one
/// (`desktop/src/copy.ts`); the tags are the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum GrantRefusal {
    /// The filesystem root, or a drive's root on Windows.
    Root,
    /// The home folder itself, or a folder holding it (`/Users`).
    Home,
    /// A folder of the operating system, or inside one.
    System,
    /// A hidden folder of the home folder (`~/.ssh`, `~/.config`), or inside
    /// one: where programs keep keys and settings.
    Hidden,
    /// The app's own project folder, its data folder, or a folder holding
    /// either.
    Project,
    /// The desktop app's own settings, the grant store included, or the
    /// desktop application itself (its bundle).
    Settings,
    /// Another Sovrium app's project folder (one this computer has opened, or
    /// any folder holding a `.sovrium` data folder), or a folder holding or
    /// inside one: its configuration and data are that app's, never this one's.
    OtherApp,
    /// One more grant would make the set too long to send to the engine in one
    /// line of the channel (`computer::grants_fit`). Remove a folder first.
    TooMany,
    /// The picked folder could not be read as a folder.
    Unavailable,
}

/// What a picked folder is checked against. Built from this computer by
/// [`Protected::here`]; built by hand in tests.
#[derive(Debug, Clone, Default)]
pub struct Protected {
    pub home: Option<PathBuf>,
    /// Refused, and everything inside them.
    pub system: Vec<PathBuf>,
    /// Refused themselves, the folders inside them allowed (`/Volumes`,
    /// `/home`: a drive or a person's folder is fine, the list of them is not).
    pub system_exact: Vec<PathBuf>,
    pub project: PathBuf,
    /// The shell's own directories (config, data): the grant store is there.
    /// The application's own bundle is one of them.
    pub shell: Vec<PathBuf>,
    /// Other Sovrium apps' project folders this computer knows (the recent
    /// projects and the apps of the grant store), canonical.
    pub other_projects: Vec<PathBuf>,
}

/// A path as the filesystem resolves it, or as given when it does not exist,
/// so a system folder missing on this machine still refuses its own spelling.
fn real(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// `a` is `b` or inside it, compared component by component.
fn within(a: &Path, b: &Path) -> bool {
    a.starts_with(b)
}

impl Protected {
    /// The protected folders of this computer, for `project`. `shell_dirs` are
    /// the shell's own directories; the application bundle is added here.
    /// `other_projects` are the other apps' folders the shell knows.
    pub fn here(project: &Path, shell_dirs: &[PathBuf], other_projects: &[PathBuf]) -> Self {
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
            .map(PathBuf::from)
            .filter(|home| home.is_absolute());
        let (system, system_exact) = system_folders(home.as_deref());
        Self {
            home: home.as_deref().map(real),
            system: system.iter().map(|p| real(p)).collect(),
            system_exact: system_exact.iter().map(|p| real(p)).collect(),
            project: real(project),
            shell: shell_dirs
                .iter()
                .cloned()
                .chain(application_dir())
                .map(|p| real(&p))
                .collect(),
            other_projects: other_projects
                .iter()
                .map(|p| real(p))
                .filter(|p| *p != real(project))
                .collect(),
        }
    }
}

/// The folder the running application lives in: its `.app` bundle on macOS,
/// else the folder of its executable. A grant there would hand the engine the
/// shell's own code.
fn application_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let bundle = exe
        .ancestors()
        .find(|dir| dir.extension().is_some_and(|ext| ext == "app"));
    bundle
        .map(Path::to_path_buf)
        .or_else(|| exe.parent().map(Path::to_path_buf))
}

/// The data folder every Sovrium project holds (`settings::ProjectRef`).
const DATA_FOLDER: &str = ".sovrium";

#[cfg(target_os = "macos")]
fn system_folders(home: Option<&Path>) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let mut system: Vec<PathBuf> = [
        "/System",
        "/Library",
        "/Applications",
        "/bin",
        "/sbin",
        "/usr",
        "/private",
        "/etc",
        "/var",
        "/tmp",
        "/opt",
        "/cores",
        "/dev",
    ]
    .iter()
    .map(PathBuf::from)
    .collect();
    if let Some(home) = home {
        system.push(home.join("Library"));
        system.push(home.join("Applications"));
    }
    let exact = ["/Users", "/Volumes", "/Network"]
        .iter()
        .map(PathBuf::from)
        .collect();
    (system, exact)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn system_folders(_home: Option<&Path>) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let system = [
        "/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/libx32", "/opt", "/proc",
        "/root", "/run", "/sbin", "/snap", "/srv", "/sys", "/usr", "/var", "/tmp",
    ]
    .iter()
    .map(PathBuf::from)
    .collect();
    let exact = ["/home", "/media", "/mnt"]
        .iter()
        .map(PathBuf::from)
        .collect();
    (system, exact)
}

#[cfg(windows)]
fn system_folders(_home: Option<&Path>) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let from_env = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let system = [
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramData",
        "APPDATA",
        "LOCALAPPDATA",
    ]
    .iter()
    .filter_map(|name| from_env(name))
    .collect();
    let exact = from_env("SystemDrive")
        .map(|drive| vec![drive.join("\\Users")])
        .unwrap_or_default();
    (system, exact)
}

/// Why `folder` may not be granted, or `None` when it may. `folder` is the
/// picked folder, canonical.
pub fn refusal(folder: &Path, protected: &Protected) -> Option<GrantRefusal> {
    if folder.parent().is_none() {
        return Some(GrantRefusal::Root);
    }
    if let Some(home) = &protected.home {
        if within(home, folder) {
            return Some(GrantRefusal::Home);
        }
        if let Ok(inside) = folder.strip_prefix(home) {
            let first = inside.components().next();
            if first.is_some_and(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
                return Some(GrantRefusal::Hidden);
            }
        }
    }
    if protected.system.iter().any(|s| within(folder, s))
        || protected.system_exact.iter().any(|s| folder == s)
    {
        return Some(GrantRefusal::System);
    }
    if within(folder, &protected.project) || within(&protected.project, folder) {
        return Some(GrantRefusal::Project);
    }
    if protected
        .shell
        .iter()
        .any(|dir| within(folder, dir) || within(dir, folder))
    {
        return Some(GrantRefusal::Settings);
    }
    if protected
        .other_projects
        .iter()
        .any(|dir| within(folder, dir) || within(dir, folder))
        || folder.join(DATA_FOLDER).is_dir()
    {
        return Some(GrantRefusal::OtherApp);
    }
    None
}

/// Whether a stored grant still holds where its folder leads now.
///
/// The path was canonical when it was granted. If it resolves elsewhere now,
/// a folder on the way was replaced by a link, and the grant is judged by
/// where the link goes, with every refusal of [`refusal`]: a granted folder
/// swapped for a link to the home folder or the disk is refused, never
/// followed (the engine judges a grant the same way at each use). A folder
/// that is not there at all (a disconnected drive) still holds: `open` and
/// the engine answer `folder_unavailable` for it until it is back.
pub fn still_grantable(grant: &StoredGrant, protected: &Protected) -> bool {
    match std::fs::canonicalize(&grant.path) {
        Ok(now) => refusal(&now, protected).is_none(),
        Err(_) => true,
    }
}

/// Check a folder the picker returned: its canonical path, or why it is
/// refused.
pub fn check_picked(picked: &Path, protected: &Protected) -> Result<PathBuf, GrantRefusal> {
    let folder = std::fs::canonicalize(picked).map_err(|_| GrantRefusal::Unavailable)?;
    if !folder.is_dir() {
        return Err(GrantRefusal::Unavailable);
    }
    match refusal(&folder, protected) {
        Some(why) => Err(why),
        None => Ok(folder),
    }
}

// ---------------------------------------------------------------------------
// The file an `open` request names
// ---------------------------------------------------------------------------

/// Why the shell does not open a file, with the family code of each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenRefusal {
    /// `folder_not_bound`: no folder is granted under that name.
    NotBound,
    /// `folder_unavailable`: the granted folder is not there or not a folder.
    Unavailable,
    /// `file_not_found`: nothing at that path in the folder.
    NotFound,
    /// `path_refused`: the path leads out of the folder through a link.
    Outside,
    /// `file_type_refused`: a link, a folder or a special file, a file with an
    /// execute bit, or a type off the allowlist.
    Type,
    /// `path_refused`: the granted folder now leads, through a link, to a
    /// folder no grant may reach ([`still_grantable`]).
    Moved,
    /// `computer_permission_denied`: the system did not let the shell look.
    Permission,
}

impl OpenRefusal {
    pub fn code(self) -> &'static str {
        match self {
            Self::NotBound => "folder_not_bound",
            Self::Unavailable => "folder_unavailable",
            Self::NotFound => "file_not_found",
            Self::Outside | Self::Moved => "path_refused",
            Self::Type => "file_type_refused",
            Self::Permission => "computer_permission_denied",
        }
    }
}

fn io_refusal(error: &std::io::Error, otherwise: OpenRefusal) -> OpenRefusal {
    match error.kind() {
        ErrorKind::PermissionDenied => OpenRefusal::Permission,
        ErrorKind::NotFound => otherwise,
        _ => otherwise,
    }
}

/// The real path of the file `open` names in `folder`, or why it is refused.
///
/// `path` has passed `computer::check_request` (plain and relative). The
/// checks, in order: the name is granted; its folder is there; where it leads
/// now may still be granted ([`still_grantable`]); the file is there; it is not a link itself (a link is never followed, ADR-115 D5 item
/// 5); once every link on the way is resolved it is still inside the folder;
/// it is a regular file without an execute bit; its type is on the allowlist.
///
/// Residual: the file is opened by path after these checks, so a process of
/// the same user that swaps it in between can change what opens. That process
/// is out of scope (ADR-115 D4), and the shell never creates such a link.
pub fn resolve_open_file(
    grants: &BTreeMap<String, StoredGrant>,
    protected: &Protected,
    folder: &str,
    path: &str,
) -> Result<PathBuf, OpenRefusal> {
    let grant = grants.get(folder).ok_or(OpenRefusal::NotBound)?;
    let root =
        std::fs::canonicalize(&grant.path).map_err(|e| io_refusal(&e, OpenRefusal::Unavailable))?;
    if !root.is_dir() {
        return Err(OpenRefusal::Unavailable);
    }
    if refusal(&root, protected).is_some() {
        return Err(OpenRefusal::Moved);
    }
    let target = path
        .split(['/', '\\'])
        .fold(root.clone(), |acc, segment| acc.join(segment));
    let leaf =
        std::fs::symlink_metadata(&target).map_err(|e| io_refusal(&e, OpenRefusal::NotFound))?;
    if leaf.file_type().is_symlink() {
        return Err(OpenRefusal::Type);
    }
    let resolved =
        std::fs::canonicalize(&target).map_err(|e| io_refusal(&e, OpenRefusal::NotFound))?;
    if !within(&resolved, &root) {
        return Err(OpenRefusal::Outside);
    }
    if !leaf.file_type().is_file() || has_execute_bit(&leaf) {
        return Err(OpenRefusal::Type);
    }
    let name = resolved
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !is_open_file_type(&name) {
        return Err(OpenRefusal::Type);
    }
    Ok(resolved)
}

#[cfg(unix)]
fn has_execute_bit(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn has_execute_bit(_meta: &std::fs::Metadata) -> bool {
    false
}

// ---------------------------------------------------------------------------
// What the settings window lists
// ---------------------------------------------------------------------------

/// One folder name as the settings window shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderRow {
    /// The name the config uses: the app's word, display text only.
    pub name: String,
    /// Whether the app's config uses it, as its engine last said.
    pub used: bool,
    /// The folder the person picked for it, when there is one.
    pub path: Option<String>,
    /// Whether that folder is there now (a drive may be disconnected).
    pub available: bool,
}

/// The settings window's list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderList {
    /// Whether the app's engine has said which names its config uses since
    /// the shell started. `false` while it has not run yet: the list then
    /// holds the granted names only.
    pub known: bool,
    pub folders: Vec<FolderRow>,
}

/// Every name the config uses, then every other granted name (a grant the
/// config no longer uses, which the person may revoke), each once.
pub fn folder_rows(used: Option<&[String]>, grants: &BTreeMap<String, StoredGrant>) -> FolderList {
    let mut rows: Vec<FolderRow> = Vec::new();
    let row = |name: &str, used: bool| {
        let path = grants.get(name).map(|g| g.path.clone());
        let available = path.as_deref().is_some_and(|p| Path::new(p).is_dir());
        FolderRow {
            name: name.to_string(),
            used,
            path,
            available,
        }
    };
    for name in used.unwrap_or_default() {
        if !rows.iter().any(|r| &r.name == name) {
            rows.push(row(name, true));
        }
    }
    for name in grants.keys() {
        if !rows.iter().any(|r| &r.name == name) {
            rows.push(row(name, false));
        }
    }
    FolderList {
        known: used.is_some(),
        folders: rows,
    }
}

/// The names of a `folders` frame the shell keeps: folder names only, each
/// once, in the engine's order. A name outside the grammar is the engine
/// breaking the contract; it is dropped, never shown.
pub fn usable_names(names: Vec<String>) -> (Vec<String>, usize) {
    let total = names.len();
    let mut kept: Vec<String> = Vec::new();
    for name in names {
        if is_folder_name(&name) && !kept.contains(&name) {
            kept.push(name);
        }
    }
    let dropped = total - kept.len();
    (kept, dropped)
}

#[cfg(test)]
#[path = "folder_grants_tests.rs"]
mod tests;
