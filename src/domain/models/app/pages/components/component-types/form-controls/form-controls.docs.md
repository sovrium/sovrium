# Text & Choice Controls

> The fourteen text and choice inputs (input, input-otp, input-group, textarea, rich-text-editor, code-editor, select, combobox, native-select, checkbox, radio-group, switch, toggle and toggle-group), plus the field wrapper that labels any of them.

Form controls are the inputs a form is built from. Put them in a `form`, or anywhere on a page.

```yaml
pages:
  - name: Signup
    path: /signup
    components:
      - type: form
        endpoint: { url: /api/signups, method: POST, submitLabel: Sign up }
        children:
          - { type: input, inputType: email, props: { name: email } } # name goes in props
          - { type: select, options: [{ label: Free, value: free }], props: { name: plan } }
```

Most controls take `name` in `props`, where it is not checked: a typo submits under the wrong key. `input-group`, `rich-text-editor`, `code-editor` and `date-range-picker` take a checked top-level `name`. Prefer the `fields` of a form bound to a table, which are checked against it.

## `input`

A single-line text input. `inputType` is `text` (the default), `email`, `password`, `number`, `tel`, `url` or `search`. Placeholder, default value and required go in `props`. Reference: shadcn/ui Input.

`inputType: one-time-code` is refused with a message naming [`input-otp`](#input-otp).

<!-- sovrium:options type:input -->

## `input-otp`

The box a mailed verification code is typed into. A phone offers the code it just received. It takes only `props`, `classes`, `visibility` and `i18n`; `inputType` is refused. Reference: shadcn/ui Input OTP.

## `input-group`

One input with text, icons or an action fused to its edge. An addon is never part of the value: a `€` prefix is not submitted, so the record stores `4120.00`. Reference: shadcn/ui Input Group.

```yaml
components:
  - type: input-group
    label: Amount
    name: amount
    inputType: number
    prefix: '€'
    suffix: 'excl. VAT'
  - type: input-group
    label: Workspace
    name: subdomain
    prefix: 'https://'
    suffix: '.sovrium.com'
    action: { label: Check, href: /availability } # variant ghost, size xs by default
```

`addons` places icons, `kbd` hints or text at `inline-start`, `inline-end`, `block-start` or `block-end`. `control: textarea` holds a multi-line control.

<!-- sovrium:options type:input-group -->

## `textarea`

A multi-line text input that grows with what is written. Reference: shadcn/ui Textarea.

<!-- sovrium:options type:textarea -->

## `rich-text-editor` and `code-editor`

`rich-text-editor` writes formatted prose with only the marks you allow; `code-editor` edits source text highlighted by `language`. Reference: shadcn/ui Input Group.

```yaml
- type: form
  endpoint: { url: /api/notes, method: POST, submitLabel: Save }
  children:
    - type: rich-text-editor
      name: body # a hidden input the form submits
      toolbar: [bold, italic, link, table] # [] keeps only the slash menu
      imageBucket: attachments # default: the built-in system bucket
    - type: code-editor
      name: query
      language: sql # an unknown language edits as plain text
      minLines: 6
      maxLines: 20
```

Neither editor saves on its own: the enclosing form's submit writes the value. Without `toolbar`, you get bold, italic, heading, list, link and code-block. `value` is sanitised, so `$record.<field>` of stored rich text is safe.

:::details When an editor is refused or saves nothing

- A `toolbar` entry outside `bold`, `italic`, `strike`, `heading`, `list`, `ordered-list`, `code-block`, `blockquote`, `link`, `image`, `table`, `horizontal-rule` is refused.
- `maxLines` below `minLines` is refused at boot.
- An editor outside a form, or without `name`, is display only.
- The grammars are `javascript`, `typescript`, `jsx`, `tsx`, `json`, `html`, `css`, `sql`, `markdown`, `python` and `yaml`.

:::

<!-- sovrium:options type:rich-text-editor -->

<!-- sovrium:options type:code-editor -->

## `select`

A styled dropdown. An option is `{ label, value, disabled, icon, group }`; options sharing a `group` are listed under its label. Once a value is chosen it shows a clear control, unless its field is required. Use `combobox` for type-ahead and `native-select` for the browser's own control. Reference: shadcn/ui Select.

Choices can come from a table, a read endpoint or a choice field, and are read on the server with the visitor's own permissions:

```yaml
- type: select
  props: { id: category-filter, label: Category }
  emptyOption: { label: All categories } # first option, submits '' and is selected by default
  dataSource:
    table: categories
    displayField: name # required
    valueField: slug # default id
    sort: [{ field: name, direction: asc }]
    filter: [{ field: archived, operator: eq, value: false }] # $currentUser.* works here
    limit: 50 # default 100, at most 1000
- type: select
  props: { id: role-filter, label: Role }
  dataSource:
    system: { endpoint: /api/admin/roles, rowsKey: roles }
    labelKey: name
    valueKey: name
- type: select
  props: { id: status-facet, label: Status }
  optionsFrom: { table: tickets, field: status } # a status, single- or multi-select field
```

Over more than 1000 rows, use `record-picker`, which searches as you type. `valueLabels` renames the codes an endpoint returns. `optionsFrom.table: $param.table` follows the table the address names.

:::details When a select is refused, or offers nothing

- `options`, `dataSource` and `optionsFrom`: declare one. `table` and `system` in one binding are refused.
- An `optionsFrom` table or field that does not exist, or a field that is not a choice type, is refused at startup.
- `emptyOption` with `multiple: true`, or beside an option that already submits `''`, is refused.
- `searchable`, `searchPlaceholder` and `allowCustomValue` are refused with a message naming `combobox`; `native` with one naming `native-select`.
- A visitor who may not read the table gets an empty list. A field with a read rule hides its options from those it excludes.

:::

<!-- sovrium:options type:select depth=3 -->

## `combobox`

One choice, or several with `multiple: true`, found by typing. It takes `select`'s options and sources. Reference: shadcn/ui Combobox.

```yaml
- type: combobox
  props: { name: tags }
  multiple: true # submits one value per pick under props.name
  chips: true # each pick as a removable chip; needs multiple
  searchPlaceholder: Find a tag
  options: [{ label: Urgent, value: urgent }, { label: Billing, value: billing }]
```

`allowCustomValue` accepts a typed value no option matches, for a single choice.

`chips` without `multiple: true` is refused, as are `searchable` and `native`.

<!-- sovrium:options type:combobox -->

## `native-select`

The browser's own `<select>`. It takes `select`'s options and sources, ships no script, and gets the phone's own picker and autofill. Use it on dense screens like a filter bar; keep `select` where the control carries your design. Reference: shadcn/ui Native Select.

An option `icon` is refused, as are `searchable`, `searchPlaceholder` and `allowCustomValue` (use [`combobox`](#combobox)).

<!-- sovrium:options type:native-select -->

## `checkbox`, `radio-group` and `switch`

Use `switch` when the change takes effect immediately, and `checkbox` when it takes effect on submit. A `radio-group` is one choice among a few, all visible. `indeterminate` draws a checkbox's mixed state. Reference: shadcn/ui Checkbox. Reference: shadcn/ui Radio Group. Reference: shadcn/ui Switch.

<!-- sovrium:options type:checkbox -->

<!-- sovrium:options type:radio-group -->

<!-- sovrium:options type:switch -->

## `toggle` and `toggle-group`

A `toggle` is a button that stays pressed; a `toggle-group` groups several, `spacing` apart (`0` joins them). `toggleVariant: outline` adds a border. Reference: shadcn/ui Toggle. Reference: shadcn/ui Toggle Group.

<!-- sovrium:options type:toggle -->

<!-- sovrium:options type:toggle-group -->

## `field`

A `field` labels a control and carries its description and error. `orientation` is `vertical`, `horizontal` or `responsive`. `legend` makes it a fieldset. Reference: shadcn/ui Field.

```yaml
- type: field
  fieldLabel: 'Email' # names the first control inside, no id needed
  fieldDescription: "We'll never share it."
  fieldError: Enter a work address # drawn in the destructive colour; errors takes a list
  required: true
  children:
    - { type: input, inputType: email, props: { name: email } }
```

<!-- sovrium:options type:field -->
