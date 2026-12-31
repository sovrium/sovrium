# Computer Action: Search

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1914, DEC-1920 (which names are hidden); [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D3 (its own walk, never the operating system's index)
> **Business owner's view**: [Find a file for me](../../../../as-business-owner/computer/find-a-file.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-SEARCH`, numbered in row order (`-001` to `-008`), in `specs/automations/actions/computer/search.spec.ts`; DEC-1914 records the spec choices.

## Overview

`computer/search` finds files by name in a granted folder and its subfolders. It walks the folder
itself and never asks the operating system's search index, which does not stop at the folder's
edge.

```yaml
- name: findStatement
  type: computer
  operator: search
  props:
    folder: bank
    query: 'statement {{trigger.data.month}}'
    fileTypes: [pdf, csv]
```

- `query` matches file names, ignoring letter case and accents; every word must appear.
- `fileTypes` is optional, as on the `folder` trigger.
- Output: `{ results: [{ path, name, size, modifiedAt }], total, more }`, newest first. The engine
  picks how many it returns and how deep and how long it walks; when it stops early it says so
  (`more: true`, and `stoppedEarly: true` with the reason).
- Symbolic links are never followed. Hidden files and folders are skipped, by the `folder` trigger's
  rule: a name that is a dot followed by anything but a second dot. A name opening on `..` is
  listed like any other, and a step given its path stays inside the folder.
- **In an automation anyone may start**, `folder` holds no template; `query` may.
- Searching inside the files' text is not offered.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-SEARCH: Find files by name in a granted folder

**As a** developer (or the AI building the app for its owner),
**I want to** find the files whose name matches what the run is looking for, anywhere in a granted folder,
**so that** "attach last month's statement" works without the owner saying exactly where it is.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                     | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-001 | `search` returns the files of the folder and its subfolders whose name holds every word of the query, ignoring case and accents, newest first | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-002 | `fileTypes` keeps only the files with those extensions                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-003 | With more matches than its window, it returns the first window, the true total of what it walked and `more: true`                             | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-004 | A symbolic link to a folder outside the granted one is not followed, and nothing beyond it is returned                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-005 | A walk that reaches the engine's limit stops, returns what it found and says it stopped early                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-006 | A query with no match returns an empty list and the step succeeds                                                                             | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-007 | In an automation started by a public webhook, a template in `folder` fails validation and a template in `query` is accepted                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-SEARCH-008 | An unbound folder fails `folder_not_bound`; with the family off the step fails `computer_unavailable`                                         | ✅     |

### Implementation References

- **Related**: [folders](./folders.md), [files](./files.md), [agent tools](../../../ai/agents/computer-tools.md) (`computer.search`).
