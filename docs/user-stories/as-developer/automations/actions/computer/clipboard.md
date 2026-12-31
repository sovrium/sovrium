# Computer Action: Clipboard (write)

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1914, DEC-1920 (the message limit binds first), DEC-1932 (the limit is stated in bytes); [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D3 (the desktop app writes it), D6 (run history keeps the length only), D10 (reading the clipboard is not offered)
> **Business owner's view**: [Put it on my clipboard](../../../../as-business-owner/computer/copy-for-me.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD`, numbered in row order (`-001` to `-008`), in `specs/automations/actions/computer/clipboard.spec.ts`; DEC-1914 records the spec choices, DEC-1920 the message limit, DEC-1932 the limit in bytes.

## Overview

`computer/clipboard` puts text on the clipboard of the machine running the desktop app, ready to
paste: a tracking number, a drafted reply, an IBAN for a payment form. It **writes** only; reading
the clipboard is not offered.

```yaml
- name: copyTracking
  type: computer
  operator: clipboard
  props:
    text: '{{steps.bookParcel.result.trackingNumber}}'
```

- `text` is required and may be a template, even in an automation anyone may start. Once
  rendered, it goes to the desktop app in one message of at most 65,536 bytes: about 65,000 plain
  characters, fewer with accented letters, other scripts, emoji, quotes or line breaks. Past it the
  step fails `text_too_large`, naming that limit, and the desktop app is never asked, so the
  clipboard is unchanged. It is never cut: a cut IBAN pastes wrong.
- It replaces what the person had copied: that is why the desktop app, not the engine, does it.
- Run history keeps only the length of the text, never the text.
- Output: `{ copied: true, length }`.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-CLIPBOARD: Put text on the owner's clipboard

**As a** developer (or the AI building the app for its owner),
**I want to** put the text the owner is about to paste on her clipboard,
**so that** she pastes a number or a reply into another tool without copying it from the app by hand.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                 | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-001 | In the desktop app, a `clipboard` step asks the desktop app to put the rendered text on the clipboard, and succeeds once it says so                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-002 | Run history of the step holds the length of the text and none of the text                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-003 | A rendered text fitting one 65,536-byte message to the desktop app reaches the clipboard whole; one just past it fails `text_too_large`, naming that limit; the clipboard stays unchanged | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-004 | A `clipboard` step with no `text` fails validation naming the step                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-005 | No `computer` operator or agent tool returns what is on the clipboard                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-006 | Without the desktop app, with the family on, the step fails `computer_unsupported`                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-007 | With the family off, the step fails `computer_unavailable`                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-008 | A rendered text under 50,000 characters whose accents, quotes, line breaks and emoji take over 65,536 bytes fails `text_too_large`, naming that limit; the desktop app is never asked     | ✅     |

### Implementation References

- **Related**: [access and codes](./access.md), [agent tools](../../../ai/agents/computer-tools.md) (`computer.clipboard`, always held for approval).
