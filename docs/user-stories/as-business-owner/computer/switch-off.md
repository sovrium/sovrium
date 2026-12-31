# Turn Computer Access Off

> **Feature Area**: Computer - Access
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Where it works, and how it fails](../../as-developer/automations/actions/computer/access.md)

## Context

In the desktop app, an app may act on the computer: show notices, keep it awake, work in folders the
owner granted. The owner can switch all of that off, and back on, without asking the assistant and
without changing her app.

---

## US-COMPUTER-SWITCH-OFF: Stop my app from acting on my computer, and allow it again

**As a** business owner,
**I want to** switch off everything my app does on my computer in one place, and switch it back on,
**so that** I stay in charge of my machine whatever the app was built to do.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                 | Status |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN an app open in the desktop app, WHEN the person opens Settings, THEN she finds one switch for "this app may act on my computer", on by default, for that app only                                   | [ ]    |
| —       | GIVEN two apps open, WHEN she turns the switch off for one, THEN the other still acts on her computer                                                                                                     | [ ]    |
| —       | GIVEN the switch turned off, WHEN the app next tries to show a notice, keep the computer awake or touch a folder, THEN nothing happens on the computer and the app's activity says computer access is off | [ ]    |
| —       | GIVEN the switch turned off, WHEN the person uses the app, THEN everything else in it works as before                                                                                                     | [ ]    |
| —       | GIVEN the switch flipped either way, WHEN the change takes effect, THEN that app's window reloads, and work it had in progress carries on                                                                 | [ ]    |
| —       | GIVEN the switch turned back on, WHEN the app next acts on the computer, THEN it works again                                                                                                              | [ ]    |
| —       | GIVEN any position of the switch, WHEN the person looks at her app's configuration file, THEN it is unchanged                                                                                             | [ ]    |

### Implementation References

- **Who builds what**: the engine honours the switch; the setting's place and words are the desktop app's.
- **Per app** (ADR-115 D1, revision 1): each open app has its own switch, kept beside that app's folder grants on this computer. Flipping it restarts that one app, so its window reloads; work in progress carries on. "Off for every app" is the switch flipped in each, which Settings may offer as one gesture.
- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-ACCESS`; the desktop Settings story (`US-DESKTOP-SETTINGS`).
