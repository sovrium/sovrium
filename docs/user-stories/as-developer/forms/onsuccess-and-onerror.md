# On Success and On Error

> **Feature Area**: Forms — Post-submit behavior
> **Schema**: `src/domain/models/app/forms/on-success.ts`, `src/domain/models/app/forms/on-error.ts`

## US-FORMS-ONSUCCESS-AND-ONERROR: Post-Submit Behavior (Success Page, Redirect, Reset, Toast)

**As a** developer,
**I want to** configure what happens after a form submission succeeds (show a success page, redirect, reset for repeat entry, or just a toast) and what happens when it fails (toast, inline message, retry-friendly state),
**so that** I can match the post-submit experience users expect from Typeform/Tally/Jotform without writing custom code, and so that the same behavior applies whether the form is rendered standalone or embedded in a page via `formRef`.

### Overview

This story is the one home of a form's success page and reset. A form placed on a page with `formRef` follows the `onSuccess` declared here. The schemas live with the top-level form (`src/domain/models/app/forms/on-success.ts`).

`onSuccess.type` is one of:

- `successPage` — replace the form with a styled success screen (title, message, optional summary, optional action buttons). Best for terminal flows like contact forms.
- `redirect` — navigate the submitter's browser to a URL after a short delay, optionally interpolating submission variables (`$submission.id`, `$record.id`, and — per APP-FORMS-169 — `$record.<column>` for submitter-provided column values). The `url` may also be a `$t:` key resolved server-side per the active locale (APP-FORMS-144, see [i18n.md](./i18n.md)).
- `reset` — clear all fields to defaults and (optionally) preserve a subset of fields. Best for high-frequency entry like timesheets or inventory.
- `toast` — show an in-page toast and leave the form populated. Best inside admin dashboards where the submitter continues working.

Beside `type`, every variant may add two effects (DEC-508):

