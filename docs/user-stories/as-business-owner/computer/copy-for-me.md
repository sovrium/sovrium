# Put It on My Clipboard

> **Feature Area**: Computer - Clipboard
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Clipboard](../../as-developer/automations/actions/computer/clipboard.md)

## Context

The owner often pastes something from her app into another tool: a tracking number into a chat with
a customer, a reference into her bank's site. Her app can put it on the clipboard for her. It never
reads what she copied.

---

## US-COMPUTER-COPY-FOR-ME: Have my app put the text I need on my clipboard

**As a** business owner,
**I want to** my app to put the text I am about to paste on my clipboard,
**so that** I paste it straight into another tool.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                    | Status |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| —       | GIVEN the person asks "when a parcel is booked, put its tracking number on my clipboard", WHEN one is booked, THEN pasting gives the tracking number         | [ ]    |
| —       | GIVEN text she copied herself, WHEN the app puts something on the clipboard, THEN her text is replaced, and the activity says the app wrote to the clipboard | [ ]    |
| —       | GIVEN the app's activity, WHEN she reads it, THEN it says how long the copied text was, never the text                                                       | [ ]    |
| —       | GIVEN any question to the assistant about what she has copied, WHEN it answers, THEN it says the app cannot read her clipboard                               | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-CLIPBOARD`.
