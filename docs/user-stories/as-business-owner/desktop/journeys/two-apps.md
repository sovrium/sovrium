# I Work on Two Apps

> **Feature Area**: Desktop - Journeys
> **Role**: Business owner
> **Decision**: DEC-1921, DEC-1923; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md)
> **Surfaces crossed**: `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-START-PROJECT-004`, `US-DESKTOP-SEVERAL-WINDOWS`

## Context

A person who has one app soon makes a second: the bakery after the studio. Each app has its own
window, the AI is chosen once for all of them, and the menu on the app's name goes from one to the
other. This story follows the second app from the first app's window to both apps side by side.

---

## US-DESKTOP-JOURNEYS-TWO-APPS: Make a second app and go from one to the other

**As a** business owner with a first app,
**I want to** make a second one without setting anything up again, and go from one to the other,
**so that** each part of my business has its app and I never lose my place in either.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                               | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-JOURNEYS-TWO-APPS-001 | GIVEN the first app's window, WHEN the person chooses "New app…" in the menu on the app's name, THEN a new window opens on Welcome and this window stays on the first app                                               | ✅     |
| APP-DESKTOP-JOURNEYS-TWO-APPS-002 | GIVEN the Welcome window "New app" opened, WHEN the person picks a way to start, THEN the second app is made without asking the AI again, and once it is ready its menu lists both apps, itself as this window's        | ✅     |
| APP-DESKTOP-JOURNEYS-TWO-APPS-003 | GIVEN the second app's window, WHEN the person chooses the first app in the menu, THEN the first app's window comes forward, nothing is made or reopened, and this window stays on the second app                       | ✅     |
| APP-DESKTOP-JOURNEYS-TWO-APPS-004 | GIVEN the real Sovrium application with two apps open, WHEN the person looks at the windows and closes one, THEN each window is titled with its app, Sovrium shows one icon, and the other window stays open on its app | ✅     |

### Implementation References

- **Proofs.** In the desktop app's UI harness (`specs/desktop/journeys/two-apps.spec.ts`): `-001` to `-003`, one window at a time. Two apps' records kept apart on two real engines are proved by `APP-DESKTOP-SEVERAL-WINDOWS-003`. Two real windows (`-004`) are proved by the `@desktop-bundle` tier (`specs/desktop/bundle/two-windows.spec.ts`), where each new app has sign-in and no owner yet, so the owner makes their account in the first window's pane before the second app is made and the first window's app is read on its signed-in home page, except "Sovrium shows one icon": the test build stays out of the Dock on purpose, so the icon is checked by hand on a release build.
- **Related**: `US-DESKTOP-JOURNEYS-COME-BACK`.
