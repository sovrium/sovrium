# Computer Action: Open

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1907 (names always literal); [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D3 (the desktop app opens it), D6 (schemes, the document allowlist)
> **Business owner's view**: [Open it for me](../../../../as-business-owner/computer/open-for-me.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-OPEN`, numbered in row order (`-001` to `-010`); the desktop's own re-check is `—`, held by the shell's unit tests.

## Overview

`computer/open` opens a web address in the person's browser, a new email in her mail app, or a
document from a granted folder in the application she uses for it. It takes her focus, so it is the
desktop app that does it, after checking the target again itself.

```yaml
# A web address or an email
- name: openPortal
  type: computer
  operator: open
  props:
    url: 'https://portal.example.com/declarations'

# A document in a granted folder
- name: openQuote
  type: computer
  operator: open
  props:
    folder: quotes
    path: 'quote-{{trigger.data.record.number}}.pdf'
```

- Exactly one of `url`, or `folder` with `path`.
- A `url` is `http:`, `https:` or `mailto:` only.
- A file opens only if it is a regular file without execute permission **and** a document type on
  the allowlist: documents, spreadsheets, presentations, PDF, images, audio, video, plain text, CSV,
  Markdown. Anything else fails `file_type_refused`; an app launcher, a script, a shortcut file or
  a link file never opens.
- **In an automation anyone may start**, `url`, `folder` and `path` hold no template.
- Output: `{ opened: true }`.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-OPEN: Open a web page, an email or a document on the owner's computer

**As a** developer (or the AI building the app for its owner),
**I want to** open the page, the email or the document the owner needs next, on her computer,
**so that** the app hands her the right thing at the right moment instead of telling her where to find it.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                           | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-001 | In the desktop app, an `open` step with an `https:` address asks the desktop app to open it, and succeeds once the desktop app says it was opened                                                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-002 | A `mailto:` address opens a new email; an address with any other scheme (`file:`, `javascript:`, a custom scheme) fails validation when written, and fails `path_refused` when rendered at run time | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-003 | A PDF in a granted folder is opened                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-004 | A file whose type is not on the document allowlist (an app, a script, a shortcut or link file) fails `file_type_refused`, and nothing is opened                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-005 | A file with execute permission fails `file_type_refused`, whatever its name                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-006 | A file path leaving its folder fails `path_refused`, and the desktop app is never asked                                                                                                             | ✅     |
| —                                       | The desktop app, asked directly with a target leaving its folder, refuses it too (the shell's unit tests)                                                                                           | [ ]    |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-007 | An `open` step with both `url` and `folder`, or with neither, fails validation naming the step                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-008 | In an automation started by a public webhook or a form, a template in `url`, `folder` or `path` fails validation naming the prop                                                                    | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-009 | Without the desktop app, with the family on, the step fails `computer_unsupported`                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-010 | With the family off, the step fails `computer_unavailable`                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-OPEN-011 | A `mailto` address setting a field other than `to`, `cc`, `bcc`, `subject` and `body` (an attachment), or any address holding a backslash, fails `path_refused` and the desktop app is never asked  | ✅     |

### Implementation References

- **Address checks**: the kernel helpers (`src/domain/kernel/url/asset-url-safety.ts`, `src/domain/kernel/url/contact-address-safety.ts`).
- **Allowlist**: a wider list needs an amendment of ADR-115 (D6).
- **Related**: [access and codes](./access.md), [folders](./folders.md), [files](./files.md).
