# When a File Lands in My Folder, Do the Work

> **Feature Area**: Computer - Folder trigger
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [The folder trigger](../../as-developer/automations/triggers/folder.md)

## Context

The owner's scanner, her phone or her browser drop files into a folder. Each new file is work: a
receipt to log, a statement to import, a photo to attach. She wants the work to start by itself.

---

## US-COMPUTER-WHEN-A-FILE-ARRIVES: Start the work when a new file lands in my folder

**As a** business owner,
**I want to** my app to act on each new file I put in a folder,
**so that** "when I scan a receipt into Receipts, log the expense" happens without me uploading anything.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                               | Status |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the person asks "when I scan a receipt into Receipts, log the expense", WHEN she scans one, THEN within a minute an expense is in her table with the receipt attached                                             | [ ]    |
| —       | GIVEN a large file still being copied, WHEN the copy is under way, THEN nothing happens until the file is complete, and then it is handled once                                                                         | [ ]    |
| —       | GIVEN files added while the app was closed, WHEN she opens it again, THEN each of them is handled, once                                                                                                                 | [ ]    |
| —       | GIVEN the same receipt handled already, WHEN nothing changes in it, THEN it is never logged twice                                                                                                                       | [ ]    |
| —       | GIVEN she asked for PDFs and photos only, WHEN another kind of file lands there, THEN it is left alone                                                                                                                  | [ ]    |
| —       | GIVEN a folder that already holds files, WHEN she chooses it for the first time, THEN those files are left alone and only files arriving afterwards are handled, so an old folder never starts hundreds of jobs at once | [ ]    |
| —       | GIVEN a file is removed from the folder, WHEN it goes, THEN nothing is undone in the app                                                                                                                                | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-TRIGGERS-FOLDER`, `US-COMPUTER-GRANT-FOLDER`.
