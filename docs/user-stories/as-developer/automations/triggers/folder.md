# Trigger: Folder

> **Feature Area**: Automations - Triggers
> **Decisions**: DEC-1891, DEC-1911 (when a folder is first looked at, the row no spec can observe), DEC-1920 (which names are hidden); [ADR-115](../../../../architecture/decisions/115-computer-action-family.md) D7 (scans are the truth, events are hints), D2 (unbound and unavailable folders), D5 (binding)
> **Business owner's view**: [When a file lands in my folder, do the work](../../../as-business-owner/computer/when-a-file-arrives.md)
> **Spec ids**: family `APP-AUTOMATION-TRIGGER-FOLDER`, numbered in row order over the criteria an E2E spec can observe (`specs/automations/triggers/folder.spec.ts`); the row marked `—` is held by a unit test and a measurement, named in its row.

## Overview

A `folder` trigger starts a run for each file that **finishes arriving** in a
[granted folder](../actions/computer/folders.md): a scanned receipt, a downloaded bank statement, a
photo dropped from a phone.

```yaml
# one automation of the app's `automations` list
- name: log-receipt
  trigger:
    type: folder
    folder: receipts
    fileTypes: [pdf, jpg, png]
  actions:
    - name: store
      type: computer
      operator: import
      props:
        folder: receipts
        path: '{{trigger.data.file.path}}'
        bucket: receipts
        key: 'receipts/{{trigger.data.file.name}}'
```

- `folder` is required; `fileTypes` (extensions, without the dot, any letter case) is optional and
  narrows which files start a run.
- **What counts**: a file directly in the folder (subfolders are not watched), new or changed. A
  file removed starts nothing. Hidden files and the usual in-progress names (a browser's partial
  download, a temporary file) are ignored. A hidden file is one whose name is a dot followed by
  anything but a second dot (`.DS_Store`, `._` companions, `.icloud` placeholders); a name opening
  on `..` is a file someone named, so it starts its run like any other and a step building a path
  from it stays inside its folder.
- **Finished arriving** means its size and modification time did not change between two looks a few
  seconds apart. A file written in bursts starts **one** run per version, never one per burst.
- **While the app was stopped**: at start, each file that arrived or changed since the last run it
  started gets its run.
- **A folder seen for the first time** (just granted, or a new trigger): the files already in it are
  recorded as seen and start no run; only what arrives afterwards does. An old folder never starts
  hundreds of runs at once. A folder bound when the app starts is first looked at before the app
  answers; a folder granted while it runs, when the grant is applied, before a step can use it. So a
  file written after that is never taken for one already there.
- **Each warning names its code** (`computer_unavailable`, `folder_not_bound`, `folder_unavailable`,
  `computer_permission_denied`) and the automation or the folder, once per change of state, never
  once per look.
