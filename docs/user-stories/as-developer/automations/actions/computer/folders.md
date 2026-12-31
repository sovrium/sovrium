# Computer Folders: Naming a Folder, Granting It, and Staying Inside It

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1907 (names always literal); [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D5 (binding and confinement), D2 (codes), D6 (GDPR)
> **Business owner's view**: [Give my app a folder, and take it back](../../../../as-business-owner/computer/grant-folder.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-FOLDERS`, numbered in row order (`-001` to `-019`); a row marked `—` is held by a unit test, named in its row.

## Overview

**The config names a folder; it never holds a path.** A step says `folder: receipts`. Where
`receipts` is on this machine is decided outside the config:

- **In the desktop app**, the person picks the folder herself, in the desktop app's own window, and
  can take the grant back. Grants are kept by the desktop app per machine, per user and per app,
  never in the project folder.
- **On a server**, the operator sets `SOVRIUM_COMPUTER_FOLDER_RECEIPTS=/srv/scans/receipts` (the
  name upper-cased, `-` written `_`); a change needs a restart. Under the desktop app these
  variables are ignored with one warning.

A folder name is lower-case letters, digits and `-`, starts with a letter, at most 63 characters.
The names an app uses are collected from its steps, triggers and agent grants; nothing declares
them at the top level. The desktop app is told which names the app uses, so it can list them for
the person to grant.

**Every path is relative to its folder and stays inside it**, checked on every use after
following the folder's real location: no leading `/` or `\`, no drive letter, no `..`, no empty
segment, no control character; a symbolic link, a device or any special file is never followed,
read or written. Every file the family creates has no execute permission.

A file the family writes into a person's folder **leaves the app's storage**: the app's data export
and erasure do not reach it. Run history names it, and run history is covered by the existing
retention and erasure.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-FOLDERS: Name a folder in the config, bind it on the machine, and never leave it

**As a** developer (or the AI building the app for its owner),
**I want to** refer to a folder by a name, and have the person or the operator decide where it is,
**so that** the config moves between machines unchanged, and no step can reach a file outside the folder it was given.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                     | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-001 | A folder name that holds a `/`, a `\`, upper-case letters, or starts with a digit fails validation, naming the step and the rule a folder name follows                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-002 | In the desktop app, the engine tells the desktop app every folder name its steps use, once each                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-018 | In the desktop app, the folder names the app's `folder` triggers use are told too, once each                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-019 | In the desktop app, the folder names the app's agents' `tools.computer` grants use are told too, once each                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-020 | A bound folder replaced after the start by a link to a place its binding could not name (the app's data folder, the disk) fails each step on it `path_refused`, writing nothing               | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-003 | In the desktop app, a step on a folder the person has granted acts inside that folder                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-004 | A step on a folder name nobody has granted fails `folder_not_bound`, naming the folder                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-005 | When the person takes a grant back, the next step on that folder fails `folder_not_bound`, without a restart                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-006 | A grant the engine receives for the whole disk, the home folder itself, a system folder, or a folder that holds or sits inside the app's project or data folder is dropped with a warning     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-007 | On a server, `SOVRIUM_COMPUTER_FOLDER_RECEIPTS` binds `receipts`, and a step on it acts there                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-008 | A `SOVRIUM_COMPUTER_FOLDER_*` value that is relative, the root, or overlaps the app's data folder refuses to start, naming the variable                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-009 | A bound folder whose place is missing (an unplugged drive) answers `folder_unavailable`, and the same step acts again once the place is back, without a restart                               | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-010 | Under the desktop app, `SOVRIUM_COMPUTER_FOLDER_*` variables are ignored with one warning, and only the person's grants count                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-011 | A path with `..`, a leading `/` or `\`, a drive letter, an empty segment or a control character fails `path_refused`, and nothing is read or written                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-012 | A path that reaches outside the folder through a symbolic link inside it fails `path_refused`, and nothing outside is read or written                                                         | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-013 | A symbolic link, a device, a socket or a named pipe in the folder is listed as what it is, and a read, write or copy of it fails `file_type_refused`                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-014 | Every file the family creates, copies, moves or exports into a folder has no execute permission                                                                                               | ✅     |
| —                                          | On macOS, a file whose bytes came from outside the machine (a bucket export) carries the quarantine mark (the macOS adapter's unit tests and a measurement on a Mac)                          | [ ]    |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-015 | When the operating system refuses the engine access to a granted folder (a privacy prompt declined), the step fails `computer_permission_denied`, naming the folder and where access is given | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-016 | No failure message, log line or run history entry of the family holds an absolute path: each names the folder and the path inside it                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FOLDERS-017 | The manual's folders page says that a file written into a person's folder is outside the app's export and erasure, and that run history naming it is covered                                  | ✅     |

### Implementation References

- **Confinement**: ADR-115 D5 items 1 to 7 (real path at each use, `O_NOFOLLOW`, device and inode re-checked on the open file, write to a temporary file then rename).
- **Grant store and picker**: the desktop app
- **Related**: [files](./files.md), [the `folder` trigger](../../triggers/folder.md), [agent tools](../../../ai/agents/computer-tools.md).
