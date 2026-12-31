// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

// Tauri's build script. It parses `tauri.conf.json`, generates the context the
// runtime reads, and — on Windows — embeds the version resources and the
// manifest. Running it is not optional: `tauri::generate_context!()` in lib.rs
// consumes what it writes.
//
// The app manifest makes every command of this shell need a permission a
// capability grants, so a webview no capability names (an app pane, a page
// the engine serves) can call none of them even if a future Tauri relaxed its
// refusal of remote origins. `APP_COMMANDS` is held equal to the
// `generate_handler!` list in lib.rs and to `capabilities/` (`default.json`
// and `panel.json`) by a
// unit test (`permissions_tests.rs`): a command added in one place only fails
// `cargo test`.

const APP_COMMANDS: &[&str] = &[
    "shell_snapshot",
    "shell_logs",
    "shell_versions",
    "settings_read",
    "settings_write",
    "create_project",
    "inspect_from_url",
    "bundle_pending",
    "bundle_import",
    "bundle_discard",
    "open_project",
    "forget_project",
    "restart_engine",
    "pause_engine",
    "reveal_project",
    "reveal_settings_folder",
    "open_app_in_browser",
    "open_settings_window",
    "mcp_snippet",
    "set_ai_writes",
    "claude_desktop_preview",
    "claude_desktop_apply",
    "reset_to_template",
    "validate_config",
    "computer_access_read",
    "set_computer_access",
    "computer_folders_read",
    "computer_folder_grant",
    "computer_folder_revoke",
    "quick_actions_read",
    "set_quick_actions_tray",
    "set_quick_actions_shortcut",
    "builder_ready",
    "builder_send",
    "builder_stop",
    "builder_finish",
    "builder_consent",
    "builder_decline",
    "builder_restore",
    "builder_read",
    "builder_rename",
    "ai_choice_read",
    "ai_choice_write",
    "ai_key_forget",
    "ui_locale_write",
    "app_pane_show",
    "app_pane_layout",
    "app_pane_sign_in_retry",
    "machine_facts",
    "local_model_check",
    "open_external",
    "apps_list",
    "reveal_app_folder",
    "apps_remove",
    "open_welcome_window",
    "apps_open_existing",
    "apps_open",
    "app_create",
    "local_model_pull",
    "local_model_cancel",
    "own_runtime_status",
    "own_model_install",
    "own_model_cancel",
    "start_tools_list",
    "start_ready_list",
    "start_catalogue_list",
    "start_tool_file",
    "start_cancel",
    "start_link_pending",
    "app_secrets_list",
    "app_secret_write",
    "app_secret_remove",
    "update_read",
    "update_check",
    "update_install",
    "update_later",
    "update_cancel",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS)),
    )
    .expect("the Tauri build step failed");
}
