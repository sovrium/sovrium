# My First App From a Sentence

> **Feature Area**: Desktop - Journeys
> **Role**: Business owner
> **Decision**: DEC-1921, DEC-1923, DEC-1933, DEC-1957; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md)
> **Surfaces crossed**: `US-DESKTOP-FIRST-RUN`, `US-DESKTOP-CHOOSE-PROVIDER`, `US-DESKTOP-DOWNLOAD-MODEL`, `US-DESKTOP-START-PROJECT-003`, `US-DESKTOP-EDIT-LIVE`

## Context

A journey, not a screen: the feature stories prove each screen on its own. This story follows one
person from the first launch to the first change they asked for, across every screen on the way, so a
break between two screens fails a test.

The person runs a small trading company. They open Sovrium for the first time, pick "from a
description", choose an AI, and write one sentence: "People sign in, then see the suppliers list."

---

## US-DESKTOP-JOURNEYS-FIRST-APP: Go from the first launch to the first change I asked for

**As a** business owner who has never built an app,
**I want to** open Sovrium, say in one sentence what my team needs, and see it happen in my app,
**so that** I know within minutes that this tool can do what I need.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                        | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-JOURNEYS-FIRST-APP-001 | GIVEN a first launch, WHEN the person picks "from a description", chooses their own account, enters their key and writes their first sentence, THEN the app is made in this same window and the sentence reaches the AI exactly as written, shown in the chat as theirs                                                          | ✅     |
| APP-DESKTOP-JOURNEYS-FIRST-APP-002 | GIVEN the first app open and the sentence "People sign in, then see the suppliers list", WHEN the AI asks one question answered by a choice and makes the change, THEN the chat shows each of them in turn, with no plan card, and "Show me" opens the suppliers list in the app                                                 | ✅     |
| APP-DESKTOP-JOURNEYS-FIRST-APP-003 | GIVEN a first launch where the person chooses an AI on this computer, WHEN the download is under way, THEN the app is already there, the message box says it waits for the AI, and once the AI is ready the person's first sentence reaches it                                                                                   | ✅     |
| APP-DESKTOP-JOURNEYS-FIRST-APP-004 | GIVEN a computer whose language is French, WHEN the person goes from Welcome to their first sentence, THEN every screen on the way is in French: Welcome, the AI choice, the panel and its message box                                                                                                                           | ✅     |
| —                                  | GIVEN any supported AI, the weakest included, and the sentence "People sign in, then see the suppliers list", WHEN the AI carries it out, THEN the app asks people to sign in, signed-in people see the suppliers list, and a visitor who is not signed in sees the sign-in page                                                 | [ ]    |
| APP-DESKTOP-JOURNEYS-FIRST-APP-005 | GIVEN the real Sovrium application on a clean computer, taken from Welcome to a new app whose owner has made their account in it, WHEN the person sends their first sentence to a test AI, THEN once the request is over the app on the right, signed in as them, shows its last change without a reload, inside the same window | ✅     |
| APP-DESKTOP-JOURNEYS-FIRST-APP-006 | GIVEN the real Sovrium application, a request that has made a change and an AI slow to answer next, WHEN the person chooses Stop, THEN the chat says at once that it stopped, listing the change kept, the message box is usable again, and the AI's answer in progress is cancelled                                             | ✅     |

### Implementation References

- **Proofs.** In the desktop app's UI harness (`specs/desktop/journeys/first-app.spec.ts`, the window's front end with the native side mocked): `-001` to `-004`. The sentence carried out by the weakest model through the engine's operations (the fifth row) is the builder's and the operations' (`specs/cli/commands/assist.spec.ts`, `specs/ai/edit-operations.spec.ts`). The real application end to end (`-005`), and Stop during a slow answer in it (`-006`, DEC-1957 point 1), are proved by the `@desktop-bundle` tier (`specs/desktop/bundle/first-chat.spec.ts`), which drives the built app with a fake local model. A new app from a description already has sign-in and no owner, so its pane first shows the app's first-account page; the test makes the owner's account there, then sends the sentence to the app shown signed in. "Without a reload" is read from the person's side: they reload nothing and no window opens, while the app on the right stays the same view at the same address and is refreshed by the engine once the change is applied.
- **Related**: `US-DESKTOP-JOURNEYS-MY-AI`, `US-DESKTOP-JOURNEYS-FIND-MY-WAY`.
