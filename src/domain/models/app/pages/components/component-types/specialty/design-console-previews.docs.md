# Field Specimens and Option Previews

> `field-specimen` draws the control a table field type gets in your record form, and `preview` draws one option of one component type at the value you name.

Use when the person asks: "show what a status field looks like in our forms", "a page of every field type", "show the table with pagers above and below", "compare striped and plain tables".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: kit-fields
    path: /kit/fields
    components:
      - type: field-specimen
        fieldType: single-select
        label: Status
        options: [Draft, Sent, Paid]
      - type: preview
        subject: { type: table, option: pagination.position, value: both } # all three required
        caption: 'Pagers above and below, for a grid taller than the viewport.'
      - type: preview
        subject: { type: table, option: striped, value: true }
        showValue: false # hide the printed option path
```

<!-- sovrium:options type:field-specimen -->

<!-- sovrium:options type:preview depth=2 -->

## Constraints on `field-specimen`

- `fieldType` is a field type name, `$param.<name>`, or `$record.<field>` from the row it expands from.
- The control is real but has no form around it, so nobody can submit it.
- A caption names the place the control comes from; `compact: true` hides it, for a page drawing every type.
- Without `options`, a select draws empty, as for an author who declares none.
- A field type with no exact control on that surface yet is marked **deferred**, even under `compact`. It draws no approximation.

## Constraints on `preview`

- `subject.type` is a type name, `$param.<name>` or `$record.<field>`. `subject.option` is a dotted path, with `[]` for an array level.
- `subject.value` is a string, a number or a boolean; a string is read as the option's own kind, so `'2'` from a row draws what `2` draws. Write a `caption` saying what this value does, unless it is obvious.
- Refused: an option path the type does not have, naming the paths it has.
- Refused: a value outside a closed set (`badge.variant` takes `status` and `contrast`), naming the accepted values.
- Refused: an object value. The empty string is accepted.
- A `$param` or `$record` part is not checked, since its value arrives with the request.
- One whole component beside its config: **Design-Console Components**.

## Prove it live

Open `/kit/fields`: a Status select offers Draft, Sent and Paid, and the first table preview shows a pager above and below.
