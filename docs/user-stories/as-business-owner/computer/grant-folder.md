# Give My App a Folder, and Take It Back

> **Feature Area**: Computer - Folders
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Folders](../../as-developer/automations/actions/computer/folders.md)

## Context

When the owner asks for something that works with files on her computer ("save the quotes in my
Quotes folder"), the app needs to know which folder she means. She shows it herself, once, by
choosing it on her computer; the app never chooses it for her and never reaches anything else. She
can see the folders her app uses and take any of them back.

---

## US-COMPUTER-GRANT-FOLDER: Choose which folder my app may use, see them all, and take one back

**As a** business owner,
**I want to** point my app at a folder of my computer myself, and remove that access whenever I like,
**so that** my app works with my files where I keep them, and with nothing else.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                     | Status |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the assistant has made a change that uses a folder called "Quotes", WHEN it has finished, THEN it tells the person the app needs her to choose that folder, and offers to open the place where she does | [ ]    |
| —       | GIVEN the person chooses a folder on her computer for "Quotes", WHEN the app next saves a quote, THEN the quote is in that folder                                                                             | [ ]    |
| —       | GIVEN Settings, WHEN the person opens "Folders this app uses", THEN each folder the app uses is listed by its name, with the place she chose or "not chosen yet"                                              | [ ]    |
| —       | GIVEN a folder not chosen yet, WHEN the app tries to use it, THEN nothing is written anywhere, and the app's activity says the folder is not chosen and where to choose it                                    | [ ]    |
| —       | GIVEN a chosen folder, WHEN the person takes the access back, THEN the app stops using it at once, without a restart, and her files stay where they are                                                       | [ ]    |
| —       | GIVEN the person tries to choose her whole disk, her home folder itself, a system folder or her app's own folder, WHEN she confirms, THEN the choice is refused with a sentence saying why                    | [ ]    |
| —       | GIVEN the computer asks whether Sovrium may open files in that folder, WHEN she refuses, THEN the app's activity says access was refused and where to allow it                                                | [ ]    |
| —       | GIVEN two apps open, WHEN she chooses a folder for one, THEN the other app does not get it                                                                                                                    | [ ]    |
| —       | GIVEN the app is copied to another computer or put online, WHEN it runs there, THEN no folder chosen on the first computer is used; each place is chosen again where the app runs                             | [ ]    |
| —       | GIVEN a folder on a drive that is unplugged, WHEN the app tries to use it, THEN the app's activity says the folder is not available, and the app uses it again once the drive is back                         | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-FOLDERS`; Settings (`US-DESKTOP-SETTINGS`).
