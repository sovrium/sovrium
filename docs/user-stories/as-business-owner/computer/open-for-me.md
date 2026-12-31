# Open It for Me

> **Feature Area**: Computer - Open
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Open](../../as-developer/automations/actions/computer/open.md)

## Context

Sometimes the next step is outside the app: a supplier's site to fill in, an email to write, a
document to read. The app can open it on the owner's screen at the right moment.

---

## US-COMPUTER-OPEN-FOR-ME: Have my app open the page, email or document I need next

**As a** business owner,
**I want to** my app to open the web page, the new email or the document I need next,
**so that** I go straight to the work instead of looking for it.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                          | Status |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| —       | GIVEN the person asks "when a declaration is due, open the tax portal", WHEN one is due, THEN the portal opens in her usual browser                                | [ ]    |
| —       | GIVEN the person asks "when a client complains, open a new email to them", WHEN a complaint comes in, THEN a new email to the client opens in her mail app, unsent | [ ]    |
| —       | GIVEN the person asks "open the contract when it is signed", WHEN it is signed, THEN the PDF opens in the app she reads PDFs with                                  | [ ]    |
| —       | GIVEN a file that is a program, a script or a shortcut, WHEN the app is asked to open it, THEN it is never opened, and the activity says why                       | [ ]    |
| —       | GIVEN her app put online on a server, WHEN something is due to open, THEN nothing opens anywhere, and the activity says opening only happens in the desktop app    | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-OPEN`.
