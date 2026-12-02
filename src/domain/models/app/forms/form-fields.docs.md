# Form Fields

> The six field kinds a form's `fields` array holds: bound to a table column, typed inline, computed, a divider, a signature, or a question placed from another form.

`fields` lists a form's questions, drawn top to bottom. `kind` picks one of six kinds.

```yaml
forms:
  - id: 1
    name: signup
    title: Create your account
    submitTo: { table: users }
    fields:
      - { kind: table-field, column: email, required: true }
      - { kind: standalone, name: newsletter, inputType: checkbox, label: Subscribe to updates }
```

| Kind           | What it is                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------- |
| `table-field`  | Bound to a column on the submit target; type, validation and persistence flow from the table |
| `standalone`   | Typed inline through `inputType`; written to a column only through `submitTo.mapping`        |
| `calculation`  | A read-only value computed from other fields, recomputed as they change                      |
| `section`      | A visual divider with an optional heading; renders no input                                  |
| `signature`    | Captures a drawn or typed signature                                                          |
| `question-ref` | A standalone question declared in another form, placed here as if it were written here       |

## Table-bound fields

A `table-field` names a `column` of the submit table. Its type and validation come from the column; the form adds the label, help and placeholder.

<!-- sovrium:options TableBoundFieldSchema -->

```yaml
fields:
  - kind: table-field
    column: subject
    label: What can we help with?
    placeholder: Briefly describe the issue
  - kind: table-field
    column: plan
    options: # offer only these, in this order
      - { value: flex-desk, label: Flex desk, any free seat }
      - value: day-pass
```

A select column offers every option unless `options` lists the ones this form offers. An option the column gains later is not offered until the form lists it.

:::details When a table field is refused

- A visible `relationship` field whose column has no `displayField` and which names no `optionsSource`. Give the column a `displayField`.
- `options` naming a value the column does not hold, listing one twice, set on a column without options, or a literal `defaultValue` or `prefill` outside the list.
- A `submitTo.mapping` entry writing a column a field narrows with `options`, or carrying that field elsewhere. Drop the mapping.
- A submitted value the field does not offer is refused (`400`) as a value the column does not hold.

:::

A **required checkbox must be ticked**, as for a consent: unticked or missing, the submission is refused with `400`. A box left unticked stores `false`.

## Standalone fields

A `standalone` field writes a column only when `submitTo.mapping` names it. Otherwise its answer stays on the ledger for the form's automation. An `address`, `location` or `color` question fills the column of its name without one; `sovrium validate` warns about any other named like a column.

<!-- sovrium:options StandaloneFieldSchema -->

```yaml
fields:
  - kind: standalone
    name: source
    inputType: select
    label: How did you hear about us?
    options:
      - { value: search, label: Search engine }
      - { value: referral, label: Referral }
```

`scale`, `matrix` and `ranking` have their own page: [Scales, Matrices and Rankings](/en/docs/form-question-types). An answer is checked against its type when sent: a number must be a number, an email well formed, a date a real day. A refused answer gets `400` and nothing is stored. An optional dropdown left alone stores no value, never its first option.

## Choices read from a table

`optionsSource` reads a choice list from a table, so a row added there is offered on the next load. It replaces `options` on a standalone `select`, `multi-select` or `radio`, and the related rows on a `relationship` field.

```yaml
fields:
  - kind: standalone
    name: track
    inputType: select
    label: Preferred track
    optionsSource:
      table: programmes
      displayField: name
      valueField: code # default: id
      filter: [{ field: active, operator: eq, value: true }]
      sort: [{ field: name, direction: asc }]
```

The form reads the rows itself, so a public form needs no read permission on the table. Do not grant one: it would open every column through the records API. Anyone who opens the form sees the `displayField` and `valueField` of the rows its `filter` keeps.

:::details When a choice source is refused or offers nothing

