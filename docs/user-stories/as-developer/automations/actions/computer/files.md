# Computer Actions: Files (`list`, `read`, `write`, `move`, `copy`, `import`, `export`)

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1907 (names always literal); [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D5 (confinement, size), D6 (templates, run history)
> **Business owner's view**: [Save my documents into a folder](../../../../as-business-owner/computer/save-to-folder.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-FILES`, numbered in row order (`-001` to `-020`); the `folder`-trigger row is `—` here and is numbered in the trigger's story.

## Overview

The file operators work on files inside a [granted folder](./folders.md). **Each verb is its own
operator** (ADR-115 D2a): the same word names the step (`computer/read`), the agent tool
(`computer.read`) and the ban entry (`computer.read`), so a weak model learns one vocabulary, and a
missing or wrong prop is reported at that prop. `computer.files` is only a ban group, covering all
of them (see [access](./access.md)).

| Operator | Props                                           | Does                                                                      | Output                                                               |
| -------- | ----------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `list`   | `folder`, `path?`                               | Lists one level of the folder, or of a subfolder                          | `{ entries: [{ name, path, kind, size, modifiedAt }], total, more }` |
| `read`   | `folder`, `path`                                | Reads a text file (UTF-8): CSV, JSON, Markdown, plain text                | `{ path, size, modifiedAt, sha256, text }`                           |
| `write`  | `folder`, `path`, `content`, `replace?`         | Writes text to a file, creating missing subfolders                        | `{ path, size, sha256 }`                                             |
| `move`   | `folder`, `path`, `to`, `toFolder?`, `replace?` | Moves or renames a file, within the folder or into another granted folder | `{ path, toFolder, to }`                                             |
| `copy`   | `folder`, `path`, `to`, `toFolder?`, `replace?` | Copies a file                                                             | `{ path, toFolder, to, size, sha256 }`                               |
| `import` | `folder`, `path`, `bucket`, `key?`              | Copies a file from the folder into one of the app's buckets               | the `file` family's result: `{ key, filename, contentType, size }`   |
| `export` | `bucket`, `key`, `folder`, `path`, `replace?`   | Copies a file from a bucket into the folder                               | `{ path, size, sha256 }`                                             |

```yaml
- name: saveQuote
  type: computer
  operator: export
  props:
    bucket: quotes
    key: '{{steps.renderQuote.result.key}}'
    folder: quotes
    path: '{{trigger.data.record.customer}}/quote-{{trigger.data.record.number}}.pdf'
```

- `kind` is `file`, `folder`, `link` or `other`. `list` shows the first entries, the true `total`,
  and `more: true` when some were left out; the engine picks the window.
- A binary file is not `read` (it fails `file_type_refused`, saying to `import` it into a bucket);
  `write` writes text only. Binary content goes through a bucket, with `import` and `export`.
- A write, move, copy or export onto a file that is there fails `file_exists` unless `replace: true`.
  A missing source fails `file_not_found`. Deleting is not offered.
- Every file read, written, copied, imported or exported is limited by
  `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (`file_too_large`).
- **In an automation anyone may start** (a public webhook, a form, an auth or comment event, a manual
  run open to every account, a call from such an automation, an action template offered to AI
  clients, and a `folder` trigger), `folder`, `path`, `to`, `toFolder`, `bucket` and `key` hold no
  template; `content` may.
- **The one exception, in a `folder`-triggered automation** (ADR-115 D6): a step may name the file
  that arrived with `path: '{{trigger.data.file.path}}'` when its `folder` is the trigger's own
  folder, written literally; and its destination (`to`, the `path` of `export`, the `key` of
  `import`) may place it under its own name with `{{trigger.data.file.name}}` as the last segment of
  an otherwise literal path (`to: 'processed/{{trigger.data.file.name}}'`). Nothing else of the
  trigger, and no other run data, enters a location prop. A step using the exception refuses
  `replace: true` when the app loads, so a stranger's file never replaces the owner's.
- **Run history keeps no file content**: the folder, the path, the size, the modification time and
  the SHA-256. The text read reaches later steps of the same run in memory only. A `confidential`
  automation keeps only success, failure and duration.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-FILES: List, read, write, move and copy files in a granted folder, and bridge them with buckets

**As a** developer (or the AI building the app for its owner),
**I want to** work on files in a folder the owner granted, and pass files between that folder and the app's buckets,
**so that** "save every signed quote into my Quotes folder" or "import the bank's CSV from Downloads" is configuration.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-001 | `list` returns the files and subfolders of one level of a granted folder with their kind, size and modification time, in name order                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-002 | `list` of a folder holding more entries than its window returns the first window, the true total and `more: true`                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-003 | `read` returns the text of a UTF-8 file and its size, modification time and SHA-256, and a later step of the same run uses the text                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-004 | `read` of a file that is not UTF-8 text fails `file_type_refused`, saying to import it into a bucket                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-005 | `write` creates the file and any missing subfolders, and a reader of the folder never sees a half-written file                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-006 | `write`, `move`, `copy` or `export` onto an existing file fails `file_exists` and leaves it unchanged; with `replace: true` it replaces it                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-007 | `read`, `move`, `copy` or `import` of a missing file fails `file_not_found`, naming the folder and the path                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-008 | `move` renames a file inside its folder, and with `toFolder` moves it into another granted folder; the source is gone and the target holds the same bytes                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-009 | `copy` leaves the source unchanged and the copy holds the same bytes                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-010 | `move` or `copy` with a `toFolder` that is not granted fails `folder_not_bound`, and the source is unchanged                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-011 | `import` stores the file in the named bucket, and a `file/download` of the returned key gives the same bytes                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-012 | `export` writes a bucket file into the folder with the same bytes                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-013 | A read, write, copy, import or export over `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` fails `file_too_large` and writes nothing                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-014 | An `import` or `export` step naming a bucket the app does not declare fails validation, naming the bucket                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-015 | A file step that lacks a prop its operator needs, or carries one it does not take, fails validation naming where the step sits in the config and the prop; for a prop the operator does not take, the message lists the props it does take                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-016 | In an automation started by a public webhook or a form, a template in `folder`, `path`, `to`, `toFolder`, `bucket` or `key` fails validation naming the prop, and a template in `content` is accepted                                                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-017 | Run history of a `read` or `write` holds the folder, path, size, modification time and SHA-256, and none of the file's content                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-018 | Run history of a `confidential` automation's file step holds only its outcome and duration                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-019 | A file step inside a `loop` acts once per item, each with its own rendered path                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-021 | In a `folder`-triggered automation, a step using `{{trigger.data.file.path}}` in the trigger's own folder and `{{trigger.data.file.name}}` as the last segment of its destination (or of an `import` key) validates; the arriving file anywhere else in a location prop (another folder, the name before the last segment, another field of the file) fails validation naming the step and the prop; that the same step refuses `replace: true` is the `folder` trigger's own criterion | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-022 | A file that also has another name on the disk (a hard link) is listed as a `file`, and a `read` or a `copy` of it fails `file_type_refused` saying so, nothing copied                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-FILES-020 | With the family off, a file step fails `computer_unavailable`; without the desktop app and with the family on, it acts on a folder bound by environment variable                                                                                                                                                                                                                                                                                                                        | ✅     |

### Implementation References

- **Bridge**: `import` and `export` use the same storage port as the `file` family (`docs/user-stories/as-developer/automations/actions/file.md`).
- **Template rule**: the checker `transfer` uses (`src/domain/models/app/automations/actions/transfer/transfer-trigger-path-validation.ts`).
- **Related**: [folders](./folders.md), [open](./open.md), [search](./search.md), [the `folder` trigger](../../triggers/folder.md).
