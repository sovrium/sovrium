// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Tests of the folder grants against real temporary folders: the refusals of
//! a picked folder, the file an `open` names, and the settings list.

use super::*;
use std::fs;

/// A temporary tree of its own, removed when dropped.
struct Tree(PathBuf);

impl Tree {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "sovrium-grants-{tag}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(fs::canonicalize(&dir).unwrap())
    }

    fn dir(&self, rel: &str) -> PathBuf {
        let path = self.0.join(rel);
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn file(&self, rel: &str, mode: u32) -> PathBuf {
        let path = self.0.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"x").unwrap();
        set_mode(&path, mode);
        path
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: u32) {}

fn protected(tree: &Tree) -> Protected {
    Protected {
        home: Some(tree.dir("home")),
        system: vec![tree.dir("sys"), tree.dir("home/Library")],
        system_exact: vec![tree.dir("vols")],
        project: tree.dir("home/apps/crm"),
        shell: vec![tree.dir("home/Library/Application Support/com.sovrium.desktop")],
        other_projects: vec![tree.dir("home/apps/books")],
    }
}

fn grants(entries: &[(&str, &Path)]) -> BTreeMap<String, StoredGrant> {
    entries
        .iter()
        .map(|(name, path)| {
            (
                name.to_string(),
                StoredGrant {
                    path: path.to_string_lossy().into_owned(),
                    rest: Map::new(),
                },
            )
        })
        .collect()
}

// --- Folders a person may not grant ----------------------------------------

#[test]
fn an_ordinary_folder_of_the_person_is_granted() {
    let tree = Tree::new("ok");
    let p = protected(&tree);
    let invoices = tree.dir("home/Documents/Invoices");
    assert_eq!(refusal(&invoices, &p), None);
    assert_eq!(check_picked(&invoices, &p), Ok(invoices.clone()));
    let drive = tree.dir("vols/USB/Scans");
    assert_eq!(refusal(&drive, &p), None, "a folder on a drive is fine");
    assert_eq!(
        refusal(&tree.dir("vols/USB"), &p),
        None,
        "a drive's root too"
    );
}

#[test]
fn the_root_the_home_and_what_holds_it_are_refused() {
    let tree = Tree::new("home");
    let p = protected(&tree);
    assert_eq!(refusal(Path::new("/"), &p), Some(GrantRefusal::Root));
    assert_eq!(refusal(&tree.dir("home"), &p), Some(GrantRefusal::Home));
    assert_eq!(
        refusal(&tree.0, &p),
        Some(GrantRefusal::Home),
        "a folder holding the home"
    );
}

#[test]
fn system_folders_and_everything_inside_them_are_refused() {
    let tree = Tree::new("sys");
    let p = protected(&tree);
    assert_eq!(refusal(&tree.dir("sys"), &p), Some(GrantRefusal::System));
    assert_eq!(
        refusal(&tree.dir("sys/bin/x"), &p),
        Some(GrantRefusal::System)
    );
    assert_eq!(refusal(&tree.dir("vols"), &p), Some(GrantRefusal::System));
    assert_eq!(
        refusal(&tree.dir("home/Library/Mail"), &p),
        Some(GrantRefusal::System)
    );
}

#[test]
fn hidden_folders_of_the_home_are_refused() {
    let tree = Tree::new("hidden");
    let p = protected(&tree);
    assert_eq!(
        refusal(&tree.dir("home/.ssh"), &p),
        Some(GrantRefusal::Hidden)
    );
    assert_eq!(
        refusal(&tree.dir("home/.config/x"), &p),
        Some(GrantRefusal::Hidden)
    );
    assert_eq!(
        refusal(&tree.dir("home/Documents/.drafts"), &p),
        None,
        "only the home's own hidden folders"
    );
}

#[test]
fn the_project_its_data_and_what_holds_them_are_refused() {
    let tree = Tree::new("project");
    let p = protected(&tree);
    assert_eq!(
        refusal(&tree.dir("home/apps/crm"), &p),
        Some(GrantRefusal::Project)
    );
    assert_eq!(
        refusal(&tree.dir("home/apps/crm/.sovrium"), &p),
        Some(GrantRefusal::Project)
    );
    assert_eq!(
        refusal(&tree.dir("home/apps/crm/exports"), &p),
        Some(GrantRefusal::Project)
    );
    assert_eq!(
        refusal(&tree.dir("home/apps"), &p),
        Some(GrantRefusal::Project)
    );
    assert_eq!(
        refusal(&tree.dir("home/apps-other"), &p),
        None,
        "a prefix is not a parent"
    );
}

