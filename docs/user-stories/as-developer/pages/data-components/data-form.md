# Data Form Component

> **Feature Area**: Pages - Data Form Component
> **E2E Specs**: `specs/pages/data-components/data-form/`
> **API Routes**: `GET /api/connections/:name/gif-search` (a composer's GIF search)

> **There is one `form` type, and this file documents it in its TABLE-BOUND mode.** A `form` is
> table-bound when it declares a `dataSource` and static when it does not. A config spelling
> `data-form` is refused at decode with a message naming `form` (`CLI-VALIDATE-021`).

---

## Overview

Sovrium pages can include form components that bind to a table schema and auto-generate input fields for editing the record a page shows. Forms support field-level configuration (labels, help text, placeholders, defaults, read-only and hidden fields), multiple layouts (single-column, two-column, custom), and composable actions (a `crud` update, an automation, or both). The form is a page section component (`type: 'form'`) that combines existing schemas (DataSource, Action) with form-specific configuration; declaring the `dataSource` is what makes it table-bound, and a `form` without one is the static variant documented under [pages/form-controls.md](../form-controls.md).

The component supports **two modes**:

- **Inline mode** — the component edits a record: fields are defined directly on it via `dataSource` + `fields[]`, with a `crud` update action. Stories `-001`, `-002`, `-004` to `-007` below cover this mode.
- **Reference mode** — `formRef: <name>` points at a top-level form in `app.forms[]` ([forms/standalone-forms.md](../../forms/standalone-forms.md)). The component becomes a thin wrapper that renders the referenced form inline. This is covered by the new opening story `US-PAGES-DATA-COMPONENTS-DATA-FORM-FORMREF` immediately below.

The two modes are **mutually exclusive** on a given component instance — set `formRef` OR `dataSource`/`fields`, never both.

> **One job per surface ([DEC-264](../../../decisions.md)).** This component works on data already inside an app: editing the record a page shows, posting to an `endpoint`, signing someone in or up. Adding a record is a top-level `forms[]` entry placed here with `formRef` — the rule is in [forms/README.md § When to Use Which](../../forms/README.md#when-to-use-which). It has no create path of its own: a `crud` create action on a `form`, `wizard`, conditional fields, file-upload options, `fieldGroups`, create-only success and reset behaviour, and `inlinePrefill` on a form declared in place are refused when the config is read, and each of those capabilities is specified once, under [forms/](../../forms/README.md). Story `-007` covers the attachment column of an edit form.

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-FORMREF: Reference Top-Level Form

**As a** developer,
**I want to** point an in-page `type: 'form'` component at a top-level `app.forms[]` entry via `formRef: <name>` instead of defining fields inline,
**so that** I can share one form definition across multiple pages, keep its public route at `/forms/{name}` in sync with its in-page rendering, and bind a single automation trigger to all of its placements at once.

### Configuration

A landing page that renders a top-level "newsletter" form inline:

```yaml
forms:
  - id: 1
    name: newsletter
    title: Subscribe to our newsletter
    submitTo:
      table: subscribers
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
      - type: form
        formRef: newsletter # references forms[].name
        props:
          label: Subscribe # display-only override
          variant: primary
```

The same form on multiple pages — single source of truth, three placements:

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

Mutual exclusion with inline `dataSource` — fails validation:

```yaml
pages:
  - id: bad-page
    name: bad-page
    path: /bad
    components:
      - type: form
        formRef: newsletter # ❌
        dataSource: { table: contacts } # ❌ both set
```

Inline-relationship-create — `formRef` on a page bound to a parent record auto-prefills relationship fields from `$parent.<field>`:

```yaml
pages:
  - id: project-detail
    name: project-detail
    path: /portal/projects/:id
    dataSource: { table: projects, mode: single, param: id }
    components:
      - type: form
        formRef: new-ticket
        inlinePrefill:
          prefill:
            project_id: $parent.id
          lockPrefill: true # hidden field, value still submitted
```

See [forms/inline-relationship-create.md](../../forms/inline-relationship-create.md) for the full `inlinePrefill` semantics (`APP-FORMS-INLINE-CREATE-001..005`).

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                                                    | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-FORMREF-001 | The `type: 'form'` component accepts a `formRef: <name>` field that references `app.forms[].name`; an unknown name fails app schema validation with an error naming the page, the component, and the missing form                                                                            | ✅     |
| APP-PAGES-FORM-FORMREF-002 | When `formRef` is set, the component inherits ALL behavior from the referenced top-level form: `fields[]`, layout, `steps[]` (multi-step), conditional logic, attachment fields, `onSuccess`, and `onError`                                                                                  | ✅     |
| APP-PAGES-FORM-FORMREF-003 | `formRef` is mutually exclusive with each of `dataSource` and `fields`; setting either alongside `formRef` fails validation with a single error citing the conflict, and `fieldGroups` is refused outright                                                                                   | ✅     |
| APP-PAGES-FORM-FORMREF-004 | When `formRef` is set, the only honored component-level overrides are display-layer props: `props.label` (submit button), `props.variant` (button variant), `responsive`, and `visibility`; component-level `layout` and `action` props are ignored with a single warning at validation time | ✅     |
| APP-PAGES-FORM-FORMREF-005 | The host page's access rules (e.g. `pages[].access: authenticated`) apply when the form is rendered through `formRef`; the same top-level form remains independently reachable at `/forms/{name}` per its own (default-public) access rules                                                  | ✅     |
| APP-PAGES-FORM-FORMREF-006 | Submitting the embedded form follows the top-level form's `submitTo` and `onSuccess`/`onError` (one bound table write, one bound automation invocation); whether it also writes a submission ledger row follows the embed rule of the forms feature                                          | ✅     |
| APP-PAGES-FORM-FORMREF-007 | A page `form` that embeds a hosted form by `formRef` is named `form` on the element standing for it, once, never `customHTML`                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-FORMREF-008 | With `presentation: composer`, pressing Enter in the message box sends the message: one record is created in the page channel, the box clears, and the turn appears in the conversation named by `appendTo` at once                                                                          | ✅     |
| APP-PAGES-FORM-FORMREF-009 | In a composer, Shift+Enter inserts a line break and sends nothing; the message sent next keeps both lines                                                                                                                                                                                    | ✅     |
| APP-PAGES-FORM-FORMREF-010 | A composer holds the form other fields behind an attach button; a voice note recorded or a file picked there is saved with the message                                                                                                                                                       | ✅     |
| APP-PAGES-FORM-FORMREF-011 | When the server refuses a composer message, the turn shown at once is withdrawn from the conversation, the error is shown in the composer, and the text is kept                                                                                                                              | ✅     |
| APP-PAGES-FORM-FORMREF-012 | With `gif: { connection, field }`, a member searches GIFs from the composer and the one picked is posted in the channel; the search is sent by the server with the operator key, which never reaches the browser                                                                             | ✅     |
| APP-PAGES-FORM-FORMREF-013 | A composer without `gif` draws no GIF button                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-FORMREF-014 | When the GIF provider fails, the picker shows an error, offers no result and posts nothing                                                                                                                                                                                                   | ✅     |

### The embedded form's name (`-007`)

A `form` component that embeds a hosted form by `formRef` keeps its own name on the page: the element carrying `data-form-ref` names the type the author wrote, `form`, and no element names it a second time (DEC-215). Implementation: `src/presentation/render/forms/form-ref-resolver.ts` (`expandFormRefComponent`, `buildWrapperProps`).

### The composer (`-008` .. `-014`)

A conversation needs a box at its foot, not a form of stacked fields with a Submit button. `presentation: composer` draws a `formRef` form that way: one auto-growing input for the form's first text field with the send button inside it, Enter to send and Shift+Enter for a new line, and the form's other fields — a voice note, a file — behind an attach button. The form, its fields and its pipeline stay the referenced `forms[]` entry: a composer is a presentation, not a second way to create a record.

`appendTo` names the `props.id` of a `message-scroller` on the same page, bound to the form's table. The sent message is drawn there at once and replaced by the stored record when the server answers; a refusal withdraws it and shows the error in the composer with the text kept (`-011`). The channel and the author are not fields the member sees: the channel comes from the page record through `inlinePrefill` with `lockPrefill: true`, and the author is the table's `created-by` field.

```yaml
type: form
formRef: new-message
presentation: composer
appendTo: channel-feed
inlinePrefill:
  prefill: { channel: $parent.id }
  lockPrefill: true
gif:
  connection: giphy
  field: gif
```

The GIF picker is opt-in (`-013`). `gif.connection` names a connection — `sovrium library add connection/giphy` installs the first one — and `gif.field` the `url` field the picked GIF's address is stored in. The search is sent by the server, with the key in the query string GIPHY reads, so neither the key nor the member's address reaches GIPHY from the browser during the search (`-012` checks the key in the request the provider received, and its absence from the page and from every answer the browser read). The picked GIF itself is drawn from the provider's media host. The adapter that reads the answer follows from the connection (GIPHY): another provider is another adapter of the same connection shape, not a new key, and `gif` names no provider.

### Parity with Top-Level Form

This story establishes the in-page-component contract for the top-level forms feature. The exhaustive AC for `formRef` semantics live in [forms/embedded-in-pages.md](../../forms/embedded-in-pages.md) (`APP-FORMS-078..085`); the criteria above restate them for the in-page component.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/index.ts` — the `formRef` field of `formFields`; a mutually-exclusive filter against `dataSource`/`fields`
- **Schema**: `src/domain/models/app/index.ts` — cross-validation filter resolving `formRef` to an existing `forms[].name`
- **Related**: [forms/standalone-forms.md](../../forms/standalone-forms.md) — base `forms[]` shape
- **Related**: [forms/embedded-in-pages.md](../../forms/embedded-in-pages.md) — exhaustive AC for `formRef`
- **Related**: [forms/public-routes.md](../../forms/public-routes.md) — top-level form remains reachable at `/forms/{name}` independent of host page

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-001: Auto-Generated Form from Table

**As a** developer,
**I want to** add a form component that auto-generates fields from a table schema,
**so that** I can quickly build edit forms without manually defining each input.

### Configuration

```yaml
tables:
  - name: contacts
    fields:
      - name: firstName
        type: text
        required: true
      - name: lastName
        type: text
        required: true
      - name: email
        type: email
        required: true
      - name: phone
        type: text
      - name: notes
        type: richtext

pages:
  - id: edit-contact
    name: edit-contact
    path: /contacts/:id/edit
    components:
      - type: form
        dataSource:
          table: contacts
          mode: single
          param: id
        action:
          type: crud
          operation: update
          table: contacts
          onSuccess:
            navigate: /contacts
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                             | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-001                | `type: form` with `dataSource.table` auto-generates fields from table schema                                                                                                                                                          | ✅     |
| APP-PAGES-FORM-002                | Each table field type maps to appropriate input (text->input, select->dropdown, date->datepicker, richtext->editor, number->number input, boolean->checkbox, single-attachment->file upload, multiple-attachments->multi-file upload) | ✅     |
| APP-PAGES-FORM-003                | `fields` array includes/excludes/reorders specific fields                                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-004                | Required table fields show required indicator and validate before submit                                                                                                                                                              | ✅     |
| APP-PAGES-FORM-005                | `dataSource.mode: single` pre-fills form with existing record (edit mode)                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-006                | `action.type: crud` with `operation: update` writes the changed record back                                                                                                                                                           | ✅     |
| APP-PAGES-FORM-AUTOGEN-REGRESSION | User can complete full auto-generated form workflow                                                                                                                                                                                   | ✅     |
| APP-PAGES-FORM-087                | A form is drawn in the field anatomy (one field group of fields, each field's label naming its control), and its submit is a button                                                                                                   | ✅     |
| APP-PAGES-FORM-088                | A field that fails validation is marked invalid, its control says so and its error is written in the destructive colour, while a valid field stays unmarked                                                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/schema.ts` -> `FormFieldConfigSchema`, `FormLayoutSchema`

---

### On the shadcn/ui anatomy (`-087`, `-088`)

A form bound to a table is drawn in the field anatomy shadcn/ui's form-controls family uses: one `field-group` holding a `field` per input, each with its `field-label` naming its control, its control, its `field-description` when it has help and its `field-error` when it fails; a section is a `field-set` with its `field-legend`; the submit is a `button`, and a cancel beside it a `button` in the outline variant (`-087`). A field that fails validation carries `data-invalid`, its control `aria-invalid="true"`, and its error is written in the destructive colour; a field that passes carries neither (`-088`).

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-002: Field Configuration

**As a** developer,
**I want to** customize individual form fields with labels, placeholders, defaults, and hidden or read-only states,
**so that** I can tailor the form experience without writing custom components.

### Configuration

```yaml
pages:
  - id: edit-contact
    name: edit-contact
    path: /contacts/:id/edit
    components:
      - type: form
        dataSource:
          table: contacts
          mode: single
        fields:
          - field: firstName
            label: First Name
            placeholder: Enter first name...
          - field: lastName
            label: Last Name
          - field: email
            readOnly: true
          - field: source
            defaultValue: website
            hidden: true
        action:
          type: crud
          operation: update
          table: contacts
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                     | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-007                      | Per-field `label` overrides default field name                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-008                      | Per-field `placeholder` shows hint text                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-FORM-009                      | Per-field `readOnly: true` renders non-editable display                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-FORM-011                      | Per-field `hidden: true` submits value without rendering input                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-065                      | Per-field `description` renders help text linked by `aria-describedby`, overriding the bound field's `description`                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-FORM-FIELDCONFIG-REGRESSION   | User can complete full field configuration workflow                                                                                                                                                                                                                                                                                           | [ ]    |
| APP-PAGES-FORM-069                      | A `decimal` column renders a number input (`type="number"`) whose `step` follows the column's `precision`, and the submitted record stores a number, not a string                                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-070                      | A `date` column renders the date picker, a box typed in the page's date format, never the browser's date input, and the record stores the chosen day as an ISO `YYYY-MM-DD` value                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-071                      | A `datetime` column renders a date-and-time input (`type="datetime-local"`) read in the column's `timeZone`, and the submitted record stores that instant as an ISO timestamp                                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-072                      | A `currency` column renders a number input stepped by its `precision` with the currency symbol shown beside it, and the submitted record stores the amount as a number                                                                                                                                                                        | ✅     |
| APP-PAGES-FORM-073                      | A `percentage` column renders a number input stepped by its `precision` with a `%` sign shown beside it, and the submitted record stores the percentage as a number                                                                                                                                                                           | ✅     |
| APP-PAGES-FORM-074                      | A `rating` column renders its scale as a radio group of `max` choices, and the submitted record stores the chosen rank as a number                                                                                                                                                                                                            | ✅     |
| APP-PAGES-FORM-075                      | A `multi-select` column renders a group of checkboxes, one per option, and the submitted record stores the ticked options as a list                                                                                                                                                                                                           | ✅     |
| APP-PAGES-FORM-076                      | A `user` column renders a searchable people picker offering accounts by name, and the submitted record stores the chosen account's id                                                                                                                                                                                                         | ✅     |
| APP-PAGES-FORM-TYPED-REGRESSION         | User can fill every typed column of a table-bound form through its own control and get back typed values                                                                                                                                                                                                                                      | [ ]    |
| APP-PAGES-FORM-083                      | A `single-select` column offers each option by its `label` (a `$t:` key translated into the page language), and the saved record stores the option's value                                                                                                                                                                                    | ✅     |
| APP-PAGES-FORM-084                      | A `multi-select` column names each checkbox by its option's `label`, and the saved record stores the option values as a list                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-FORM-FIELD-OPTIONS-001        | A field bound to a `single-select` column offers only the options its own `options` list names, with their labels, and saves the one picked                                                                                                                                                                                                   | ✅     |
| APP-PAGES-FORM-DESCRIPTION-REGRESSION-2 | An editor chooses options by their labels on a table-bound form and the record keeps the values                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-FORM-085                      | A table-bound form's email, phone-number and url columns carry their autofill hint; `autocomplete` names another or turns it `off`; a text column carries none                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-086                      | An endpoint form's `email`, `tel` and `url` controls carry their autofill hint; a `password` control carries none unless the author names one                                                                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-089                      | A table-bound form draws a text column with `control: password` as a masked input carrying the `autocomplete` the author names, masked in the served page too, and saves the value                                                                                                                                                            | ✅     |
| APP-PAGES-FORM-090                      | A table-bound form draws a text column with `control: textarea` as a multi-line box, and saves its lines                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-FORM-091                      | A `control` that cannot hold its column's values (`password` on an integer column) is refused when the config is read, naming the field and the column type                                                                                                                                                                                   | ✅     |
| APP-PAGES-FORM-092                      | A `datetime` column with no `timeZone` is shown and saved on the operator zone's clock, whatever the reader's browser zone: a save that leaves it alone stores the same instant, and a typed time is stored at the offset in force on its day                                                                                                 | ✅     |
| APP-PAGES-FORM-093                      | An edit form that saves as it is edited sends nothing while nothing is typed, and a change to another field leaves its `datetime` columns at the same instants                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-094                      | Without JavaScript, an edit form saves a `datetime` column at the instant its reading names in the field's `timeZone`, else the operator zone: a save that leaves it alone keeps the same instant                                                                                                                                             | ✅     |
| APP-PAGES-FORM-095                      | A `datetime` reading typed on the day the clocks change is stored at the offset in force at that reading, in the field's `timeZone` or the operator zone: a reading the change skips moves forward by the skipped hour, a reading it repeats is the earlier of its two instants, and the form reads the stored instant back on the same clock | ✅     |
| APP-PAGES-FORM-AUTOCOMPLETE-REGRESSION  | A member updates her contact card and changes her password, her browser offering the right value in each field                                                                                                                                                                                                                                | [ ]    |

#### A date and time keeps its instant (`-092`, `-093`)

The control reads and writes in the field's `timeZone`, else the operator zone (`SOVRIUM_TIMEZONE`, UTC when unset), the zone every other surface prints it in, never the reader's browser zone by accident; it sends an instant with its zone. DEC-1803.

A form posted without a script sends the reading as typed, with no zone. The record's form route reads it in the field's `timeZone`, else the operator zone, the clock the form drew it on, so the same save stores the same instant with or without the script (`-094`). A reading on a day the clocks change is stored at the offset in force at that reading; a reading the change skips moves forward by the skipped hour, and a reading it repeats is the earlier of its two instants (`-095`). DEC-1803.

#### Every bound column renders its own control

A table-bound form resolves each column's control from the column's TYPE, the same way the data
table's inline editor does — never a text box standing in for a typed value. The rows
`APP-PAGES-FORM-069..076` hold eight typed columns, and each one asserts two things: the control the
browser shows, and the value the saved record holds. The second half matters as much as the first: a
text box posts a string (or an empty string) into a numeric, temporal or foreign-key column, which a
constrained column rejects and an unconstrained one stores as the wrong kind of value.

The same resolution runs twice — once in the server-rendered skeleton, once when
the form becomes interactive — and both must name the same control, or the page
changes shape under the reader's cursor.

#### A choice control offers the option's label

A `single-select`, `multi-select` or `status` option may declare a `label`, and a `$t:` key there is
translated into the page language. The control shows that label and the record stores the option's
`value` (`APP-PAGES-FORM-083`, `APP-PAGES-FORM-084`). A table-bound form reads the options from the
column's declaration exactly as a `formRef` form does, through `readColumnOptions`
(`src/presentation/render/forms/form-field-resolver.ts`, called from
`src/presentation/render/elements/crud-form/crud-form-field-resolver.ts`), as `{ value, label }`
pairs; the form renderer translates each `$t:` label in the page language. The select and the
checkbox group draw the label and submit the value, so switching languages never rewrites a record.

#### Autofill hints

A page form's field takes the same `autocomplete` key as a hosted form's (`US-FORMS-PREFILL`, DEC-411). With none declared, an `email` column or control carries `autocomplete="email"`, a `phone-number` column or `tel` control `tel`, and a `url` one `url` (`APP-PAGES-FORM-085`, `-086`). A `password` control carries none: only the author knows whether it asks for the current password or a new one, and a wrong guess makes a password manager offer to save a change-password form as a login. `autocomplete: off` turns autofill off for one field, and a value outside the HTML standard's autofill details is refused when the config is loaded.

#### Why `fields[].description` exists alongside the field-level one

The field-level `description`
(`US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION`) covers a table-bound form: the
control resolves the bound field's guidance. That resolution has nowhere to go on
an ENDPOINT-bound form (`form.endpoint`, no `dataSource`/`formRef`) — there is no
table, so no field schema to read a `description` from. The per-field override is
the only way to give such a control help text.

This mirrors the sibling `label` on the same struct, and
`FieldColumnSchema.label` ("Override header text (default: field name)") on the
table column. **Resolution order**: `fields[].description` → the bound
field's `description` → no help text.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/schema.ts` -> `FormFieldConfigSchema` (incl. `description`)

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-004: Form Layout

**As a** developer,
**I want to** control form layout with columns,
**so that** forms look polished and organized without custom CSS.

### Configuration

```yaml
pages:
  - id: user-profile
    name: user-profile
    path: /profile/edit
    components:
      - type: form
        dataSource:
          table: users
          mode: single
        layout: two-column
        action:
          type: crud
          operation: update
          table: users
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                      | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-016                 | `layout: single-column` stacks fields vertically (default)                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-FORM-017                 | `layout: two-column` renders fields in 2-column responsive grid                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-067                 | A form NESTED IN A CARD still lays out as the column it declares, and its submit is separated from the last field by a real distance. This is measured as computed style and geometry, never asserted by class, because an inline `display` from `buildEmptyElementStyles` beats every display utility and leaves the classes painting nothing | ✅     |
| APP-PAGES-FORM-LAYOUT-REGRESSION   | User can complete full form layout workflow                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-FORM-081                 | An edit form's `props.className` reaches the `<form>` it renders, in the served page and once the form is interactive, merged with the layout classes, and a form placed by `formRef` carries the classes of its `classes.parts.body` there alike (its `props.className` lands on the element naming the component)                            | ✅     |
| APP-PAGES-FORM-LAYOUT-REGRESSION-2 | An editor lays out a post form as the grid its className declares                                                                                                                                                                                                                                                                              | [ ]    |

### Implementation References

**A form takes the classes it declares (`-081`).** An edit form, and a form placed by `formRef`, carry the author's class in the served markup and once interactive; the class is honoured, never refused at validate. `layout: main-aside` with `asideWidth` stays the declarative way to set two sections side by side. The spec reads the class tokens in the served page, then the computed `display: grid` and `gap` of the interactive form, so a class that is present but overridden fails it too.

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/schema.ts` -> `FormLayoutSchema` (grouping fields under labelled sections is `forms[].fieldGroups`)

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-005: Form Actions

**As a** developer,
**I want to** configure form submission to update records or trigger automations,
**so that** forms connect seamlessly to backend operations.

### Configuration

```yaml
# Form triggering automation with form data
pages:
  - id: report-request
    name: report-request
    path: /reports/request
    components:
      - type: form
        dataSource:
          table: report-requests
        action:
          type: automation
          name: generate-report
          inputData:
            reportType: '$form.reportType'
            dateRange: '$form.dateRange'
          await: true
          onSuccess:
            toast:
              message: Report generation started!
              variant: success
            navigate: /reports

# Edit an order and land back on the list
pages:
  - id: edit-order
    name: edit-order
    path: /orders/:id/edit
    components:
      - type: form
        dataSource:
          table: orders
          mode: single
          param: id
        fields:
          - field: product
          - field: quantity
        action:
          type: crud
          operation: update
          table: orders
          onSuccess:
            navigate: /orders
        props:
          label: Save order
          variant: primary
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                             | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-020                | `action.type: crud` updates the record the page shows                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-021                | `action.type: automation` triggers automation with form data as inputData                                                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-023                | Submit button `props.label` and `props.variant` customizable                                                                                                                                                                                                          | ✅     |
| APP-PAGES-FORM-078                | A form that runs an automation, submitted before the page scripts have run, puts no value in the address and runs nothing, because it is a POST form whose submit stays disabled until the scripts have taken it over. It runs the automation as usual once they have | ✅     |
| APP-PAGES-FORM-AUTOMATION-001     | A form whose action runs an automation and names no `inputData` sends the values typed in its fields as the run's input                                                                                                                                               | ✅     |
| APP-PAGES-FORM-AUTOMATION-002     | A form whose action runs an automation and which is bound to no table draws the fields it declares, each with its own `control`, and sends what is typed in them                                                                                                      | ✅     |
| APP-PAGES-FORM-AUTOMATION-003     | A form whose action runs an automation it waits for gives its submit back once the run has completed, and follows its `onSuccess` navigate, even to the page it is on                                                                                                 | ✅     |
| APP-PAGES-FORM-AUTOMATION-004     | A form whose action runs an automation shows its `onError` toast, and never its success toast, when the run ends `failed`; its submit is given back with the typed values kept, and the page stays where it is                                                        | ✅     |
| APP-PAGES-FORM-AUTOMATION-005     | A form whose action runs an automation it waits for reads its `pendingLabel` while the run is on its way, and shows its `onSuccess` toast only once the run has answered                                                                                              | ✅     |
| APP-PAGES-FORM-AUTOMATION-006     | A form whose action runs an automation stops a value shorter than its field's `minLength` in the browser, announces the minimum under the field, and starts no run                                                                                                    | ✅     |
| APP-PAGES-FORM-ACTIONS-REGRESSION | User can complete full form actions workflow                                                                                                                                                                                                                          | ✅     |

### A run that fails, and a run on its way (`-004` to `-006`)

A run's own status decides which answer the form gives: a run that ends `failed` is a refusal, shown with `onError.toast`, the typed values kept and no move. The submit reads `pendingLabel` until the run answers, and `await: true` holds the success toast until then. A field's `minLength` is checked in the browser as an endpoint form checks it.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` -> `ActionSchema` (crud, automation)

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-006: Validation & Feedback

**As a** developer,
**I want to** show validation errors and success feedback after form submission,
**so that** users understand what needs fixing and when their submission succeeds.

### Configuration

```yaml
pages:
  - id: signup
    name: signup
    path: /signup
    components:
      - type: form
        dataSource:
          table: users
        fields:
          - field: email
            label: Email Address
            placeholder: you@example.com
          - field: password
            label: Password
          - field: confirmPassword
            label: Confirm Password
        action:
          type: auth
          method: signup
          strategy: email
          onSuccess:
            toast:
              message: Account created! Please check your email.
              variant: success
            navigate: /dashboard
          onError:
            toast:
              message: Registration failed. Please try again.
              variant: error
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                          | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-024                   | Inline field-level error messages on blur and submit                                                                               | ✅     |
| APP-PAGES-FORM-025                   | Summary error banner at form top listing all errors                                                                                | ✅     |
| APP-PAGES-FORM-026                   | Success: onSuccess toast + navigate triggered after successful submit                                                              | ✅     |
| APP-PAGES-FORM-096                   | A field shorter than its `minLength` is refused in the page language: in French on a French page, and in English on an English one | ✅     |
| APP-PAGES-FORM-VALIDATION-REGRESSION | User can complete full validation workflow                                                                                         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` -> `ActionResponseSchema`

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-007: File Upload Fields

**As a** developer,
**I want to** an edit form to render the attachment columns of the record it edits,
**so that** users can see, replace and add files on an existing record without custom components.

A form that takes files in for a NEW record is a `forms[]` entry placed with `formRef` ([forms/file-uploads.md](../../forms/file-uploads.md)). The page form takes no `accept`, `dropZone` or `maxFiles`; an attachment column on an edit form draws its default upload control.

### Configuration

```yaml
tables:
  - name: job-applications
    fields:
      - name: name
        type: text
        required: true
      - name: email
        type: email
        required: true
      - name: resume
        type: single-attachment
        allowedFileTypes: ['application/pdf', 'application/msword']
        maxFileSize: 10485760 # 10MB
      - name: portfolio
        type: multiple-attachments
        allowedFileTypes: ['image/jpeg', 'image/png', 'application/pdf']
        maxFileSize: 5242880 # 5MB per file
        maxFiles: 5

pages:
  - id: edit-application
    name: edit-application
    path: /careers/apply/:id/edit
    components:
      - type: form
        dataSource:
          table: job-applications
          mode: single
          param: id
        fields:
          - field: name
            label: Full Name
          - field: email
            label: Email Address
          - field: resume
            label: Resume
        action:
          type: crud
          operation: update
          table: job-applications
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                          | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-037                   | Edit mode pre-fills file inputs with existing attachment data (filename, thumbnail) and allows replace/remove                      | ✅     |
| APP-PAGES-FORM-063                   | The upload is POSTed to the bucket declared on the bound column, and the preview URL names that same bucket                        | ✅     |
| APP-PAGES-FORM-064                   | Edit mode renders an existing stored attachment against the column's declared bucket                                               | ✅     |
| APP-PAGES-FORM-077                   | An attachment field draws its label at the size of every other field label on the form, and its upload status line reads no larger | ✅     |
| APP-PAGES-FORM-FILEUPLOAD-REGRESSION | User can complete full edit-form attachment workflow                                                                               | ✅     |

#### Which bucket the upload targets

`single-attachment` and `multiple-attachments` columns both accept a `bucket` prop naming a bucket declared in `app.buckets[]`. The upload field must POST to `/api/buckets/{declared}/files` and build its preview URLs against that same bucket. When the column declares no bucket it falls back to the implicit `default` bucket — matching the records read path (`APP-BUCKETS-SIGNED-URLS-049`), and deliberately **not** the form-submission path's first-declared-bucket fallback (`resolveFormBucket`).

The CRUD-form field resolver carries a _different_, narrower binding for the rich-text image button (`imageBucket`), derived from "the single bucket declared in `app.buckets[]`" rather than from the column. An attachment column never uses it, which is why `APP-PAGES-FORM-063` declares two buckets (DEC-071).

### Implementation References

- **Table Schema**: `src/domain/models/app/tables/fields/field-types/media/single-attachment-field.ts`, `multiple-attachments-field.ts`
- **Label and status size** (`APP-PAGES-FORM-077`, DEC-221): `src/presentation/islands/parts/crud-form/file-field.tsx` gives the label the class every other field label takes and the status line the help-text class beside it.

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: Custom-Endpoint Submit

**As a** developer,
**I want to** make a form POST its collected field values as JSON to an arbitrary endpoint (not the records API),
**so that** a directory page can host a generic "create via a custom operate route" form (e.g. add a user via the Better-Auth admin endpoint) that refreshes a sibling grid on success.

### Overview

A `form` normally **writes to its bound `app.tables` table** (the records API) or a referenced `app.forms[]` (`formRef`). This capability adds an optional **`form.endpoint`** block — a **third submit mode**: the form POSTs its collected field values as a JSON body (`{ [field]: value }`) to an **arbitrary `url`** — a Better-Auth admin endpoint, a custom operate route, anything — **not** the records API. It is the form-counterpart to the standalone operate `fetch` action (arbitrary endpoint).

- When `endpoint` is set, the form is **not** table-bound: omit `dataSource`/`formRef`, and **each field names its own explicit `control`** (`text`/`email`/`password`/`number`/`tel`/`url`/`textarea`/`select`/`switch`) — there is no table column type to derive from. A `select` field carries `options`; a `switch` takes none.
- Any field may carry a **`description`**: a sentence drawn under the control as help text and linked to it by `aria-describedby`, so a screen reader announces it with the control. On an endpoint form it is the only way to explain a control, since there is no table field whose own description could be used instead.
- A **`switch`** field is an on/off setting drawn as a labelled switch (`role="switch"`). It posts a JSON boolean under its field name — `true` when on, `false` when off — and the key is always present, so "off" is said rather than left out. Its `defaultValue` is a boolean, or a `$session.<field>` reference filled in the browser from the caller's own session (the same client-side resolution as any other session default), so a preference row opens in the state the caller last saved.
- A field may be **`hidden`** — sent but not drawn, for a value the page fixes such as the caller's own email — or **`readOnly`** — shown but not editable. A read-only text control carries the browser's `readonly`; a read-only `select` or `switch`, which HTML gives no `readonly`, is drawn `disabled` with `aria-readonly="true"`. Either way the value is still sent. A field that is `hidden` and `required` must carry a `defaultValue`, or the configuration is refused.
- Any field may say **`required: true`**, and a `text` / `email` / `password` / `textarea` field may set **`minLength`** and **`maxLength`**. There is no table column to inherit these from, so the field states them itself: the control carries the browser's own attributes, and a submit that leaves a required field empty or a value too short is stopped before anything is sent, with the reason drawn under the field and announced the way a table-bound form announces it.
- On a 2xx response (under `responseEnvelope`) the form fires `endpoint.onSuccess` — reusing the `FetchSuccessResponse` slots, and the write refreshes what it changed: a sibling data-bound component (a `dataSource.system` directory grid, for example) shows the new row without a reload. `endpoint.onError` surfaces a toast on failure.

The endpoint form is a **plain server-rendered `<form>`** enhanced by the always-loaded vanilla runtime (a `form` component already emits `/assets/client.js`), reusing the shared `executeFetchAction` dispatch — distinct from the table-bound `crud` island.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: create-account
    path: /create-account
    components:
      # The ENDPOINT-bound create form: explicit-control fields + a custom-URL
      # submit.
      - type: form
        endpoint:
          url: /api/auth/admin/create-user
          method: POST
          responseEnvelope: better-auth
          submitLabel: Créer le compte
          onSuccess: { type: toast, message: Compte créé }
          onError: { type: toast, variant: destructive, message: Échec de la création }
        fields:
          - { field: email, control: email, label: Adresse e-mail }
          - field: role
            control: select
            label: Rôle
            options:
              - { value: member }
              - { value: admin }
      # The sibling SYSTEM-source directory grid, refreshed by the form's write.
      - type: table
        props: { id: accounts-grid }
        dataSource:
          system: { endpoint: /api/mock/accounts, rowsKey: items, idKey: id }
        columns:
          - field: email
          - field: role
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                                                            | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-ENDPOINT-001                | An endpoint-bound form renders its explicit-`control` fields (typed inputs + a `select`) and the custom submit button                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-ENDPOINT-002                | Submitting the form POSTs the custom endpoint with the collected field values as a JSON body (not the records API)                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-FORM-ENDPOINT-004                | An endpoint-bound field honours `defaultValue`, so the control arrives carrying what it is about to change rather than an empty box; a `select` arrives as the design-system Select showing its default option, and the served page already holds that value in a form control named after the field                                                 | ✅     |
| APP-PAGES-FORM-ENDPOINT-005                | A `defaultValue` of `$session.<field>` ships as a TEMPLATE and is filled CLIENT-side, so the served bytes name nobody and a cached copy cannot carry one reader's identity to the next                                                                                                                                                               | ✅     |
| APP-PAGES-FORM-ENDPOINT-006                | An anonymous visitor gets an empty control, never the literal token                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-FORM-ENDPOINT-007                | `endpoint.submitVariant` paints the submit in the platform button vocabulary's own words, and omitting it leaves the submit in its default variant                                                                                                                                                                                                   | ✅     |
| APP-PAGES-FORM-ENDPOINT-008                | A `select` whose `$session.<field>` default resolves to nothing keeps its authored option instead of going blank, while one that resolves still moves to its value                                                                                                                                                                                   | ✅     |
| APP-PAGES-FORM-ENDPOINT-009                | `endpoint.onSuccess.reload` makes the SERVER recompose the page, and a form without it re-reads nothing                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-FORM-ENDPOINT-010                | An endpoint-bound form with a `switch` field posts a JSON boolean                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-FORM-ENDPOINT-011                | An unchecked switch posts `false`, never omits the key                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-FORM-ENDPOINT-012                | A switch whose `defaultValue` is a `$session.<field>` reference opens pre-checked from the caller's own session                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-FORM-ENDPOINT-013                | A field's `description` renders as help text linked to the control by `aria-describedby`                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-ENDPOINT-014                | A submit made before the page script has run puts no field value in the address and sends nothing, because the form is a POST form whose submit stays disabled until the script has wired it. The form works as usual once it has                                                                                                                    | ✅     |
| APP-PAGES-FORM-ENDPOINT-015                | A field's `required`, `minLength` and `maxLength` reach its control as the browser's own attributes, and a field that declares none carries none                                                                                                                                                                                                     | ✅     |
| APP-PAGES-FORM-ENDPOINT-016                | An empty required field stops the submit: the field is marked invalid, its reason names it by its label and is announced under it, and nothing is sent until it is filled                                                                                                                                                                            | ✅     |
| APP-PAGES-FORM-ENDPOINT-017                | A value shorter than `minLength` stops the submit, with a reason under the field naming the minimum, and nothing is sent                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-ENDPOINT-018                | A form whose rules are met sends every value, an empty optional field included, and a control stops taking input at `maxLength`                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-FORM-ENDPOINT-019                | `onSuccess.close` closes the dialog an endpoint form sits in once the request succeeds, and a failed request leaves it open on the values sent                                                                                                                                                                                                       | ✅     |
| APP-PAGES-FORM-ENDPOINT-020                | `onSuccess.reset` puts an endpoint form back to its default values once the request succeeds, and a form without it keeps its values                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-ENDPOINT-021                | `close` and `reset` are refused beside `reload`; on a standalone `fetch` button, which has no form to clear, `reset` is refused while `close` is accepted                                                                                                                                                                                            | ✅     |
| APP-PAGES-FORM-ENDPOINT-REGRESSION         | User can render explicit controls, POST the custom endpoint, and refetch the sibling system grid (regression, dual-dialect)                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-FORM-ENDPOINT-022                | While an endpoint form's request is on its way, its submit is disabled, marked busy, draws a spinner and reads "Sending…"; a second press or Enter sends nothing more, so exactly one request leaves, and the answer gives the submit back its own label                                                                                             | ✅     |
| APP-PAGES-FORM-ENDPOINT-023                | When the endpoint refuses the request, the submit is enabled again with its own label, focus returns to it, and the `onError` toast follows                                                                                                                                                                                                          | ✅     |
| APP-PAGES-FORM-ENDPOINT-024                | An endpoint form whose `onSuccess` reloads the page keeps its submit in flight from the answer until the page is drawn again in place, with no document loaded                                                                                                                                                                                       | ✅     |
| APP-PAGES-FORM-ENDPOINT-PENDING-REGRESSION | A visitor sends an endpoint form on a slow connection, presses twice, and one request leaves                                                                                                                                                                                                                                                         | [ ]    |
| APP-PAGES-FORM-ENDPOINT-025                | An endpoint form whose `onSuccess.navigate` reads `$response.<field>` goes to the address built from the body the endpoint returned once the request succeeds, and a refused request keeps the visitor on the form                                                                                                                                   | ✅     |
| APP-PAGES-FORM-ENDPOINT-OUTCOME-REGRESSION | A visitor sends an endpoint form and lands on what it created, and a refusal keeps them on the form                                                                                                                                                                                                                                                  | [ ]    |
| APP-PAGES-FORM-ENDPOINT-026                | A `hidden` field draws no control and no label; its value (a static default, or the caller's own session value filled in the browser) is still sent under the field's name                                                                                                                                                                           | ✅     |
| APP-PAGES-FORM-ENDPOINT-027                | A `readOnly` text control carries the browser's `readonly` attribute and is never `disabled`: it shows its value, refuses typing, is sent with the form, and keeps its value when `onSuccess.reset` clears the form                                                                                                                                  | ✅     |
| APP-PAGES-FORM-ENDPOINT-028                | A `readOnly` `select` or `switch` is inert: it cannot be opened or turned, with `aria-readonly="true"`, and its value still reaches the posted body; a `readOnly` `select` with no `defaultValue` posts the first option it shows, never an empty string                                                                                             | ✅     |
| APP-PAGES-FORM-ENDPOINT-029                | A field that is `hidden` and `required` with no `defaultValue` is refused when the configuration is read, naming the field and the fix; the same field with a `defaultValue` is accepted                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-ENDPOINT-030                | An endpoint form with `submitOn: change` draws no submit button and sends nothing on load; turning its switch sends the whole form at once, before any time passes, and the `onSuccess` toast follows                                                                                                                                                | ✅     |
| APP-PAGES-FORM-ENDPOINT-031                | A `select` on a form that sends on change sends the option chosen at once, and opening its list or moving the highlight sends nothing; with `onSuccess.reload` the page is recomposed and the success toast is shown on the page that replaces it                                                                                                    | ✅     |
| APP-PAGES-FORM-ENDPOINT-032                | A typed control on a form that sends on change sends nothing while the reader types and exactly one request once typing pauses, carrying the whole value; Enter or leaving the field sends at once, and never a second time                                                                                                                          | ✅     |
| APP-PAGES-FORM-ENDPOINT-033                | When the endpoint refuses a change, the `onError` toast shows and a switch or a select returns to the state last saved, while a typed control keeps what the reader typed                                                                                                                                                                            | ✅     |
| APP-PAGES-FORM-ENDPOINT-034                | While a change is on its way the form is marked busy and its controls stay usable; changes made meanwhile wait, and once the answer arrives exactly one more request leaves, carrying the latest values                                                                                                                                              | ✅     |
| APP-PAGES-FORM-ENDPOINT-035                | A value the page fills in by itself (a switch or a select opening on the caller’s own saved `$session` state) is not a change and sends nothing; the reader’s own change then sends once                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-ENDPOINT-036                | On a form that sends on change, a typed field whose rule is broken (a required field emptied) shows its reason under the field and sends nothing                                                                                                                                                                                                     | ✅     |
| APP-PAGES-FORM-ENDPOINT-037                | `submitLabel`, `submitVariant` or `onSuccess.reset` beside `submitOn: change` is refused when the configuration is read, naming the key and the fix; the same form without them boots                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-ENDPOINT-038                | A `password` field marked `autocomplete: new-password` shows the app’s password rule under it ("At least 10 characters" for a minimum of 10) after the author’s own description, and a field’s own larger `minLength` raises the number; a `current-password` field shows none                                                                       | ✅     |
| APP-PAGES-FORM-ENDPOINT-039                | A `better-auth` refusal whose code is `INVALID_PASSWORD` marks the form’s `current-password` field invalid with "The current password is incorrect", and one whose code is `PASSWORD_TOO_SHORT` marks the `new-password` field with the password rule, each moving the focus to the field, beside the `onError` toast; any other code marks no field | ✅     |
| APP-PAGES-FORM-ENDPOINT-040                | A `$session.*` default that arrives after the reader typed in its control leaves the typed text, and still fills a control the reader has not touched                                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-ENDPOINT-041                | A `switch` whose `defaultValue` is a `$session.<field>` reference cannot be turned until the session has answered; it then opens on the saved value and turns normally, so a fill never undoes the reader's turn                                                                                                                                     | ✅     |
| APP-PAGES-FORM-ENDPOINT-042                | A `rating` field draws a scale of `max` choices (5 when omitted), opens on its `defaultValue`, and sends the rank picked as a number                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-ENDPOINT-043                | A required `rating` with no rank picked stops the submit with a reason under the scale naming it, and sends once a rank is picked                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-FORM-ENDPOINT-044                | `max` beside a control other than `rating` is refused when the configuration is read, naming the field and the fix                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-FORM-ENDPOINT-045                | A refused answer whose body carries `errors: [{ field, message }]` naming controls of the form marks each named control invalid, describes it by an alert line holding its message, and moves the focus to the first; the form's `onError` toast is not raised. A refusal naming no control of the form keeps the `onError` toast and marks no field | ✅     |
| APP-PAGES-FORM-ENDPOINT-046                | On a form that sends on change, typing ahead on a closed `select` onto the option it already holds sends nothing and leaves the value as it was; taking that same option from the list sends it once                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-ENDPOINT-047                | A form whose `endpoint.url` takes the page's segment (`$param.<name>`) posts to the address its author wrote, the segment in its place as one segment; a segment that cannot be one sends nothing and the form shows its `onError`                                                                                                                   | ✅     |

### Before the page script runs (`-014`)

An endpoint form is drawn by the server and sends through the page script, which collects the fields into a JSON body. It is drawn as a `POST` form, which never puts a value in an address, and its submit is disabled until the script has wired the form; pressing it, or pressing Enter in a field, does nothing until then. There is no native fallback to post to instead: the endpoint is arbitrary and speaks JSON, so the honest state before the script runs is "not ready yet".

### Required fields and length rules (`-015` .. `-018`)

A password-change form posts to an endpoint, so its fields have no table column whose own `required` or length they could inherit.

So the field states the rule: `required: true` on any control, `minLength` / `maxLength` on a control a visitor types text into. The control carries the native attribute, and the form's own submit checks it before sending, drawing the reason under the field the way a table-bound form does, so a screen reader landing on the field hears why. An empty field is judged by `required` alone; `minLength` judges a value that is there. A length rule on a `number`, `select`, `switch` or `rating` control is refused when the configuration is read, as is a minimum above the maximum.

```yaml
- type: form
  endpoint:
    url: /api/account/change-password
    method: POST
    submitLabel: Change password
  fields:
    - { field: currentPassword, control: password, label: Current password, required: true }
    - field: newPassword
      control: password
      label: New password
      required: true
      minLength: 12
      maxLength: 128
```

### The submit's weight, and why the key sits on `endpoint`

At its defaults an endpoint form's submit takes the platform button recipe's primary fill, which is right for a page whose main action IS the form and wrong for a page that stacks several small ones, such as a profile page of one-row settings forms.

`endpoint.submitVariant` says it once, in that vocabulary. It admits exactly the members a `button` component admits (`default` / `destructive` / `outline` / `secondary` / `ghost` / `link` / `fab`) and resolves through the same recipe, so a submit and a standalone button asking for `secondary` cannot drift apart. The primary fill is spelled `default`; `primary` is refused at decode, because a second spelling for one weight is the drift the shared enum exists to prevent.

**It is not lifted to a shared level, because there is none.** A submit is drawn at FOUR sites, and `submitLabel` — the same question, already settled — is declared separately at each: on `endpoint`, on the `auth` action, on the `crud` action, and on a top-level `app.forms[].display`. Putting this key on the `form` component's top level would make one declaration cover three buttons that component does not draw (a `formRef` form's submit belongs to the referenced `app.forms[]`; a table-bound form's belongs to the CRUD island), so it would have three owners and no defined precedence. When one of those surfaces needs it, it gets its own `submitVariant` beside its own `submitLabel`.

```yaml
- type: form
  endpoint:
    url: /api/account/display-name
    method: POST
    submitLabel: Enregistrer
    submitVariant: secondary # one row among several — not the page's main action
  fields:
    - { field: displayName, control: text, label: Nom affiché }
```

### Hidden and read-only fields (`-026` .. `-029`)

The common pattern "prefill the caller's own email and post it to the records API" has to carry that value somewhere, and two field keys say how: `hidden` and `readOnly`.

A `hidden` field is an `<input type="hidden">` with no label and no visible control; its value — a static default, or a `$session.<field>` reference filled in the browser as any other default is — is sent under the field's name. A `readOnly` text control carries the browser's `readonly` attribute and is never `disabled`: a disabled control drops out of the form data and out of the tab order, a read-only one stays in both, and `onSuccess.reset` puts it back to the value it carried rather than emptying it. A native `select` and a checkbox have no `readonly` of their own, so a `readOnly` select or switch is inert — `disabled`, with `aria-readonly="true"` saying why — and its value still reaches the posted body.

Neither key is a security boundary: a visitor with the developer tools can change anything the browser sends. The endpoint's own rules protect the data; these protect the visitor from a box they were never meant to type in. And because a browser does not check `required` on a hidden control, a field that is `hidden` and `required` with nothing to carry could only ever fail silently at the endpoint, so it is refused when the configuration is read: give it a `defaultValue`, or drop `required`.

```yaml
- type: form
  endpoint: { url: /api/tables/checkins/records, method: POST, submitLabel: Check in }
  fields:
    - {
        field: member_email,
        control: email,
        hidden: true,
        required: true,
        defaultValue: $session.email,
      }
    - field: duration
      control: select
      label: Duration
      options: [{ value: full, label: Full day }, { value: half, label: Half day }]
```

### Sending on change (`-030` .. `-037`, `-046`)

A settings page is a column of one-control forms, and a Save button under a switch asks the reader to confirm a choice they already made by flipping it — so a reader who flipped it and left kept nothing. `endpoint.submitOn: change` makes the change itself the commit, and the form draws no submit button.

A switch, a select or a star rating sends the moment it changes. A control the reader types into sends once typing pauses, never once per keystroke, and at once when the reader leaves the field or presses Enter — which drops the pending wait, so the value leaves once. The whole form is sent, the same body a submit sends, and the field rules are checked first. Success and failure go through the form's own `onSuccess` and `onError`, so a language select that reloads the page still shows its toast on the page that replaces it, in the language just chosen.

Three rules keep the page honest. A value the page fills in by itself — a switch opening on the caller's own saved state — is not a change and sends nothing. While a request is on its way the form is marked busy, its controls stay usable, and the changes made meanwhile leave as ONE more request once the answer is in, carrying the latest values. And a refused change does not leave a setting showing what was not kept: the switch goes back to the state last saved, while a typed control keeps its text so the reader can correct it.

A select sends only when the reader takes an option from its list. Taking the option it already shows is still a choice and sends once: a language row that opened on English saves English when the reader picks it. Typing a letter on the closed select, or the browser filling the form, may land on that same option; neither is a choice, so neither sends, and the select keeps its value (`-046`).

`submitLabel` and `submitVariant` describe a button such a form never draws, and `onSuccess.reset` would undo on screen the value just saved, so each is refused beside `submitOn: change` when the configuration is read.

```yaml
- type: form
  endpoint:
    url: /api/auth/update-user
    method: POST
    responseEnvelope: better-auth
    submitOn: change
    onSuccess: { type: toast, variant: success, message: Preference saved }
    onError: { type: toast, variant: destructive, message: The preference could not be saved }
  fields:
    - field: notifyWeeklyDigest
      control: switch
      label: Weekly summary
      defaultValue: $session.notifyWeeklyDigest
```

### The password rule, and a wrong current password (`-038`, `-039`)

A `password` field whose autofill hint is `new-password` — the browser's own statement that the field sets a password — shows the app's rule under it, "At least 8 characters" by default, from the configured `minPasswordLength`. The sentence is composed by the server in the page language. An author's own `description` on the field is kept and comes first; a field's own `minLength`, when larger, raises the number. A field marked `current-password` asks for the password the reader already has and shows no rule. Nothing is inferred from a field's name.

When the endpoint answers in Better Auth's envelope that the current password is wrong (`INVALID_PASSWORD`), the form marks its `current-password` field with the reason and moves the focus there, beside the `onError` toast; a new password it finds too short (`PASSWORD_TOO_SHORT`) is marked on the `new-password` field with the rule — the reader is told which box to fix rather than only that something failed.

```yaml
- type: form
  endpoint:
    url: /api/auth/change-password
    method: POST
    responseEnvelope: better-auth
    submitLabel: Change password
    onError: { type: toast, variant: destructive, message: The password was not changed }
  fields:
    - {
        field: currentPassword,
        control: password,
        label: Current password,
        autocomplete: current-password,
      }
    - { field: newPassword, control: password, label: New password, autocomplete: new-password }
```

### A session default never overwrites the reader (`-040`, `-041`)

A `$session.*` default is filled in the browser once the reader's session has been read, because the page the server draws names nobody. The fill sets only a control the reader has not edited: a control they typed in keeps their text, and every other control still fills.

A switch has no "typed" state to keep: turning it is a whole new value. So a `$session`-bound switch is inert — drawn disabled — until the session has answered, and then opens on the saved value and takes input (`-041`). An anonymous reader's switch stops waiting as soon as the session read says there is no one.

### A rating scale on an endpoint form (`-042` .. `-044`)

`control: rating` draws a scale on an endpoint form as a `rating` column does on a table-bound one (`APP-PAGES-FORM-074`): one choice per rank, named "4 of 5", grouped under the field's label. With no table column to read the scale from, the field carries its own `max` (1 to 10, 5 when omitted), and `max` is refused beside any other control, since nothing else reads it. The rank picked is sent as a number; a `defaultValue` opens the scale on that rank; `required` stops a submit with no rank picked, the same way it stops an empty text field.

### E2E spec ID → file mapping

| Spec ID range                                                       | Spec file                                                              |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| APP-PAGES-FORM-ENDPOINT-001 .. -046 + -REGRESSION .. -REGRESSION-10 | `specs/pages/data-components/data-form/custom-endpoint-submit.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/index.ts` → `formFields.endpoint` (`FormEndpointSchema`: `{ url, method?, responseEnvelope?, submitOn?, submitLabel?, submitVariant?, onSuccess?, onError? }`); `form/schema.ts` → `FormFieldConfigSchema.control` (`FormFieldControlSchema`) + per-field `options`
- **SSR renderer**: `src/presentation/render/elements/crud-form/endpoint-form-renderer.tsx` → `renderEndpointForm` emits a plain `<form data-action-type="endpoint" data-endpoint-config="…">` with typed-control fields; wired into `interactive-renderers.tsx` → `renderForm`
- **Client runtime**: `src/presentation/islands/client.ts` → `setupEndpointFormHandlers` binds the submit, builds a `type: 'fetch'` action from the form's `FormData`, and dispatches it via the shared `executeFetchAction` (`@/presentation/islands/runtime/action-executor`) — reusing the response-envelope evaluation and `applyFetchSuccessEffects`

---

## Comprehensive YAML Examples

### 1. Edit Form (Pre-filled from Record)

```yaml
pages:
  - id: edit-product
    name: edit-product
    path: /products/:id/edit
    components:
      - type: form
        dataSource:
          table: products
          mode: single
        fields:
          - field: name
            label: Product Name
          - field: price
            label: Price
          - field: description
            label: Description
          - field: sku
            readOnly: true
        action:
          type: crud
          operation: update
          table: products
          onSuccess:
            toast:
              message: Product updated!
              variant: success
            navigate: /products
```

### 2. Form Triggering Automation

```yaml
pages:
  - id: report-generator
    name: report-generator
    path: /reports/generate
    components:
      - type: form
        dataSource:
          table: report-requests
        fields:
          - field: reportType
            label: Report Type
          - field: dateFrom
            label: From Date
          - field: dateTo
            label: To Date
          - field: format
            label: Output Format
            defaultValue: pdf
        action:
          type: automation
          name: generate-report
          inputData:
            type: '$form.reportType'
            from: '$form.dateFrom'
            to: '$form.dateTo'
            format: '$form.format'
          await: true
          onSuccess:
            toast:
              message: Report generated successfully!
              variant: success
            navigate: /reports
          onError:
            toast:
              message: Report generation failed. Please try again.
              variant: error
```

### 3. Adding a Record From a Page (`formRef`)

A page form does not create rows; declare the form in `forms[]` and place it with `formRef`. Multi-step layouts, conditional fields, file uploads, field groups and the success page are written on the `forms[]` entry ([forms/README.md](../../forms/README.md)).

```yaml
forms:
  - id: 1
    name: new-contact
    title: New contact
    submitTo: { table: contacts }
    fields:
      - { kind: table-field, column: firstName, required: true }
      - { kind: table-field, column: email, required: true }
    onSuccess: { type: toast, variant: success, message: Contact created! }

pages:
  - id: contacts
    name: contacts
    path: /contacts
    components:
      - type: form
        formRef: new-contact
```

## Regression Tests

Each sub-feature is covered by its own @regression spec.

| Spec ID                                 | Workflow                                | Status |
| --------------------------------------- | --------------------------------------- | ------ |
| `APP-PAGES-FORM-FORMREF-REGRESSION`     | Reference-mode top-level form rendering | `[x]`  |
| `APP-PAGES-FORM-FORMREF-REGRESSION-2`   | The embedded form is named as a form    | `[ ]`  |
| `APP-PAGES-FORM-AUTOGEN-REGRESSION`     | Auto-generated form from table workflow | `[x]`  |
| `APP-PAGES-FORM-FIELDCONFIG-REGRESSION` | Field configuration workflow            | `[x]`  |
| `APP-PAGES-FORM-TYPED-REGRESSION`       | Typed-control field workflow            | `[x]`  |
| `APP-PAGES-FORM-LAYOUT-REGRESSION`      | Form layout workflow                    | `[x]`  |
| `APP-PAGES-FORM-LAYOUT-REGRESSION-2`    | A form laid out by its className        | `[ ]`  |
| `APP-PAGES-FORM-VALIDATION-REGRESSION`  | Validation feedback workflow            | `[x]`  |
| `APP-PAGES-FORM-ACTIONS-REGRESSION`     | Form actions workflow                   | `[x]`  |
| `APP-PAGES-FORM-FILEUPLOAD-REGRESSION`  | Edit-form attachment workflow           | `[x]`  |

---

## Coverage Summary

| User Story                                                | Title                          | Spec Count | Status |
| --------------------------------------------------------- | ------------------------------ | ---------- | ------ |
| US-PAGES-FORM-FORMREF                                     | Reference Top-Level Form       | 14         | ✅     |
| US-PAGES-FORM-001                                         | Auto-Generated Form            | 8          | ✅     |
| US-PAGES-FORM-002                                         | Field Configuration            | 25         | ✅     |
| US-PAGES-FORM-004                                         | Form Layout                    | 4          | ✅     |
| US-PAGES-FORM-005                                         | Form Actions                   | 10         | ✅     |
| US-PAGES-FORM-006                                         | Validation & Feedback          | 4          | ✅     |
| US-PAGES-FORM-007                                         | File Upload Fields (edit form) | 5          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT | Custom-Endpoint Submit         | 46         | ✅     |
| **Total**                                                 |                                | **116**    |        |

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-ASIDE: Aside layout and header

**As a** developer,
**I want to** set an editor's publishing fields in a narrow column beside the others, and drop a form's own header,
**so that** an editor reads like an editor and a form under a page heading does not repeat it.

### Overview

`layout: main-aside` sets the fields whose `region` is `aside` — and the submit button — in an `asideWidth` column from `lg` up and stacks everything below it; `showHeader: false` drops the form's title and description.

The layout composes with the form's other options rather than replacing them. With `stickyActions: true` the pinned save bar wins: it carries the change count, Discard and Save exactly as on a form without a layout, and the aside keeps only its fields. With `sections`, each column draws only the sections that hold fields in it, so a section heading never appears twice or as an empty group. A form without a `layout` has neither column.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                   | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORM-ASIDE-LAYOUT-001        | From `lg` up the aside fields and the submit button sit in a column of the declared width to the right of the main fields                   | ✅     |
| APP-FORM-ASIDE-LAYOUT-002        | Below `lg` the same form stacks on one column, the aside fields after the main ones                                                         | ✅     |
| APP-FORM-ASIDE-LAYOUT-003        | `showHeader: false` drops a referenced form's title and description and keeps its fields; a form without it keeps both                      | ✅     |
| APP-FORM-ASIDE-LAYOUT-004        | With `stickyActions`, a main-aside form saves from the pinned bar, which counts changes and offers Discard, and the aside keeps only fields | ✅     |
| APP-FORM-ASIDE-LAYOUT-005        | A main-aside form draws each section heading only in the column that holds its fields                                                       | ✅     |
| APP-FORM-ASIDE-LAYOUT-REGRESSION | A post editor sets its publishing fields in an aside on desktop and stacks them on a tablet, and a referenced form drops its header         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/fields.ts` (`layout: main-aside`, `asideWidth`, `showHeader`), `src/domain/models/app/pages/components/component-types/data/form/schema.ts` (`FormFieldConfigSchema.region`)
- **Island**: the data-form island's layout and header

### E2E spec ID → file mapping

| Spec ID range                            | Spec file                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| APP-FORM-ASIDE-LAYOUT-001 .. -REGRESSION | `specs/pages/data-components/data-form/aside-layout-and-header.spec.ts` |
