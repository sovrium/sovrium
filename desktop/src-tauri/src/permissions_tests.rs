// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The three lists of this shell's commands are one list: the
//! `generate_handler!` of lib.rs, the app manifest of build.rs, and the
//! `allow-` permissions of the capability. A command in one and not the others
//! is either unreachable or reachable without a grant; both fail here.

use std::collections::BTreeSet;

const LIB: &str = include_str!("lib.rs");
const BUILD: &str = include_str!("../build.rs");
const CAPABILITY: &str = include_str!("../capabilities/default.json");
const PANEL: &str = include_str!("../capabilities/panel.json");

/// Every source file that can declare a command, for the signature scan below.
const SOURCES: &[(&str, &str)] = &[
    ("app_pane.rs", include_str!("app_pane.rs")),
    ("app_windows.rs", include_str!("app_windows.rs")),
    ("apps_menu.rs", include_str!("apps_menu.rs")),
    ("builders.rs", include_str!("builders.rs")),
    ("commands.rs", include_str!("commands.rs")),
    ("local_models.rs", include_str!("local_models.rs")),
    ("own_runtime.rs", include_str!("own_runtime.rs")),
    ("start_doors.rs", include_str!("start_doors.rs")),
    ("app_secrets.rs", include_str!("app_secrets.rs")),
    ("machine.rs", include_str!("machine.rs")),
    ("updater.rs", include_str!("updater.rs")),
];

fn handler_commands() -> BTreeSet<String> {
    let start = LIB
        .find("generate_handler![")
        .expect("lib.rs registers commands");
    let block = &LIB[start..start + LIB[start..].find("])").expect("the list ends")];
    block
        .lines()
        .filter_map(|line| line.trim().strip_suffix(','))
        .filter_map(|path| path.rsplit("::").next())
        .filter(|name| name.chars().all(|c| c.is_ascii_lowercase() || c == '_'))
        .map(str::to_string)
        .collect()
}

fn manifest_commands() -> BTreeSet<String> {
    let start = BUILD
        .find("APP_COMMANDS: &[&str] = &[")
        .expect("build.rs lists commands");
    let block = &BUILD[start..start + BUILD[start..].find("];").expect("the list ends")];
    block
        .lines()
        .filter_map(|line| {
            line.trim()
                .strip_prefix('"')?
                .strip_suffix("\",")
                .map(str::to_string)
        })
        .collect()
}

fn capability() -> serde_json::Value {
    serde_json::from_str(CAPABILITY).expect("the capability is JSON")
}

fn panel() -> serde_json::Value {
    serde_json::from_str(PANEL).expect("the panel capability is JSON")
}

fn granted(cap: &serde_json::Value) -> BTreeSet<String> {
    cap["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|p| p.as_str()?.strip_prefix("allow-"))
        .map(|p| p.replace('-', "_"))
        .collect()
}

fn webviews(cap: &serde_json::Value) -> Vec<String> {
    cap["webviews"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|w| w.as_str().map(str::to_string))
        .collect()
}

#[test]
fn every_command_is_registered_declared_and_granted_once() {
    let handler = handler_commands();
    assert!(
        handler.len() > 40,
        "the parse found {} commands",
        handler.len()
    );
    assert_eq!(handler, manifest_commands(), "lib.rs and build.rs disagree");
    let shell = granted(&capability());
    let panel_only = granted(&panel());
    assert!(shell.is_disjoint(&panel_only), "a command is granted twice");
    let all: BTreeSet<String> = shell.union(&panel_only).cloned().collect();
    assert_eq!(handler, all, "lib.rs and the capabilities disagree");
}

#[test]
fn the_capability_names_webviews_and_never_an_app_pane() {
    let cap = capability();
    assert!(
        cap.get("windows").is_none(),
        "scoped by window would cover the pane"
    );
    assert!(
        cap.get("remote").is_none(),
        "a remote origin would reach every command"
    );
    let mut all = webviews(&cap);
    all.extend(webviews(&panel()));
    assert!(all.iter().any(|w| w == "main"));
    for pattern in &all {
        let glob = glob_like(pattern);
        assert!(!glob("pane-main"), "{pattern} matches an app pane");
        assert!(!glob("pane-app-2"), "{pattern} matches an app pane");
    }
    assert!(all.iter().any(|p| glob_like(p)("app-2")));
}

/// The `*` globs a capability uses, enough for this test.
fn glob_like(pattern: &str) -> impl Fn(&str) -> bool + '_ {
    move |label: &str| match pattern.split_once('*') {
        None => label == pattern,
        Some((head, tail)) => {
            label.len() >= head.len() + tail.len()
                && label.starts_with(head)
                && label.ends_with(tail)
        }
    }
}

