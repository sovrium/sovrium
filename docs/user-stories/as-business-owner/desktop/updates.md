# Updates

> **Feature Area**: Desktop - Updates
> **Role**: Business owner
> **Decision**: DEC-2020 (point 10), DEC-2021; [ADR-036 amendment A6](../../../architecture/decisions/036-desktop-app-local-development-environment.md)

## Context

Sovrium looks once a day for a new version of itself. When there is one, every window says so in one
calm message with two choices: update and restart, or later. A version that fixes a serious security
problem says that too, in the same place and the same tone. Nothing installs itself. The person can also
ask, in Settings or from the icon in the menu bar or the taskbar, and always gets a plain answer.

One switch in Settings ([Settings](./settings.md)) turns all of it off.

---

## US-DESKTOP-UPDATES: Know when Sovrium has an update, and install it in one click

**As a** business owner,
**I want to** be told in plain words when a new version of Sovrium is ready, and install it when it suits me,
**so that** my apps stay safe without my having to follow Sovrium's news or stop in the middle of my work.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                                                                                                                                                                           | Status |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-UPDATES-001 | GIVEN a new version on offer, WHEN the person looks at an app's window, THEN one message says a new version is ready, with one button that updates and restarts and one that puts it off, and nothing has been installed                                                                                                                                                            | ✅     |
| APP-DESKTOP-UPDATES-002 | GIVEN a new version on offer that fixes a serious security problem of the one in use, WHEN the person looks at an app's window, THEN the message says so in a sentence of its own, and neither message shows an advisory number, a severity, a version number or a command                                                                                                          | ✅     |
| APP-DESKTOP-UPDATES-003 | GIVEN nothing newer, or an update whose state could not be read, WHEN the window opens, THEN it says nothing about updates and works as usual                                                                                                                                                                                                                                       | ✅     |
| APP-DESKTOP-UPDATES-004 | GIVEN Settings with checks on, WHEN the person asks to check, THEN the button waits, then one plain sentence says which it is: up to date, up to date with a known problem whose fix is not ready, no newer version but the security notices not checked, or the check could not be made                                                                                            | ✅     |
| APP-DESKTOP-UPDATES-005 | GIVEN an update put off until later, WHEN the person asks to check and it is still on offer, THEN the message comes back in Settings, and a sentence is added when the new version leaves a known security problem unfixed                                                                                                                                                          | ✅     |
| APP-DESKTOP-UPDATES-006 | GIVEN Settings, WHEN the person reads Sovrium's part, THEN it says, with checks on or off, that sovrium.com and GitHub are asked, that GitHub's security notices may be read, and that both see the person's internet address                                                                                                                                                       | ✅     |
| APP-DESKTOP-UPDATES-007 | GIVEN an update on offer, WHEN the person switches checks off in Settings, THEN the choice is kept, the message goes away and Settings no longer offers to check                                                                                                                                                                                                                    | ✅     |
| APP-DESKTOP-UPDATES-008 | GIVEN the message, WHEN the person chooses Later, THEN it leaves the window, and any other window where nobody clicked, and what was put off is known as an ordinary update or a security one                                                                                                                                                                                       | ✅     |
| APP-DESKTOP-UPDATES-009 | GIVEN the message, WHEN the person chooses to update, THEN the window shows the download, with its progress once known, and a way to cancel it that brings the message back                                                                                                                                                                                                         | ✅     |
| APP-DESKTOP-UPDATES-010 | GIVEN an update downloaded while the AI is changing an app, WHEN the window says so, THEN it says Sovrium restarts once that is finished and can still be cancelled; once the installation begins, nothing can be chosen                                                                                                                                                            | ✅     |
| APP-DESKTOP-UPDATES-011 | GIVEN an installation that failed, WHEN the window says so, THEN it offers to try again or to put it off, and the conversation is still there to use                                                                                                                                                                                                                                | ✅     |
| APP-DESKTOP-UPDATES-012 | GIVEN the panel hidden, WHEN there is an update to speak of, THEN the rail shows a button that opens the panel on the message; with nothing to say, the rail has no such button                                                                                                                                                                                                     | ✅     |
| APP-DESKTOP-UPDATES-013 | GIVEN the Welcome screen, with no app open yet, WHEN an update is on offer, THEN the window does not speak of it; WHEN its installation was asked for from the icon or another window, THEN the window shows how far it is, with a way to cancel, and a failure with its two choices                                                                                                | ✅     |
| APP-DESKTOP-UPDATES-014 | GIVEN the interface in French, WHEN the window speaks of an update, in the panel or in Settings, THEN every word of it is in French                                                                                                                                                                                                                                                 | ✅     |
| APP-DESKTOP-UPDATES-015 | GIVEN the published security notices, WHEN a check decides what to say, THEN only a high or critical problem of the version in use, fixed by the version on offer, makes a security update; medium, low, a missing or unfamiliar severity and notices that could not be read make an ordinary one, but unread notices keep a security one already found for that offer              | [ ]    |
| APP-DESKTOP-UPDATES-016 | GIVEN a security problem with no fix on offer, or a check that could not be made, WHEN the check was automatic, THEN nobody is interrupted                                                                                                                                                                                                                                          | [ ]    |
| APP-DESKTOP-UPDATES-017 | GIVEN the icon in the menu bar or the taskbar, WHEN the person asks to check from it, THEN a dialog gives the same answers as Settings, in the interface's language, and offers the same two choices when an update is on offer; during an installation, the icon brings the main window forward, whose panel shows how far it is                                                   | [ ]    |
| APP-DESKTOP-UPDATES-018 | GIVEN checks switched off, WHEN Sovrium opens, stays open, or is asked to check or to install, THEN neither sovrium.com nor GitHub is asked anything, and the icon's menu says checks are off; WHEN they are switched off while an update is downloading or waiting, THEN that installation is given up, and one that has begun to install finishes                                 | [ ]    |
| APP-DESKTOP-UPDATES-019 | GIVEN a computer whose environment holds a GitHub token, WHEN Sovrium reads the security notices, THEN the token is not sent                                                                                                                                                                                                                                                        | [ ]    |
| APP-DESKTOP-UPDATES-020 | GIVEN Sovrium opened, WHEN the last check, answered or not, is more than 24 hours old, THEN it checks, and again each day it stays open; a more recent one is not repeated                                                                                                                                                                                                          | [ ]    |
| APP-DESKTOP-UPDATES-021 | GIVEN several windows open, or a person asking during an automatic check, WHEN Sovrium checks, THEN one check is made and answers them all, unless it is already past the security notices when the person asks: then another is made for them; the person is never given an answer that left the security notices out                                                              | [ ]    |
| APP-DESKTOP-UPDATES-022 | GIVEN an update already found, WHEN a later check fails, THEN it is still on offer; WHEN another version of Sovrium is running, THEN it is forgotten                                                                                                                                                                                                                                | [ ]    |
| APP-DESKTOP-UPDATES-023 | GIVEN an update put off, WHEN 24 hours have not passed, THEN it stays quiet in every window, after a restart too, unless the person asks to check                                                                                                                                                                                                                                   | [ ]    |
| APP-DESKTOP-UPDATES-024 | GIVEN an ordinary update put off, WHEN a check finds that the version on offer fixes a serious security problem, THEN the message comes back at once: Later put off what the person had read                                                                                                                                                                                        | [ ]    |
| APP-DESKTOP-UPDATES-025 | GIVEN the person's click to update, WHEN Sovrium installs, THEN it asks again what is on offer, downloads with every app still running, waits for a change in progress but not for a question left unanswered, stops every app, installs, and opens again; WHEN they ask to quit during the installation, THEN Sovrium closes once it has ended, installed or not, and stays closed | [ ]    |
| APP-DESKTOP-UPDATES-026 | GIVEN an update that cannot be downloaded or installed, WHEN it fails, THEN every app that was running runs again, except one paused meanwhile, and the version in use has not changed                                                                                                                                                                                              | [ ]    |
| APP-DESKTOP-UPDATES-027 | GIVEN a file offered as an update, WHEN Sovrium's key did not sign it, or signed it for another version, THEN it is not installed                                                                                                                                                                                                                                                   | [ ]    |

