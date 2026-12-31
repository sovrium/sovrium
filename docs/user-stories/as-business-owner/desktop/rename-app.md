# Rename the App by Hand

> **Feature Area**: Desktop - App identity
> **Role**: Business owner
> **Decision**: DEC-1939; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

The app's name is the one thing a person expects to type themselves. From the menu on the app's name or
from Settings, one box holds the name people read; saving writes it the way the chat would, through the
same typed operation, so the change is checked, listed in History and can be gone back on. Only the name
changes: the app's identifier, its address and its data stay where they are. The logo by hand comes later;
every other change to the app is still asked in the chat.

---

## US-DESKTOP-RENAME-APP: Rename my app myself, without asking the AI

**As a** business owner,
**I want to** type a new name for my app and save it,
**so that** the name I see everywhere is the one I chose, without explaining it to an AI.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                     | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-RENAME-APP-001 | GIVEN an open app, WHEN the person chooses "Rename this app…" in the menu on its name, THEN Settings opens on a rename form whose one box holds the current name, and Save sends the new name, trimmed                                        | ✅     |
| APP-DESKTOP-RENAME-APP-002 | GIVEN Settings, WHEN the person chooses Rename on the Name row, types a new name and presses Enter, THEN the same form sends that name, trimmed                                                                                               | ✅     |
| APP-DESKTOP-RENAME-APP-003 | GIVEN the rename form, WHEN the box is empty, blank or unchanged, THEN Save is unavailable; and WHEN the person presses Escape or Cancel, THEN the form closes and nothing is sent                                                            | ✅     |
| APP-DESKTOP-RENAME-APP-004 | GIVEN a new name sent, WHEN Sovrium refuses it, THEN one sentence under the box says why and is read as the box's description, the box is marked invalid and keeps what was typed, and Save is unavailable only while the name is being saved | ✅     |
| APP-DESKTOP-RENAME-APP-005 | GIVEN a new name sent, WHEN Sovrium has written it, THEN the form closes and the new name shows in Settings and at the top of the panel, with nothing restarted                                                                               | ✅     |
| APP-DESKTOP-RENAME-APP-006 | GIVEN an app with no AI chosen, WHEN its window sends a new name, THEN Sovrium writes it as the display name, keeps the identifier, answers that it is renamed and sends ready with the new name                                              | ✅     |
| APP-DESKTOP-RENAME-APP-007 | GIVEN an app, WHEN its window sends a name that is blank, on two lines or over 100 characters, THEN Sovrium refuses it with one sentence, and the configuration is unchanged                                                                  | ✅     |
| APP-DESKTOP-RENAME-APP-008 | GIVEN an app renamed by hand, WHEN the person opens History, THEN the rename is an entry, and going back to before it restores the old name everywhere the window shows it                                                                    | ✅     |
| APP-DESKTOP-RENAME-APP-009 | GIVEN an app renamed by hand, WHEN Sovrium announces the new name, THEN the window title and the app's entry in "Your apps" show it at once                                                                                                   | [ ]    |
| APP-DESKTOP-RENAME-APP-010 | GIVEN the rename form open, WHEN the person leaves Settings by its back button without saving and opens Settings again, THEN Settings shows its rows with no rename form, and nothing was sent                                                | ✅     |

### Rulings

- **One value by hand.** The box writes `displayName` only; `name` (the identifier behind the address,
  the tool prefix and the analytics key) never changes.
- **The path.** The panel calls `builder_rename { id, name }`; the native side writes the builder frame
  `rename { id, name }` and never a file; the builder runs `set_brand { name }` through the guarded
  writer, in turn with other changes, takes a checkpoint, answers `renamed { id, ok }` (a refusal adds
  `code`, `invalid-name` or `not-written`, and `text`) and sends `ready` again.
- **A rename sent while the AI is changing the app** is saved once that change is done; it is never
  refused for that.
- **The engine judges a name**, by the display name's own rule; the panel only keeps Save unavailable for
  an empty, blank or unchanged box.

### Implementation References

- **In the code**: the display name (`src/domain/models/app/display-name.ts`); the frames
  `BuilderRenameFrameSchema`, `BuilderRenamedOkFrameSchema` and `BuilderRenamedRefusedFrameSchema`
  (`src/domain/models/api/config/builder-channel.ts`); the operation's
  arguments `SetBrandArgumentsSchema` (`src/domain/models/api/config/edit-operation-arguments.ts`).
- **Related**: `US-DESKTOP-APP-IDENTITY`, `US-DESKTOP-SETTINGS` (`APP-DESKTOP-SETTINGS-012`, the Name row),
  `US-DESKTOP-SWITCH-APPS` (`APP-DESKTOP-SWITCH-APPS-008`, the menu item), `US-DESKTOP-CHECKPOINTS-UNDO`.
- **Proofs.** In `specs/desktop/rename-app.spec.ts`: the panel's half in the desktop app's UI harness,
  `-001` to `-005` and `-010`; the builder's half, which spawns `sovrium assist`, `-006` to `-008`. By the native side
  (`cargo test`, packaging tier): `-009`.
- **Decision**: DEC-1939.
