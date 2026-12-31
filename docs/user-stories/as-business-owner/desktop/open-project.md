# Open an App I Already Have

> **Feature Area**: Desktop - Your apps
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1927; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

An app is an ordinary folder on the machine. The person may receive one from a colleague or from
someone who built it for them, or may have made one with the command line before the desktop app.
"Open an app I already have…", in the menu on the app's name, leads any of them to the same window:
the panel on the left, the app on the right. An app opened this way opens in its own Sovrium window and
joins "Your apps"; the apps already open keep running. Switching between apps the person already has
is `US-DESKTOP-SWITCH-APPS`.

---

## US-DESKTOP-OPEN-PROJECT: Open an app I already have

**As a** business owner,
**I want to** open an app I already have, from this machine or from a file someone sent me,
**so that** I carry on with it in the same place, whoever made it.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                                      | Status |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| —       | GIVEN the menu on the app's name, WHEN the person chooses "Open an app I already have…" and picks a folder or a file, THEN the app opens in a new Sovrium window, the apps already open keep running, and it joins "Your apps" | [ ]    |
| —       | GIVEN an app folder made with the command line, WHEN the person opens it, THEN it runs on the right and the conversation starts with a short summary of what the app does                                                      | [ ]    |
| —       | GIVEN a package file someone sent, WHEN the person opens it, THEN it becomes a new app on this machine and the original file is left untouched                                                                                 | [ ]    |
| —       | GIVEN a folder whose configuration does not validate, WHEN it is opened, THEN the window says in plain words that the app needs a repair and offers to let the assistant fix it, changing nothing first                        | [ ]    |

### Rulings

- **"Open an app I already have"**: `apps_open_existing {}` shows the computer's folder picker; the
  panel never sees the path. "This folder holds no Sovrium app." · "This file is not an app Sovrium
  can open."

### Implementation References

- **In the code**: the shell's folder picker and bundle import (`desktop/src-tauri/src/bundle_import.rs`, `desktop/src-tauri/src/settings.rs`).
- **Related**: `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-SEVERAL-WINDOWS`.
