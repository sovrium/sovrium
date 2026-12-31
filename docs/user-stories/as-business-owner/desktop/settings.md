# Settings

> **Feature Area**: Desktop - Settings
> **Role**: Business owner
> **Decision**: DEC-1882, DEC-1927, DEC-1983, DEC-2119; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Settings, behind the gear of the panel, has two parts. The first belongs to the app in this window: Put
online (the Sovrium Cloud waiting list), Host it yourself, Passwords and keys, and This app's folder. The
second, "Sovrium, for all your apps", holds what is the same for every app: the AI, "Use your own AI tool
instead", the language, and the switch for Sovrium's own updates, whose behaviour is
[Updates](./updates.md). At the bottom, one line says the app was made with
Sovrium and opens "About Sovrium". One row of Settings writes the app's configuration, the app's name
(DEC-1939); everything else about the app itself is changed only by asking in the chat.

---

## US-DESKTOP-SETTINGS: Find what belongs to this app and what holds for all my apps

**As a** business owner,
**I want to** find my app's settings and Sovrium's settings in one place, clearly apart,
**so that** I know whether a choice changes this app or all of them.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                               | Status |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-SETTINGS-001 | GIVEN an app open, WHEN the person opens Settings, THEN its first part, under the app's name, lists Put online, Host it yourself and This app's folder, in that order, below the Name row of `APP-DESKTOP-SETTINGS-012` (Passwords and keys joins them with `APP-DESKTOP-SETTINGS-010`) | ✅     |
| APP-DESKTOP-SETTINGS-002 | GIVEN Settings, WHEN the person reads its second part, "Sovrium, for all your apps", THEN it lists the AI in use (with Change), Use your own AI tool instead, Language, and the updates switch                                                                                          | ✅     |
| APP-DESKTOP-SETTINGS-003 | GIVEN two apps, WHEN the person changes a setting of the second part in one window, THEN the other window shows the same value without a restart                                                                                                                                        | [ ]    |
| APP-DESKTOP-SETTINGS-004 | GIVEN the language set to French in Settings, WHEN the person uses any window, THEN Sovrium's own words and the assistant's replies are in French                                                                                                                                       | [ ]    |
| APP-DESKTOP-SETTINGS-005 | GIVEN Settings, WHEN the person reads its last line, THEN it says the app was made with Sovrium and its version, and choosing "About Sovrium" shows Sovrium's name, version, one sentence on what it does, and sovrium.com                                                              | [ ]    |
| APP-DESKTOP-SETTINGS-006 | GIVEN any setting but the app's name, WHEN the person changes it, THEN the app's configuration file is unchanged                                                                                                                                                                        | [ ]    |
| APP-DESKTOP-SETTINGS-007 | GIVEN Settings, WHEN the person reads it, THEN it shows no port, no log and no file format, and no setting reveals technical details                                                                                                                                                    | ✅     |
| APP-DESKTOP-SETTINGS-008 | GIVEN Settings, WHEN the person reads both parts, THEN no price, plan or amount appears, and the AI in use is named in plain words                                                                                                                                                      | ✅     |
| APP-DESKTOP-SETTINGS-009 | GIVEN the desktop app in English or in French, WHEN any of its own words is shown, THEN it exists in both languages                                                                                                                                                                     | [ ]    |
| APP-DESKTOP-SETTINGS-010 | GIVEN Sovrium able to keep an app's passwords and keys, WHEN the person opens Settings, THEN Passwords and keys stands in the app's part between Host it yourself and This app's folder                                                                                                 | ✅     |
| APP-DESKTOP-SETTINGS-011 | GIVEN a window too short for Settings, WHEN the person scrolls it, THEN its last row comes into view inside Settings                                                                                                                                                                    | ✅     |
| APP-DESKTOP-SETTINGS-012 | GIVEN an app open, WHEN the person opens Settings, THEN the first row of its app part is Name, showing the app's current name with a way to rename it                                                                                                                                   | ✅     |
| APP-DESKTOP-SETTINGS-014 | GIVEN Settings, whatever AI is kept, WHEN the person reads Sovrium's part, THEN one line directly under the AI in use says the own key works best to build a whole app, then Sovrium Cloud AI, and no measured score appears anywhere in Settings                                       | ✅     |

### Rulings

- **"Passwords and keys"** (`app_secrets_list`, `app_secret_write`, `app_secret_remove`; a value is
  never returned) is kept by the shell's `SecretStore`, under the app's id and the variable's name,
  and handed to that app's engine at its spawn (DEC-1955 point 4). It stands between Host it
  yourself and This app's folder (`APP-DESKTOP-SETTINGS-010`).
- **"Change AI"** reads and writes the one AI choice (`ai_choice_read`, `ai_choice_write`), checks a
  key first, and sends the new choice to every open window.
- **"Use your own AI tool instead"**: `ai_tools_list`, `ai_tool_connect` (after a confirmation naming
  every app), `ai_tool_disconnect`, `ai_tool_setup_copy`.
- **The guides link** is `https://sovrium.com/<locale>/docs/guides`, in the interface's language.
- **The recommendation under the AI in use** (DEC-1983;
  `APP-DESKTOP-SETTINGS-014`): one muted line directly under the AI row, always, whatever is kept
  (nothing yet, a local model, an own key): "To build a whole app, your own key works best, then
  Sovrium Cloud AI." / « Pour construire toute une app, ta propre clé marche le mieux, puis
  l’IA Sovrium Cloud. » Settings never shows a local model's measured score; it is read where the local model
  is chosen (`US-DESKTOP-DOWNLOAD-MODEL`). From the first release in
  which Sovrium Cloud can be bought, it comes first (DEC-2119), and this line and `-014` change with
  the AI step, as `US-DESKTOP-CHOOSE-PROVIDER` parks it. `-008` (no price) stands: the price is shown
  on the AI step only.

### Implementation References

- **In the code**: the shell's settings view (`desktop/src/views/settings-view.ts`) and its stored settings (`desktop/src-tauri/src/settings.rs`).
- **Related**: `US-DESKTOP-CHOOSE-PROVIDER`, `US-DESKTOP-CONNECT-AI-CLIENT`, `US-DESKTOP-ADD-SECRET`, `US-DESKTOP-PUT-ONLINE`, `US-DESKTOP-HOST-IT-YOURSELF`, `US-DESKTOP-APP-IDENTITY`, `US-DESKTOP-UPDATES` (what the updates switch governs).
- **Proofs.** In the desktop app's UI harness (`specs/desktop/settings.spec.ts`): `-001`, `-002`, `-004`, `-005`, `-007`, `-008`. By the native side (`cargo test`, packaging tier): `-003`, `-006`. By the shell's copy parity test (the English and French words at key parity): `-009`.
- **Decision**: DEC-1923 (French and English, no price, no technical detail); DEC-1983 (the recommendation under the AI in use).