- `toast` — a brief confirmation shown before the primary effect (not on `type: toast`, which is already one, and not beside a reset's own `message`, which already says it).
- `close` — whether the dialog, drawer or popover the form sits in closes. Unset, a form that writes a table record closes it, one that writes none leaves it open. `true` always closes it; `false` never does, for an "add another" dialog that resets. `true` is refused beside a success page, which would be closed before anyone read it.

They run in one order: the toast, then the overlay closes, then the primary effect.

`onError.type` is one of:

- `toast` (default) — show an error toast.
- `message` — show a banner inline above the form.

`onSuccess` and `onError` are both optional. The platform default is `onSuccess: { type: toast, variant: success, message: "Submitted." }` and `onError: { type: toast, variant: error, message: "Submission failed. Please try again." }`.

### Configuration

Success page with submission summary and a reset action:

```yaml
forms:
  - id: 1
    name: feedback
    title: Feedback
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: rating, inputType: rating, required: true }
      - { kind: standalone, name: comment, inputType: long-text }
    onSuccess:
      type: successPage
      title: Thank you for your feedback!
      message: Your response has been recorded.
      showSummary: true
      actions:
        - { label: Submit another response, action: reset }
        - { label: Back to homepage, action: navigate, url: / }
```

Redirect with submission id interpolation:

```yaml
forms:
  - id: 2
    name: order
    submitTo: { table: orders }
    fields:
      - { kind: table-field, column: product, required: true }
      - { kind: table-field, column: quantity, required: true }
    onSuccess:
      type: redirect
      url: /orders/$record.id/confirmation # left at once
    onError:
      type: message
      message: We could not place your order. Please verify the product is in stock.
```

Reset for high-frequency entry, preserving the project and date so the submitter does not retype them:

```yaml
forms:
  - id: 3
    name: timesheet
    submitTo: { table: time_entries }
    fields:
      - { kind: table-field, column: project, required: true }
      - { kind: table-field, column: date, required: true }
      - { kind: table-field, column: hours, required: true }
      - { kind: table-field, column: notes }
    onSuccess:
      type: reset
      message: Time entry saved.
      preserveFields: [project, date]
```

A redirect that confirms first, from a dialog that closes as it goes:

```yaml
forms:
  - id: 5
    name: callback-request
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: phone, inputType: phone-number, required: true }
    onSuccess:
      type: redirect
      url: /thanks
      toast: { message: We will call you back today, variant: success }
      close: true
```

An "add another" dialog that stays open and clears for the next entry:

```yaml
forms:
  - id: 6
    name: add-ingredient
    submitTo: { table: ingredients }
    fields:
      - { kind: table-field, column: name, required: true }
      - { kind: table-field, column: supplier }
    onSuccess:
      type: reset
      preserveFields: [supplier]
      toast: { message: Ingredient added }
      close: false
```

Toast-only (default-ish):

```yaml
forms:
  - id: 4
    name: quick-note
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: note, inputType: long-text, required: true }
    onSuccess:
      type: toast
      message: Note saved!
      variant: success
    onError:
      type: toast
      message: Could not save note. Please try again.
      variant: error
```

### Template Variables

Available inside `onSuccess.url`, `onSuccess.title`, `onSuccess.message`, and `onError.message`:

| Variable           | Resolves to                                                                  | Available when                                            |
| ------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| `$submission.id`   | UUID of the ledger row from [submission-storage.md](./submission-storage.md) | Always (when `storeSubmission` is not false)              |
| `$record.id`       | id of the inserted row in `submitTo.table`                                   | When `submitTo.table` is set                              |
| `$record.{column}` | a **submitter-provided** column value of the inserted row (APP-FORMS-169)    | When `submitTo.table` is set and the column was submitted |

> `$record.{column}` interpolates only columns the submitter actually supplied on the form. Privileged or server-computed columns the submitter could not read are never exposed through the URL. A `$form.{field}` variable is **not** supported — reference the bound column via `$record.{column}` instead.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Status |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-061                                      | `onSuccess.type: successPage` replaces the rendered form with a success screen showing `title`, `message`, optional summary (when `showSummary: true`), and configured `actions[]`                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-062                                      | `onSuccess.type: redirect` navigates the submitter to `url`; `url` may interpolate `$submission.id` and `$record.id` (submitter-provided column values via `$record.<column>` are APP-FORMS-169; `$t:` locale resolution of `url` is APP-FORMS-144)                                                                                                                                                                                                                                                              | ✅     |
| APP-FORMS-063                                      | `onSuccess.type: reset` clears all fields to their `defaultValue`; with `preserveFields: [...]` the listed fields keep their submitted values for the next entry                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-064                                      | `onSuccess.type: reset` on a multi-step form returns the user to step 1 with the un-preserved fields cleared, and the server-side draft re-seeded so `preserveFields` still prefill their own later steps                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-065                                      | `onSuccess.type: toast` (the platform default) shows an in-page toast and leaves the form populated; the toast respects `variant` (`success`, `info`, `warning`, `error`)                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-066                                      | `onError.type: toast` (default) and `onError.type: message` render an error UI with the configured `message`; on validation errors the platform also surfaces inline field-level errors regardless of `onError.type`                                                                                                                                                                                                                                                                                             | ✅     |
| APP-FORMS-067                                      | A `successPage.actions[]` entry with `action: reset` resets the form to the same state as `onSuccess.type: reset`; an entry with `action: navigate` and `url` triggers a redirect                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-068                                      | Template variable interpolation in `url`/`title`/`message` substitutes unresolved variables with empty strings (never literal `$record.id`) and logs a warning when a `$record.*` reference is used on a form whose `submitTo.table` is not set                                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-169                                      | `onSuccess.redirect.url` interpolates `$record.<column>` with the **submitter-provided** value of that column on the inserted `submitTo.table` row, e.g. `url: /done?email=$record.email` resolves to `/done?email=<submitted email>`. Only columns the submitter actually supplied are interpolated (privileged / server-computed columns are never exposed); an unresolved `$record.<column>` (missing column, or a submission that wrote no bound-table row) substitutes to an empty string per APP-FORMS-068 | ✅     |
| APP-FORMS-229                                      | A submission the database refuses (a value already on file in a `unique` column, a related row that does not exist) is answered like a validation error: the message is drawn under the field it refused to a submitter who may read the record holding it, and nothing is written                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-231                                      | A field the server refuses is marked `aria-invalid`, described by its error, and the error names it by its label                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-3       | A mistyped address is marked on the field a screen reader lands on                                                                                                                                                                                                                                                                                                                                                                                                                                               | [ ]    |
| APP-FORMS-249                                      | In an `onSuccess` title, message or address, an escaped record token (`\$record.name`) prints as the token itself, without the backslash, while an unescaped token beside it is filled from the submitted row                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-4       | An author saves a snippet and is told the record token to print it with, as written                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-FORMS-251                                      | A redirect address that runs a script (`javascript:…`) is refused by `sovrium validate` and at boot; the message names the field, quotes the address, and says what an address may be: an `http://` or `https://` address, or a path on this site                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-252                                      | A scheme disguised by its case (`JaVaScRiPt:`), a leading space or tab, or a control character is refused the same way, as is every scheme other than `http` and `https` (`data:`, `vbscript:`, `file:`, `mailto:`)                                                                                                                                                                                                                                                                                              | ✅     |
| APP-FORMS-253                                      | An address starting with `//` (or `/\`) is refused: it leaves the site without naming its scheme, and the message shows the `https://` address to write instead                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-254                                      | A template variable cannot supply the scheme (`$record.website` alone is refused), while an address whose path or query a variable fills (`/done?email=$record.email`, `https://partners.example.org/merci?ref=$submission.id`) validates                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-255                                      | A success page's `navigate` buttons (`actions[].url`), its link button (`buttonHref`) and a closed form's link (`availability.closedPage.cta.href`) are held to the same rule, each refused at its own field                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-256                                      | An address given as a `$t:` key is held to the rule in every language it is translated into; the refusal names the key, the language and the value                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-257                                      | A server refuses to start on a config whose redirect runs a script, and a form still sends its visitor to an `https://` thank-you page on another site, with its template variables filled                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-5       | An author is stopped before a form sends its visitors anywhere but a web page or this site                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-FORMS-284                                      | A success page title or message prints what the visitor typed into a field of the form through `$form.<field>`, standalone fields included, as text, and a field the form does not have prints nothing                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-6       | A visitor is thanked by the name she typed, shown as text                                                                                                                                                                                                                                                                                                                                                                                                                                                        | [ ]    |
| APP-FORMS-311                                      | A hosted form shows its success and its refusal toast in the page notice region a button's toast uses, announced as a status, rather than as loose text after the form                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-7       | A hosted form tells its visitor in the page notice region                                                                                                                                                                                                                                                                                                                                                                                                                                                        | [ ]    |
| APP-FORMS-312                                      | A form whose `onSuccess` is a redirect to another site beside a `toast` shows the toast on the form page for two seconds before the redirect leaves                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-FORMS-313                                      | A form that writes no table, placed in a dialog with `onSuccess.close: true`, closes the dialog once it has been sent                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-FORMS-314                                      | A table-writing form in a dialog whose `onSuccess` resets with `close: false` stays open with its fields cleared, ready for the next entry, and confirms with its `toast`                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-315                                      | A `toast` on `type: toast`, a `toast` beside a reset's own `message`, and `close: true` beside a success page are each refused when the config is read, with a message naming the keys                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-8       | A visitor is told once and moved on, and an add-another dialog stays open for the next entry                                                                                                                                                                                                                                                                                                                                                                                                                     | [ ]    |
| APP-FORMS-316                                      | A form whose `onSuccess` is a redirect to another page of this site beside a `toast` shows that toast again on the page the redirect lands on, once; a reload of that page does not repeat it                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-338                                      | A visitor who is not signed in, sending a value a record she may not read already holds in a `unique` column, reads the form's generic refusal (`422`, no field named), and nothing is stored; a member who reads the table is still told under the field                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-339                                      | A signed-in submitter sending a value held in a field she may write but not read reads the same generic refusal and nothing is stored; an admin, who reads the field, is still told under it                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-340                                      | A table-bound field's `takenMessage` is shown under that field to every submitter whose value is already taken, a visitor who is not signed in included, and nothing is stored                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-375                                      | A value already taken in a unique column, told to a submitter who may know it, is answered `400 validation_failed` with one field error naming the field by its label in the page language (« Address is already in use »), drawn under that field, which is marked `aria-invalid`; the column name appears nowhere                                                                                                                                                                                              | ✅     |
| APP-FORMS-376                                      | A `successPage` form posted with JavaScript off lands back on the page that holds it, with the success title and message in place of the form                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-377                                      | A submission posted with JavaScript off and refused by the server is answered `400` with the page that holds the form, re-rendered with each refused field marked `aria-invalid` and pointing at its reason                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-378                                      | After a successful submission, the success block is announced as a status message and focus moves to its heading, which is focusable by script only                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-FORMS-379                                      | After a successful submission whose success page offers actions, the first action is the next Tab stop from the focused heading                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-408                                      | A redirect beside a toast shows the toast once on the page it lands on, including when that page is the one the form sits on; a reload of it does not show it again                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-FORMS-583                                      | A form with `endings` shows the first ending whose condition its answers meet, a success page for one score and a message for another, and its own `onSuccess` when none is met                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-584                                      | The server chooses the ending from the answers it stored, a calculation included, and names its position in the submission's answer; nothing the browser sends can choose another                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-585                                      | Posted without JavaScript, the chosen ending answers: its page in place of the form, or a 303 to its redirect; the same ending is shown on a multi-step form and on a page placing the form                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-586                                      | An ending naming a field the form does not have or a section, more than 20 endings, and an ending's success breaking the `onSuccess` rules are refused when the config is read, naming the form and the ending                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-587                                      | With `answerCopy: true`, a signed-in respondent whose address is confirmed ticks « Email me a copy of my answers » and receives one mail at her account's address, never at the address she typed in the form, listing the questions she was shown by their labels, a matrix row as « row: columns », without a hidden field or a token link, written as text; the page says the copy is on its way; unticked, nothing is mailed                                                                                 | ✅     |
| APP-FORMS-588                                      | For a signed-in respondent whose address is confirmed, the copy box is drawn on the last step of a multi-step form and not before, labelled, at least 24 px, in French too; `answerCopy: { emailField }` is refused when the config is read                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-596                                      | The copy box is not drawn, and a posted tick mails nothing and answers no `answerCopy`, to a visitor who is not signed in, to an account whose address is not confirmed, and on an instance with no mail transport; no line the server prints carries the address a copy went to                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-597                                      | A copied answer longer than 500 characters is cut after its 500th character and followed by « … »                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-642                                      | A redirect within the site leaves as soon as the answer is accepted, with no wait, its toast shown on the page it lands on                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-FORMS-643                                      | `delaySeconds` on a redirect is refused when the config is read, naming the redirect that leaves at once                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-652                                      | A hosted form whose sending is answered busy keeps every answer the visitor typed, says in the page's language how many seconds to wait, puts the focus on its send button, and sending it again stores the submission once                                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-653                                      | A hosted form answered busy writes its wait with the unit symbol, never a plural noun: one second reads « 1 s » in French and "1 s" in English, and a wait longer than a minute, or given as a date, is shown as 60 s                                                                                                                                                                                                                                                                                            | ✅     |
| APP-FORMS-ONSUCCESS-AND-ONERROR-ENDINGS-REGRESSION | A tasting club's survey thanks a delighted guest and asks an unhappy one to call, and mails a copy to whoever asks                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |

### A taken value is named by its label (APP-FORMS-375)

A submitter who may be told a value is taken reads a field error
that names the field by the label she reads, in the page language, drawn under
that field.

A submitter who may not read the record holding the value reads the form's generic refusal
(`APP-FORMS-338`, `APP-FORMS-339`), and `takenMessage` is the author's explicit way to say it to
everyone (`APP-FORMS-340`).

### Without JavaScript, the page answers (APP-FORMS-376, APP-FORMS-377)

A form posted without scripts is answered with the page that holds the form: the success block in its
place, or the form again with its refused fields marked.

### The success block is announced (APP-FORMS-378, APP-FORMS-379)

The success block is a status message, its heading takes focus, and its first action is the next Tab
stop, so a screen-reader user hears the outcome after pressing Submit.

### The toast follows the redirect (APP-FORMS-316)

When a `toast` sits beside a redirect to another page of this site, the page the visitor lands on shows the toast once as it loads, as every page action's success does (DEC-530).

### A refusal names the answer to change (APP-FORMS-229)

`APP-FORMS-066` draws a validation error under its field. A refusal only the database can make takes the same path: a value already on file in a `unique` column, or a relationship pointing at no row. The submission use-case names the column a constraint refused in `fieldErrors`, and the runtime draws it under that field as it already draws a validation error (DEC-180).

### A taken value is named only to a submitter who may read it (APP-FORMS-338 to -340)

`APP-FORMS-229`'s field-level answer, "This value is already in use" under the field, follows the rule the records API follows (DEC-680). A submitter who may read the record holding the value — the table, the record under its row-level rule, and the field itself, as a single-record read would show it — keeps the field-level message. Anyone else reads the form's generic refusal, the `422` a storage fault gets, which names no field, and nothing is stored (`-338`, `-339`). An app with no `auth` has no signed-in visitors, so every submitter there is judged as a visitor with no session, as the records API judges her (DEC-1317): `-229`'s workshop form, whose table opens `read` to everyone with no read rule, keeps its message, while a value held by a row the table's read rule excludes, or kept in a field for signed-in readers, gets the generic refusal (`APP-TABLES-PUBLIC-READ-030`).

An author who wants every submitter told — "This email is already registered — sign in instead" on a club's join form — writes the field's `takenMessage` (`-340`). Doing so tells anyone who submits the form that the value exists, which is the author's choice to make, field by field. A `unique` value stays unique across the whole table either way, so a refused submission and an accepted one still differ (DEC-680 point 5); the default neither names the field nor says why.

### A refused answer is marked on its input (APP-FORMS-231)

`APP-FORMS-066` and `-229` draw the server's refusal under the field it belongs to. An address with no domain (`nadia@lecomptoir`) passes the browser's own check and is refused by the server. An input whose answer the server refused carries `aria-invalid="true"` and points at its reason through `aria-describedby`; the reason names the field by its label; the mark is lifted from a field the next submission accepts.

### An escaped token prints as written (APP-FORMS-249)

A backslash directly before a template variable prints the variable itself, without the backslash — the rule a page a record fills follows (DEC-241, amended 2026-09-30). The escape holds in a form's `onSuccess` title, message and addresses as on the page, for `$record.` and `$submission.` alike: `\$record.name` prints `$record.name`, and an unescaped variable beside it is still filled.

### A form sends its visitor only to a web page or this site (APP-FORMS-251 to -257)

A form names addresses its visitor is sent to: the redirect after a submission, a success page's buttons, and the link a closed form offers. Each is one of an `http://` or `https://` address, or a path on this site — `/thanks`, `thanks`, `?sent=1`, `#done`. Anything else is refused when the config is read, by `sovrium validate` and at boot, so a `javascript:` address never reaches a visitor's browser. The rule reads what the author wrote: a scheme must be spelled out as `http` or `https` (in any case), never supplied by a template variable, and an address starting with `//` is refused because it leaves the site without naming its scheme. A `$t:` key is checked in every language it is translated into. `mailto:` and `tel:` are refused too: a form's success is not a place to open another application; a page link can do that. Decided in DEC-248.

### Endings chosen by the answers, and a copy by email (APP-FORMS-583 to -588, -596, -597)

A form can end in more than one way. `endings` lists conditions, each with its own success; the
first one the answers meet is shown, and the form's `onSuccess` covers every other case. A copy of
the answers can be mailed to a signed-in respondent when she asks for it ([DEC-1439](../../decisions.md),
amended by [DEC-1451](../../decisions.md)).

```yaml
forms:
  - id: 4
    name: tasting-feedback
    title: How was the tasting?
    submitTo: { table: tasting_feedback }
    fields:
      - { kind: table-field, column: email }
      - { kind: table-field, column: score }
      - { kind: table-field, column: comment }
    endings:
      - when: { field: score, operator: lte, value: 2 }
        onSuccess:
          type: successPage
          title: We are sorry
          message: Our host will call you this week.
      - when: { field: score, operator: gte, value: 4 }
        onSuccess: { type: redirect, url: /thank-you/review }
    onSuccess: { type: message, message: Thank you for your answers. }
    answerCopy: true
```

- **The first ending that holds is shown**; none holding, `onSuccess` is. Conditions use the
  `visibleWhen` grammar (`and`, `or`), up to 20 endings.
- **The server decides**, from the answers it stored, calculations included, and tells the page
  which ending; a native post without JavaScript gets the ending's page, or a `303` to its redirect.
- **Every road ends the same way**: the form's address, `path`, a frame, the launcher, a page placing
  it, multi-step and one-question layouts, the review page, an edit link, a resumed draft and a form
  whose time ran out.
- **`answerCopy: true`** offers a copy only to a signed-in respondent whose email address is
  confirmed, on an instance with a mail transport: an unticked box beside the submit button (on the
  last step, or the review page). Ticked, one mail goes to her account's address, never to an
  address typed in the form, once the submission is accepted; a visitor who is not signed in is
  never offered one, and a tick posted by one is ignored. The copy lists exactly the questions the
  review page shows her, with her answers by their labels (a matrix row as « row: columns »), never
  a hidden field, a write-only column, a link holding a token, an image or a tracker. Each answer is
  cut after 500 characters with « … », and the copy stops at 64 KiB of text. At most 100 copies per
  form per hour; past that the page says no copy could be sent. A preview and a refused submission
  send nothing.
- **The submission does not wait for the mail**: the page says the copy is on its way, the mail
  leaves after the answer, a failed send is logged by the form's name and reason, and no log line
  carries the address.
- **An ending is not a place for secrets**: a condition may read hidden values and calculations,
  and every ending's content is part of the form's page, so the ending shown tells the respondent
  which condition her answers met.

**Unit contracts** (no E2E id; [DEC-1451](../../decisions.md) point 3):

- `mailAnswerCopy` decides in the request and hands the mail over afterwards: with an `EmailSender`
  whose `send` never resolves, the submission's answer is produced; with one that fails, the
  failure is logged by the form's name and its reason, and no logged line contains the recipient.

### Implementation References

- **Schema**: `src/domain/models/app/forms/on-success.ts` — `FormOnSuccessSchema` discriminated union over `type` (the `RedirectOnSuccessSchema.url` doc-comment documents the `$record.<column>` + `$t:` contract)
- **Schema**: `src/domain/models/app/forms/on-error.ts` — `FormOnErrorSchema`
- **E2E spec**: `specs/forms/onsuccess-and-onerror.spec.ts` (APP-FORMS-169 `$record.<column>` redirect interpolation)
- **Renderer sites (`APP-FORMS-169`)**: the submission answers the inserted row's submitter-provided column values, and `interpolate()` in the form runtime substitutes `$record.<column>` from them. No other column is surfaced
- **Related**: [i18n.md](./i18n.md) — APP-FORMS-144 (`$t:` resolution of `onSuccess.redirect.url` / `successPage.actions[].url`)
- **Related**: [submission-storage.md](./submission-storage.md) — produces `$submission.id`, `$record.id`, etc.
- **Related**: [../pages/data-components/data-form.md](../pages/data-components/data-form.md) — the page form, an edit form over a record
- **Related**: [multi-step.md](./multi-step.md) — reset on multi-step returns to step 1
