// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! "Passwords and keys": the values an app's configuration asks for by name
//! (DEC-1955 point 4, shape a).
//!
//! # Where a value lives, and where it goes
//!
//! Each value is kept in the computer's keychain (`keys::Keychain`, under this
//! app's own service), filed under the app's id in "Your apps" and the
//! variable's name: [`account`]. It goes to ONE place: the environment of that
//! app's serving engine, at spawn ([`engine_secrets`], read by
//! `sidecar::spawn_engine`), placed before the shell's own variables so none
//! of them can be replaced by one. It never goes to a builder, a panel, a
//! file or a log. The panel writes one value and removes one; it is never
//! answered one: [`app_secrets_list`] says only whether each is set.
//!
//! Which names are set is kept beside, names only ([`SECRETS_INDEX_FILE`]),
//! because a keychain cannot be listed.
//!
//! A change restarts the app's engine when it runs, so the value takes effect
//! at once, as the `computer` switch does.
//!
//! # What the app asks for
//!
//! The names and the service each one is for come from the engine, read-only,
//! run in the app's folder ([`DECLARED_ARGS`]). The shell does not read the
//! configuration itself.
//!
//! # The scripted build
//!
//! The scripted build keeps its values in a test store, a file under the test
//! home, never in a keychain.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, Webview};
use tauri_plugin_store::StoreExt;

use crate::apps;
use crate::keys::{ApiKey, SecretStore};
use crate::settings::ProjectRef;
use crate::sidecar;
use crate::words::{self, Say};

/// The file the names that are set live in, by app id. Never a value.
pub const SECRETS_INDEX_FILE: &str = "secrets.json";
const INDEX_KEY: &str = "set";

/// The engine's read-only answer of the names an app's configuration asks
/// for: `[{ "name": "SMTP_PASSWORD", "service": "Sending emails" }]`.
pub const DECLARED_ARGS: [&str; 3] = ["env", "declared", "--json"];

/// The longest name kept.
pub const MAX_NAME_BYTES: usize = 128;

/// The longest value kept: a private key in PEM fits several times.
pub const MAX_VALUE_BYTES: usize = 16 * 1024;

/// Names the shell sets on its engine, or that decide where the engine
/// stores and runs, and the address it answers under: never taken from
/// "Passwords and keys".
const RESERVED: [&str; 11] = [
    "PORT",
    "PATH",
    "HOME",
    "USER",
    "SHELL",
    "TMPDIR",
    "DATABASE_URL",
    "STORAGE_PROVIDER",
    "STORAGE_LOCAL_DIRECTORY",
    "BASE_URL",
    "TRUSTED_PROXY_HOPS",
];

/// Families of names that steer the shell, the runtime, the loader, TLS or
/// the network route of the engine: never taken either. A name ending in
/// `_PROXY` is refused too ([`is_keepable_name`]).
const RESERVED_PREFIXES: [&str; 6] = ["SOVRIUM_", "DYLD_", "LD_", "BUN_", "NODE_", "SSL_"];

/// The keychain account of `name` for the app `app_id`.
pub fn account(app_id: &str, name: &str) -> String {
    format!("app-secret/{app_id}/{name}")
}

/// Whether `name` may be kept: an environment variable's shape, upper case,
/// and none the shell sets itself or that moves the engine's storage.
pub fn is_keepable_name(name: &str) -> bool {
    let mut chars = name.chars();
    let shaped = name.len() <= MAX_NAME_BYTES
        && chars.next().is_some_and(|c| c.is_ascii_uppercase())
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
    shaped
        && !RESERVED_PREFIXES
            .iter()
            .any(|prefix| name.starts_with(prefix))
        && !name.ends_with("_PROXY")
        && !RESERVED.contains(&name)
}

/// Whether `value` may be kept: not blank, not too long, one line or a PEM
/// block, no NUL.
pub fn is_keepable_value(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= MAX_VALUE_BYTES && !value.contains('\0')
}

/// The names set per app, names only.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretsIndex(pub BTreeMap<String, BTreeSet<String>>);

impl SecretsIndex {
    /// The names set for `app_id`.
    pub fn names(&self, app_id: &str) -> BTreeSet<String> {
        self.0.get(app_id).cloned().unwrap_or_default()
    }

    /// Record `name` as set, or not, for `app_id`.
    pub fn mark(&mut self, app_id: &str, name: &str, set: bool) {
        let names = self.0.entry(app_id.to_string()).or_default();
        if set {
            names.insert(name.to_string());
        } else {
            names.remove(name);
        }
        if names.is_empty() {
            self.0.remove(app_id);
        }
    }
}

