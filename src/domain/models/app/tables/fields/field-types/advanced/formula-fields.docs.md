# Formula Fields

> A column computed from an expression over the record's other fields, and the display properties that decide how the result reads.

Use when the person asks: "compute the total from price and quantity", "show the stock value in euros", "build an invoice reference like INV-00042", "a column that calculates itself".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
- { id: 1, name: price, type: decimal, precision: 2 }
- { id: 2, name: quantity, type: integer }
- { id: 3, name: total_price, type: formula, formula: 'price * quantity', resultType: number }
- { id: 4, name: unit_price, type: currency, currency: EUR, precision: 2 }
- {
    id: 5,
    name: stock_value,
    type: formula,
    formula: unit_price * quantity,
    resultType: number,
    format: currency,
    currency: EUR,
  }
- { id: 6, name: invoice_number, type: autonumber }
- {
    id: 7,
    name: invoice_reference,
    type: formula,
    formula: "'INV-' || LPAD(CAST(invoice_number AS TEXT), 5, '0')",
    resultType: string,
  }
```

<!-- sovrium:options FormulaFieldSchema -->

## Constraints

- A formula recomputes when a field it reads changes. A new or edited formula is computed for existing rows at the next start, without running automations or touching modification times. The record a write returns carries the computed value.
- Refused: a write naming the field, through the records API or a form.
- Refused at decode: an expression naming a column the table lacks.
- Refused by `sovrium validate` and at start: `SELECT`, or a double-quoted name that is not a field. Write text in single quotes (`'Hello'`); read another table through a `lookup`, `rollup` or `count`. `ARRAY(SELECT DISTINCT unnest FROM unnest(…))` is still accepted.
- Refused: a call to anything that is not a formula function, even when a field bears that name. Write the field without parentheses.
- Refused, naming its position: outside single quotes, any character but ASCII letters, digits, underscores, spaces, tabs, line breaks and operators (a non-breaking space included).
- `resultType` and `format` accept any string, so a typo passes `validate` and surprises at render. Use `string`, `number`, `boolean` or `date`, and `currency`, `percentage`, `decimal` or `date`.
- A formula over currency fields does not inherit their currency: declare `format: currency` and `currency`, or it renders in `USD`. `precision`, `symbolPosition`, `negativeFormat` and `thousandsSeparator` work as on a `currency` field: `€46 800` in English, `46 800 €` in French.
- `autonumber` takes no prefix or padding: compose the reference in a formula, as above.
- Functions per engine and dates: **Formula Functions and Engines**.

## Constraints on who reads it

- A formula is read only by someone who may read every field it names (directly or through another formula) and every value a `lookup`, `rollup` or `count` it reads is built from. For anyone else it is left out like a hidden field: absent from records, exports, search and live updates.
- `sovrium validate` names each formula whose `permissions.fields` entry admits a reader its inputs exclude, and each formula a field of its table hides from a role that reads the table.
- A filter, sort or group on a hidden formula answers as one on a hidden field. Every name that could be a field counts as read.
- A record trigger's record carries no formula reading an admin-only field. A webhook payload carries none reading a field no role may read.

## Prove it live

A record with `price: 12.5` and `quantity: 4` answers `"total_price": 50`; writing `total_price` answers `400`.
