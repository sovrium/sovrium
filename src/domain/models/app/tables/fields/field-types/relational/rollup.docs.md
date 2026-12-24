# Rollup Fields

> The `rollup` field: total, average, minimum or maximum of a field across the linked records, such as the total of an order's lines.

Use when the person asks: "show each order's total from its lines", "the number of open tasks per project", "the date of each client's last invoice", "the average rating of each product".

## Operation

No operation ships for this yet: edit the config below. A figure across a whole table, not per record, is `add_summary`.

## Config

```yaml
tables:
  - name: line_items
    fields:
      - {
          id: 1,
          name: parent_order,
          type: relationship,
          relatedTable: orders,
          relationType: many-to-one,
        }
      - { id: 2, name: amount, type: currency, currency: EUR }
  - name: orders
    fields:
      - {
          id: 1,
          name: line_items,
          type: relationship,
          relatedTable: line_items,
          relationType: one-to-many,
        }
      - {
          id: 2,
          name: order_total,
          type: rollup,
          relationshipField: line_items,
          relatedField: amount,
          aggregation: sum,
        }
```

`filters` takes one condition or an `and` / `or` group, as a view's filter does.

<!-- sovrium:options RollupFieldSchema -->

## Constraints

- Over no related rows: `avg`, `min`, `max` give null; `arrayUnique` an empty array; `sum`, `count` and the rest `0`.
- Trashed records are skipped.
- `sum` and `avg` take `integer`, `decimal`, `number`, `currency`, `percentage`, `duration`, `rating`, `progress`, or a number formula. Refused: an `autonumber`.
- A date `min` or `max` reads as the day.
- A `sum`, `avg`, `min` or `max` over a `currency` field is shown in that field's currency. A format key on the rollup overrides one setting.
- Within a table its reader may read, a rollup or count covers every linked record, even rows her row rule hides; `validate` prints a notice. If that total must stay private, declare no rollup and keep a stored total current with an automation.
- Into a table or field the reader may not read, it is left out (an export keeps the column, empty) and filters treat it as empty.
- Refused: `filters` comparing with `$currentUser`.
- A relative date in `filters` (`$today`, `$now-1h`) is the day of the read, never of the last change.
- Refused at `sovrium validate`, `start` and `build`: a value that starts like a relative date and is not one (`$today+1m`), naming the tokens that exist.
- It reads through every kind of link. Through a link to one record, a `count` reads `1` or `0`.

## Prove it live

An order with lines of 120 € and 80 € answers `"order_total": 200`; trashing one line makes it `120`.
