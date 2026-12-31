# Something Is Wrong and I Am Told What to Do

> **Feature Area**: Desktop - Journeys
> **Role**: Business owner
> **Decision**: DEC-1921, DEC-1927; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md)
> **Surfaces crossed**: `US-DESKTOP-EDIT-LIVE`, `US-DESKTOP-DOWNLOAD-MODEL`, `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-EXPLAIN-REFUSAL`

## Context

Things go wrong on a person's computer: Ollama is not running, a download stops, an app's folder
was moved, the app cannot start. The person cannot read a log or a port number. Each failure is
said in one plain sentence with the one thing to do, and nothing they wrote is lost.

---

## US-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO: Be told plainly what is wrong and what to do

**As a** business owner who is not technical,
**I want to** read in one sentence what went wrong and what I can do,
**so that** I can fix it myself or carry on, without a log or a support call.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                              | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-001 | GIVEN an app that cannot start (its address is taken, or its file does not load), WHEN the window shows, THEN it says so in plain words with Try again, and shows no log line, port number, file detail or folder path | ✅     |
| APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-002 | GIVEN a request that changed nothing yet, WHEN the AI does not answer, THEN the chat says so in one sentence with what to do, the person's words are back in the box, and no other AI is asked                         | ✅     |
| APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-003 | GIVEN the AI downloading, WHEN the download stops, THEN the window says it stopped in words, with Try again, and Try again picks the download up while the box keeps waiting                                           | ✅     |
| APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-004 | GIVEN the computer refuses something the person asked (an app's folder that can no longer be found), WHEN it happens, THEN the panel shows that one sentence without a path, until the person closes it                | ✅     |
| APP-DESKTOP-JOURNEYS-TOLD-WHAT-TO-DO-005 | GIVEN a request under way, WHEN the AI's helper stops before the end, THEN the chat says what was kept and to try again, the Stop button goes and the box takes a request again                                        | ✅     |
| —                                        | GIVEN the real Sovrium application, WHEN Ollama is stopped, the model is missing, the builder crashes or the computer is offline, THEN each reaches the window as the sentence of these criteria                       | [ ]    |

### Implementation References

- **Proofs.** In the desktop app's UI harness (`specs/desktop/journeys/told-what-to-do.spec.ts`): `-001` to `-005`. Offline is `APP-DESKTOP-EDIT-LIVE-014`. Whether the native side reports each failure at all (the last row) is the native side's and the real-bundle tier's.
- **Related**: `US-DESKTOP-JOURNEYS-FIRST-APP`.
