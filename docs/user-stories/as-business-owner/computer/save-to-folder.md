# Save My Documents into a Folder

> **Feature Area**: Computer - Files
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Files](../../as-developer/automations/actions/computer/files.md)

## Context

The owner's accountant, her backup tool or her own habit expects documents in a folder of her
computer. The app can put them there, take a file from there into the app, and tidy a folder.

---

## US-COMPUTER-SAVE-TO-FOLDER: Have my app save, fetch and tidy files in my folders

**As a** business owner,
**I want to** my app to save the documents it makes into my folders, and take the files I put there into the app,
**so that** my files are where I and the people I work with expect them, without downloading and dragging them.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                          | Status |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the person asks "save every signed quote as a PDF in my Quotes folder, one subfolder per client", WHEN a quote is signed, THEN its PDF is in Quotes, in the client's subfolder               | [ ]    |
| —       | GIVEN a file of the same name already in the folder, WHEN the app saves another, THEN the existing file is kept unless the person asked for it to be replaced, and the activity says which         | [ ]    |
| —       | GIVEN the person asks "every morning, take the bank's CSV from my Bank folder and add the lines to Transactions", WHEN a new CSV is there, THEN its lines are in the table                         | [ ]    |
| —       | GIVEN the person asks "once an invoice is paid, move its PDF into Paid", WHEN an invoice is paid, THEN its PDF has moved                                                                           | [ ]    |
| —       | GIVEN the app's activity, WHEN the person reads what was done with a file, THEN she sees which folder, which file, its size and when, and never the file's contents                                | [ ]    |
| —       | GIVEN a file too large for the app, WHEN the app tries to take it, THEN nothing is taken and the activity says it was too large                                                                    | [ ]    |
| —       | GIVEN the person asks the app to delete files in her folder, WHEN the assistant answers, THEN it says the app does not delete files on her computer, and offers to move them into a folder instead | [ ]    |
| —       | GIVEN the person asks her app to erase everything it holds about a client, WHEN it does, THEN the activity tells her that copies saved into her folders are hers to remove                         | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-FILES`, `US-COMPUTER-GRANT-FOLDER`.
