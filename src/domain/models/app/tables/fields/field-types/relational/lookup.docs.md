# Lookup Fields

> The `lookup` field: show a field of a linked record, such as the client's city on each order, without copying it.

Use when the person asks: "show the client's city on each order", "display the manager's email on each task", "list the names of the team members on the project", "show the skip-level manager".

## Operation

No operation ships for this yet: edit the config below. The link it reads through comes first (`add_field` with `kind: link`, see **Relational Fields**).

## Config

```yaml
tables:
  - name: customers
    fields: [{ id: 1, name: city, type: single-line-text }]
  - name: orders
    fields:
      - {
          id: 1,
          name: customer,
          type: relationship,
          relatedTable: customers,
          relationType: many-to-one,
        }
      - {
          id: 2,
          name: customer_city,
          type: lookup,
          relationshipField: customer,
          relatedField: city,
        }
```

<!-- sovrium:options LookupFieldSchema -->

## Constraints

- A lookup reads the linked record at read time, so a change there shows at once. It is read-only.
- Through a link to many records it reads the values as one sorted text: `Alice, Bob, Charlie`. A trashed linked record contributes nothing.
- Through a link to one record, a grid draws a looked-up date and time as the field it reads: same format, same time zone. A `format` on the column wins.
- It shows a value only when the reader may read the related table, the linked record and the related field (and every value a formula there is built from). Otherwise it is left out, with every formula built on it; the link's key stays.
- Through a link to many, the API narrows it to the linked records the reader may read; a server-drawn page leaves it out whole when any is hidden.
- Filters, sorts, groupings and aggregates treat a hidden lookup as empty.
- Refused: `filters` comparing with `$currentUser` (every reader reads the same value). Filter a view on `$currentUser` instead.
- A link may point at its own table, as in an org chart; a lookup may read another lookup through it, such as a skip-level manager.
- A `one-to-many` link on the lookup's own table is read through the related table's key back to it. Refused when that key is unclear (no relationship back and no `foreignKey`, or several), naming the lookup and the link: declare the `foreignKey`.
- On SQLite, when the table also holds a column named like a lookup, rollup, count or a formula over one, the field shows what it works out under that name. A formula over the record's own fields that takes that name needs `allowDestructive: true` while the column holds values. To be rid of the column, set it too, and the column goes with the next edit that rebuilds the table, such as a `max` added to a field.
- Two tables may read each other's stored columns, not each other's computed values. Refused: a lookup, rollup or count reading a computed field (or using `filters`) in a loop, naming both fields.

## Prove it live

`GET /api/tables/orders/records/1` answers `"customer_city": "Lyon"`; changing the customer's city to `Nantes` changes it on the next read.