fn load_index<R: Runtime>(app: &AppHandle<R>) -> SecretsIndex {
    app.store(SECRETS_INDEX_FILE)
        .ok()
        .and_then(|store| store.get(INDEX_KEY))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

fn save_index<R: Runtime>(app: &AppHandle<R>, index: &SecretsIndex) -> Result<(), String> {
    let store = app.store(SECRETS_INDEX_FILE).map_err(|e| e.to_string())?;
    store.set(
        INDEX_KEY,
        serde_json::to_value(index).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())
}

/// The store values are kept in: the keychain, or the scripted build's test
/// store ([`crate::keys::secret_store`]).
pub fn store_of<R: Runtime>(app: &AppHandle<R>) -> Box<dyn SecretStore + Send> {
    crate::keys::secret_store(app)
}

/// What the engine of the app in `dir` is given: each set name with its
/// value. Read at spawn, never logged. A value the store no longer has is
/// left out.
pub fn engine_secrets<R: Runtime>(
    app: &AppHandle<R>,
    dir: &std::path::Path,
) -> Vec<(OsString, OsString)> {
    let Some(app_id) = app_id_of(app, dir) else {
        return Vec::new();
    };
    let store = store_of(app);
    values_for(&*store, &app_id, &load_index(app).names(&app_id))
}

/// The values of `names` for `app_id` in `store`, as environment pairs.
pub fn values_for(
    store: &dyn SecretStore,
    app_id: &str,
    names: &BTreeSet<String>,
) -> Vec<(OsString, OsString)> {
    names
        .iter()
        .filter(|name| is_keepable_name(name))
        .filter_map(|name| match store.get(&account(app_id, name)) {
            Ok(Some(value)) => Some((OsString::from(name), OsString::from(value.expose()))),
            Ok(None) => None,
            Err(_) => {
                log::warn!("a password of this app could not be read from the keychain");
                None
            }
        })
        .collect()
}

fn app_id_of<R: Runtime>(app: &AppHandle<R>, dir: &std::path::Path) -> Option<String> {
    let list = apps::read_from(&apps::path(app).ok()?);
    list.by_folder(dir).map(|entry| entry.id.clone())
}

/// The app open in the calling window, with its id.
fn open_app<R: Runtime>(
    app: &AppHandle<R>,
    webview: &Webview<R>,
) -> Result<(String, String, ProjectRef), String> {
    let label = webview.label();
    if crate::app_pane::is_pane_label(label) {
        return Err("not available here".into());
    }
    let window = crate::commands::engine_window_of(label).to_string();
    let project = sidecar::snapshot_in(app, &window)
        .project
        .ok_or_else(|| words::say(app, Say::NoAppOpen))?;
    let id = app_id_of(app, &project.dir).ok_or_else(|| words::say(app, Say::NoAppOpen))?;
    Ok((window, id, project))
}

/// Restart the engine of `window` when it runs, so a change takes effect.
fn restart_if_running<R: Runtime>(app: &AppHandle<R>, window: String, project: ProjectRef) {
    let running = matches!(
        sidecar::snapshot_in(app, &window).state,
        sidecar::ShellState::Starting
            | sidecar::ShellState::Serving { .. }
            | sidecar::ShellState::Restarting { .. }
    );
    if running {
        let app = app.clone();
        std::thread::spawn(move || {
            if let Err(message) = sidecar::start_in(&app, &window, project) {
                log::warn!("the engine did not restart after a password changed: {message}");
            }
        });
    }
}

/// One name the app asks for, as the panel reads it: never a value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeclaredSecret {
    pub name: String,
    pub service: String,
    pub is_set: bool,
}

#[derive(Debug, Deserialize)]
struct EngineDeclared {
    name: String,
    #[serde(default)]
    service: Option<String>,
}

/// The engine's answer read into the panel's rows, each with whether it is
/// set. A name that cannot be kept is left out; the order is the engine's.
pub fn declared_from(stdout: &str, set: &BTreeSet<String>) -> Option<Vec<DeclaredSecret>> {
    let rows: Vec<EngineDeclared> = serde_json::from_str(stdout.trim()).ok()?;
    let mut seen = BTreeSet::new();
    Some(
        rows.into_iter()
            .filter(|row| is_keepable_name(&row.name) && seen.insert(row.name.clone()))
            .map(|row| DeclaredSecret {
                is_set: set.contains(&row.name),
                service: row.service.unwrap_or_default(),
                name: row.name,
            })
            .collect(),
    )
}

