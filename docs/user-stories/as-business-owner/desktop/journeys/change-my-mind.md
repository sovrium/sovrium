# I Change My Mind

> **Feature Area**: Desktop - Journeys
> **Role**: Business owner
> **Decision**: DEC-1921, DEC-1928, DEC-2174; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md)
> **Surfaces crossed**: `US-DESKTOP-EDIT-LIVE`, `US-DESKTOP-CHECKPOINTS-UNDO`

## Context

A person who talks to an AI will often see a change and not want it, or stop a request halfway.
Sovrium keeps what a stopped request did and lists it, and never drops data without a yes on a card
that counts it. There is no undo: a change is corrected by asking for another one. This story follows
asking again, going back from History, saying no to a card, and asking for what a stopped request left.

---

## US-DESKTOP-JOURNEYS-CHANGE-MY-MIND: Ask again, stop, go back from History or say no, and always know what happened

**As a** business owner trying things in my app,
**I want to** correct a change by asking, stop a request, go back from History or refuse what a card asks,
**so that** trying something never costs me my app or my data.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                        | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-002 | GIVEN a request stopped after a change she does not want, WHEN the person asks for the opposite, THEN the chat offered no undo nor going back, the correction is made and shown as a change of its own, and History lists the stopped request and the correction | ✅     |
| APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-003 | GIVEN History open, WHEN the person chooses "Go back to before this change" on a change, THEN the card that counts what changes shows where they are, without their looking for it                                                                               | ✅     |
| APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-004 | GIVEN a request stopped after a change, WHEN the person asks only for what is missing, THEN the rest is made, its change shows, and no question is asked again                                                                                                   | ✅     |
| APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-005 | GIVEN a card asking a yes before data is lost, WHEN the person says no, THEN nothing changes, the card stops asking, and the message box takes the next request                                                                                                  | ✅     |

Withdrawn ([DEC-2174](../../../decisions.md)): `APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-001`. The ids are not used again.

### Implementation References

- **Proofs.** In the desktop app's UI harness (`specs/desktop/journeys/change-my-mind.spec.ts`): `-002` to `-005`. What a going back does to the app and its data is the builder's and the engine's (`specs/cli/commands/assist.spec.ts`).
- **Related**: `US-DESKTOP-JOURNEYS-COME-BACK` (a request cut short by quitting).
