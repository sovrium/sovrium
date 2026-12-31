# Native Dialog Wrapping a Form via `formRef`

> **Feature Area**: Pages - Dialog Wrapping a Standalone Form
> **E2E Specs**: `specs/pages/dialog-wrapping-a-form.spec.ts`

---

## Overview

The `dialog` component takes an optional `formRef` field, so a dialog can wrap a top-level `app.forms[]` form **declaratively** — the native "modal form" pattern. The `dialog` island brings the focus trap, Escape, scroll lock and backdrop dismissal.

When `formRef` is set, the dialog SSR renderer resolves the referenced form (fields + submit + `onSuccess`) into the dialog body server-side. `formRef` is mutually exclusive in practice with `children` — use one or the other to populate the dialog body.

---

## US-PAGES-DIALOG-WRAPPING-A-FORM: Native dialog wrapping a form via formRef

**As a** developer,
**I want to** point a `dialog` component at a top-level form by name (`formRef`),
**so that** clicking a trigger opens a native modal containing that form (fields, submit, success behavior) and dismisses on Escape or backdrop click — without an injected `<style>` modal or inline scripts.

### Configuration

```yaml
tables:
  - name: subscribers
    fields:
      - { name: name, type: single-line-text, required: true }
      - { name: email, type: email, required: true }
forms:
  - id: 1
    name: new-client
    title: New client
    submitTo:
      table: subscribers
    display:
      submitLabel: Save client
    fields:
      - { kind: table-field, column: name, required: true }
      - { kind: table-field, column: email, required: true }
    onSuccess:
      type: toast
      message: Saved!
pages:
  - name: clients
    path: /clients
    components:
      - type: button
        props:
          id: open-new-client-btn
          label: New client
          interactions:
            click:
              modal: new-client-dialog
      - type: dialog
        props:
          id: new-client-dialog
          title: New client
          description: Create a new client record.
        formRef: new-client
```

### Behavior

