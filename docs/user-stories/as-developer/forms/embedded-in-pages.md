# Embedded in Pages

> **Feature Area**: Forms — Inline rendering via the page form component
> **Schema**: `src/domain/models/app/pages/components/component-types/data/form/index.ts`

## US-FORMS-EMBEDDED-IN-PAGES: Render a Top-Level Form Inside a Page via `formRef`

**As a** developer,
**I want to** extend the existing page-level `type: 'form'` component with a `formRef: <name>` property that renders a top-level form inline — inheriting all of its fields, validation, conditional logic, multi-step layout, file uploads, and `onSuccess`/`onError` from `app.forms[]` — with the host page's access control applied,
**so that** I can define a form once at the top level and embed it inside marketing pages, dashboards, or app screens without copy-pasting the form definition — and so that adding a record from inside an app page has exactly one way to be written.

### Overview

Sovrium has two form surfaces, each with one job. A top-level `forms[]` entry **takes something in**: a submission with its own address, a row in the Submissions inbox, anti-spam, an opening window or a cap, its own access rule, a one-question or multi-step layout, or an automation started on submit. The page `type: 'form'` component **works on data already inside the app**: editing the record the page shows, posting to an endpoint of the author's own, or signing someone in or up. To add a record from inside an app page, the form is declared in `forms[]` and placed with `formRef` — the only bridge between the two. The page form never creates a table row on its own: a `crud` create action on it, `wizard`, `fieldGroups`, the conditional and upload options of its fields, and an `inlinePrefill` on a form declared in place are all refused when the config is validated, each naming its `forms[]` home.

`formRef` flips the component into "render a top-level form" mode:

- `formRef: <name>` references a `forms[].name` from the top-level `app.forms[]` array.
- When set, ALL form behavior (fields, layout, steps, conditional logic, attachment fields, `onSuccess`, `onError`) comes from the top-level form. The component is a thin wrapper that picks the form, applies its host page's access control, and renders.
- Per-component overrides are intentionally limited to **display**: `props.label` (override the submit button label), `props.variant` (override the button variant), and the position/visibility props inherited from the page component primitives (`responsive`, `visibility`).

`formRef` and `dataSource` are mutually exclusive. A component that sets BOTH fails app schema validation with a clear error: a single component is either inline (`dataSource`) or referenced (`formRef`), never both.

**The ledger rule.** A submission made through a `formRef` embed is an in-app edit, not an intake: it writes its row to `submitTo.table` and runs `submitTo.automation`, but writes no submission-ledger row unless the form declares `submitTo.storeSubmission: true`. The same form submitted on its own route still stores by default, and `storeSubmission: false` stores on neither. A form with `availability.maxSubmissions` writes its ledger row on every surface, because the cap is counted by reserving that row. `$submission.id` is empty when no row was written.

**Who is offered the embed.** A form that declares no `access` is public: its own page serves it to a signed-out visitor and its submission endpoint files her answers as the system, so the embed offers her the same form, whatever the bound table's `create` grant says. A signed-in reader is offered the embed of such a form only when the bound table lets her create a record, and the embed draws no table field she may not read.

The host page's access rules apply: when the page requires authentication and the form is publicly reachable at `/forms/{name}`, an unauthenticated visitor on the host page is redirected to login while the same form remains publicly accessible at `/forms/{name}`. This is by design — the form's intrinsic access rules are NOT augmented by the host page; they are simply intersected at render time.

### Configuration

A landing page that renders a top-level "newsletter" form inline:

```yaml
forms:
  - id: 1
    name: newsletter
    title: Subscribe to our newsletter
    submitTo: { table: subscribers }
    fields:
      - { kind: table-field, column: email, required: true }
    onSuccess:
      type: toast
      variant: success
      message: Thanks! Check your email for confirmation.

pages:
  - id: landing
    name: landing
    path: /
    components:
      - type: container
        element: section
        children:
          - { type: text, element: h1, content: Welcome to Sovrium }
          - { type: text, element: p, content: Build apps without writing the boring parts. }

      - type: form
        formRef: newsletter # renders forms[0] inline
        props:
          label: Subscribe # override only the submit button label
          variant: primary
```

Same form, embedded twice on different pages — single source of truth:

```yaml
pages:
  - id: pricing
    name: pricing
    path: /pricing
    components:
      - type: form
        formRef: newsletter
        props: { label: Get pricing updates }

  - id: blog
    name: blog
    path: /blog
    components:
      - type: form
        formRef: newsletter
        props: { label: Subscribe to the blog }
```

Mutually exclusive with `dataSource` — fails validation:

```yaml
pages:
  - id: bad-page
    name: bad-page
    path: /bad
    components:
      - type: form
        formRef: newsletter # ❌
        dataSource: { table: contacts } # ❌
        action: { type: crud, operation: create, table: contacts }
```

