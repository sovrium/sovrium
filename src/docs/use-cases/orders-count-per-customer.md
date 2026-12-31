# Orders count per customer

> Show on each customer how many orders they placed and how much they spent in total.

Use when the person asks: "how many orders each customer has", "how much each client has spent", "total sales per customer".

## What it means

Orders point at their customer (`customer`, many-to-one). The customer gets the reverse link (`orders`, one-to-many), then a `count` and a `rollup` read through it, kept current as orders change.

## Config

```yaml
tables:
  - name: customers
    fields:
      - { id: 1, name: name, type: single-line-text }
      - {
          id: 2,
          name: orders,
          type: relationship,
          relatedTable: orders,
          relationType: one-to-many,
          reciprocalField: customer,
        }
      - { id: 3, name: order_count, type: count, relationshipField: orders }
      - {
          id: 4,
          name: total_spent,
          type: rollup,
          relationshipField: orders,
          relatedField: amount,
          aggregation: sum,
        }
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - {
          id: 3,
          name: customer,
          type: relationship,
          relatedTable: customers,
          relationType: many-to-one,
        }
```

## Engine features

- **Relationships & Foreign Keys**: `one-to-many` with `reciprocalField`.
- **Count & Autonumber Fields**: `count`.
- **Relational Fields**: `rollup` and its `aggregation`.

## Prove it live

`sovrium validate` passes. In the operator console (`/_admin`, once the app has `auth`), a customer with orders of 120 € and 80 € reads Order count 2 and Total spent 200 €.

## When they say it's wrong

- "Count only paid orders": `filters: { field: status, operator: equals, value: Paid }` on both fields.
- "The total shows in dollars": the rollup takes the currency of `amount`; set `currency` there.
- "Average order instead": `aggregation: avg`.