- Delivery is **at least once, with its event key** (the folder, the path, the size, the modification
  time and the file's identity on disk), in no set order between files.
- The trigger's data: `trigger.data.file` = `{ folder, path, name, extension, size, modifiedAt }`.
- How often the folder is looked at is the engine's choice, never a key; a run starts within about a minute of the file arriving.
- **A `folder` trigger is one anyone may start** (ADR-115 D6): whoever shares a synced folder, or a
  web page filling Downloads, chooses the file's name and content. So its file fields are run data
  like a form's, and the template rule of every family applies. The one exception keeps "file this
  scan" possible: a `computer` step may name the file that arrived (`path:
'{{trigger.data.file.path}}'` in the trigger's own folder, written literally) and place it under
  its own name as the last segment of a literal destination; such a step refuses `replace: true`
  (see [files](../actions/computer/files.md)). A step that builds a path from the name is still held
  inside its folder (`path_refused` otherwise).
- **The record of handled files is kept per automation and folder**, in the app's own database: one
  row per file version a run was started for. Two automations on one folder each keep their own.

| Situation                               | The trigger                                                          |
| --------------------------------------- | -------------------------------------------------------------------- |
| Family off                              | inert, one warning at start                                          |
| Folder name not granted                 | inert for that folder, one warning; starts once the person grants it |
| Folder missing now (an unplugged drive) | paused, one warning; resumes when the folder is back                 |
| Access refused by the operating system  | the folder is skipped with a warning until access returns            |

---

## US-AUTOMATIONS-TRIGGERS-FOLDER: Start a run when a file finishes arriving in a granted folder

**As a** developer (or the AI building the app for its owner),
**I want to** start an automation when a file lands in a folder the owner granted,
**so that** "when I scan a receipt into Receipts, log the expense" works without the owner uploading anything.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                                                         | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-FOLDER-001 | A file written into a granted folder starts one run, whose trigger data names the folder, the path, the name, the extension, the size and the modification time                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-002 | A file written in several bursts starts one run, after its size and modification time stop changing                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-003 | A file changed after its run starts one more run for its new version; the same version never starts a second run                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-004 | With `fileTypes: [pdf]`, a `.PDF` file starts a run and a `.txt` file does not                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-005 | A file in a subfolder, a hidden file, a partial download or a removed file starts no run                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-006 | Files that arrived while the app was stopped each start one run when it starts again, and files already handled start none                                                                                                                                                                                                                        | ✅     |
| —                                 | Files arrive while the operating system's change events are late or missing, and each still starts its run (no spec can withhold the system's events: the folders adapter's unit tests, a look-again finding a file no event announced, and a measurement under a saturated `fseventsd`; every spec of this story passes on the look-again alone) | [ ]    |
| APP-AUTOMATION-TRIGGER-FOLDER-007 | With the folder not granted, the app starts with one warning naming the folder and no run starts; once granted, without a restart, the files already present start no run and each file arriving afterwards starts one                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-008 | With the folder's place missing, the trigger pauses with one warning and picks up the files present when the place is back                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-009 | With the family off, the app starts with one warning and the trigger starts no run                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-010 | A `folder` trigger with an invalid folder name, or a `fileTypes` entry with a dot or a slash, fails validation, saying where in the config and the rule a name or a file type follows                                                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-011 | A file named with `..` or path separators reaches the run as data, and a step building a path from it that leaves the folder fails `path_refused`                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-012 | Two automations on the same folder each start their own run for one file, each keeping its own record of handled files                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-013 | The record of handled files is kept in the app's own database, and is the same on SQLite and on PostgreSQL                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-014 | A paused automation starts no run for a file that arrives, and resuming it starts the runs for the files that arrived meanwhile                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-015 | A `folder` trigger whose `folder` holds a template fails validation, saying where in the config                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-016 | In a `folder`-triggered automation, a step using the arriving file's path or name with `replace: true` fails validation naming the automation and the step                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-017 | A watched folder replaced, after the app started, by a link to a place its binding could not name starts no run for the files behind the link, with one `folder_unavailable` warning, while the other watched folders keep running                                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-FOLDER-018 | At each start, the record of handled files of a watch the config no longer declares (an automation removed or renamed, a folder its triggers no longer name) is forgotten; a switched-off automation (`enabled: false`) keeps its record, so switched back on it never runs again for a file it already handled                                   | ✅     |

### Implementation References

- **Precedent**: the `schedule` trigger file beside it (`src/domain/models/app/automations/trigger/cron.ts`), and boot warnings as for an undeclared MCP server (`src/domain/models/app/agents/mcp.ts`).
- **Look-again**: the engine looks at the folder again by itself, so a run starts in under a minute even when the operating system delivers its change events late or not at all (ADR-115 D7).
- **Template rule** (ADR-115 D6): the trigger counts as one anyone may start, for every family, with the one exception above; the checker is the one `transfer` uses (`src/domain/models/app/automations/open-trigger-service.ts`).
- **Related**: [folders](../actions/computer/folders.md), [files](../actions/computer/files.md).
