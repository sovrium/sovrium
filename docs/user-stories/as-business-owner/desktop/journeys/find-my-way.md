# I Find My Way Around the Window

> **Feature Area**: Desktop - Journeys
> **Role**: Business owner
> **Decision**: DEC-1921, DEC-1923; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md)
> **Surfaces crossed**: `US-DESKTOP-EDIT-LIVE`, `US-DESKTOP-CONTEXT-TAB`, `US-DESKTOP-CHECKPOINTS-UNDO`, `US-DESKTOP-SETTINGS`, `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-FIRST-RUN`, `US-DESKTOP-CHOOSE-PROVIDER`

## Context

Some rules hold for every screen, not for one. This story states them once, so a new screen that
breaks one fails a test without anyone writing a test for it.

Three rules: everything that hides or opens something has a way back; a region longer than its box
scrolls, and the message box stays where it is; at each window size Sovrium supports (the smallest
it allows, the size it opens at, a large screen), nothing the person can press is cut off.

---

## US-DESKTOP-JOURNEYS-FIND-MY-WAY: Never be stuck in the window

**As a** business owner working on my app,
**I want to** always find a way back, see everything a list holds and reach every button,
**so that** I never have to quit Sovrium to get out of a screen.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                              | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-JOURNEYS-FIND-MY-WAY-001 | GIVEN the panel hidden to its narrow rail, WHEN the person brings it back, THEN it comes back at the width it had, with the window laid out as Sovrium lays it out, and going to Settings and back keeps that width                    | ✅     |
| APP-DESKTOP-JOURNEYS-FIND-MY-WAY-002 | GIVEN any screen opened from the panel (Settings, changing the AI from Settings, the apps menu), WHEN the person goes back, THEN they are where they were, on the tab they were on, and nothing was opened, made or changed on the way | ✅     |
| APP-DESKTOP-JOURNEYS-FIND-MY-WAY-003 | GIVEN the first run, WHEN the person goes back from each step (the model proposal, the own account, the AI choice), THEN they reach the step before, down to Welcome, and nothing they left was downloaded, kept or made               | ✅     |
| APP-DESKTOP-JOURNEYS-FIND-MY-WAY-004 | GIVEN a chat, a Context list and a History longer than their box in a short window, WHEN the person scrolls each, THEN its last line comes into view, and the message box stays in the same place while the chat scrolls               | ✅     |
| APP-DESKTOP-JOURNEYS-FIND-MY-WAY-005 | GIVEN the smallest window Sovrium allows, the size it opens at and a large screen, WHEN Welcome, the AI choice, the own account form, the panel and Settings show, THEN nothing the person can press is cut off or out of reach        | ✅     |
| APP-DESKTOP-JOURNEYS-FIND-MY-WAY-006 | GIVEN the real Sovrium application at each of these sizes, WHEN the panel is hidden and brought back, THEN the panel and the app beside it never overlap and the panel comes back at its width                                         | ✅     |

### Implementation References

- **Proofs.** In the desktop app's UI harness (`specs/desktop/journeys/find-my-way.spec.ts`): `-001` to `-005`. `-001` plays the window's layout as the native side does it (the panel's own view resized to the width the panel reports): the mocked window alone never resizes. The real window (`-006`) is proved by the `@desktop-bundle` tier (`specs/desktop/bundle/panel-rail.spec.ts`): the native layout and the panel's own view, at the three sizes.
- **Related**: `US-DESKTOP-JOURNEYS-FIRST-APP`, `US-DESKTOP-SEVERAL-WINDOWS`.