#[test]
fn the_shells_own_settings_are_refused() {
    let tree = Tree::new("shell");
    let mut p = protected(&tree);
    p.system.clear();
    let store = tree.dir("home/Library/Application Support/com.sovrium.desktop");
    assert_eq!(refusal(&store, &p), Some(GrantRefusal::Settings));
    assert_eq!(
        refusal(&tree.dir("home/Library/Application Support"), &p),
        Some(GrantRefusal::Settings),
        "a folder holding the store"
    );
}

#[test]
fn a_picked_folder_that_is_gone_or_a_file_is_unavailable() {
    let tree = Tree::new("gone");
    let p = protected(&tree);
    assert_eq!(
        check_picked(&tree.0.join("home/nope"), &p),
        Err(GrantRefusal::Unavailable)
    );
    let file = tree.file("home/a.pdf", 0o644);
    assert_eq!(check_picked(&file, &p), Err(GrantRefusal::Unavailable));
}

#[cfg(unix)]
#[test]
fn a_picked_link_is_checked_where_it_leads() {
    let tree = Tree::new("pick-link");
    let p = protected(&tree);
    let link = tree.0.join("home/Desktop-link");
    std::os::unix::fs::symlink(tree.dir("home/apps/crm"), &link).unwrap();
    assert_eq!(check_picked(&link, &p), Err(GrantRefusal::Project));
}

#[test]
fn the_refusal_tags_are_the_wire() {
    let tags: Vec<String> = [
        GrantRefusal::Root,
        GrantRefusal::Home,
        GrantRefusal::System,
        GrantRefusal::Hidden,
        GrantRefusal::Project,
        GrantRefusal::Settings,
        GrantRefusal::Unavailable,
        GrantRefusal::OtherApp,
        GrantRefusal::TooMany,
    ]
    .iter()
    .map(|r| {
        serde_json::to_value(r)
            .unwrap()
            .as_str()
            .unwrap()
            .to_string()
    })
    .collect();
    assert_eq!(
        tags,
        [
            "root",
            "home",
            "system",
            "hidden",
            "project",
            "settings",
            "unavailable",
            "other-app",
            "too-many"
        ]
    );
}

// --- The file an `open` names ------------------------------------------------

#[test]
fn a_document_inside_a_granted_folder_opens() {
    let tree = Tree::new("open-ok");
    let folder = tree.dir("Invoices");
    let file = tree.file("Invoices/2026/acme.PDF", 0o644);
    let g = grants(&[("invoices", &folder)]);
    assert_eq!(
        resolve_open_file(&g, &protected(&tree), "invoices", "2026/acme.PDF"),
        Ok(file)
    );
}

#[test]
fn each_refusal_has_its_code() {
    let tree = Tree::new("open-codes");
    let folder = tree.dir("Invoices");
    tree.file("Invoices/run.sh.pdf", 0o755);
    tree.file("Invoices/notes.html", 0o644);
    tree.file("Invoices/noext", 0o644);
    tree.dir("Invoices/sub.pdf");
    let g = grants(&[("invoices", &folder), ("gone", &tree.0.join("missing"))]);
    let code = |folder: &str, path: &str| {
        resolve_open_file(&g, &protected(&tree), folder, path).map_err(|r| r.code())
    };
    assert_eq!(code("scans", "a.pdf"), Err("folder_not_bound"));
    assert_eq!(code("gone", "a.pdf"), Err("folder_unavailable"));
    assert_eq!(code("invoices", "nope.pdf"), Err("file_not_found"));
    assert_eq!(code("invoices", "notes.html"), Err("file_type_refused"));
    assert_eq!(code("invoices", "noext"), Err("file_type_refused"));
    assert_eq!(
        code("invoices", "sub.pdf"),
        Err("file_type_refused"),
        "a folder"
    );
    #[cfg(unix)]
    assert_eq!(
        code("invoices", "run.sh.pdf"),
        Err("file_type_refused"),
        "an execute bit"
    );
}

