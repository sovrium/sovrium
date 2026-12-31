# Form Fields

> **Feature Area**: Forms — Field definitions
> **Schema**: `src/domain/models/app/forms/fields/index.ts` (the `FormFieldSchema` union) and `src/domain/models/app/forms/form-field-props.ts` (the header every field kind shares)

## US-FORMS-FIELDS: Explicit Field List with Table-Bound and Standalone Kinds

**As a** developer,
**I want to** define a form's fields as an explicit list that can mix table-bound fields (auto-typed from a table column) and standalone fields (typed inline) — supporting all input types from the existing form-controls catalog plus signature, with prefill from URL query parameters, per-field labels, placeholders, help text, and default values,
**so that** I can build forms whose persistence model is decoupled from the rendered UI: a contact form might write to a `leads` table for some fields while collecting transient marketing-attribution fields like `utm_source` that the table does not need.

### Overview

A form's `fields[]` is an explicit ordered list — Sovrium does NOT auto-generate fields from `submitTo.table`. This is deliberate: in real-world forms the visible inputs rarely match the table 1:1, you nearly always want to reorder, hide, prefill, or add transient marketing fields. Each entry in `fields[]` declares a `kind`, which selects the discriminated union variant.

Two kinds are supported:

- `kind: table-field` — references a `tables[].fields[].name` from the form's `submitTo.table`. The input type is inferred from the table column's `type` (text → text input, email → email input, single-attachment → file picker, etc.). The value is written to that column on submit. Allowed only when `submitTo.table` is set.
- `kind: standalone` — declares a new field that is NOT bound to any table column. Carries an explicit `inputType` (`single-line-text`, `long-text`, `email`, `number`, `select`, `radio`, `checkbox`, `date`, `signature`, etc.). Useful for transient inputs (UTM tags, "How did you hear about us?", consent toggles) and for forms that route only to automations.

Both kinds share a common header: `name` (unique within the form), `label`, `placeholder`, `helpText`, `required`, `defaultValue`, `hidden`, `visibleWhen`, `requiredWhen`. Conditional rules (`visibleWhen` / `requiredWhen`) are specified in [conditional-logic.md](./conditional-logic.md).

`helpText` accepts a small, inline subset of markdown, so the guidance under a field can point
somewhere instead of printing a URL: `[label](/path)` links, `**bold**`, `_italic_`,
`` `code` `` and line breaks. A link always opens in a new tab (`target="_blank"`,
`rel="noopener noreferrer"`) — a submitter halfway through a form must not lose it by following
the help. Relative, `http(s)` and `mailto:` targets are kept; any other scheme, and a
protocol-relative `//host`, is neutralised. Nothing block-level renders (a `#`, a `- ` or an image
stays literal or inert), raw HTML never reaches the page, and nothing executes. The text is
translated first when it is a `$t:` key, then rendered. The same rule applies to a form's
`description` and a step's `description` ([display.md](./display.md)).

`defaultValue` accepts a literal value OR a variable expression. The supported variable namespaces are:

- `$query.{name}` — read from the URL query string (e.g. `?utm_source=google`).
- `$user.{property}` — only for authenticated forms (see [access-control.md](./access-control.md)); rejected at validation time on public forms.
- `$now` — server timestamp (ISO 8601).

