# Form Fields

> The six field kinds a form's `fields` array holds, how a question bound to a column differs from one typed inline, help text and defaults.

Use when the person asks: "add a question about how they heard of us", "only offer two of the plans", "the consent box must be ticked", "pre-fill the date with today".

## Operation

`add_page` with `pattern: form` asks every field a person types or picks, never a date Sovrium keeps (`created_at`, `updated_at`, `deleted_at`); choosing and wording questions has no operation yet: edit the config.

## Config

```yaml
tables:
  - name: members
    fields:
      - { id: 1, name: email, type: email }
      - { id: 2, name: plan, type: single-select, options: [flex-desk, day-pass, office] }
      - { id: 3, name: consent, type: checkbox }
forms:
  - id: 1
    name: signup
    title: Create your account
    submitTo: { table: members }
    fields:
      - { kind: table-field, column: email, required: true }
      - kind: table-field
        column: plan
        helpText: 'See [our plans](/pricing). Pick the **cheapest** that fits.'
        options: [{ value: flex-desk, label: 'Flex desk, any free seat' }, { value: day-pass }] # only these, in this order
      - { kind: table-field, column: consent, required: true } # must be ticked
      - kind: standalone
        name: source # stays on the ledger unless submitTo.mapping names a column
        inputType: select
        label: How did you hear about us?
        options: [{ value: search, label: Search engine }, { value: referral, label: Referral }]
```

<!-- sovrium:options TableBoundFieldSchema -->

<!-- sovrium:options StandaloneFieldSchema -->

## Constraints

- Kinds: `table-field` (type and validation from the column), `standalone` (typed by `inputType`), `calculation`, `section`, `signature`, `question-ref`.
- A select column offers every option unless `options` lists some; an option the column gains later is not offered until listed.
- Refused: `options` naming a value the column lacks, listing one twice, on a column without options, or a literal `defaultValue` or `prefill` outside the list; a `submitTo.mapping` entry writing a column a field narrows with `options`; a visible `relationship` field whose column has no `displayField` and no `optionsSource`.
- A required checkbox must be ticked, or the submission answers `400`. Unticked stores `false`.
- A standalone `address`, `location` or `color` question fills the column of its name without a mapping; `sovrium validate` warns about any other named like a column.
- Answers are checked by type when sent (a number, a well-formed email, a real day). A refused answer gets `400` and nothing is stored, as does a value the field does not offer. An optional dropdown left alone stores no value.
- `scale`, `matrix` and `ranking`: **Scales, Matrices and Rankings**.

## Constraints on help text and defaults

- `helpText` and a form, step, section or welcome `description` take `[label](/path)`, `**bold**`, `_italic_`, `` `code` ``, `++underlined++`, line breaks and `- ` or `1. ` lists. Links open in a new tab. Escape with `\-`, `\*`, `1\.`, `\+\+`. Headings, images and raw HTML are not rendered.
- `defaultValue` is a literal or `$query.<name>`, `$now`, `$user.<prop>`, filled when the form opens; **Form Prefill** does the same in one block. Refused: a `$user` default on a form open to everyone.
- A `date` field filled from `$now` or an instant takes that instant's day in the field's `timeZone`, else `SOVRIUM_TIMEZONE`.

## Prove it live

Submit `/forms/signup` with the consent box unticked: it answers `400`; ticked, a member row is created.