### Rulings

- **Later puts off what the person has read** (DEC-2021 point 1). An ordinary update put off does not
  silence a security one for the rest of the day (`-024`): the window sends what the message said, and
  only that message is hidden.
- **A window on the Welcome screen offers no update** (DEC-2021 point 2). It holds no app to protect, and
  its one job is the first app. The icon's menu names the update meanwhile, and the message shows as soon
  as an app opens. An installation the person asked for is different: it is about to close that window, so
  the window shows it.
- **A problem of any severity counts for a check the person asks for.** Only high and critical
  interrupt, but "you have the latest version" alone would be untrue with a known problem in it (`-004`,
  `-005`).
- **A quit asked for during an installation wins over the restart** (DEC-2021 point 6). It came after the
  click, so Sovrium closes once the installation has ended and stays closed; the next opening is the new
  version (`-025`).
- **The message names no version.** The icon's menu does, where the person looks for it.
- **The words** are in `desktop/src/editor/copy/{en,fr}.ts` (`update`) and, for the icon's menu and its
  dialogs, `desktop/src-tauri/src/words.rs`; a test keeps the shared sentences equal. This story quotes
  none of them.

### Implementation References

- **The window**: `desktop/src/editor/panel/update-message.tsx`, `desktop/src/editor/settings/settings-screen.tsx`. It decides nothing: it shows what the native side says (`update_read`, `update:changed`) and sends the person's choice (`update_check`, `update_install`, `update_later`, `update_cancel`).
- **The native side**, in `desktop/src-tauri/src/`: `updater.rs` (the switch, the daily check, the windows' commands), `update_check.rs` (the two requests, and who shares them), `update_status.rs` (what a check comes to, and what is kept), `update_install.rs` (the order of an installation), `update_live.rs` (its steps on the real app), `update_hold.rs` (what waits meanwhile, a quit included).
- **The security notices** are read by the engine Sovrium carries: `US-CLI-COMMANDS-UPDATE`.
- **Related**: `US-DESKTOP-SETTINGS` (the switch), `US-DESKTOP-SEVERAL-WINDOWS`, `US-DESKTOP-USE-MODE` (the rail).
- **Proofs.** In the desktop app's UI harness (`specs/desktop/updates.spec.ts`, the native side played by the spec): `-001` to `-014`. By the native side (`cargo test`): `-015`, `-016`, `-019` to `-023`, `-027`, the order of `-025` and `-026`, the words and answers of `-017`, the menu of `-018` and the installation it gives up, and `-024`. The table keeps a row `[ ]` until a Playwright spec carries its criterion, so a row proven by `cargo test` alone reads `[ ]` too.
- **Decision**: DEC-2020 point 10, DEC-2021 (Later, Welcome, a quit, the one switch).
