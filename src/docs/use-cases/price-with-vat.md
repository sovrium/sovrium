# Price with VAT

> Work out an amount from other fields of the same record, such as a price including VAT.

Use when the person asks: "work out the price with VAT automatically", "calculate the total from quantity and unit price", "add tax to the amount".

## What it means

A computed column is a `formula` field: an expression over fields of the same record, recomputed when one of them changes. Nobody types into it.

## Config

```yaml
tables:
  - name: quotes
    fields:
      - { id: 1, name: label, type: single-line-text, required: true }
      - { id: 2, name: quantity, type: integer }
      - { id: 3, name: unit_price, type: currency, currency: EUR, precision: 2 }
      - { id: 4, name: vat_rate, type: percentage, default: 20 }
      - id: 5
        name: total_with_vat
        type: formula
        formula: 'ROUND(quantity * unit_price * (1 + vat_rate / 100), 2)'
        resultType: number
        format: currency # without it the result reads in USD
        currency: EUR
```

## Engine features

- **Number Fields**: `integer`, `currency`, `percentage`.
- **Formula Fields**: the expression, `resultType` and `format`.
- **Formula Functions and Engines**: `ROUND` and the other functions.

## Prove it live

`sovrium validate` passes. In the operator console (`/_admin`, once the app has `auth`), a quote of 3 at 10.00 € with 20 % reads 36.00 € in Total with VAT.

## When they say it's wrong

- "The total is in dollars": keep `format: currency` and `currency: EUR` on the formula.
- "The rate is a fixed 20 %": drop `vat_rate` and write `* 1.2` in the formula.
- "I can't edit the total": a formula is never writable; edit the fields it reads.