- A column the table restricts in `permissions.fields`, or a sensitive one: `email`, `phone-number`, `long-text`, `rich-text`, an attachment, `user`, or a `created-by`, `updated-by` or `deleted-by` stamp. A lookup, rollup or formula reading such a column is refused too.
- On a table without `permissions.fields`, a column the built-in rules hide from a `member` or `viewer`, unless `access.require` admits neither role.
- A `filter` naming `$currentUser` on a form without `access.require`. Require a sign-in, or filter on something else.
- An unknown table or column, or `optionsSource` on an input with no choices.
- `limit` defaults to 100, at most 1000.
- The table's row-level read rule still applies per visitor. A rule naming `$currentUser` shows a signed-out visitor no row. To offer rows to everyone, use a rule that does not name the visitor.
- A submitted value outside the rows offered is answered as a row that does not exist, and nothing is stored.

:::

## Calculation fields

<!-- sovrium:options CalculationFieldSchema -->

A `calculation` shows a read-only value computed from other fields as they change. The formula is one `{{...}}` expression, as in automations.

```yaml
fields:
  - { kind: standalone, name: quantity, inputType: number, label: Quantity }
  - { kind: standalone, name: unit_price, inputType: number, label: Unit price }
  - kind: calculation
    name: total
    label: Total
    formula: '{{round (multiply quantity unit_price) 2}}'
    format: currency
```

The helpers are `add`, `subtract`, `multiply`, `divide`, `modulo`, `round`, `ceil`, `floor`, `abs`, `min`, `max`, `clamp` and `percentage`. The value stays empty until every field it reads holds a number. The server recomputes it and stores it in the submission, not in the table.

:::details When a calculation is refused

- A formula naming a field the form lacks, a helper outside this list, or a calculation that depends on itself. The error names the form and the field.
- A submitted value that disagrees with the server's is refused with `400`, naming the calculation. Dividing by zero gives `0`.

:::

## Section, signature and question-reference fields

<!-- sovrium:options SectionFieldSchema -->

<!-- sovrium:options SignatureFieldSchema -->

<!-- sovrium:options QuestionRefFieldStruct -->

A `section` draws a heading and a description and submits nothing. On a one-question or multi-step form it shows with the field after it.

A `signature` shows its `statement` (else its label) above a signing well. Sending the form is the consent. `bind: { column }` stores it in a `signature` column of the submit table; `bind: { flow, signer }` signs as a signer of a [signing flow](/en/docs/signing-flows) and creates no row.

`{ kind: question-ref, form, field }` places a standalone question from another form here. Set only `required` and `visibleWhen` locally; the rest comes from the home question.

:::details When a signature or a question reference is refused

- A column a signing flow signs cannot be bound directly. Bind the flow instead.
- A form bound to a flow, submitted outside its signing session, answers not found and stores nothing.
- A reference to a table field, a calculation, a signature, a section, another reference, a question naming another field of its form, or a name the form already uses.
- A referenced `optionsSource` is read with the placing form's authority: on a public form, everyone sees its display column.

:::

## Help text and descriptions

`helpText` and the `description` of a form, step, section or welcome take a little markdown: `[label](/path)`, `**bold**`, `_italic_`, `` `code` ``, `++underlined++`, line breaks and lists starting `- ` or `1. `. Links open in a new tab. Escape a marker with `\-`, `\*`, `1\.` or `\+\+` to keep it as text.

```yaml
fields:
  - kind: table-field
    column: source
    label: Campaign ID
    helpText: 'Which ID? See [Channels](/channels). Use the **numeric** one.'
```

Headings, images and raw HTML are not rendered.

## Defaults

`defaultValue` is a literal, or a reference filled when the form opens: `$query.<name>`, `$now` or `$user.<prop>`. The form's `prefill` map does the same in one block; see **Form Prefill**. A `$user` default on a form open to everyone is refused: require a sign-in, or move it into `prefill`, which skips it.

## Adding a child record from its parent's page

On a parent's page, `inlinePrefill` on a `formRef` form ties the new record to the parent. It works on the page, in a tab panel or in a dialog.

<!-- sovrium:options InlinePrefillSchema -->

```yaml
pages:
  - id: 1
    name: project-detail
    path: /portal/projects/:id
    components:
      - type: form
        formRef: new-ticket
        inlinePrefill:
          prefill:
            project_id: $parent.id
            reporter_id: $user.id
          lockPrefill: true # hidden and not editable, still checked
```

On submit, a parent that was deleted, is in the trash or that the submitter may not read is answered `422`, as one that never existed.
