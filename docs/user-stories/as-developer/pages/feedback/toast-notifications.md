# Toast Notifications

> **Feature Area**: Pages - Feedback Components
> **Schema**: The `toast` type and `ToastSchema` in `src/domain/models/app/pages/components/action.ts`
> **E2E Specs**: `specs/pages/feedback/`

---

## Overview

Toast notifications provide transient, non-blocking feedback messages that appear in response to user actions. They are typically triggered as side effects of button clicks, form submissions, or API responses. Toasts support multiple severity variants, auto-dismiss behavior, and optional action buttons, all configured declaratively through the page action system.

### Component Types Covered

| Component | Schema Type | Purpose                                               |
| --------- | ----------- | ----------------------------------------------------- |
| Toast     | `toast`     | Transient notification message triggered by an action |

---

## US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001: Toast Display

**As a** developer,
**I want to** trigger a toast notification from a page action,
**so that** users receive visual feedback about the result of their interaction.

### Configuration

```yaml
pages:
  - name: contacts
    path: /contacts
    components:
      - type: button
        content: Save Contact
        props:
          id: save-btn
        action:
          type: fetch
          url: /api/tables/contacts/records
          method: POST
          body:
            name: Alice Johnson
            email: alice@example.com
          onSuccess:
            type: toast
            variant: success
            message: Contact saved successfully!
          onError:
            type: toast
            variant: destructive
            message: Failed to save contact. Please try again.
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                        | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001 | `type: 'toast'` in an action response renders a notification message                                                                                                                             | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002 | Toast supports variant styling: `default`, `success`, `destructive`, `warning`                                                                                                                   | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-009 | A button whose action is a toast shows that toast when clicked                                                                                                                                   | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-017 | An error toast is drawn in the error colour roles the inline alerts use (`--color-error-bg`, `--color-error-fg`), so it never looks like a success toast                                         | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-018 | `design.components.toast` reaches the toast element: `parts.root` on every toast, `variants.<variant>.root` only on the toasts of that variant, and the classes take effect                      | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-019 | On a French page every toast's close button is named « Fermer », whichever runtime drew the toast, and `languages.translations.<lang>['sovrium.toast.dismiss']` renames it                       | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-020 | A raised toast in a status tone draws its icon before its text, hidden from assistive technology, and the `toast` entry's `icon`, `title` and `description` parts reach it, as on a placed toast | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-021 | An action's toast `title` is shown wherever the action raises the toast: a button, a table's row action, and every other control that raises one                                                 | ✅     |

**One toast, however it is raised (020, 021).** A toast a save or a press raises has the icon, the title and the design parts a placed toast has; `title` is drawn by every control that raises an action's toast (DEC-1829, Amendment 2).

**A toast as the whole action (009).** A button whose `action` is `{ type: toast }` shows that toast when pressed, with no request.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `ToastSchema`, `variant`, `message`

---

## US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002: Toast Behavior

**As a** developer,
**I want to** configure toast auto-dismiss duration and action buttons,
**so that** toasts disappear automatically or allow users to take follow-up actions.

### Configuration

```yaml
pages:
  - name: tasks
    path: /tasks
    components:
      - type: button
        content: Delete Task
        props:
          id: delete-btn
          className: bg-red-600 text-white
        action:
          type: fetch
          url: /api/tables/tasks/records/42
          method: DELETE
          onSuccess:
            type: toast
            variant: default
            message: Task deleted.
            duration: 5000
            actionLabel: Undo
            actionUrl: /api/tables/tasks/records/42/restore
