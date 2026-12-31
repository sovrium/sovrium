# Host It Yourself

> **Feature Area**: Desktop - Self-hosting
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Hosting is never a condition of owning the app. "Host it yourself, for free" is its own row in the app's
Settings, beside "Put online": it opens the free self-hosting guide, for the person or someone technical
they work with. The app itself is its folder; "This app's folder → Show" reveals it, and the guide says
what to take from it (the file, the assets, and the data if they choose) and how to run it on a server
of their choice. The desktop app has no packaging step of its own. A self-hosted app has no config
mutation over HTTP; it is changed by editing its file, which the person keeps doing from the desktop app.

---

## US-DESKTOP-HOST-IT-YOURSELF: Run my app on a server of my own, for free

**As a** business owner,
**I want to** take my app to a server I or my provider run, without paying Sovrium,
**so that** I am never tied to one host, Sovrium included.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-HOST-IT-YOURSELF-001 | GIVEN any app, WHEN the person opens Settings, THEN "Host it yourself, for free" is a row of that app's part, and choosing it opens the self-hosting guide in the browser, with no Sovrium account asked | ✅     |
| APP-DESKTOP-HOST-IT-YOURSELF-002 | GIVEN Settings, WHEN the person chooses "Show" on "This app's folder", THEN the app's folder opens in the computer's file browser                                                                        | ✅     |
| APP-DESKTOP-HOST-IT-YOURSELF-003 | GIVEN the app's folder, WHEN someone technical follows the self-hosting guide, THEN the app runs on their server with the same pages, tables and automations, and its data if they brought it            | [ ]    |
| APP-DESKTOP-HOST-IT-YOURSELF-004 | GIVEN the self-hosting guide, WHEN the person reads it, THEN it says plainly that changes are then made in the desktop app and sent, never edited on the hosted app itself                               | [ ]    |

### Implementation References

- **In the code**: the engine's bundle and backup (stories `docs/user-stories/as-developer/cli/commands/bundle.md`, `docs/user-stories/as-developer/cli/commands/backup-restore.md`), which the guide uses.
- **Related**: `US-DESKTOP-PUT-ONLINE`, `US-DESKTOP-SETTINGS`.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/host-it-yourself.spec.ts`): `-001`. By the native side (`cargo test`, packaging tier): `-002`. By the self-hosting guide in the manual and its review: `-003`, `-004`.