### What a submission is checked against (AC343, AC344)

A form offers each reader the fields her role may read or write, and a
submission is checked against that same narrowed form. A field the form marks
`required` but never offers her does not block her submission, while a reader
the form does offer it to must still fill it in. A value she posts for a field
she was not offered is treated like a value for a field the form does not
declare at all: it is dropped, the answer is the same, and it is stored neither
in the bound table nor in the submission ledger.

### The heading of an embedded form (AC168, AC324, AC325)

A form placed on a page with `formRef` titles itself with an `<h2>`, whatever
its layout, so the page keeps one `<h1>` — its own. `props.headingLevel`
(`h1`, `h2` or `h3`) still decides when it is written. A form on its own
`/forms/<name>` page is headed by an `<h1>`. A dialog hosting a form draws no
form title.

### Where an embedded form takes its classes (AC354)

An embedded form is drawn as one element naming the component
(`data-component-type="form"`) that holds the form's title, its description
and the `<form>`. The placing component's `props.className` lands on that
element, as it does for every component, so the title sits inside the
author's layout and a selector written there (`[&_.form-title]:sr-only`)
reaches it. The `<form>` itself is laid out through `classes.parts.body`.

### Where an embedded form takes its width (AC362)

The element naming an embedded form is a block: with no width of its own it
spans the element it is placed in, a card, a column or a dialog body, and so do
its `<form>` and its inputs, as for a form declared in place. It is named
`form` only, never `customHTML`.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                               | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-078                            | A page component `{ type: 'form', formRef: <name> }` renders the referenced top-level form inline, inheriting fields, layout, steps, conditional rules, file-upload behavior, `onSuccess`, and `onError`                                                                                | ✅     |
| APP-FORMS-079                            | A `formRef` referencing a name not present in `app.forms[]` fails app schema validation with an error naming the page, the component, and the missing form name                                                                                                                         | ✅     |
| APP-FORMS-080                            | `formRef` and `dataSource` on the same component are mutually exclusive; setting both fails validation with a single error citing the conflict                                                                                                                                          | ✅     |
| APP-FORMS-081                            | `formRef` and `fields[]` (the legacy inline field list) on the same component are mutually exclusive; setting both fails validation                                                                                                                                                     | ✅     |
| APP-FORMS-082                            | `fieldGroups` on a page form component is refused when the config is validated, even beside a `formRef`, and the message points at `forms[].fieldGroups`                                                                                                                                | ✅     |
| APP-FORMS-083                            | When `formRef` is set, only display-level overrides on the component are honored: `props.label`, `props.variant`, `responsive`, `visibility`. All other component props (e.g. `layout`, `action`) are ignored with a single warning at validation time                                  | ✅     |
| APP-FORMS-084                            | The host page's access rules (e.g. `pages[].access: authenticated`) apply when the form is rendered through `formRef`; the same top-level form remains independently reachable at `/forms/{name}` per its own (default-public) access rules                                             | ✅     |
| APP-FORMS-085                            | Submitting the embedded form writes one row to the form's `submitTo.table` and follows its `onSuccess`/`onError`, but writes no submission-ledger row when the form does not declare `submitTo.storeSubmission: true`                                                                   | ✅     |
| APP-FORMS-164                            | An embedded `formRef` honors the form's `onSuccess: { type: redirect, url }`: after submit the browser navigates to `url`, NOT a 303 back to the host page (the embed path must run the same client form runtime as the standalone form)                                                | ✅     |
| APP-FORMS-165                            | An embedded `formRef` resolves the form's `$t:` title / submit label per the host page's active URL locale (`/fr/…` → French), not the default locale                                                                                                                                   | ✅     |
| APP-FORMS-166                            | An embedded `formRef` resolves the form's `onSuccess` `$t:` strings server-side per the active locale into the serialized runtime config (`<script data-form-config>`), never leaking the raw `$t:` token                                                                               | ✅     |
| APP-FORMS-167                            | An opt-in `props.headingLevel` (`h1`/`h2`/`h3`) on the formRef component demotes the embedded form title heading (e.g. `h2`) without leaking onto the wrapper `<div>`, so a host page can keep a single `<h1>`                                                                          | ✅     |
| APP-FORMS-168                            | Without `props.headingLevel`, an embedded form title renders as an `<h2 class="form-title">`, never a second page `<h1>`; the same form on its own page keeps its `<h1>`                                                                                                                | ✅     |
| APP-FORMS-238                            | An embedded form title demoted with `props.headingLevel: 'h3'` renders smaller than the same form's title on its standalone page, so an embedded form reads as a section of its host page                                                                                               | ✅     |
| APP-FORMS-144                            | An embedded (or standalone) form whose `onSuccess.redirect.url` (or a `successPage.actions[].url`) is a `$t:` key resolves that key **server-side** against the active locale before the runtime config is serialized, so a per-locale redirect path is honored on submit               | ✅     |
| APP-FORMS-155                            | An embedded `{ type: 'form', formRef }` page component resolves its form's `prefill` `$query.<name>` references against the host page's request URL at render time: `/lp?campaign=spring` prefills the embedded form's `campaign` field with `spring`; absent params render empty       | ✅     |
| APP-FORMS-239                            | An embedded `formRef` form with an `inlinePrefill` still starts from its own fields' `defaultValue`s, exactly as its standalone page does, and submits them                                                                                                                             | ✅     |
| APP-FORMS-240                            | An embedded `formRef` form with no `inlinePrefill` starts from its own fields' `defaultValue`s and submits them                                                                                                                                                                         | ✅     |
| APP-FORMS-241                            | An `inlinePrefill` wins over a field's `defaultValue` only on the keys it names; every other field keeps the default its form declares                                                                                                                                                  | ✅     |
| APP-FORMS-363                            | A field the form declares `hidden: true` with a `defaultValue`, embedded with an `inlinePrefill` that names it, stores the value the page rendered into it, not the default; the same form submitted from its own page, where nothing names the field, still stores the default         | ✅     |
| APP-FORMS-262                            | A page form component carrying `action: { type: crud, operation: create }` is refused when the config is validated, with a message naming `forms[]`, `submitTo.table` and `formRef`; the same page editing its own record with a `crud` update still validates                          | ✅     |
| APP-FORMS-263                            | `wizard` on a page form component is refused, with a message naming a `forms[]` entry with `layout: multi-step` and `steps[]`                                                                                                                                                           | ✅     |
| APP-FORMS-264                            | `visibleWhen` on a page form field is refused, with a message naming `forms[].fields[].visibleWhen`                                                                                                                                                                                     | ✅     |
| APP-FORMS-265                            | `requiredWhen` on a page form field is refused, with a message naming `forms[].fields[].requiredWhen`                                                                                                                                                                                   | ✅     |
| APP-FORMS-266                            | `disabledWhen` on a page form field is refused, with a message naming `forms[].fields[].visibleWhen`                                                                                                                                                                                    | ✅     |
| APP-FORMS-267                            | `accept` on a page form field is refused, with a message naming an attachment field of a `forms[]` entry; the bare attachment column on an edit form still validates                                                                                                                    | ✅     |
| APP-FORMS-268                            | `dropZone` on a page form field is refused, with a message naming an attachment field of a `forms[]` entry                                                                                                                                                                              | ✅     |
| APP-FORMS-269                            | `maxFiles` on a page form field is refused, with a message naming an attachment field of a `forms[]` entry                                                                                                                                                                              | ✅     |
| APP-FORMS-270                            | `inlinePrefill` on a page form declared in place (no `formRef`) is refused; the same `inlinePrefill` on a component that places a form with `formRef` validates                                                                                                                         | ✅     |
| APP-FORMS-271                            | A submission made through an embedded form whose `submitTo.storeSubmission` is `true` writes its submission-ledger row beside its table row                                                                                                                                             | ✅     |
| APP-FORMS-272                            | A submission made on the form's own route writes its submission-ledger row when the form says nothing about the ledger                                                                                                                                                                  | ✅     |
| APP-FORMS-273                            | A form with `availability.maxSubmissions` writes its ledger row on a submission made through an embed, and the cap counts it: once the cap is reached, the next submission is refused as over the limit                                                                                 | ✅     |
| APP-FORMS-274                            | An embedded submission that wrote no ledger row leaves `$submission.id` empty in its success message, never the literal token                                                                                                                                                           | ✅     |
| APP-FORMS-295                            | A signed-out visitor is offered a form placed with `formRef` that declares no `access`, bound to a table whose grants do not let her create, exactly as the form's own page offers it (its title, its fields and its submit), and her submission from the host page is filed            | ✅     |
| APP-FORMS-296                            | An embedded form names a signed-in reader no field she may neither read nor write (no input, no label, nothing in the page's markup), while an admin is offered that field on the same page                                                                                             | ✅     |
| APP-FORMS-342                            | On a table whose list admits a signed-in reader no row but whose grants let her create, an embedded form offers her the fields her role may read or write, and names her no field she may neither read nor write, in its markup or its payload; her submission is still filed           | ✅     |
| APP-FORMS-343                            | A field the form requires but never offers a reader, because her role may neither read nor write it, does not stop her submission, embedded or on the form page; the same field stays required of a reader the form offers it to                                                        | ✅     |
| APP-FORMS-344                            | A value a submitter posts for a field the form does not offer her is answered exactly as a value for a field the form does not declare, and is stored neither in the table nor in the submission ledger                                                                                 | ✅     |
| APP-FORMS-EMBEDDED-READER-REGRESSION     | An embedded form offers each reader only what she may see                                                                                                                                                                                                                               | [ ]    |
| APP-FORMS-EMBEDDED-IN-PAGES-REGRESSION-2 | A public form embedded on a page is offered to a signed-out visitor as its own page offers it                                                                                                                                                                                           | ✅     |
| APP-FORMS-EMBEDDED-BOUNDARY-REGRESSION   | A page form that would add a record on its own is refused, each refusal naming its `forms[]` home                                                                                                                                                                                       | [ ]    |
| APP-FORMS-EMBEDDED-LEDGER-REGRESSION     | What reaches the submission ledger depends on where the form was submitted                                                                                                                                                                                                              | [ ]    |
| APP-FORMS-EMBEDDED-REDIRECT-REGRESSION   | Embedded formRef honors `onSuccess.redirect`                                                                                                                                                                                                                                            | [ ]    |
| APP-FORMS-EMBEDDED-TITLE-SIZE-REGRESSION | An embedded form title scales with its heading level                                                                                                                                                                                                                                    | [ ]    |
| APP-FORMS-EMBEDDED-DEFAULTS-REGRESSION   | An embedded form starts from its own defaults, and an inline prefill overrides only what it names                                                                                                                                                                                       | [ ]    |
| APP-FORMS-324                            | A classic, a multi-step and a one-question form placed under a page hero each title themselves with an `<h2>`, and each page keeps exactly one `<h1>`                                                                                                                                   | ✅     |
| APP-FORMS-325                            | An embedded form that declares `headingLevel: h1` keeps its `<h1>`, and a form on its own `/forms/<name>` page is headed by an `<h1>` whatever its layout                                                                                                                               | ✅     |
| APP-FORMS-EMBEDDED-HEADING-REGRESSION    | An embedded form title is a section heading, and a form page keeps its `<h1>`                                                                                                                                                                                                           | [ ]    |
| APP-FORMS-354                            | `props.className` on a `formRef` component lands on the element carrying `data-component-type="form"`, which holds the form's title, so the title sits inside the author's layout and a selector written there reaches it, while `classes.parts.body` still lays out the inner `<form>` | ✅     |
| APP-FORMS-362                            | A `formRef` form given no width of its own spans the element it is placed in, a card or a dialog body, and so do its `<form>` and its inputs; the element naming it is a block, never an `inline-block` `customHTML` shell                                                              | ✅     |

### Embedded `onSuccess.redirect` Contract

An embedded `formRef` gets the SAME client runtime as a standalone form: it submits through the runtime
and honours `onSuccess` and `onError` exactly as if submitted at `/forms/{name}`, navigation included.

### Validation Errors (illustrative messages)

- `pages[0] "landing" components[1] type=form: formRef "neswletter" does not match any forms[].name (did you mean "newsletter"?)`
- `pages[3] "bad-page" components[0] type=form: formRef and dataSource are mutually exclusive — choose one`
- `pages[3] "bad-page" components[0] type=form: formRef set; component-level "action" prop will be ignored (the top-level form's submitTo controls submission)`

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/index.ts` — the `formRef` field of `formFields`; mutually exclusive with `dataSource`/`fields`
- **Refusals**: `src/domain/models/app/pages/components/component-types/data/form/removed-keys.ts` (the keys the page form lost) and `src/domain/models/app/forms/form-create-path-validation.ts` (a `crud` create action on a page form, an in-place `inlinePrefill`)
- **Ledger rule**: `src/domain/models/app/forms/submit-to.ts` — `storeSubmission`, read by surface
- **Schema**: `src/domain/models/app/index.ts` — cross-validation filter that `formRef` resolves to an existing `forms[].name`
- **Related**: [standalone-forms.md](./standalone-forms.md) — base `forms[]` shape that `formRef` resolves into
- **Related**: [public-routes.md](./public-routes.md) — top-level form remains independently reachable
- **Related**: [../pages/data-components/data-form.md](../pages/data-components/data-form.md) — the page form's own jobs: editing a record, an endpoint, auth forms
- **Client runtime (redirect)**: `src/presentation/render/forms/form-runtime.tsx`, mounted by every embedded and standalone form
- **Embedded-form i18n**: the host page's active language resolves the form's `$t:` strings, `onSuccess` included
- **Form title heading level**: an opt-in `props.headingLevel` (`h1`/`h2`/`h3`) on the formRef component, never leaked onto the wrapper `<div>`
