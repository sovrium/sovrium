# Relationships & Foreign Keys

> Linking tables: the `relationship` field and its cardinalities, referential actions, reciprocal links, and the composite `foreignKeys` declaration for keys spanning several columns.

Use when the person asks: "link each order to its customer", "show the customer's email on the order", "total what each customer has spent", "don't let me delete a customer who still has orders".

## Operation

`add_field` with `kind: link` writes a `many-to-one` relationship:

```bash
sovrium op add_field --json '{"entity": "Orders", "name": "Customer", "kind": "link", "linksTo": "Customers"}'
```

Other cardinalities, `onDelete`, `reciprocalField`, a `lookup`, a `rollup` and `foreignKeys` have no operation yet: edit the config.

## Config

```yaml
tables:
  - name: customers
    fields:
      - { id: 1, name: full_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, unique: true }
      - {
          id: 3,
          name: orders,
          type: relationship,
          relatedTable: orders,
          relationType: one-to-many,
          reciprocalField: customer,
        }
      - {
          id: 4,
          name: lifetime_value,
          type: rollup,
          relationshipField: orders,
          relatedField: amount,
          aggregation: SUM,
        }
  - name: orders
    fields:
      - { id: 1, name: amount, type: currency, currency: EUR, required: true }
      - {
          id: 2,
          name: customer,
          type: relationship,
          relatedTable: customers,
          displayField: full_name,
          onDelete: restrict,
        }
      - {
          id: 3,
          name: customer_email,
          type: lookup,
          relationshipField: customer,
          relatedField: email,
        }
```

## Constraints on cardinalities

- `relationType` defaults to `many-to-one`: many records here link to one record of the related table.
- `one-to-one`: each record links to exactly one record, and the reverse holds.
- `one-to-many`: one record here links to many in the related table. It stores nothing itself: the link lives on the related table's `many-to-one` field, named by `reciprocalField`. A read lists the ids and titles of the live records pointing at it.
- `many-to-many`: both sides link to many on the other; `allowMultiple` then defaults to `true`.
- `lookup`, `rollup` and `count` fields read through a link without copying values. One whose `relationshipField` is not a `relationship` field of its own table fails at load, with the wrong path: a rollup over the orders of a customer needs the `one-to-many` field on `customers`.

## Constraints on referential actions

- `onDelete` and `onUpdate` say what happens to dependent rows when the related row is deleted or its key changes.
- `cascade` propagates the delete or update; `set-null` sets the foreign key to NULL; `restrict` refuses the operation while dependents exist; `no-action` defers the check and takes no automatic action.
- Deleting a record for good ends its many-to-many links; the records at the other end stay. A link whose field says `onDelete: restrict` refuses the delete of a record it points to.
- Use `restrict` when losing the link would orphan money or history, and `set-null` for a link that is optional.

## Constraints on composite foreign keys

- Every `relationship` field gets its single-column foreign key automatically. A table's `foreignKeys` declares a reference spanning several columns, pointing at a composite key of another table: `foreignKeys: [{ name: fk_permissions_tenant_user, fields: [tenant_id, user_id], referencedTable: tenant_users, referencedFields: [tenant_id, user_id], onDelete: cascade, onUpdate: cascade }]`.
- `fields`, `referencedTable` (by its `name`) and one `referencedFields` entry per field must all exist; `id` and the other system columns count. A name that does not resolve fails validation, naming the entry.

## Prove it live

`GET /api/tables/orders/records/<id>` shows `customer_email` filled from the linked customer, and `GET /api/tables/customers/records/<id>` shows `lifetime_value` as the total of that customer's orders.

<!-- sovrium:options RelationshipFieldSchema -->

<!-- sovrium:options ForeignKeySchema -->