- A dialog with `formRef` set renders the referenced top-level form inline in its body: the form's fields, submit button (using the form's configured submit label), and `onSuccess` behavior all flow from `app.forms[]`.
- Opening the dialog (via the trigger button's `interactions.click.modal`) shows the form fields and submit button inside the modal.
- The dialog dismisses on Escape and on backdrop-overlay click, as any dialog does.
- The embedded form's chrome reads correctly inside a dialog: the title/description header keeps adequate separation (the standalone form-shell's negative `-mt-3` margin does not apply in the dialog context), and the submit button is end-aligned (bottom-right) rather than left-aligned.
- A dialog without `formRef` takes its body from `children` or plain `title`/`description`.
- A form placed inside a dialog — as an inline `children` form with a `crud` action, or through `formRef` — submits through its configured action as an API request, exactly as it does on a page. It never falls back to a native browser submit: the page URL gains no query string and the browser does not navigate. This holds for a dialog opened from a trigger, which mounts closed, so its body is inserted only when it opens.
- Closing a dialog and opening it again does not duplicate its form: submitting after a reopen sends exactly one request and creates exactly one record.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                         | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DIALOG-FORMREF-001          | Opening the dialog shows the referenced form's fields + submit (resolved formRef)                                                                                                                                                                 | ✅     |
| APP-PAGES-DIALOG-FORMREF-002          | Escape closes the form-wrapping dialog                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DIALOG-FORMREF-003          | Clicking the backdrop overlay closes the form-wrapping dialog                                                                                                                                                                                     | ✅     |
| APP-PAGES-DIALOG-FORMREF-004          | The embedded form description is not cramped: it sits below the dialog header with adequate separation (the standalone-only `-mt-3` does not apply in the dialog context)                                                                         | ✅     |
| APP-PAGES-DIALOG-FORMREF-005          | The embedded form submit button is end-aligned (bottom-right) inside the dialog, not left-aligned                                                                                                                                                 | ✅     |
| APP-PAGES-DIALOG-FORMREF-006          | An inline `children` form editing a record inside a trigger-opened dialog saves by script on its record and never puts its values in the URL                                                                                                      | ✅     |
| APP-PAGES-DIALOG-FORMREF-007          | A `formRef` form inside a trigger-opened dialog submits through its form runtime (a `fetch` `POST` to the form's submissions endpoint), never a native browser navigation                                                                         | ✅     |
| APP-PAGES-DIALOG-FORMREF-008          | Opening, closing with Escape, reopening and submitting the dialog's form sends exactly one request and creates exactly one record                                                                                                                 | ✅     |
| APP-PAGES-DIALOG-FORMREF-REGRESSION   | Open a dialog that wraps a form, dismiss it, then submit a form inside a dialog                                                                                                                                                                   | ✅     |
| APP-PAGES-DIALOG-FORMREF-009          | A `formRef` dialog placed inside a container shows the referenced form's fields with their labels                                                                                                                                                 | ✅     |
| APP-PAGES-DIALOG-FORMREF-010          | A form embedded by `formRef` in the children of a dialog shows its fields with their labels                                                                                                                                                       | ✅     |
| APP-PAGES-DIALOG-FORMREF-011          | Submitting the form of a `formRef` dialog placed inside a container creates the row                                                                                                                                                               | ✅     |
| APP-PAGES-DIALOG-FORMREF-012          | A `visibleWhen` rule on a referenced form still applies inside a dialog placed in a container                                                                                                                                                     | ✅     |
| APP-PAGES-DIALOG-FORMREF-REGRESSION-2 | A form declared once is used from a header dialog and from inside a dialog body                                                                                                                                                                   | [ ]    |
| APP-PAGES-DIALOG-FORMREF-013          | Optional answers left empty in a referenced form create the row with those columns empty                                                                                                                                                          | ✅     |
| APP-PAGES-DIALOG-FORMREF-014          | A submission the server refuses shows its error inside the dialog, on the field it refused                                                                                                                                                        | ✅     |
| APP-PAGES-DIALOG-FORMREF-015          | A status column in a referenced form is a select of its options, and left untouched stores nothing                                                                                                                                                | ✅     |
| APP-PAGES-DIALOG-FORMREF-016          | A dialog with its own title shows that title once and not the title of the form it wraps                                                                                                                                                          | ✅     |
| APP-PAGES-DIALOG-FORMREF-017          | A dialog without a title takes the title of the form it wraps as its heading, once                                                                                                                                                                | ✅     |
| APP-PAGES-DIALOG-FORMREF-018          | A user column in a referenced form offers the accounts by name and stores the one chosen                                                                                                                                                          | ✅     |
| APP-PAGES-DIALOG-FORMREF-REGRESSION-3 | A create dialog saves a half-answered record, explains a refusal, offers the owners and reads under one title                                                                                                                                     | [ ]    |
| APP-PAGES-DIALOG-FORMREF-019          | A dialog holding a form has a close button in its header, named in the page language ("Close", "Fermer"), which closes the dialog                                                                                                                 | ✅     |
| APP-PAGES-DIALOG-FORMREF-020          | A dialog holding a form offers Cancel ("Annuler" in French) beside and before its submit, which closes the dialog without creating a record                                                                                                       | ✅     |
| APP-PAGES-DIALOG-FORMREF-REGRESSION-4 | A reader leaves a form dialog by its named close button or by Cancel                                                                                                                                                                              | ✅     |
| APP-PAGES-DIALOG-FORMREF-021          | From the keyboard, Enter on Cancel, Escape, and Space on the named close button each close a form dialog and return focus to the button that opened it                                                                                            | ✅     |
| APP-PAGES-DIALOG-FORMREF-REGRESSION-5 | A keyboard reader leaves a form dialog three ways and lands back on its opener                                                                                                                                                                    | ✅     |
| APP-PAGES-DIALOG-FORMREF-022          | An edit form declaring a success toast and no `navigate` shows that toast once on the page it saves from, and a reload of that page does not show it again                                                                                        | ✅     |
| APP-PAGES-DIALOG-FORMREF-023          | While a form dialog is sending, Escape and a click on the backdrop leave it open, and its close button and Cancel are disabled; once the submission is saved, the dialog closes itself as a saved form dialog does                                | ✅     |
| APP-PAGES-DIALOG-FORMREF-024          | A create dialog draws a date column as the date picker (a box typed in the page's date format with a calendar beside it) and a choice column as the Select, never the browser's own date input or drop-down, and stores the picked day and option | ✅     |
| APP-PAGES-DIALOG-FORMREF-025          | The calendar of a date field near the bottom of a form dialog opens wholly inside a 1280×800 window (above the box, or shifted, when there is no room below), and its last week can be picked                                                     | ✅     |
| APP-PAGES-DIALOG-FORMREF-026          | A page with three form dialogs carries the form runtime at most once, and weighs no more than the same page with one form dialog plus the two extra forms' own markup and config                                                                  | ✅     |
| APP-PAGES-DIALOG-FORMREF-027          | On a page with three form dialogs and a form outside them, each form posts once, through its runtime, to its own endpoint, and the outside form still posts natively without JavaScript                                                           | ✅     |

### The success toast survives the document POST (APP-PAGES-DIALOG-FORMREF-022)

An edit form with no `navigate` saves by script on its record (a `PATCH`), stays on the page it saves from and shows its success toast there at once. Without JavaScript the form submits as a document POST and the browser lands on a new page: the toast is carried there as a flash, read and cleared by the next render, so the reader sees "Contact saved" where they arrive and a reload does not repeat it (DEC-302, DEC-1667). The flash is a one-shot `HttpOnly` cookie set on the redirect after a successful native update, holding the toast declared by the edit form on that table on the page the POST came from, never text from the request (`src/presentation/api/runtime/form-flash.ts`). `-006` and `-022` assert the scripted save; `APP-PAGES-WRITE-REFRESH-FORMS-002` holds the native path.

### A referenced form renders wherever the dialog sits (APP-PAGES-DIALOG-FORMREF-009..012)

A `formRef` expands the same way wherever its node sits — a `dialog` with `formRef` at any depth of containers, and a `form` with `formRef` anywhere inside a dialog's `children` — with its labels, its submit label, its `visibleWhen` / `requiredWhen` rules and its submission endpoint intact. Session visibility applies the same way: an embedding hidden from the session is dropped, not expanded.

### A create dialog over typed columns (APP-PAGES-DIALOG-FORMREF-013..018)

The contract (DEC-180, DEC-181):

- "No answer" has one representation, NULL, for every column a form can leave empty — not only the option-constrained ones. An empty control never reaches the database as `""`.
- A `status` column is a select of its options, led by the empty option, exactly like a `single-select`.
- A `user` column offers the app's accounts, named by their display name (their email when they have none), to a signed-in visitor; the stored value is the account id.
- A submission the database refuses — a unique value already on file, a related row that does not exist — is answered like a validation error: `fieldErrors` names the field, and the form shows the message under that field, inside the dialog when the form sits in one.
- Inside a dialog that declares a `title`, the form's own title is not repeated; the form's description stays, as the form's content. A dialog that declares no title takes the form's title as its heading, so it is still named. The form keeps its title on its own page and when a page embeds it directly.

### The design system's date picker and Select (APP-PAGES-DIALOG-FORMREF-024)

A date column is the date picker (a box typed in the page's date format, with a calendar button that opens the shared day grid) and a choice column — single-select, status, relationship — is the Select (a combobox opening a listbox of its options). Each submits the stored value under the field's name. Code: `DateField` in `src/presentation/islands/parts/crud-form/typed-fields.tsx`, `SelectField` in `fields.tsx`.

### The calendar stays inside the window (APP-PAGES-DIALOG-FORMREF-025)

The calendar is a popup like the Select's list and the menus, and takes the same collision handling: it flips above its box when there is no room below, and shifts along the side it opens on to stay in view. Code: the panel in `src/presentation/islands/parts/date-text-calendar.tsx` (opened by `DateTextBox`), and the standalone picker's `src/presentation/islands/date-picker/date-picker-popup.tsx`.

### The form runtime ships once per page (APP-PAGES-DIALOG-FORMREF-026, APP-PAGES-DIALOG-FORMREF-027)

A page carries the form runtime at most once, whatever the number of forms on it, so each extra form adds only its own markup and config (`-026`, [DEC-1366](../../decisions.md)). Each form binds its own config and its own `<form>`, posts once to its own endpoint, and a form outside any dialog posts natively when the browser runs no script (`-027`). Code: `FormRuntimeMount` in `src/presentation/render/forms/form-runtime.tsx`, the runtime's per-script lookup at the top of `form-runtime-script.ts`, and `src/presentation/islands/runtime/injected-scripts.ts`, which brings the scripts of an opened dialog's body to life.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/dialog.ts` (`formRef`)
- **Renderer / island**: dialog SSR renderer (resolve `formRef` into `childrenHtml`) + `src/presentation/islands/overlays/dialog-island.tsx` (`DialogIslandProps`); `src/presentation/render/forms/form-ref-resolver.ts` (`expandFormRefs`)
- **The walk (009..012)**: `expandFormRefs` in `src/presentation/render/forms/form-ref-resolver.ts`
- **Empty answers (013, 018)**: `src/application/use-cases/forms/coerce-empty-select.ts` turns `""` into NULL before the insert. A free-text column keeps its empty string.
- **Status select (015)**: `src/presentation/render/forms/form-field-resolver.ts`
- **User picker (018)**: `UserInput` in `src/presentation/render/forms/form-field-elements-media.tsx`
- **Refusals (014)**: the submission use-case (`src/application/use-cases/forms/submit-form.ts`) maps a constraint violation to `fieldErrors: [{ name, message }]`, which the form runtime draws under the field.
- **Title (016, 017)**: the dialog renderer that expands `formRef` (`expandDialogFormRef` in `form-ref-resolver.ts`) renders the form body without its title when the dialog has one, and passes the form's title to the dialog when it has none.
- **E2E Spec**: `specs/pages/dialog-wrapping-a-form.spec.ts`
