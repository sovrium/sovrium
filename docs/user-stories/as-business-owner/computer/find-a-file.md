# Find a File for Me

> **Feature Area**: Computer - Search
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Search](../../as-developer/automations/actions/computer/search.md)

## Context

The owner knows a file exists ("last month's bank statement") but not exactly where in her folder.
Her app can find it by its name and use it.

---

## US-COMPUTER-FIND-A-FILE: Have my app find a file in my folder by its name

**As a** business owner,
**I want to** my app to find the file it needs in my folder by what its name says,
**so that** I do not have to tell it the exact place every time.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                         | Status |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the person asks "when I close a month, attach that month's bank statement from my Bank folder", WHEN she closes March, THEN the March statement is attached | [ ]    |
| —       | GIVEN several files match, WHEN the app picks one, THEN it takes the newest, and the activity says how many matched                                               | [ ]    |
| —       | GIVEN no file matches, WHEN the app looks, THEN nothing is attached and the activity says nothing was found                                                       | [ ]    |
| —       | GIVEN her Bank folder, WHEN the app looks, THEN it never looks outside that folder                                                                                | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-SEARCH`.
