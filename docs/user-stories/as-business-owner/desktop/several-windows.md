# Several Apps Open at Once

> **Feature Area**: Desktop - Windows
> **Role**: Business owner
> **Decision**: DEC-1882; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Sovrium is one application, with one icon in the Dock or the taskbar. Each of the person's apps opens
in a Sovrium window of its own and keeps running while the others are open, so the person can work in
the invoices app while the planning app stays up for the team. The operating system's Window menu lists
the open apps. Each app already has its own data folder and its own port, so several apps side by side
need no engine change; what they cost the computer is measured.

---

## US-DESKTOP-SEVERAL-WINDOWS: Keep several of my apps open at once, one window each

**As a** business owner,
**I want to** keep two or three of my apps open at the same time, each in its own window,
**so that** I use them side by side the way I use any other programs on my computer.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                             | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-SEVERAL-WINDOWS-001 | GIVEN two apps opened, WHEN the person looks at the screen, THEN each app is in a Sovrium window of its own, both keep running, and the Dock or the taskbar shows one Sovrium icon    | [ ]    |
| APP-DESKTOP-SEVERAL-WINDOWS-002 | GIVEN several apps open, WHEN the person opens the Window menu, THEN it lists the open apps by name, and choosing one brings its window to the front                                  | [ ]    |
| APP-DESKTOP-SEVERAL-WINDOWS-003 | GIVEN several apps open, WHEN the person adds a record in one, THEN no other app's records change                                                                                     | ✅     |
| APP-DESKTOP-SEVERAL-WINDOWS-004 | GIVEN several apps open, WHEN the person closes one window, THEN only that app stops, and the others keep running with their conversations                                            | [ ]    |
| APP-DESKTOP-SEVERAL-WINDOWS-005 | GIVEN several apps open, WHEN the assistant is making a change in one window, THEN the person can keep using and asking in the other windows                                          | [ ]    |
| APP-DESKTOP-SEVERAL-WINDOWS-006 | GIVEN three apps open on a laptop of the supported minimum, WHEN the person uses them, THEN the memory and processor Sovrium uses stay within the budget recorded for the desktop app | [ ]    |

### Implementation References

- **In the code**: one data folder and an operating-system-assigned port per project (`desktop/src-tauri/src/settings.rs`; `desktop/src-tauri/src/sidecar.rs`, its `engine_env` and `read_lock_port`).
- **Related**: `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-USE-MODE`, `US-DESKTOP-APP-IDENTITY`.
- **Proofs.** By the native side (`cargo test`, packaging tier): `-001`, `-002`, `-004`, `-005`. On the engine, one builder and one engine per app: `-003` by `specs/desktop/several-windows.spec.ts`: two engines started as the desktop app starts them, the same table in each, a record added in one absent from the other; the builder's window addressing adds `CLI-ASSIST-026`. By the measurement recorded with ADR-092 A1: `-006`.
