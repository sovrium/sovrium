# Customers and their orders

> Keep a list of customers and link each order to the customer who placed it.

Use when the person asks: "keep track of my customers and their orders", "see every order a client placed", "link orders to clients".

## What it means

Two tables: `customers` (one record per client) and `orders` (one record per order). A `relationship` field on `orders` points at one customer, so a customer has many orders.

## Config

```yaml
tables:
  - name: customers
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email }
      - { id: 3, name: phone, type: phone-number }
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text, required: true }
      - { id: 2, name: ordered_on, type: date }
      - { id: 3, name: amount, type: currency, currency: EUR }
      - id: 4
        name: customer
        type: relationship
        relatedTable: customers
        relationType: many-to-one
        displayField: name # the grid shows the name, not the id
```

## Engine features

- **Tables Overview**: a table and its fields.
- **Text Fields**: `single-line-text`, `email`, `phone-number`.
- **Number Fields**: `currency` with its `currency` code.
- **Relational Fields**: the `relationship` and its `displayField`.

## Prove it live

`sovrium validate` passes. In the operator console (`/_admin`, once the app has `auth`), an order's Customer cell offers the existing customers and shows the chosen name.

## When they say it's wrong

- "An order can have several customers": `relationType: many-to-many`.
- "Show the orders on the customer too": add **Orders count per customer**, or a `count` field on `customers`.
- "Only admins may delete an order": add `permissions` to `orders` (**Table Permissions**).
