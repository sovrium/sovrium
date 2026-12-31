# Run My App's Actions from the Menu Bar or a Keyboard Shortcut

> **Feature Area**: Computer - Tray menu and global shortcut
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)

## Context

Some of the owner's actions are started by hand: "send today's invoices", "back up now". She should
not need to open the app's window for them. From the menu bar (or the system tray) and from a
keyboard shortcut she chooses, she starts them directly. This is a setting of the desktop app, kept
by the desktop app on her computer: it is never part of her app's configuration, and the app
behaves the same online.

---

## US-COMPUTER-SHORTCUT: Start my app's manual actions from the menu bar or a shortcut of my choice

**As a** business owner,
**I want to** start the actions I usually run by hand from the menu bar or with a keyboard shortcut,
**so that** they are one click or one key away, whatever window I am in.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                            | Status |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN an app with actions anyone signed in may start by hand, WHEN the person opens Sovrium's menu in the menu bar, THEN she sees those actions under the app's name | [ ]    |
| —       | GIVEN that menu, WHEN she chooses an action, THEN it runs as if she had started it in the app, and a notice says when it is done or failed                           | [ ]    |
| —       | GIVEN Settings, WHEN she gives one of those actions a keyboard shortcut, THEN pressing it anywhere starts the action                                                 | [ ]    |
| —       | GIVEN a shortcut already used by her computer or another application, WHEN she picks it, THEN Sovrium says it is taken and keeps the previous one                    | [ ]    |
| —       | GIVEN an action that needs information before it starts, WHEN she starts it from the menu, THEN the app's window opens on that action instead of starting it blind   | [ ]    |
| —       | GIVEN any menu or shortcut setting, WHEN she looks at her app's configuration file, THEN it is unchanged                                                             | [ ]    |
| —       | GIVEN the app put online, WHEN it runs there, THEN it is unchanged by these settings                                                                                 | [ ]    |

### Implementation References

- **Who builds what**: the desktop app alone. No schema and no engine change: it starts the app's existing manual automations as the signed-in person.
- **Related**: the manual trigger (`US-AUTOMATIONS-TRIGGERS-MANUAL`), Settings (`US-DESKTOP-SETTINGS`).