#[test]
fn only_a_panel_reaches_the_builder_the_pane_the_secrets_and_the_update() {
    let panel_only = granted(&panel());
    assert!(!panel_only.is_empty());
    let panel_family = |c: &String| {
        ["builder_", "app_pane_", "app_secret", "update_"]
            .iter()
            .any(|family| c.starts_with(family))
    };
    assert!(panel_only.iter().all(panel_family));
    assert!(granted(&capability()).iter().all(|c| !panel_family(c)));
    let panels = webviews(&panel());
    assert!(panel().get("remote").is_none());
    assert!(!panels.iter().any(|p| glob_like(p)("settings")));
    assert!(panels.iter().any(|p| glob_like(p)("main")));
    assert!(panels.iter().any(|p| glob_like(p)("app-3")));
}

#[test]
fn no_webview_may_open_links_through_the_opener_plugin() {
    // `opener:default` lets a page open any http, https, mailto or tel address
    // itself, around `open_external`'s allowlist. The shell's Rust calls the
    // opener directly, which needs no webview permission.
    for cap in [capability(), panel()] {
        for permission in cap["permissions"].as_array().unwrap() {
            let name = permission
                .as_str()
                .or_else(|| permission["identifier"].as_str())
                .unwrap_or_default();
            assert!(
                !name.starts_with("opener:"),
                "{name}: links leave through open_external only"
            );
        }
    }
}

#[test]
fn no_webview_may_reach_the_updater_plugin() {
    // With `updater:default` a page could look for an update, or install one,
    // around the person's setting. It asks through the `update_*` commands.
    for cap in [CAPABILITY, PANEL] {
        assert!(!cap.contains("\"updater:"));
    }
}

/// The names of the commands declared in `source` with a parameter named in
/// `names`: a `#[tauri::command]` attribute, then the `fn`'s parameter list.
fn commands_taking(source: &str, names: &[&str]) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for chunk in source.split("#[tauri::command]").skip(1) {
        let Some(start) = chunk.find("fn ") else {
            continue;
        };
        let rest = &chunk[start + 3..];
        let name: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
            .collect();
        let Some(open) = rest.find('(') else { continue };
        let Some(close) = rest.find(')') else {
            continue;
        };
        let params = &rest[open + 1..close.max(open + 1)];
        let takes = params.split(',').any(|param| {
            let ident = param.split(':').next().unwrap_or_default().trim();
            let ident = ident.trim_start_matches("mut ");
            names.contains(&ident)
        });
        if takes {
            out.insert(name);
        }
    }
    out
}

/// A parameter name that carries a place on the computer.
const PATH_PARAMS: [&str; 6] = [
    "dir",
    "parent_dir",
    "folder",
    "folder_path",
    "project_dir",
    "file",
];

/// The commands that take a folder path, all called by `main`'s own screens
/// and Settings (`main-view.ts`, `bridge.ts`), which are the shell's pages.
/// This list only shrinks: a new command picks its folder natively or takes an
/// app id, as `apps_open_existing` and `apps_open` do.
const PATH_COMMANDS_STILL_GRANTED: [&str; 5] = [
    "bundle_import",
    "claude_desktop_preview",
    "create_project",
    "forget_project",
    "open_project",
];

#[test]
fn the_path_scan_reads_every_file_that_declares_a_command() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        if name == "permissions_tests.rs" || !name.ends_with(".rs") {
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap();
        if text.contains("#[tauri::command]") {
            assert!(
                SOURCES.iter().any(|(file, _)| *file == name),
                "{name} declares a command: add it to SOURCES"
            );
        }
    }
}

#[test]
fn no_webview_may_call_a_command_taking_a_folder_path() {
    let taking: BTreeSet<String> = SOURCES
        .iter()
        .flat_map(|(_, source)| commands_taking(source, &PATH_PARAMS))
        .collect();
    // The scan sees the commands it must: otherwise it proves nothing.
    for known in PATH_COMMANDS_STILL_GRANTED {
        assert!(taking.contains(known), "the scan no longer sees {known}");
    }
    let granted: BTreeSet<String> = granted(&capability())
        .union(&granted(&panel()))
        .cloned()
        .collect();
    for command in taking.intersection(&granted) {
        assert!(
            PATH_COMMANDS_STILL_GRANTED.contains(&command.as_str()),
            "{command} takes a folder path from a page: pick it natively instead"
        );
    }
    assert!(
        !granted.contains("open_app_window") && !handler_commands().contains("open_app_window"),
        "open_app_window takes a path from a page; apps_open takes an id"
    );
}

#[test]
fn the_path_scan_reads_a_command_s_parameters() {
    let source = "#[tauri::command]\npub fn a<R: Runtime>(app: AppHandle<R>, dir: String) {}\n\
                  #[tauri::command]\npub async fn b(webview: Webview<R>, id: String) {}\n";
    assert_eq!(
        commands_taking(source, &PATH_PARAMS),
        BTreeSet::from(["a".to_string()])
    );
}
