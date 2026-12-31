# Computer Action: Notify

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891; [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D3 (the desktop app shows it), D4 (rate limit, caps)
> **Business owner's view**: [Tell me on my computer](../../../../as-business-owner/computer/tell-me.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-NOTIFY`, numbered in row order over the criteria an E2E spec can observe (`-001` to `-010`); a row marked `—` is held by the desktop app's own tests, named in its row.

## Overview

`computer/notify` shows a notification on the screen of the machine running the desktop app, the
banner the operating system shows for any application, credited to Sovrium. It is not the in-app
notification of `notification/create`, which a person finds inside the app and which follows her
preferences: `computer/notify` reaches whoever sits at this one computer, now, and is kept nowhere.

```yaml
- name: tellOwner
  type: computer
  operator: notify
  props:
    title: 'Invoice {{trigger.data.record.number}} paid'
    body: '{{trigger.data.record.customer}} paid {{trigger.data.record.total}} EUR.'
```

- `title`: required. Written as a literal it holds 1 to 100 characters, and a longer literal is
  refused when the app loads. Rendered from run data, a title over 100 characters is cut with an
  ellipsis, and a title that renders empty becomes the automation's name: run data never fails the
  step.
- `body`: optional, up to 500 characters once rendered; a longer rendered text is cut with an
  ellipsis, never refused.
- Both may be templates, even in an automation anyone may start (ADR-115 D6): they are text shown,
  never a place reached.
- Output: `{ shown: true }`. Run history keeps the title and the body like any step input.
- The desktop app limits how many notifications one app may show in a short time; beyond it the step
  fails `computer_rate_limited`. The limit is the desktop app's, never a key. The engine only passes
  the desktop app's answer on.
- Without the desktop app (a server, or `sovrium start` with the family on) the step fails
  `computer_unsupported`: there is no engine-side fallback.

**Which to choose.** `computer/notify` reaches whoever sits at this one computer, now, and is kept
nowhere; it does nothing on a server. `notification/create` reaches named people inside the app,
on any device, follows each person's preferences, and stays until they read it. An app put online
uses `notification/create`; an alert for the owner at her own desk in the desktop app uses
`computer/notify`; an app that runs in both places may hold both.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-NOTIFY: Show a notification on the computer running the app

**As a** developer (or the AI building the app for its owner),
**I want to** show a notification on the owner's computer from an automation,
**so that** she learns at once that something needs her, without opening the app or reading an email.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-001 | In the desktop app, a `notify` step asks the desktop app to show one notification with the rendered title and body, and succeeds with `{ shown: true }` once the desktop app says it was shown           | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-002 | The title and body read the trigger and earlier steps, rendered when the step is reached                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-003 | A rendered body over 500 characters is cut with an ellipsis and the step succeeds                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-004 | A rendered title over 100 characters is cut with an ellipsis, and a title that renders empty becomes the automation's name; the step succeeds                                                            | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-005 | A `notify` step with no title, or a title written longer than 100 characters, fails validation naming the automation and the step                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-006 | When the person has turned Sovrium's notifications off, the step fails `computer_permission_denied`, saying where to turn them back on                                                                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-007 | When the desktop app answers that this app reached its limit of notifications, the step fails `computer_rate_limited`                                                                                    | ✅     |
| —                                         | The desktop app counts each app's notifications over a sliding window, refuses beyond the limit, and shows the next one after the window (the shell's unit tests)                                        | [ ]    |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-008 | Without the desktop app, with the family on, the step fails `computer_unsupported`                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-009 | With the family off, the step fails `computer_unavailable` and the app keeps running                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-010 | A `notify` step in an automation started by a public webhook or a form may template its title and body, and the app starts                                                                               | ✅     |
| —                                         | Two apps open in the desktop app at once each show their own notifications, and one app reaching its limit does not stop the other's (the shell counts per engine: its unit tests)                       | [ ]    |
| —                                         | When macOS cannot ask for notification permission (an error, no prompt shown), the step fails `computer_unsupported` quoting macOS's reason, never `computer_permission_denied` (the shell's unit tests) | [x]    |

### Implementation References

- **Shown by**: the desktop app, through macOS's own notifications (UserNotifications), on a request from the engine over the channel of ADR-115 D4. The notification is credited to Sovrium, with the sending app's display name (else its folder's name) on the subtitle line, and each app's notifications are grouped apart (ADR-115 M13). A desktop build run outside an `.app` bundle (a development build) cannot call UserNotifications, so it does not offer `notify` and the engine answers `computer_unsupported` (ADR-115 M7, M13).
- **Not the same as**: `notification/create` (in-app, per-person preferences, `docs/user-stories/as-developer/automations/actions/notification.md`).
- **Related**: [access and codes](./access.md).
