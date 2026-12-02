# Relationships & Foreign Keys

> Linking tables: the `relationship` field and its cardinalities, referential actions, reciprocal links, and the composite `foreignKeys` declaration for keys spanning several columns.

A `relationship` field links a record to records of another table through a foreign key. `lookup`, `rollup` and `count` fields then read through it without copying values.

## Defining a relationship

```yaml
- id: 1
  name: customer
  type: relationship
  relatedTable: Customers
  relationType: many-to-one
  displayField: full_name
  onDelete: set-null
  onUpdate: cascade
  reciprocalField: orders
```

<!-- sovrium:options RelationshipFieldSchema -->

## Cardinalities

`relationType` sets the shape of the link and defaults to `many-to-one`.

| Cardinality    | Meaning                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| `one-to-one`   | Each record links to exactly one record, and the reverse holds                |
| `many-to-one`  | Many records here link to one record in the related table (the default)       |
| `one-to-many`  | One record here links to many in the related table, using `foreignKey`        |
| `many-to-many` | Both sides link to many on the other; `allowMultiple` then defaults to `true` |

A `one-to-many` field stores nothing itself: the link lives on the related table's `many-to-one` field, named by `reciprocalField`. A read lists the ids and titles of the live records pointing at it.

## Referential actions

`onDelete` and `onUpdate` say what happens to dependent rows when the related row is deleted or its key changes.

| Action      | Effect                                       |
| ----------- | -------------------------------------------- |
| `cascade`   | Propagate the delete or update to dependents |
| `set-null`  | Set the foreign key to NULL on dependents    |
| `restrict`  | Refuse the operation while dependents exist  |
| `no-action` | Defer the check and take no automatic action |

Use `restrict` when losing the link would orphan money or history, and `set-null` for a link that is optional.

## Creating and capping links from the picker

A `relationship` column is a record picker in a grid cell, a form and the grid's add-row. `allowCreate` lets a search that matches nothing create the record from what was typed and link it. `maxLinked` caps a multi-valued picker.

```yaml
- id: 2
  name: company
  type: relationship
  relatedTable: companies
  displayField: name
  allowCreate: true
- id: 3
  name: tags
  type: relationship
  relatedTable: tags
  relationType: many-to-many
  reciprocalField: posts
  displayField: name
  allowMultiple: true
  maxLinked: 5 # the API refuses a sixth link too
```

:::details When the picker cannot create or link

- `allowCreate` posts the typed text to the related table's `displayField`, under that table's rules. If the table requires another column, the create is refused naming it.
- A role that may not create in the related table sees no create option.
- Inline create works in the grid only. A form's picker links existing records and honours `maxLinked`.
- At `maxLinked` the search closes. A write past the cap is refused by the API, naming the field.
- On a form, ArrowDown and ArrowUp move through suggestions, Enter picks one without sending the form, and Escape closes the list.

:::

## Composite foreign keys

Every `relationship` field gets its single-column foreign key automatically. `foreignKeys` declares a reference spanning several columns, pointing at a composite key in another table.

```yaml
foreignKeys:
  - name: fk_permissions_tenant_user
    fields: [tenant_id, user_id]
    referencedTable: tenant_users
    referencedFields: [tenant_id, user_id]
    onDelete: cascade
    onUpdate: cascade
```

`fields`, `referencedTable` (by its `name`) and one `referencedFields` entry per field must all exist; `id` and the other system columns count. A name that does not resolve fails validation, naming the entry.

<!-- sovrium:options ForeignKeySchema -->

## A worked example

An `Orders` table linked to `Customers`, showing the customer's email through a lookup:

```yaml
tables:
  - id: 1
    name: Customers
    fields:
      - { id: 1, name: full_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, unique: true }
  - id: 2
    name: Orders
    fields:
      - { id: 1, name: amount, type: currency, currency: USD, required: true }
      - id: 2
        name: customer
        type: relationship
        relatedTable: Customers
        relationType: many-to-one
        displayField: full_name
        onDelete: restrict
        reciprocalField: orders
      - {
          id: 3,
          name: customer_email,
          type: lookup,
          relationshipField: customer,
          relatedField: email,
        }
```

On the `Customers` side, a rollup totals order amounts through the reciprocal `orders` link:

```yaml
- {
    id: 3,
    name: lifetime_value,
    type: rollup,
    relationshipField: orders,
    relatedField: amount,
    aggregation: SUM,
    format: currency,
  }
```

A `lookup`, `rollup` or `count` whose `relationshipField` is not a `relationship` field of its table fails at load, with the wrong path.