#[test]
fn a_granted_folder_that_is_a_file_is_unavailable() {
    let tree = Tree::new("open-file-root");
    let file = tree.file("a.pdf", 0o644);
    let g = grants(&[("invoices", &file)]);
    assert_eq!(
        resolve_open_file(&g, &protected(&tree), "invoices", "a.pdf").map_err(OpenRefusal::code),
        Err("folder_unavailable")
    );
}

#[cfg(unix)]
#[test]
fn a_link_is_never_followed_and_a_path_through_one_stays_inside() {
    use std::os::unix::fs::symlink;
    let tree = Tree::new("open-links");
    let folder = tree.dir("Invoices");
    let outside = tree.file("secret/keys.pdf", 0o644);
    tree.file("Invoices/inner/real.pdf", 0o644);
    symlink(&outside, folder.join("leaf.pdf")).unwrap();
    symlink(tree.0.join("secret"), folder.join("escape")).unwrap();
    symlink(folder.join("inner"), folder.join("alias")).unwrap();
    let g = grants(&[("invoices", &folder)]);
    let code = |path: &str| {
        resolve_open_file(&g, &protected(&tree), "invoices", path).map_err(OpenRefusal::code)
    };
    assert_eq!(
        code("leaf.pdf"),
        Err("file_type_refused"),
        "a link at the leaf"
    );
    assert_eq!(
        code("escape/keys.pdf"),
        Err("path_refused"),
        "out through a link"
    );
    assert_eq!(
        code("alias/real.pdf").map(|p| p.ends_with("inner/real.pdf")),
        Ok(true),
        "a link that stays inside the folder"
    );
}

#[cfg(unix)]
#[test]
fn a_granted_folder_reached_through_a_link_is_resolved_first() {
    let tree = Tree::new("open-root-link");
    let real_folder = tree.dir("Real");
    let file = tree.file("Real/a.pdf", 0o644);
    let link = tree.0.join("Linked");
    std::os::unix::fs::symlink(&real_folder, &link).unwrap();
    let g = grants(&[("invoices", &link)]);
    assert_eq!(
        resolve_open_file(&g, &protected(&tree), "invoices", "a.pdf"),
        Ok(file)
    );
}

// --- The store and the list --------------------------------------------------

#[test]
fn a_bad_folders_entry_is_dropped_never_the_store() {
    #[derive(Deserialize)]
    struct Entry {
        #[serde(default, deserialize_with = "lenient")]
        folders: BTreeMap<String, StoredGrant>,
    }
    // A whole path on the system the test runs on, so that "Bad Name" is
    // dropped for its name and "relative" alone for its path.
    let folder = if cfg!(windows) {
        "C:\\Users\\a\\Invoices"
    } else {
        "/Users/a/Invoices"
    };
    let entry: Entry = serde_json::from_value(serde_json::json!({
        "folders": {
            "invoices": { "path": folder, "note": "kept" },
            "Bad Name": { "path": folder },
            "relative": { "path": "x/y" },
            "scans": 42
        }
    }))
    .unwrap();
    assert_eq!(entry.folders.keys().collect::<Vec<_>>(), ["invoices"]);
    assert_eq!(entry.folders["invoices"].rest["note"], "kept");
    let entry: Entry = serde_json::from_value(serde_json::json!({ "folders": [1, 2] })).unwrap();
    assert!(entry.folders.is_empty());
}

#[test]
fn the_list_holds_the_used_names_then_the_other_grants() {
    let tree = Tree::new("list");
    let folder = tree.dir("Invoices");
    let g = grants(&[("invoices", &folder), ("old", &tree.0.join("gone"))]);
    let used = vec!["scans".to_string(), "invoices".to_string()];
    let list = folder_rows(Some(&used), &g);
    assert!(list.known);
    let shown: Vec<(&str, bool, bool, bool)> = list
        .folders
        .iter()
        .map(|r| (r.name.as_str(), r.used, r.path.is_some(), r.available))
        .collect();
    assert_eq!(
        shown,
        [
            ("scans", true, false, false),
            ("invoices", true, true, true),
            ("old", false, true, false),
        ]
    );
    let unknown = folder_rows(None, &g);
    assert!(!unknown.known);
    assert_eq!(unknown.folders.len(), 2);
}

