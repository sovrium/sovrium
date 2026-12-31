# input-otp - One-time-code entry

## Overview

**Package**: `input-otp`
**Version**: 1.5.0
**Purpose**: The `input-otp` control: a verification code drawn one box per character over one real input, through shadcn/ui's `input-otp` anatomy (ADR-045 D3)
**Full Reference**: https://input-otp.rodz.dev (shadcn's anatomy: https://ui.shadcn.com/docs/components/input-otp)
**License**: MIT

The pin is **exact** (`1.5.0`). input-otp replaced the single-box one-time-code renderer in the
shadcn parity P7 input-otp swap.

## Why input-otp

- **It is what shadcn's input-otp is built on.**
- **The value stays ONE string in ONE named `<input>`.** input-otp keeps a single real input
  under the boxes, so a form posts the code exactly as the single box did, and the autofill hint
  (`autocomplete="one-time-code"`) and the numeric keyboard (`inputmode="numeric"`) stay on that
  input, where a phone looks for them.
- It is small, but still **lazy-only**: a page without a code field never downloads it.

## Where it is used

| File (under `src/presentation/`)             | Role                                                                                                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `islands/parts/otp-primitives.tsx`           | The adapted shadcn `input-otp` file: `InputOTP`, `InputOTPGroup`, `InputOTPSlot`, the separator. MIT notice; row in `shadcn-provenance`                    |
| `islands/form-controls/input-otp-island.tsx` | The `input-otp` island, registered in `islands/island-registry.ts`                                                                                         |
| `render/elements/input-otp-renderer.tsx`     | The server-drawn boxes with the one real input laid transparently over them, so the page has the control's size and a working field before any script runs |

A code typed or autofilled into the server-drawn input before the island mounts is carried into
it on mount (`initialValues`).

## Adaptations from shadcn

No `cn` (classes are joined), and the separator's icon is inline SVG.

## Payload

Measured by `Island Payload Budget` (`bun run scripts/drift/check-island-payload-budget.ts --table`),
2026-10-13, Bun 1.4.3:

| Measure                  | Before              | After     | Ceiling   |
| ------------------------ | ------------------- | --------- | --------- |
| Eager closure (code)     | —                   | 260,439 B | 261,000 B |
| `input-otp-island` mount | — (server-only box) | 12,034 B  | 21,000 B  |

The parts are reached only through the island's static import, so their bytes count in
the `input-otp-island` row; they carried a ceiling of their own while the auth form kept a lazy
`import()` of them, removed on 2026-10-29 because nothing called it.

`input-otp` is a row of `LAZY_ONLY_LIBRARIES` (`scripts/lib/drift/lazy-only-libraries.ts`,
markers `data-input-otp-container`, `input-otp-style`).

## Common pitfalls

- **One input per box** breaks autofill and posts several fields; input-otp's one input is the
  point.
- **Dropping `autocomplete="one-time-code"`** loses the phone's code suggestion.

## References

- input-otp: https://input-otp.rodz.dev
- shadcn/ui input-otp: https://ui.shadcn.com/docs/components/input-otp
- `docs/infrastructure/ui/shadcn.md`
- ADR-045 (`docs/architecture/decisions/045-shadcn-as-the-design-system.md`)
