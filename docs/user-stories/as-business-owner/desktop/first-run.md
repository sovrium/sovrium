# First Run

> **Feature Area**: Desktop - First run
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1933; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

The first minutes decide whether a non-technical person keeps going. Sovrium is one application on
macOS, Windows and Linux. Its first window opens on the Welcome screen, whose question is "how do you
want to start?", with three equal doors, in the person's language. The AI choice comes after a door is
picked, and only for the first app: every later app uses the same AI. Once the first app is made, the
same window shows it.

---

## US-DESKTOP-FIRST-RUN: Open the app for the first time and know what to do

**As a** business owner,
**I want to** open the app for the first time and see one clear way to begin, in my language,
**so that** I start building the app my team needs without reading anything first.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                             | Status |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-FIRST-RUN-001 | GIVEN a first launch on a machine whose system language is French, WHEN the window opens, THEN the Welcome screen is in French, and the person can switch to English from it                                                          | ✅     |
| APP-DESKTOP-FIRST-RUN-002 | GIVEN a first launch, WHEN the window opens, THEN the Welcome screen offers exactly three equal ways to start (from a tool used today, from an app of Sovrium's catalogue, from a description) and asks for nothing else first        | ✅     |
| APP-DESKTOP-FIRST-RUN-003 | GIVEN a first launch, WHEN the person picks a way to start, THEN the AI choice comes next, and no screen before it names a model, a port, a folder path or a file format                                                              | ✅     |
| APP-DESKTOP-FIRST-RUN-004 | GIVEN a person who closes the app during the first run, WHEN they open it again, THEN it resumes at the step they left, with what they had already chosen kept                                                                        | [ ]    |
| APP-DESKTOP-FIRST-RUN-005 | GIVEN the first app just made, WHEN it is ready, THEN the same Sovrium window shows it (the panel on the left, the app on the right), and nothing new appears in the Dock or the taskbar                                              | ✅     |
| APP-DESKTOP-FIRST-RUN-006 | GIVEN a machine that already has apps made in Sovrium, WHEN Sovrium opens, THEN it reopens the apps that were open when it was last quit, each in its own window, or the most recently used app if none was, never the Welcome screen | [ ]    |
| APP-DESKTOP-FIRST-RUN-007 | GIVEN a machine that already has apps, WHEN the person wants the Welcome screen again, THEN "New app…" in the menu on the app's name opens it in a new Sovrium window                                                                 | [ ]    |

### Rulings

- **The first app** (DEC-1933): the door "from a description" leads to the AI step, then
  `app_create { door: "description" }` makes a blank app in the person's Documents folder and shows
  it in this same window; the panel never sees its folder. The two other doors open their own list
  first (`US-DESKTOP-START-PROJECT-001`, `-002`); the second calls its apps ready-made only once
  four of them passed the ready-to-use bar (DEC-2164).

### Implementation References

- **In the code**: the shell's gallery and settings views (`desktop/src/views/main-view.ts`, `desktop/src/views/settings-view.ts`) and their copy (`desktop/src/copy.ts`).
- **Related**: `US-DESKTOP-CHOOSE-PROVIDER`, `US-DESKTOP-START-PROJECT-001` to `-004`, `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-SEVERAL-WINDOWS`.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/first-run.spec.ts`): `-001` to `-003`. By the native side (`cargo test`, packaging tier): `-004` to `-007`.
