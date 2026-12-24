# Number and Type Helpers

> The template helpers that compute and format numbers and amounts, and convert a value to a number, text or yes/no.

Use when the person asks: "show the total with two decimals", "format the amount in euros", "compute price times quantity in the email", "show the percentage paid".

## Operation

No operation ships for this yet: write the helper in the step's text.

## Config

```yaml
automations:
  - name: quote-email
    trigger: { type: webhook, method: POST }
    actions:
      - name: send
        type: email
        operator: send
        props:
          to: '{{trigger.data.body.email}}'
          subject: Your quote
          body: 'Total: {{formatCurrency (multiply trigger.data.body.price trigger.data.body.qty) "EUR" "fr-FR"}}'
```

## Constraints on arithmetic

- A value that is not a number makes arithmetic print `NaN` rather than a plausible wrong figure; the formatting helpers print nothing instead.
- `add a b`, `subtract a b`, `multiply a b`, `divide a b`: a division by zero gives `0`. `modulo a b`: the remainder (`0` for a divisor of zero).
- `round v [digits]` (`{{round 3.14159 2}}` → `3.14`); `ceil v`, `floor v`, `abs v`; `toFixed v digits` (`{{toFixed 5 2}}` → `5.00`).
- `min a b …`, `max a b …` (`{{max 0 balance}}`); `clamp v low high`.
- `percentage part whole [digits]`: nothing when `whole` is 0 (`{{percentage 25 200 1}}` → `12.5`).
- `isEven v`, `isOdd v`: for a whole number.

## Constraints on formatting

- `formatNumber v [digits] [locale]`: digit grouping and decimals (`{{formatNumber 1234.5 2 "fr-FR"}}` → `1 234,50`).
- `formatCurrency v [code] [locale]`: `USD` by default (`{{formatCurrency 1234.5 "EUR"}}` → `€1,234.50`).
- Both use the locale they name; else the language of the document or email being rendered; else `en-US`.

## Constraints on types

- `number v` (alias `toNumber`): `NaN` when it is not one. `boolean v` (alias `toBoolean`): whether it is truthy. `string v` (alias `toString`): an object as JSON, a missing value as nothing.
- `typeof v`: `string`, `number`, `boolean`, `object`, `array`, `null` or `undefined`.

## Prove it live

`sovrium automations test quote-email --input run.json` with a price of `12.5` and a quantity of `4` sends `Total: 50,00 €`.
