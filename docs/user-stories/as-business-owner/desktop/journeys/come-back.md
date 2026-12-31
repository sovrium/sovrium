# I Come Back Tomorrow

> **Feature Area**: Desktop - Journeys
> **Role**: Business owner
> **Decision**: DEC-1921, DEC-1923, DEC-1946, DEC-1952, DEC-1955, DEC-1957 (A4), DEC-2174; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md)
> **Surfaces crossed**: `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-CHECKPOINTS-UNDO`, `US-DESKTOP-SETTINGS`

## Context

The person quits in the evening and opens Sovrium the next morning. They expect their app, not a
setup screen; what they were doing when they quit; and their choices as they left them.

---

## US-DESKTOP-JOURNEYS-COME-BACK: Pick up where I left off

**As a** business owner who quit Sovrium yesterday,
**I want to** find my app, my conversation and my choices as I left them,
**so that** I carry on without setting anything up again.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                 | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-JOURNEYS-COME-BACK-001 | GIVEN Sovrium opened the next day on an existing app, WHEN the window shows, while the app starts and once it is ready, even if it was ready before the window, THEN it opens on the app's panel, never on Welcome or the AI choice, and shows no folder path             | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-002 | GIVEN Sovrium quit while a request was running, WHEN the app opens the next day, THEN the chat says what that request did, names nothing as not done, offers neither to go back nor to finish it, and the box is free                                                     | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-003 | GIVEN the person chose a language in Settings yesterday, other than the computer's, WHEN Sovrium opens today, THEN the window is in the language they chose                                                                                                               | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-004 | GIVEN the real Sovrium application quit with one app open, WHEN it opens again, THEN that app opens in its window, on its panel and not on Welcome, and the app on the right is there again                                                                               | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-005 | GIVEN two apps open when Sovrium quit, WHEN it opens again, THEN both reopen, each in its window and titled with its app, and each window shows its app on the right                                                                                                      | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-007 | GIVEN a conversation yesterday, WHEN the app opens today, THEN the chat shows it again, oldest first: the person's words, the AI's answers and the changes, each as plain text; an app with no conversation shows nothing more                                            | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-008 | GIVEN yesterday's change seen on a page of the app, WHEN its card shows again today, THEN it offers Show me, which opens that page in the app on the right                                                                                                                | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-009 | GIVEN yesterday's change listed in History, WHEN the person chooses to go back to before it, THEN History's confirmation opens, counting what would change, and nothing changes before their yes                                                                          | ✅     |
| APP-DESKTOP-JOURNEYS-COME-BACK-011 | GIVEN the real Sovrium application quit after a change made in an app whose owner has made their account, WHEN it opens again, THEN the change's card shows again with Show me opening its page, and going back from History asks first, saying nothing will be lost      | ⏳     |
| APP-DESKTOP-JOURNEYS-COME-BACK-012 | GIVEN yesterday's change with two later ones and no record since, WHEN the person goes back to before it from History, THEN one sentence says the two later changes go too and no record is lost, with Go back and Keep it as it is, and nothing changes before their yes | ✅     |

Withdrawn ([DEC-2174](../../../decisions.md)): `APP-DESKTOP-JOURNEYS-COME-BACK-010`. The ids are not used again.

### Implementation References

- **Proofs.** In the desktop app's UI harness (`specs/desktop/journeys/come-back.spec.ts`): `-001` to `-003` (for `-001`, a window that listens too late to hear `ready` asks for it, `builder_ready`), and `-007`, the conversation shown again: the panel asks `read { what: "conversation" }` when the window opens and draws the `conversation` answer (DEC-1946 point 2) as plain text, never Markdown or HTML (DEC-1952 point 6), with the chat's own cards for the person's words, the answers and the changes. Which windows reopen is the native side's, proved by the `@desktop-bundle` tier (`specs/desktop/bundle/reopen.spec.ts`): `-004` and `-005`. A replayed change card that acts again (DEC-1955 point 1): `-008` and `-009` in the UI harness, the entry carrying the page the builder answers (`CLI-ASSIST-049`); `-011` in the `@desktop-bundle` tier. Going back when nothing would be lost (DEC-1957 amendment A4): `-012` in the UI harness, a `confirm` of kind `restore` with an empty `losses` list.
- **Related**: `US-DESKTOP-JOURNEYS-CHANGE-MY-MIND`, `US-DESKTOP-JOURNEYS-MY-AI`.