```

### Acceptance Criteria

| Spec ID                                                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                | Status |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-003                   | Toast auto-dismisses after a configurable `duration` in milliseconds                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-004                   | Toast can include an action button (`actionLabel`) for user interaction                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-005                   | A toast declaring no `duration` is dismissed on the documented 5000 ms default and stops intercepting pointer events where it stood; an `error` toast is not put on a timer                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-006                   | A toast that never expires can be dismissed by the operator, by keyboard, one at a time: the message sits in its own `[data-toast-message]` node, the toast carries a `[data-toast-dismiss]` button with a non-empty accessible name that is in the tab order, `Escape` clears the most recent one, dismissing one leaves every other toast standing and frees the space it occupied. A toast already on a timer carries no such control | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-007                   | A failure is announced ASSERTIVELY and a confirmation is not, read from wherever the live region sits, so the criterion does not pick the implementation's shape; and the page keeps serving exactly ONE standing live region                                                                                                                                                                                                            | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-008                   | A toast raised by one of the page's own inline runtimes (the command palette's built-in dark-mode action, or a reorderable list's declared `onReorder` toast) obeys the SAME policy as one raised by an action handler: a confirmation leaves on its own after the documented default, and a failure persists, carries a `[data-toast-dismiss]` control, and is announced assertively                                                    | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-010                   | A button whose `fetch` succeeds with a toast beside a `navigate` to another page shows that toast on the page it lands on, once: reloading the landing page shows it no more                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-011                   | An edit form whose save is confirmed by a toast and followed by a move to another page shows that toast on the page it lands on, a page that raises no toast of its own                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-BEHAVIOR-REGRESSION-3 | A bookkeeper and an editor are told on the page they land on                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-012                   | `loadingMessage` shows a loading toast while the request is in flight, and the same toast turns into the success message                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-013                   | When the request fails, the loading toast turns into the error message                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-014                   | A placed `toast` takes a `toastVariant` and an action button that posts to its `actionUrl`                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-015                   | A placed `toast` with a `duration` dismisses itself once that time has passed                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-016                   | A `fetch` action's `onError` toast that declares an `actionLabel` and no `actionUrl` offers that label as a Retry button; pressing it dismisses the failure toast and runs the same action again (the same request, then its own `onSuccess` or `onError`) without asking the action's confirmation a second time                                                                                                                        | ✅     |

### A confirmation follows the reader to the next page (`-010`, `-011`)

When a success shows a toast and moves the reader to another page of this site, the toast travels
with the reader: the next page shows it once as it loads, in the same notice region and under the
same dismissal rules as any other toast. A reload does not repeat it, and a carried toast older than
a minute is dropped. The landing page needs no control of its own that raises toasts. A move that
stays on the page (`#section`) shows the toast in place. The same holds for a hosted form's redirect
(APP-FORMS-316), a row action (APP-PAGES-DATATABLE-113) and a menu item
(APP-PAGES-DROPDOWN-MENU-021). Decision: DEC-530.

### Loading toasts and the placed toast

Reference: shadcn/ui Sonner

One toast says what is happening while a request runs, then becomes the success or the error. A fetch toast takes `loadingMessage`: while the request is in flight one `loading` toast reads `loadingMessage`, and when the answer arrives that same toast reads the `onSuccess` or `onError` message — one toast, never two. The `toast` placed as a page component takes `toastVariant`, `duration`, and the `actionLabel` / `actionUrl` pair a fetch toast carries.

A toast is read as `[data-toast]` and its `data-variant`.

A fragment of a page's `components`:

```yaml
- type: button
  content: Send invoice
  action:
    type: fetch
    url: /api/invoices/inv-0193/send
    method: POST
    onSuccess:
      type: toast
      variant: success
      message: Invoice sent to Maison Dufour
      loadingMessage: Sending the invoice…
- type: toast
  content: 42 contacts imported, 3 skipped as duplicates
  toastVariant: warning
  duration: 8000
  actionLabel: Undo import
  actionUrl: /api/imports/imp-77/undo
```

### Notes

`duration` is the override, not the switch. Omitted, a toast is dismissed on the
documented 5000 ms default; declared, that value is used. Two kinds are exempt from
the default and only from the default — a toast whose `variant` is `error` or
`destructive`, and one that renders an action button — because a failure nobody read is a
failure that did not happen, and an action that expires before it is reached is not an
action. An explicit `duration` still wins over both.

The toaster is pinned to a corner of the viewport, so a toast that stays covers that corner. `-005`
therefore asserts the topmost element at the toast's own position rather than its visibility.

#### A toast that never expires can be dismissed (`-006`)

An `error` toast is not on a timer, so it carries a `[data-toast-dismiss]` button with an accessible name, in the tab order, and `Escape` clears the most recent one. The message sits in its own `[data-toast-message]` node, so the button's text never joins it. A toast on a timer carries no such control.

#### A failure is announced assertively (`-007`)

A failure interrupts and a confirmation does not: `error` and `destructive` toasts are announced assertively (`role="alert"`), every other toast politely. The page serves exactly one standing live region.

#### One policy, whichever runtime raises the toast (`-008`)

Toasts raised by an action handler resolve `src/presentation/islands/runtime/toast-duration.ts`. The reorderable list raises its declared `onReorder` toast from an inline SSR runtime, which cannot import a module, so it splices in `src/presentation/render/registry/inline-toast-policy-runtime.ts`, a transcription of the same policy: the 5000 ms default, the `error`/`destructive` persistence, the `[data-toast-dismiss]` control on anything that does not expire, and `role="alert"` on a failure. The list surfaces its declared `variant` and `duration` as `data-on-reorder-toast-*` attributes on the `<ul>` for it. The two stay in step by hand.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `duration`, `actionLabel`, `actionUrl`

---

## Regression Tests

| Spec ID                                                     | Workflow                                                                                     | Status |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-REGRESSION`         | Toast notifications display and auto-dismiss                                                 | `[ ]`  |
| `APP-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-LOADING-REGRESSION` | A bookkeeper watches an invoice go out through one toast, then undoes an import from another | `[ ]`  |

---

## Coverage Summary

| User Story                                | Title          | Spec Count            | Status   |
| ----------------------------------------- | -------------- | --------------------- | -------- |
| US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001 | Toast Display  | 8                     | Complete |
| US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002 | Toast Behavior | 13                    | Complete |
| **Total**                                 |                | **21 + 3 regression** |          |
