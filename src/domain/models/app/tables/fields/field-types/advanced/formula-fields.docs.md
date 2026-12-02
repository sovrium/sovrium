# Formula Fields

> A column computed from an expression over the record's other fields, and the display properties that decide how the result reads.

A `formula` field computes its value from other fields of the same record, and recomputes when one of them changes. Nobody types into it.

```yaml
- { id: 1, name: total_price, type: formula, formula: 'price * quantity', resultType: number }
```

A new or edited formula is computed for existing rows at the next start, without running automations or touching modification times. The record a write returns carries the computed value. Which functions work on SQLite and PostgreSQL, and the date functions, are in **Formula Functions and Engines**.

<!-- sovrium:options FormulaFieldSchema -->

:::details When a formula is refused

- A write naming the field, through the records API or a form, is refused. A formula is never writable.
- An expression naming a column the table lacks fails the decode.
- `SELECT`, or a double-quoted name that is not a field of the table, is refused by `sovrium validate` and at start. Write text between single quotes (`'Hello'`), and read another table through a `lookup`, `rollup` or `count` field. `ARRAY(SELECT DISTINCT unnest FROM unnest(…))`, a list's unique values, is still accepted.
- A call to anything that is not a formula function is refused, even when a field bears that name. Write the field without parentheses to read it.
- Outside single quotes, only ASCII letters, digits, underscores, spaces, tabs, line breaks and operators are allowed. Any other character, a non-breaking space included, is refused, naming its position.
- `resultType` and `format` accept any string, so a typo passes `validate` and shows up as a rendering surprise. Use `string`, `number`, `boolean` or `date`, and `currency`, `percentage`, `decimal` or `date`.

:::

## Money computed by a formula

A formula over currency fields does not inherit their currency. Declare `format: currency` and the `currency` code, or the amount renders in the `USD` default.

```yaml
- id: 12
  name: unit_price
  type: currency
  currency: EUR
  precision: 2
- id: 27
  name: stock_value
  type: formula
  formula: unit_price * stock_on_hand
  resultType: number
  format: currency
  currency: EUR
```

The display properties (`currency`, `precision`, `symbolPosition`, `negativeFormat`, `thousandsSeparator`) work as on a `currency` field, and are validated. Every grid then shows the result as an amount in the page language: `€46 800` in English, `46 800 €` in French.

## A human-facing reference

`autonumber` takes no prefix or padding. Compose the reference in a formula, so it can be restyled without touching the numbers already allocated:

```yaml
- { id: 3, name: invoice_number, type: autonumber }
- id: 4
  name: invoice_reference
  type: formula
  formula: "'INV-' || LPAD(CAST(invoice_number AS TEXT), 5, '0')"
  resultType: string
```

## Who may read a formula

A formula is read only by someone who may read every field it names, directly or through another formula, and every value a `lookup`, `rollup` or `count` it reads is built from.

For anyone else it is left out like a hidden field: absent from records, exports, search and live updates. So a total computed from a salary only admins read is read by admins only.

:::details What `validate` and automations do with hidden inputs

- `sovrium validate` names each formula whose own `permissions.fields` entry admits a reader its inputs exclude, and each formula a field of its table hides from a role that reads the table.
- A filter, sort or group on a hidden formula answers as one on a hidden field.
- Every name in the formula that could be a field counts as read.
- A record trigger's record carries no formula reading an admin-only field. A webhook payload carries none reading a field no role may read.

:::