Calculated fields have [their own story](./calculation-fields.md). This story covers: table-field, standalone (with the input-type catalog already specified in [pages/form-controls.md](../pages/form-controls.md)), the signature standalone variant for parity with Tally and Jotform, and the `section` divider that breaks a long form into titled groups (see [Typed columns, sections and the required mark](#typed-columns-sections-and-the-required-mark-on-a-hosted-form)).

### Configuration

Mixing table-bound and standalone fields:

```yaml
forms:
  - id: 1
    name: contact
    title: Contact Sales
    path: /contact
    submitTo:
      table: leads
    fields:
      # Table-bound: type inferred from leads.name (single-line-text)
      - kind: table-field
        column: name
        label: Your full name
        placeholder: Jane Smith
        required: true

      # Table-bound with a help message
      - kind: table-field
        column: email
        label: Work email
        helpText: We will never share your email.

      # Standalone select — not in the leads table
      - kind: standalone
        name: how_heard
        inputType: select
        label: How did you hear about us?
        options:
          - { value: search, label: Search }
          - { value: referral, label: Referral }
          - { value: conference, label: Conference }
          - { value: other, label: Other }

      # Hidden field, prefilled from URL
      - kind: table-field
        column: source
        hidden: true
        defaultValue: $query.utm_source

      # Default value as literal
      - kind: standalone
        name: gdpr_consent
        inputType: checkbox
        label: I agree to be contacted about Sovrium products.
        defaultValue: false
        required: true
```

A signature field on a contract form:

```yaml
forms:
  - id: 2
    name: nda
    title: Mutual NDA
    submitTo:
      table: ndas
    fields:
      - { kind: table-field, column: company_name, required: true }
      - {
          kind: standalone,
          name: signature,
          inputType: signature,
          label: Sign here,
          required: true,
        }
      - { kind: standalone, name: signed_at, inputType: hidden, defaultValue: $now }
```

### Field Kind Catalog

| Kind          | Required props      | Notes                                                                                  |
| ------------- | ------------------- | -------------------------------------------------------------------------------------- |
| `table-field` | `column`            | Allowed only when `submitTo.table` is set. Type inferred from the table field.         |
| `standalone`  | `name`, `inputType` | Catalog of `inputType` mirrors the table field types and the form-controls user story. |

Standalone `inputType` values supported: `single-line-text`, `long-text`, `email`, `url`, `phone`, `number`, `date`, `datetime`, `time`, `select`, `multi-select`, `radio`, `checkbox`, `boolean`, `rating`, `signature`, `hidden`, `single-attachment`, `multiple-attachments`. File-upload kinds are detailed in [file-uploads.md](./file-uploads.md).

### Typed columns, sections and the required mark on a hosted form

A hosted form is the page a visitor reaches at the form's own path. A `table-field` over a
typed column must draw the control that column stores, the same one a page `form` component
already draws for it — never a free-text box. A text box LOOKS answerable and then posts `"1 250,00 €"`
or `"20%"` into a numeric column, which the database either refuses or stores wrong. Three column
types are the subject of this section:

- A **`currency`** column is a number input showing the currency's symbol beside it (on the side
  the column's `symbolPosition` names), stepped by one unit of the column's `precision` (or of the
  currency's own decimals when none is declared: `0.01` for EUR), opening a decimal keypad on a
  phone (`inputmode="decimal"`). The symbol is display only: the value submitted and stored is the
  bare number.
- A **`percentage`** column is a number input showing `%` after it, stepped by its `precision`,
  carrying the column's `min` / `max` as the input's bounds so the browser refuses a value outside
  them before anything is sent. The value is on the column's own scale — `20` for 20 %, never `0.2`.
- A **`rating`** column is a radio group named by the field's label, one choice per rank up to the
  column's `max`, each named "`n` of `max`" — the same rating control a page form and a data table
  cell use. Choosing the rank that is already chosen clears it, and a cleared or untouched rating
  stores **NULL**, never `0`: the column's CHECK constraint starts at 1, so `0` is not "no answer"
  but a refused write.

The page form and the hosted form decide these attributes from **one** source, so a column cannot
be a number input in one and a text box in the other.

A `kind: section` entry renders its `heading` as a heading, and its `description` as a paragraph
under it, at its declared position between the fields around it. It renders no control and submits
nothing: the posted values carry exactly the form's fields.

Every field that is required — by `required: true` on the field, by its column's `required`, or by
a `requiredWhen` that holds when the page is served — shows a required mark beside its label and
tells assistive technology so with `aria-required="true"` on its control (on the radio group for a
rating). An optional field shows neither. This holds for every control a hosted form draws: text,
long text, select, number and rating alike.

### Select fields must be able to render "no answer"

A `<select>` has no natural empty state. Unless an empty option leads its list, the browser selects
the first one, and the control reports a value the reader never chose. Two consequences follow, and
both are silent:

- **A `required` select cannot enforce anything.** `required` rejects a control whose value is
  empty — and something is always selected, so it never fires. The field is marked required, renders
  required, and guarantees nothing. Worse than a missing guard: a visitor who lands on a two-option
  form and submits without opening the dropdown is recorded as having chosen the first option. The
  data is **wrong**, not absent, and nothing downstream can tell the difference between a real answer
  and a default one.
- **An optional select forces a sentinel into the domain.** With no way to render "no answer", the
  only way an author can offer one is to invent it — a leading `unspecified` / `Choose…` entry added
  to the column's real `options[]`. That places a non-value in the table's enum, its CHECK
  constraint, its exports, its filters and every group-by built on it, permanently, to work around a
  rendering limitation.

The rule, in one sentence: **nothing is selected until the reader or a resolved value chooses; an
optional select's list leads with an empty "no answer" option, a required select's list holds only its
real options.**

- Its **label** comes from the field's `placeholder` when declared, falling back to a locale-aware
  default. No new schema property is involved — `placeholder` is already accepted on every form
  field (`APP-FORMS-021`) and resolved, `$t:` keys included.
- A resolved **`defaultValue` or `$query` prefill still wins** (`APP-FORMS-022` is unchanged): the
  empty option is rendered, but the resolved option is the selected one.
- On a **required** field the designed Select needs no such row: its trigger shows the `placeholder`
  while nothing is chosen, and the list holds only the real options, so no blank row is announced as
  a choosable answer (DEC-1236). The empty row leads the list of an **optional** select, where it
  is how a reader takes an answer back.
- Submitting it stores **NULL**, never the empty string: a single-select column's CHECK constraint is
  written over its declared option values, so `''` would be rejected by the database rather than
  stored. "No answer" has exactly one representation.

### Choices read from a table

A select whose choices live in a table — programmes, channels, campuses, product lines — should
not be copied by hand into the form config. A hand-kept list drifts the day an admin adds a row,
and a public form cannot read the table itself: its visitors have no session, and the records API
refuses them. So the form reads the rows **on the server, when it is served**, and only the
two columns it names ever reach the page.

The shape is the one page forms already use for the same job — `optionsSource`, not a second
vocabulary:

```yaml
forms:
  - id: 1
    name: enrol
    title: Apply for a programme
    submitTo: { table: enrolments }
    fields:
      - { kind: table-field, column: student, required: true }

      # A relationship column renders a select of the related rows. With no
      # optionsSource it reads relatedTable, labels each option with the
      # column's displayField, and stores the row id.
      - { kind: table-field, column: programme, required: true }

      # A standalone choice fed by a table: filtered, sorted, capped.
      - kind: standalone
        name: track
        inputType: select
        label: Preferred track
        optionsSource:
          table: programmes
          displayField: name
          valueField: code
          filter: [{ field: active, operator: eq, value: true }]
          sort: [{ field: name, direction: asc }]
          limit: 50
```

| Key            | Meaning                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `table`        | The table whose rows become the choices                                                        |
| `displayField` | The column shown as each choice's label                                                        |
| `valueField`   | The column stored when the choice is picked; defaults to `id`                                  |
| `filter`       | Conditions (all must hold) narrowing the rows; same operators as a page data source            |
| `sort`         | Order of the choices; without one the order is whatever the database returns                   |
| `limit`        | Most choices listed; defaults to 100, at most 1000, because every choice is in the served page |

Where it applies:

- On a **standalone** `select`, `multi-select` or `radio` field, in place of `options`. The two are
  mutually exclusive.
- On a **`table-field` over a `relationship` column**, as an optional override. Without one, the
  field renders a select of the related table's rows, labelled by the column's `displayField` and
  storing the row id. This is what makes a relationship answerable on a hosted form at all:
  a relationship column refuses a name and accepts only the id
  of a row that exists.

The choices are re-read every time the form is served, so a row added to the table is offered on
the next page load with no redeploy. They are resolved wherever the form is rendered: its own route,
each step of a multi-step form, a page that embeds it with `{ type: form, formRef }`, and a dialog
that wraps it with `{ type: dialog, formRef }`. The browser never calls the records API for them.

#### Whose authority reads the rows, and what that exposes

The rows are read with the **form's own authority**, not the visitor's. A public form therefore
needs no read permission on the table, and should not be given one: granting `read: all` to make a
select work would open every column of every row through the records API. What the form exposes
instead is exactly the `displayField` and `valueField` of the rows its `filter` selects — **those
values are readable by anyone who can open the form, including through computed columns**, which is
the point, and which is why the exposure is bounded at validation time rather than trusted.

The same rules hold whichever way the source is named. A relationship `table-field` with no
`optionsSource` reads its column's `relatedTable` and labels each choice with the column's
`displayField` — that **default** is a choice source like any other, held to every rule below, so a
relationship whose `displayField` is an email column is refused exactly as an explicit
`optionsSource` naming it would be.

- A `displayField` or `valueField` whose read is restricted by the table's `permissions.fields[]`
  is refused. The form must not publish what the table withholds from its own readers.
- A `displayField` or `valueField` of a sensitive type is refused: `email`, `phone-number`,
  `long-text`, `rich-text`, attachment columns, `user`, and the `created-by` / `updated-by` /
  `deleted-by` audit columns. A contact detail or a document is never a choice label.
- **The refusal follows lookup, rollup and formula columns to the column they read.** A computed
  column has no type or grant of its own worth checking: a `lookup` repeats a column of the related
  table, a `rollup` aggregates one, and a `formula` repeats the columns its expression names. So each
  rule is applied to the SOURCE — a lookup of an `email`, a rollup gathering `email` values (whatever
  its aggregation), a lookup of a column the related table restricts, or a formula naming a
  `phone-number`, are all refused, and the error names the computed column **and** the column it
  reads. A lookup of a plain `name` is accepted: the rule follows the source rather than refusing
  computed columns wholesale.
- **The engine's built-in default read rules count as a restriction.** A table that declares no
  `permissions.fields` is still not open column by column: built-in defaults hide some columns from
  signed-in `member` and `viewer` readers (a `member` cannot read a currency column named `salary`; a
  `viewer` can read only a `name` or `title` text column). A public form would otherwise list what a
  signed-in reader may not see, so a `displayField` or `valueField` those defaults hide from either
  role is **refused at load**, like every other rule here — not served as an empty list with a boot
  warning, which would boot a form whose select silently offers nothing. The check goes **through
  the shared read predicate** the records API applies, never a second copy of the defaults. The fix
  is one line on the table: declaring its own `permissions.fields` replaces the defaults, so a
  column no entry restricts becomes readable, and publishable.
- A `filter` that references `$currentUser` is refused on a form without `access.require`: nobody is
  signed in to resolve it, so it could only ever filter against an empty value.

Structural mistakes are refused too, each naming the form and the field: an unknown `table`, a
`displayField` or `valueField` the table does not declare, `options` and `optionsSource` together,
`optionsSource` on an input that offers no choices, and a relationship `table-field` whose column
declares no `displayField` and which carries no `optionsSource` ("name the column to show"). A
relationship field that is `hidden: true` renders no select and is exempt from that last rule, so a
hidden, prefilled relationship keeps working unchanged.

#### Limits

- **Only the table form of `optionsSource`.** Page selects also accept a `system` source that reads
  a platform endpoint with the caller's credentials. A hosted form has no caller credentials to
  lend, so the `system` form is refused here rather than half-supported.
- **A link to several is a choice of several.** A `many-to-many` relationship renders the chips of a
  set, one choice when its column declares `allowMultiple: false`; see
  [Designed Controls](fields-designed-controls.md) (APP-FORMS-664).
- **No caching.** Each source is one query per render, bounded by `limit`.

#### A submitted link names a row the form offers (APP-FORMS-244)

The form, not the visitor, decides which related rows it publishes: its relationship choices are read
with the form's own authority and narrowed by the field's `optionsSource.filter` (or, with no source,
every row of the related table). A submission is therefore judged by the same set — a relationship
value naming a row outside the rows the filter selects is answered exactly as a row that does not
exist, and nothing is stored. The display `limit` and `sort` do not narrow what may be submitted.

#### A submitted link is judged by the rows the form offers its submitter (APP-FORMS-260, APP-FORMS-261)

The choices a form offers honour the related table's row-level read rule for the visitor, signed in
or not (APP-FORMS-259). A submission is judged by that same read: a relationship value naming a row
the rule hides from the submitter is answered exactly as a row that does not exist — the same status
and the same body — and nothing is stored, so a hidden row and a missing one cannot be told apart.
The same holds in an app with no `auth` block, whose every submitter is a visitor with no session:
a rule naming no one admits its rows, a rule naming the signed-in person admits none, on the form's
own page and embedded in another page alike (`APP-TABLES-PUBLIC-READ-029`, DEC-1317).

#### A hidden link carries the value the form puts in it (APP-FORMS-246, APP-FORMS-247)

A relationship or `user` field hidden in the form's own declaration is posted like any other
value, so the offered rows alone would let a visitor rewrite it. Such a field accepts only a value
the server itself would render into it for this submitter, recomputed at submission: its literal,
the submitter's own `$user.<prop>`, or the record of a page that embeds the form and that the
submitter may open. Anything else is answered exactly as a missing row. A `$query` prefill is the
exception: the visitor writes the URL, so its value is theirs to choose among the offered rows.
Decision: DEC-240.

### Signature fields

A signature field draws its signing well on the form, and the stored signature is authored by the
server (`APP-FORMS-024`). Its behaviour is specified in [signature-fields.md](./signature-fields.md).

### An empty answer is NULL, whatever the column (APP-FORMS-226..228)

A question left empty stores NULL, not only for a select (`APP-FORMS-177`) but for every column a form can leave empty: a relationship, a `user`, a number, a currency, a percentage, a date or a single choice. A visitor who skips an optional question can always save.

Two columns draw a choice of their own:

- A **`status`** column is a select of its options, led by the empty option, as a `single-select` is.
- A **`user`** column is drawn as a picker. It offers a signed-in visitor the app's accounts, each named by its display name — and an account with no name by a masked address, its first character and its domain (`a•••@example.com`), never the full email, since the picker lists every account to every signed-in visitor — and stores the account id. An anonymous visitor is offered no accounts: the account directory is not published to a public form.

"No answer" has one representation, NULL, for every column a form can leave empty; a free-text column keeps storing the empty string, except a `unique` column and a `barcode` that declares a `format`, which refuse the blank and store NULL (DEC-180).

An `email`, a `url` and a `phone-number` column are not free text for this rule: their value is an address, a link or a number, and an empty string in one reads as an answer nobody gave — a grid shows a blank that is not "nothing", an automation testing whether it is set finds it set. Left empty, they store NULL like a number or a date (`APP-FORMS-230`). The same forms opened from a dialog are pinned in `APP-PAGES-DIALOG-FORMREF-013`..`018`.

### The date picker and the Select on a hosted form (APP-FORMS-341)

A hosted form draws the design system's date picker — a box typed in the page's date format, with a calendar beside it — and its Select, both reachable and operable from the keyboard, and both submitting the stored value under the field's name. The create dialog draws the same controls (`APP-PAGES-DIALOG-FORMREF-024`).

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-016                  | A form's `fields[]` array is required, must contain at least one field, and rejects empty arrays at validation                                                                                                                                                                                              | ✅     |
| APP-FORMS-017                  | `kind: table-field` requires `column`; the column must exist on `submitTo.table` (cross-validation)                                                                                                                                                                                                         | ✅     |
| APP-FORMS-018                  | `kind: table-field` is rejected when `submitTo.table` is not set on the form (validation error names both the field and the missing table)                                                                                                                                                                  | ✅     |
| APP-FORMS-019                  | `kind: standalone` requires `name` and `inputType`; the `name` must be unique within the form's `fields[]`                                                                                                                                                                                                  | ✅     |
| APP-FORMS-020                  | Across both kinds, the resolved field identifier (table-field's `column` or standalone's `name`) must be unique within the form's `fields[]`                                                                                                                                                                | ✅     |
| APP-FORMS-021                  | `label`, `placeholder`, `helpText` accept literal strings and Sovrium i18n keys (`$t:forms.contact.name.label`)                                                                                                                                                                                             | ✅     |
| APP-FORMS-022                  | `defaultValue` accepts a literal value matching the field's input type, or a variable expression: `$query.{name}` (URL query), `$now` (server ISO 8601 timestamp), `$user.{property}` (rejected on public forms; see access-control story)                                                                  | ✅     |
| APP-FORMS-023                  | A field with `hidden: true` does not render in the UI but its `defaultValue` IS submitted with the form (typical use case: marketing attribution fields)                                                                                                                                                    | ✅     |
| APP-FORMS-024                  | A signature field renders its signing well, and a submitted drawing is stored as the server-authored signature (the image under an evidence key, the signer, the server's instant, the method, the statement shown); a data URL or any other value composed by the browser is refused and nothing is stored | ✅     |
| APP-FORMS-025                  | Type-mismatched `defaultValue` (e.g. a string default on a `number` field) fails validation with an error naming the field and its expected type                                                                                                                                                            | ✅     |
| APP-FORMS-151                  | A `table-field` bound to a `user`-typed column renders a picker (combobox/select with `data-field-type="user"`) instead of a plain text input                                                                                                                                                               | ✅     |
| APP-FORMS-152                  | A `user`-typed column with `allowMultiple: true` renders a multi-select picker (emits `data-allow-multiple="true"`)                                                                                                                                                                                         | ✅     |
| APP-FORMS-175                  | A required select preselects nothing and shows its `placeholder` on the trigger, lists only its real options, and required blocks submission until the reader chooses                                                                                                                                       | ✅     |
| APP-FORMS-176                  | A `$query` prefill or a literal `defaultValue` selects its own option; an optional select keeps its leading empty option, not selected, and a required select has none                                                                                                                                      | ✅     |
| APP-FORMS-177                  | An optional select left untouched submits empty and stores NULL rather than its first option                                                                                                                                                                                                                | ✅     |
| APP-FORMS-195                  | A standalone select with `optionsSource` offers one choice per matching row, filtered and sorted, on a public form whose visitors have no read permission on the table                                                                                                                                      | ✅     |
| APP-FORMS-196                  | A row added to the source table is offered on the next page load, with no redeploy                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-197                  | The browser makes no records-API request for the choices, and no column other than the display and value columns reaches the served page                                                                                                                                                                    | ✅     |
| APP-FORMS-198                  | A `table-field` over a `relationship` column renders a select of the related rows labelled by the column's `displayField`, stores the picked row's id, and does so on a later step of a multi-step form too                                                                                                 | ✅     |
| APP-FORMS-199                  | An `optionsSource` on a relationship `table-field` overrides the default choices (its label column, filter and sort are honoured) on a single page and on a later step                                                                                                                                      | ✅     |
| APP-FORMS-200                  | Structural mistakes in a form's choice source are refused when the config is loaded, naming the form and the field                                                                                                                                                                                          | ✅     |
| APP-FORMS-201                  | A choice source that would expose a read-restricted or sensitive column, or filter on `$currentUser` on a form without `access.require`, is refused when the config is loaded                                                                                                                               | ✅     |
| APP-FORMS-202                  | Choices read from a table are offered when the form is embedded in a page with `formRef` and when a dialog wraps it with `formRef`                                                                                                                                                                          | ✅     |
| APP-FORMS-203                  | A markdown link in `helpText` renders as a link that opens in a new tab (`target="_blank"`, `rel="noopener noreferrer"`) and leaves the form, and what was typed in it, in place                                                                                                                            | ✅     |
| APP-FORMS-204                  | `helpText` renders bold, italic, inline code and line breaks, and leaves headings, images and an escaped list marker unrendered                                                                                                                                                                             | ✅     |
| APP-FORMS-205                  | Scripts, event handlers, raw HTML and `javascript:` or protocol-relative links in `helpText` never execute or reach the page, while a legitimate link beside them still renders                                                                                                                             | ✅     |
| APP-FORMS-215                  | A choice source whose `displayField` or `valueField` is a lookup or a rollup of an `email` column is refused when the config is loaded, naming the computed column and the column it reads                                                                                                                  | ✅     |
| APP-FORMS-216                  | A choice source whose label is a lookup of a column the related table restricts with `permissions.fields` is refused when the config is loaded, naming the column it reads                                                                                                                                  | ✅     |
| APP-FORMS-217                  | A lookup of a plain text column is accepted as a choice label and renders, and no withheld column of either table reaches the served page                                                                                                                                                                   | ✅     |
| APP-FORMS-218                  | A choice source whose label is a formula naming a sensitive column is refused when the config is loaded, naming the column the formula reads                                                                                                                                                                | ✅     |
| APP-FORMS-219                  | A choice source whose label the built-in default read rules hide from a `member` or a `viewer` is refused when the config is loaded                                                                                                                                                                         | ✅     |
| APP-FORMS-220                  | A column the built-in default read rules leave readable, or that the table's own `permissions.fields` leaves unrestricted, is accepted as a choice label                                                                                                                                                    | ✅     |
| APP-FORMS-221                  | A hosted form over a `currency` column draws a number input with the currency symbol beside it, stepped by the column's precision and opening a decimal keypad, and the amount typed is stored as a number                                                                                                  | ✅     |
| APP-FORMS-222                  | A hosted form over a `percentage` column draws a number input with a percent sign after it, bounded by the column's `min` and `max`, and stores the value typed on the column's own 0 to 100 scale                                                                                                          | ✅     |
| APP-FORMS-223                  | A hosted form over a `rating` column draws a radio group of one choice per rank; the chosen rank is stored as a number, and choosing it again clears it so the record stores NULL, never 0                                                                                                                  | ✅     |
| APP-FORMS-224                  | A `section` entry renders its heading and description between the fields around it, in declared order, and adds nothing to what the form submits                                                                                                                                                            | ✅     |
| APP-FORMS-225                  | Every required field of a hosted form, whatever its control, shows a required mark beside its label and carries `aria-required="true"`; an optional field carries neither                                                                                                                                   | ✅     |
| APP-FORMS-226                  | Optional typed answers left empty on a hosted form (a relationship, a number, a currency, a percentage, a date, a single-select) create the row with those columns empty                                                                                                                                    | ✅     |
| APP-FORMS-227                  | A `status` column on a hosted form is a select of its options, led by the empty option                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-228                  | A `user` column on a hosted form offers a signed-in member the app's accounts by name, stores the chosen account's id, and left blank stores nothing                                                                                                                                                        | ✅     |
| APP-FORMS-230                  | An `email`, a `url` and a `phone-number` column left empty on a hosted form store no value rather than an empty string, and the answers a visitor gives are stored as typed                                                                                                                                 | ✅     |
| APP-FORMS-244                  | A submitted relationship value outside the rows the form offers is answered as a missing row and stores nothing                                                                                                                                                                                             | ✅     |
| APP-FORMS-FIELDS-REGRESSION-6  | A visitor cannot file a submission under a row the form withholds                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-246                  | A hidden link with a literal prefill accepts only that value; another row the form offers is answered exactly as a missing row, and nothing is stored                                                                                                                                                       | ✅     |
| APP-FORMS-247                  | A hidden link filled from the query string accepts any row the form offers, because the visitor writes the URL, and still answers any other row as a missing one                                                                                                                                            | ✅     |
| APP-FORMS-FIELDS-REGRESSION-7  | A hidden link carries the value the form puts in it, unless the visitor wrote it                                                                                                                                                                                                                            | ✅     |
| APP-FORMS-258                  | A standalone `phone`, `datetime` or `attachment` field on a hosted form draws its own control (a telephone input, a date-time picker and a file picker, named `input`, `date-picker` and `file-upload`), and the file picker takes a file                                                                   | ✅     |
| APP-FORMS-FIELDS-REGRESSION-8  | A visitor asks for a callback with a phone number, a time and a brief attached                                                                                                                                                                                                                              | ⏳     |
| APP-FORMS-259                  | A relationship on a form that requires a signed-in visitor offers her only the related rows the row-level rule shows her, as the records API lists them                                                                                                                                                     | ✅     |
| APP-FORMS-393                  | A required field left empty says it is required without quoting its label, in the page language (« This field is required », « Ce champ est obligatoire »), so a consent sentence or a question used as a label never reads « … is required »                                                               | ✅     |
| APP-FORMS-FIELDS-REGRESSION-9  | A rep logs a call against one of her own accounts and is offered no one else's                                                                                                                                                                                                                              | ✅     |
| APP-FORMS-260                  | A signed-in visitor's submitted link to a row the row-level rule hides from her is answered exactly as a missing row, and nothing is stored                                                                                                                                                                 | ✅     |
| APP-FORMS-261                  | An anonymous visitor's submitted link to a row the row-level rule hides from guests is answered exactly as a missing row, and nothing is stored                                                                                                                                                             | ✅     |
| APP-FORMS-341                  | A hosted form draws a date as the date picker and a choice as the Select, never the browser's own date input or drop-down; both work from the keyboard and the form stores the chosen day and option                                                                                                        | ✅     |
| APP-FORMS-FIELDS-REGRESSION-10 | Neither a rep nor a guest can file a submission under a row the form withholds from them                                                                                                                                                                                                                    | ✅     |

### Validation Errors (illustrative messages)

- `forms[0] "contact" fields[2]: kind "table-field" references unknown column "phone" on table "leads"`
- `forms[1] "feedback" fields[0]: kind "table-field" requires submitTo.table to be set`
- `forms[0] "contact" fields[3] "email": duplicate field name; first occurrence at fields[1]`
- `forms[2] "nda" fields[1] "signed_at": defaultValue "$query.utm" — variable namespace "query" is allowed but missing key after the dot`

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/index.ts` — `FormFieldSchema` discriminated union over `kind`
- **Schema**: `src/domain/models/app/forms/index.ts` and `forms-validation.ts` — cross-validation filters: column-exists, name-uniqueness
- **Schema (reused)**: `src/domain/models/app/pages/components/component-types/form-controls/select-option-source.ts` — `SelectOptionSourceSchema`, the `optionsSource` shape page selects already accept; only its table form applies to a hosted form (`APP-FORMS-195`..`202`)
- **Validation (reused)**: `src/domain/models/app/pages/select-option-source-validation.ts` — the table/`displayField`/`valueField` checks a page select already runs
- **Validation**: `src/domain/models/app/forms/form-option-source-validation.ts` — the exposure rules, applied to the column a lookup, rollup or formula reads as well as to the named column itself (`APP-FORMS-215` to `220`)
- **Shared read predicate (reused)**: `isFieldReadableByCaller` in `src/domain/models/app/tables/field-read-filter-service.ts` — the built-in default read rules are applied through it for the `member` and `viewer` roles, never re-implemented beside it (`APP-FORMS-219`, `220`)
- **Formula references (reused)**: `extractFieldReferences` in `src/domain/models/app/tables/table-formula-validation.ts` — the columns a formula names, followed by `APP-FORMS-218`
- **Renderer**: `src/presentation/render/forms/form-field-resolver.ts` — `TABLE_FIELD_INPUT_TYPE_MAP` maps a `relationship` column to a select whose choices are the rows `resolveFormOptionSources` read (`APP-FORMS-198`)
- **Schema**: `src/domain/models/app/forms/form-field-props.ts` — `commonFieldProps`, where `placeholder` / `required` / `defaultValue` are declared for every field kind (no addition needed for `APP-FORMS-175`..`177`)
- **Renderer**: `src/presentation/render/forms/form-field-elements.tsx` — `SelectInput`, which emits the empty leading option labelled by the resolved `placeholder` (`APP-FORMS-175`..`177`)
- **Renderer**: `src/presentation/render/forms/form-field-resolver.ts` — resolves `placeholder` and `required` onto `ResolvedFormField` for both the standalone and table-bound paths
- **Renderer**: `src/presentation/render/forms/form-field-resolver.ts` — a column absent from `TABLE_FIELD_INPUT_TYPE_MAP` takes `nativeInputTypeOf`, so `currency` and `percentage` are number inputs, a `rating` column resolves to its radio scale, the column's typed configuration is carried onto the field through the page form's own `resolveTypedColumnConfig`, and a `kind: section` entry resolves to a heading item (`APP-FORMS-221` to `224`)
- **Attributes (reused)**: `src/presentation/design/field-control-attributes.ts` — `nativeInputTypeOf`, `numericInputAttributes` and `numericAdornmentOf`, the one source the page form already draws a typed column from (APP-PAGES-FORM-072 to 074); the hosted form reads the same functions rather than a map of its own (APP-FORMS-221, 222)
- **Rating**: `src/presentation/render/forms/form-field-elements-typed.tsx` and `form-runtime-rating.ts` — the `RatingScale` contract of `src/presentation/islands/parts/rating-scale.tsx` (one radio per rank named "`n` of `max`", re-choosing clears to NULL) drawn with native radios, because a hosted form document mounts no island; glyphs and tones come from `cell-affordances-default-classes.ts` (`APP-FORMS-223`)
- **Renderer**: `src/presentation/render/forms/form-field-elements.tsx` and `form-field-elements-media.tsx` — every label draws `RequiredMark` and every control carries `aria-required` (the group, for radios); the inline runtime toggles both when a `requiredWhen` rule turns (`APP-FORMS-225`)
- **Sanitiser (reused)**: `sanitizeRichTextHTML` in `src/domain/kernel/sanitize/html-sanitization.ts` — the single canonical sanitiser; formatted help text passes through it rather than through a second one
- **Empty answers (APP-FORMS-226)**: `src/application/use-cases/forms/coerce-empty-select.ts` — the pre-INSERT coercion of every non-text column
- **Status and user controls (APP-FORMS-227, 228)**: `TABLE_FIELD_INPUT_TYPE_MAP` and `readColumnOptions` in `src/presentation/render/forms/form-field-resolver.ts`; `UserInput` in `src/presentation/render/forms/form-field-elements-media.tsx`, whose options are resolved on the server for a signed-in caller beside the relationship choices of `resolveFormOptionSources`
- **Related**: [conditional-logic.md](./conditional-logic.md) — `visibleWhen`/`requiredWhen` semantics
- **Related**: [file-uploads.md](./file-uploads.md) — `single-attachment` and `multiple-attachments` standalone kinds
- **Related**: [../pages/form-controls.md](../pages/form-controls.md) — input-type catalog reused here
- **Related**: [../tables/field-types/index.md](../tables/field-types/index.md) — table column types that drive `kind: table-field` inference