#[test]
fn only_folder_names_are_kept_from_the_engine_each_once() {
    let (kept, dropped) = usable_names(vec![
        "invoices".into(),
        "Invoices".into(),
        "../etc".into(),
        "invoices".into(),
        "scans".into(),
    ]);
    assert_eq!(kept, ["invoices", "scans"]);
    assert_eq!(dropped, 3);
}

#[test]
fn bindings_follow_the_store_in_name_order() {
    let g = grants(&[("scans", Path::new("/b")), ("invoices", Path::new("/a"))]);
    let b = bindings(&g);
    assert_eq!(b[0].name, "invoices");
    assert_eq!(b[1].path, "/b");
}

// --- Grants judged where they lead now (ADR-115, Revision 2) ------------------

#[test]
fn another_apps_project_and_what_holds_or_sits_in_it_are_refused() {
    let tree = Tree::new("other-app");
    let p = protected(&tree);
    // Known to this computer (a recent project, or an app of the grant store).
    let books = tree.dir("home/apps/books");
    assert_eq!(refusal(&books, &p), Some(GrantRefusal::OtherApp));
    assert_eq!(
        refusal(&tree.dir("home/apps/books/assets"), &p),
        Some(GrantRefusal::OtherApp)
    );
    assert_eq!(
        refusal(&tree.dir("home/apps"), &p),
        Some(GrantRefusal::Project),
        "holds this app too"
    );
    // Never opened here, but holding a Sovrium data folder.
    let stranger = tree.dir("home/Downloads/someone-app");
    tree.dir("home/Downloads/someone-app/.sovrium");
    assert_eq!(refusal(&stranger, &p), Some(GrantRefusal::OtherApp));
    assert_eq!(refusal(&tree.dir("home/Documents/Invoices"), &p), None);
}

#[test]
fn the_application_itself_is_one_of_the_shells_folders() {
    let here = Protected::here(Path::new("/nonexistent/project"), &[], &[]);
    let exe = std::env::current_exe().unwrap();
    let exe_dir = std::fs::canonicalize(exe.parent().unwrap()).unwrap();
    assert!(
        here.shell.iter().any(|dir| exe_dir.starts_with(dir)),
        "{:?} not in {:?}",
        exe_dir,
        here.shell
    );
    assert_eq!(refusal(&exe_dir, &here), Some(GrantRefusal::Settings));
}

#[cfg(unix)]
#[test]
fn a_granted_folder_swapped_for_a_link_is_judged_where_the_link_goes() {
    use std::os::unix::fs::symlink;
    let tree = Tree::new("swapped");
    let p = protected(&tree);
    let invoices = tree.dir("home/Documents/Invoices");
    tree.file("home/Documents/Invoices/a.pdf", 0o644);
    tree.file("home/.ssh/id.pdf", 0o644);
    let g = grants(&[("invoices", &invoices)]);
    assert!(still_grantable(&g["invoices"], &p));
    assert!(resolve_open_file(&g, &p, "invoices", "a.pdf").is_ok());
    // The granted folder is replaced by a link to a hidden folder of the home.
    fs::remove_dir_all(&invoices).unwrap();
    symlink(tree.0.join("home/.ssh"), &invoices).unwrap();
    assert!(!still_grantable(&g["invoices"], &p));
    assert_eq!(
        resolve_open_file(&g, &p, "invoices", "id.pdf").map_err(OpenRefusal::code),
        Err("path_refused")
    );
    assert_eq!(
        resolve_open_file(&g, &p, "invoices", "id.pdf"),
        Err(OpenRefusal::Moved)
    );
}

#[test]
fn a_grant_whose_folder_is_gone_still_holds_until_it_is_back() {
    let tree = Tree::new("gone-holds");
    let g = grants(&[("invoices", &tree.0.join("Volumes-Archive/Invoices"))]);
    assert!(still_grantable(&g["invoices"], &protected(&tree)));
}
