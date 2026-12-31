# The App's Name and Logo Inside Sovrium

> **Feature Area**: Desktop - App identity
> **Role**: Business owner
> **Decision**: DEC-1882; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

The person's app is theirs, and it looks it: inside a Sovrium window, the window title and the top of
the panel show the app's own name and logo, taken from its configuration. The application around it is
Sovrium: the Dock, the taskbar and the menu bar say Sovrium, and the desktop app's icon is always
Sovrium's, because one application now holds several of the person's apps. An app with no logo of its
own shows the Sovrium logo where its mark would be. A rename or a new logo asked in the chat changes all
of it at once, with nothing to restart. The name can also be changed by hand, from Settings or the menu on
the app's name: one box, the name people read only, written the way the chat writes it and listed in History
(the logo by hand comes later).

---

## US-DESKTOP-APP-IDENTITY: See my app's own name and logo while Sovrium stays the application

**As a** business owner,
**I want to** see my app's name and logo wherever the window shows which app I am in,
**so that** I always know which of my apps I am changing, and the app feels like mine.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                        | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-APP-IDENTITY-001 | GIVEN an app with a name and a logo, WHEN it is open in Sovrium, THEN the window title and the top of the panel show that name and logo                                                                                          | ✅     |
| APP-DESKTOP-APP-IDENTITY-002 | GIVEN any app open, WHEN the person looks at the Dock, the taskbar or the menu bar, THEN they say Sovrium and show Sovrium's icon, never the app's                                                                               | [ ]    |
| APP-DESKTOP-APP-IDENTITY-003 | GIVEN an app with no logo of its own, WHEN it is open, THEN the Sovrium logo stands where the app's mark would be (window title, top of the panel, the menu of apps, the rail), and no initials are drawn                        | ✅     |
| APP-DESKTOP-APP-IDENTITY-004 | GIVEN an app with no logo, WHEN the person asks for one in the chat without giving a picture, THEN the assistant says it needs the picture and that the Sovrium logo shows until then                                            | [ ]    |
| APP-DESKTOP-APP-IDENTITY-005 | GIVEN an open app, WHEN the person renames it or gives it a new logo in the chat, THEN the window title, the panel, the app's own menu and the menu of apps all show the change at once, nothing restarts, and no record changes | ✅     |

### Implementation References

- **In the code**: the app's name and its design charter's logo, both in its configuration (`src/domain/models/app/app.ts`); the shell's single window.
- **Related**: `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-SEVERAL-WINDOWS`, `US-DESKTOP-SETTINGS` (About Sovrium), `US-DESKTOP-START-PROJECT-003` (the plan proposes the name and logo).
- **Proofs.** In the desktop app's UI harness (`specs/desktop/app-identity.spec.ts`, the panel's half): `-001`, `-003`, `-005`. On the builder (`US-CLI-COMMANDS-ASSIST`): the name and logo `ready` carries, `CLI-ASSIST-001` and `-002`. By the native side (`cargo test`, packaging tier): the window title of `-001` and `-005`, `-002`. By the evaluation harness's scripted conversations: `-004`.
- **Decision**: DEC-1921 point 9 (where the name and logo come from); DEC-1939 (renaming by hand).
- **Renaming by hand**: `US-DESKTOP-RENAME-APP` (the doors, the form, the builder's write, History).
