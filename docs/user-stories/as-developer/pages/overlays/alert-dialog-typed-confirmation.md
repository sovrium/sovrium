# Alert Dialog Typed Confirmation

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/alert-dialog.ts`
> **E2E Specs**: `specs/pages/overlays/alert-dialog-typed-confirmation.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`confirmText` names the text to type, usually `$record.name` or `$session.email`.

---

## US-PAGES-OVERLAYS-ALERT-DIALOG-TYPED-CONFIRMATION: Alert Dialog Typed Confirmation

**As a** developer guarding an irreversible action,
**I want to** have a confirmation the reader must type before the confirm button enables,
**so that** deleting an account or a project takes a deliberate act, not a stray click.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                          | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-001 | Keep the confirm button disabled until the reader types the exact text                                                             | ✅     |
| APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-002 | Run the action once the typed text matches, and only then                                                                          | ✅     |
| APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-003 | Ask for a record value that reads like a session token as written, never resolved against the session of the reader                | ✅     |
| APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-004 | A confirmed delete refused because the writes were too many says so in a toast with how many seconds to wait, and the record stays | ✅     |

### A record value is text, not a token (APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-003)

`confirmText: $record.name` is filled from the record when the page is drawn. The value filled from the record is text, asked for exactly as stored; only a `$session` token the author wrote is resolved against the session. The dialog's message prints the name as stored too.

### A confirmed delete that is refused (APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-004)

A refusal for rate limit shows the same toast every page write shows — the requests were too many, retry in so many seconds, in the page's language — and the record stays (DEC-588).

### On the shadcn/ui anatomy

Reference: shadcn/ui Alert Dialog

The field is a Sovrium addition to shadcn/ui's Alert Dialog. It sits in the dialog's body, under `alert-dialog-description` and above `alert-dialog-footer`, the band that holds Cancel and the confirm button (`alert-dialog-action`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/alert-dialog.ts`
- **E2E Spec**: `specs/pages/overlays/alert-dialog-typed-confirmation.spec.ts`

## Regression Tests

| Spec ID                                                  | Workflow                                                                                   | Status |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-REGRESSION`         | An owner deletes a project only after typing its name                                      | `[x]`  |
| `APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-REGRESSION-2`       | An owner deletes a project whose name reads like a session token only by typing that name  | `[ ]`  |
| `APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-PENDING-REGRESSION` | An owner past her write budget is told to wait instead of losing the delete silently (004) | `[ ]`  |

---

## Coverage Summary

| User Story                                        | Title                           | Spec Count       | Status   |
| ------------------------------------------------- | ------------------------------- | ---------------- | -------- |
| US-PAGES-OVERLAYS-ALERT-DIALOG-TYPED-CONFIRMATION | Alert Dialog Typed Confirmation | 4 + 3 regression | Complete |