/// What the app `id` in `project` asks for now, read from its engine.
async fn declared_now<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    project: &ProjectRef,
) -> Result<Vec<DeclaredSecret>, String> {
    let args = DECLARED_ARGS.iter().map(|arg| (*arg).to_string()).collect();
    let answer = sidecar::run_engine_once(app, args, Some(project.dir.clone())).await;
    let set = load_index(app).names(id);
    match answer {
        Ok((true, stdout, _)) => {
            declared_from(&stdout, &set).ok_or_else(|| words::say(app, Say::SecretsUnread))
        }
        _ => {
            log::warn!("the engine did not say which passwords the app asks for");
            Err(words::say(app, Say::SecretsUnread))
        }
    }
}

/// Whether `name` is one of the names the app asks for now: only those are
/// written.
pub fn is_declared(declared: &[DeclaredSecret], name: &str) -> bool {
    is_keepable_name(name) && declared.iter().any(|row| row.name == name)
}

/// The passwords and keys the open app asks for, each by name and service,
/// set or not. No value is ever answered.
#[tauri::command]
pub async fn app_secrets_list<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
) -> Result<Vec<DeclaredSecret>, String> {
    let (_, id, project) = open_app(&app, &webview)?;
    declared_now(&app, &id, &project).await
}

/// Keep `value` under `name` for the open app only, then restart its engine
/// when it runs. Only a name the app's configuration asks for now is kept.
/// Answers nothing: the value is not repeated back.
#[tauri::command]
pub async fn app_secret_write<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    name: String,
    value: String,
) -> Result<(), String> {
    let value = ApiKey::new(value);
    let (window, id, project) = open_app(&app, &webview)?;
    if !is_keepable_name(&name) || !is_keepable_value(value.expose()) {
        return Err(words::say(&app, Say::SecretRefused));
    }
    let declared = declared_now(&app, &id, &project).await?;
    if !is_declared(&declared, &name) {
        return Err(words::say(&app, Say::SecretRefused));
    }
    store_of(&app)
        .set(&account(&id, &name), &value)
        .map_err(|_| words::say(&app, Say::SecretNotKept))?;
    drop(value);
    let mut index = load_index(&app);
    index.mark(&id, &name, true);
    save_index(&app, &index).map_err(|_| words::say(&app, Say::SecretNotKept))?;
    restart_if_running(&app, window, project);
    Ok(())
}

