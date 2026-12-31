# Computer Action: Print

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1914; [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D3 (the engine sends it to the system's print queue), D6 (no run-data template where anyone may start)
> **Business owner's view**: [Print it for me](../../../../as-business-owner/computer/print-it.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-PRINT`, numbered in row order (`-001` to `-007`), in `specs/automations/actions/computer/print.spec.ts`; the operating system without an adapter and the command line the queue receives are `—`, held by unit tests (DEC-1914).

## Overview

`computer/print` sends a document to the machine's **default printer**: a packing slip when an order
is paid, a label when a parcel is booked.

```yaml
- name: printSlip
  type: computer
  operator: print
  props:
    bucket: packing-slips
    key: '{{steps.renderSlip.result.key}}'
    copies: 2
```

- The document is a bucket file (`bucket`, `key`) or a file in a granted folder (`folder`, `path`),
  exactly one of the two.
- PDF, images and plain text only; anything else fails `file_type_refused`.
- `copies` is optional, 1 to 20, default 1.
- Which printer is the machine's business, not the app's: the default printer is used, and a
  machine with no default printer fails `computer_unsupported` saying so.
- **In an automation anyone may start**, no prop holds a run-data template.
- Output: `{ sent: true }`: the document reached the print queue. Whether paper came out is the
  printer's story.
- Done by the engine, so it works without the desktop app where the family is on and the operating
  system has an adapter (macOS and Linux, through the system's print queue).

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-PRINT: Print a document on the machine's default printer

**As a** developer (or the AI building the app for its owner),
**I want to** print a document the app produced, on the printer of the computer running it,
**so that** the paper an order needs comes out without anyone opening and printing a file.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                             | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-PRINT-001 | A `print` step sends a bucket PDF to the default printer's queue with the number of copies asked, and succeeds once it is queued                                      | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-PRINT-002 | A PDF in a granted folder is printed the same way                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-PRINT-003 | A document that is not a PDF, an image or plain text fails `file_type_refused`, and nothing is queued                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-PRINT-004 | A document over `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` fails `file_too_large`                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-PRINT-005 | A `print` step with both a bucket file and a folder file, with neither, or with `copies` outside 1 to 20, fails validation naming the step                            | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-PRINT-006 | In an automation started by a public webhook or a form, a template in any prop of a `print` step fails validation naming the prop                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-PRINT-007 | A machine with no default printer fails `computer_unsupported` saying so                                                                                              | ✅     |
| —                                        | An operating system without a print adapter fails `computer_unsupported` naming the system (the adapter selection's unit tests: the test seam replaces every adapter) | [ ]    |
| —                                        | The document's content never reaches the print queue as an argument the queue could read as an option (the adapters' unit tests: the seam records no command line)    | [ ]    |

### Implementation References

- **Measured**: `/usr/bin/lp` and a default destination on the reference Mac (ADR-115 M5).
- **Harness**: the engine-executed operations are recorded through the test seam of ADR-115 D8; no spec prints paper.
- **Related**: [files](./files.md), [access and codes](./access.md).
