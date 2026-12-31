# Calculated Form Fields

> A read-only `calculation` field that shows a value computed from other answers, such as a total, recomputed as they change.

Use when the person asks: "show the total price as they fill in the quantity", "compute the discount on the order form", "show the percentage".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: order
    title: Order
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: quantity, inputType: number, label: Quantity }
      - { kind: standalone, name: unit_price, inputType: number, label: Unit price }
      - kind: calculation
        name: total
        label: Total
        formula: '{{round (multiply quantity unit_price) 2}}' # one expression, as in automations
        format: currency
      - {
          kind: standalone,
          name: delivery,
          inputType: radio,
          options: [{ value: express }, { value: standard }],
        }
      - kind: calculation
        name: delivery_fee
        label: Delivery fee
        formula: '{{0}}' # when no case holds
        cases: # up to 50; the first that holds gives the value
          - { when: { field: delivery, operator: eq, value: express }, formula: '{{12}}' }
          - when:
              {
                and:
                  [
                    { field: delivery, operator: eq, value: standard },
                    { field: total, operator: lt, value: 50 },
                  ],
              }
            formula: '{{4.9}}'
```

<!-- sovrium:options CalculationFieldSchema -->

## Constraints

- Helpers: `add`, `subtract`, `multiply`, `divide`, `modulo`, `round`, `ceil`, `floor`, `abs`, `min`, `max`, `clamp`, `percentage`.
- The value stays empty until every field it reads holds a number. Dividing by zero gives `0`.
- The server recomputes it and stores it in the submission, not in the table.
- Refused, naming the form and the field: a formula naming a field the form lacks, a helper outside the list, a calculation that depends on itself.
- A submitted value that disagrees with the server's answers `400`, naming the calculation; one another case would give answers `400`, naming the field by its label.
- Cases do not add up: a quiz score is one calculation per question, summed by another.
- Refused when read: a case reading a field the form lacks or the calculation itself, a helper outside the number family, a cycle between calculations.

## Prove it live

Type 3 and 12.5 on `/forms/order`: Total shows 37.50 before sending.