/// Remove the value kept under `name` for the open app, then restart its
/// engine when it runs.
#[tauri::command]
pub fn app_secret_remove<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    name: String,
) -> Result<(), String> {
    let (window, id, project) = open_app(&app, &webview)?;
    if !is_keepable_name(&name) {
        return Err(words::say(&app, Say::SecretRefused));
    }
    store_of(&app)
        .delete(&account(&id, &name))
        .map_err(|_| words::say(&app, Say::SecretNotKept))?;
    let mut index = load_index(&app);
    index.mark(&id, &name, false);
    save_index(&app, &index).map_err(|_| words::say(&app, Say::SecretNotKept))?;
    restart_if_running(&app, window, project);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::tests::MemoryStore;

    #[test]
    fn a_value_is_filed_under_its_app_and_its_name() {
        assert_eq!(
            account("a1b2c3d4e5f6", "SMTP_PASSWORD"),
            "app-secret/a1b2c3d4e5f6/SMTP_PASSWORD"
        );
        assert_ne!(account("a1", "X"), account("a2", "X"));
    }

    #[test]
    fn only_a_variable_the_shell_does_not_set_itself_can_be_kept() {
        for name in ["SMTP_PASSWORD", "STRIPE_SECRET_KEY", "A", "API_KEY_2"] {
            assert!(is_keepable_name(name), "{name}");
        }
        for name in [
            "",
            "smtp_password",
            "2FA_KEY",
            "SMTP-PASSWORD",
            "SOVRIUM_DATA_DIR",
            "SOVRIUM_COMPUTER_ACCESS",
            "PORT",
            "PATH",
            "DATABASE_URL",
            "STORAGE_PROVIDER",
            "BASE_URL",
            "TRUSTED_PROXY_HOPS",
            "DYLD_INSERT_LIBRARIES",
            "NODE_OPTIONS",
            "NODE_EXTRA_CA_CERTS",
            "BUN_OPTIONS",
            "BUN_CONFIG_REGISTRY",
            "LD_PRELOAD",
            "LD_LIBRARY_PATH",
            "SSL_CERT_FILE",
            "SSL_CERT_DIR",
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "NO_PROXY",
            "SMTP_PROXY",
        ] {
            assert!(!is_keepable_name(name), "{name}");
        }
        assert!(!is_keepable_name(&"A".repeat(MAX_NAME_BYTES + 1)));
        // Every name the shell sets on its engine is refused.
        let project = ProjectRef::new(std::path::PathBuf::from("/x"), None);
        for (name, _) in sidecar::engine_env(&project, None, false) {
            assert!(!is_keepable_name(&name), "{name}");
        }
    }

    #[test]
    fn a_blank_an_oversized_or_a_nul_value_is_refused() {
        assert!(is_keepable_value("Lune-atelier-smtp-2027!"));
        assert!(is_keepable_value(
            "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----"
        ));
        assert!(!is_keepable_value("   "));
        assert!(!is_keepable_value("a\0b"));
        assert!(!is_keepable_value(&"x".repeat(MAX_VALUE_BYTES + 1)));
    }

    #[test]
    fn the_index_holds_names_only_and_forgets_an_empty_app() {
        let mut index = SecretsIndex::default();
        index.mark("a1", "SMTP_PASSWORD", true);
        index.mark("a1", "STRIPE_SECRET_KEY", true);
        index.mark("a2", "SMTP_PASSWORD", true);
        index.mark("a1", "STRIPE_SECRET_KEY", false);
        assert_eq!(
            index.names("a1").into_iter().collect::<Vec<_>>(),
            ["SMTP_PASSWORD"]
        );
        index.mark("a2", "SMTP_PASSWORD", false);
        assert!(!index.0.contains_key("a2"));
        let json = serde_json::to_string(&index).unwrap();
        assert_eq!(json, r#"{"a1":["SMTP_PASSWORD"]}"#);
    }

    #[test]
    fn the_engine_gets_this_app_s_values_and_no_other_s() {
        let store = MemoryStore::default();
        store
            .set(&account("a1", "SMTP_PASSWORD"), &ApiKey::new("one".into()))
            .unwrap();
        store
            .set(&account("a2", "SMTP_PASSWORD"), &ApiKey::new("two".into()))
            .unwrap();
        let names: BTreeSet<String> = ["SMTP_PASSWORD".into(), "GONE".into(), "PORT".into()]
            .into_iter()
            .collect();
        let env = values_for(&store, "a1", &names);
        assert_eq!(
            env,
            [(OsString::from("SMTP_PASSWORD"), OsString::from("one"))]
        );
    }

    #[test]
    fn the_panel_reads_names_services_and_set_never_a_value() {
        let set: BTreeSet<String> = ["SMTP_PASSWORD".to_string()].into_iter().collect();
        let rows = declared_from(
            r#"[{"name":"SMTP_PASSWORD","service":"Sending emails"},
                {"name":"STRIPE_SECRET_KEY","service":"Taking payments"},
                {"name":"SMTP_PASSWORD","service":"again"},
                {"name":"PORT","service":"x"}]"#,
            &set,
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(&rows).unwrap(),
            serde_json::json!([
                { "name": "SMTP_PASSWORD", "service": "Sending emails", "isSet": true },
                { "name": "STRIPE_SECRET_KEY", "service": "Taking payments", "isSet": false }
            ])
        );
        assert!(declared_from("not json", &set).is_none());
    }

    #[test]
    fn only_a_name_the_app_asks_for_now_is_written() {
        let declared = declared_from(
            r#"[{"name":"SMTP_PASSWORD","service":"Sending emails"}]"#,
            &BTreeSet::new(),
        )
        .unwrap();
        assert!(is_declared(&declared, "SMTP_PASSWORD"));
        // A keepable name the configuration does not ask for.
        assert!(!is_declared(&declared, "STRIPE_SECRET_KEY"));
        assert!(!is_declared(&[], "SMTP_PASSWORD"));
        // A reserved name stays refused even if the engine listed it.
        let listed = [DeclaredSecret {
            name: "HTTPS_PROXY".into(),
            service: String::new(),
            is_set: false,
        }];
        assert!(!is_declared(&listed, "HTTPS_PROXY"));
    }
}
