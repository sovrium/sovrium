# Print It for Me

> **Feature Area**: Computer - Print
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Print](../../as-developer/automations/actions/computer/print.md)

## Context

A shop or a workshop still needs paper: a packing slip, a delivery note, a label. The owner's app can
print it on her usual printer when the moment comes.

---

## US-COMPUTER-PRINT-IT: Have my app print a document on my printer

**As a** business owner,
**I want to** my app to print the document it just made, on my usual printer,
**so that** the paper an order needs is ready without opening a file and printing it by hand.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                     | Status |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the person asks "when an order is paid, print two packing slips", WHEN an order is paid, THEN two packing slips go to her usual printer | [ ]    |
| —       | GIVEN no printer set up on her computer, WHEN a slip is due, THEN nothing is printed and the activity says no printer is set up               | [ ]    |
| —       | GIVEN a kind of file that cannot be printed this way, WHEN the app tries, THEN nothing is printed and the activity says why                   | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-PRINT`.
