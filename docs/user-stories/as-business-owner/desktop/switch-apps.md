# Switch Between My Apps

> **Feature Area**: Desktop - Your apps
> **Role**: Business owner
> **Decision**: DEC-1882, DEC-1927; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

A person who runs a business soon has more than one app: one for invoices, one for the team's planning,
one for the club they coach. Sovrium owns switching between them. There is no top bar and no project
switcher: the app's name at the top of the panel opens a menu with "Your apps" (each with its logo and a
word on its state), then "New app…" and "Open an app I already have…". Choosing an app that is not open
opens it in a Sovrium window of its own (`US-DESKTOP-SEVERAL-WINDOWS`).

---

## US-DESKTOP-SWITCH-APPS: Go from one of my apps to another, or make a new one, from the app's name

**As a** business owner,
**I want to** reach any of my apps, or start a new one, from the name of the app I am in,
**so that** I move between the parts of my business without hunting for a menu or a folder.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                         | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-SWITCH-APPS-001 | GIVEN an app open in Sovrium, WHEN the person chooses the app's name at the top of the panel, THEN a menu opens listing "Your apps", then "New app…" and "Open an app I already have…"                                                            | ✅     |
| APP-DESKTOP-SWITCH-APPS-002 | GIVEN the menu, WHEN it lists "Your apps", THEN each app shows its own logo (or the Sovrium logo if it has none) and its name, the app in this window is marked, an app open in another window says so, and any other says when it last changed   | [ ]    |
| APP-DESKTOP-SWITCH-APPS-003 | GIVEN the menu, WHEN the person chooses an app open in another window, THEN that window comes to the front and nothing is reopened                                                                                                                | ✅     |
| APP-DESKTOP-SWITCH-APPS-004 | GIVEN the menu, WHEN the person chooses an app that is not open, THEN it opens in a new Sovrium window, and the app in this window keeps running                                                                                                  | [ ]    |
| APP-DESKTOP-SWITCH-APPS-005 | GIVEN the menu, WHEN the person chooses "New app…", THEN the Welcome screen opens in a new Sovrium window                                                                                                                                         | ✅     |
| APP-DESKTOP-SWITCH-APPS-006 | GIVEN the menu, WHEN the person reads any entry, THEN none says "project", names a folder path or shows a port                                                                                                                                    | ✅     |
| APP-DESKTOP-SWITCH-APPS-007 | GIVEN the menu, WHEN the person chooses "Open an app I already have…", THEN the computer's own folder picker opens, and the window never shows the folder's path                                                                                  | ✅     |
| APP-DESKTOP-SWITCH-APPS-008 | GIVEN the menu on the app's name, WHEN the person reads it, THEN "Rename this app…" follows the list of apps, before New app and Open                                                                                                             | ✅     |
| —                           | GIVEN an app open in a Sovrium window, or whose window is still opening or closing, WHEN its removal from "Your apps" is asked for, THEN it is refused with "Close this app's window first.", and the app stays in the list with its conversation | ✅     |

### Rulings

- **Another app in the menu on the app's name**: `apps_open { id }` focuses its window or opens one;
  "This app is no longer in your list." · "This app's folder can no longer be found."
- **"New app"**: `open_welcome_window {}`.
- **Removing an app from "Your apps"**: `apps_remove { id }`, which no button calls.

### Implementation References

- **In the code**: the shell's recent-folder list and folder picker (`desktop/src-tauri/src/settings.rs`).
- **Related**: `US-DESKTOP-OPEN-PROJECT`, `US-DESKTOP-START-PROJECT-004`, `US-DESKTOP-SEVERAL-WINDOWS`, `US-DESKTOP-APP-IDENTITY`.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/switch-apps.spec.ts`): `-001`, `-002`, `-006`. By the native side (`cargo test`, packaging tier): `-003` to `-005`; the refusal to remove an open app by `desktop/src-tauri/src/windows_tests.rs` (`an_app_open_beside_its_pane_is_not_removed`, `an_app_is_not_removed_while_its_window_starts_or_closes`, `an_app_is_not_removed_while_a_window_that_left_it_still_stops_its_builder`).
