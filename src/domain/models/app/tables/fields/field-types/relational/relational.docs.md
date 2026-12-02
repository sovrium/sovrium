# Relational Fields

> The three relational field types (relationship, lookup and rollup) that link tables and derive data without duplicating it.

A `relationship` links a record to records of another table. A `lookup` reads a field through that link, and a `rollup` aggregates one across many linked records.

```yaml
- id: 1
  name: customer
  type: relationship
  relatedTable: customers
  relationType: many-to-one
```

| Type           | Purpose                                                               |
| -------------- | --------------------------------------------------------------------- |
| `relationship` | Creates a foreign-key link to another table. Foundation for the rest. |
| `lookup`       | Reads a single field value from a related record. Read-only.          |
| `rollup`       | Aggregates a field across many related records (sum, avg, …).         |

The `count` field also reads through a relationship (see **Count & Autonumber Fields**).

## `relationship`

`relatedTable` names a declared table. A link value is the related record's id as a string: `"1"`, or `["1", "2"]` for many-to-many.

`displayField` names the related field that stands for a linked record, so a grid shows `Zoom` rather than the key `30`. Filtering, sorting and editing still use the key.

A link is optional unless it says `required: true`, so two tables may link each other: write the first record with its link empty, then close the loop.

To cap how many records may link to one record, or limit which records a link offers, see **Link Capacity and Choices**.

<!-- sovrium:options RelationshipFieldSchema -->

:::details Link refusals and surprises

- A `relatedTable` the config does not declare is refused at load. So is a loop in which every link says `required: true`.
- A link to a row the writer may not read fails as a link to a missing row; one such id refuses a whole many-to-many list.
- An update's many-to-many value adds links: `["2"]` on `["1", "3"]` leaves three. An empty list or `null` removes every link you may read. To drop one link, clear the field, then send the links to keep.
- A link to many records is left out of the record for a reader the related table refuses, never shown as empty. Within a table she may read, it lists only the linked records she may read.
- The `displayField` label shows only to readers of that related field; others see the key.
- The viewer defaults leave link fields out. `narrowToReadable: true` on a link to many records shows a viewer the linked records she may read. `validate` refuses it on a link to one record.

:::

### Many-to-many and self links

A table can link to itself, such as people and their mentors. A self link runs one way: listing Ada among Katherine's mentors does not list Katherine among Ada's.

```yaml
- id: 4
  name: mentors
  type: relationship
  relatedTable: people
  relationType: many-to-many
```

Two many-to-many fields to the same table keep separate links. The related table's field back mirrors the one named by `reciprocalField`, or the only many-to-many each way.

:::details Link tables and upgrades

- Links live in a table named from the two tables, source first (`people_people`), with one column per end (`person_id`, and `related_person_id` for a self link). Renaming the table carries the links.
- With two or more fields to one table, each field gets its own link table named after it (`articles_sources_featured`). Renaming such a field under its id carries its links.
- A config is refused when a link table name is taken, or two would read alike once PostgreSQL cuts them to 63 characters.
- Upgrading from a version that stored two such fields in one link table: the first start copies every link to each field and prints a warning naming the table, fields and count. Review each field and remove the links that do not belong.

:::

## `lookup`

A lookup reads one field of the linked record at read time, so a change there shows at once. It is read-only.

```yaml
- id: 2
  name: customer_city
  type: lookup
  relationshipField: customer
  relatedField: city
```

Through a link to many records, it reads the values as one sorted text: `Alice, Bob, Charlie`. A trashed linked record contributes nothing.

<!-- sovrium:options LookupFieldSchema -->

:::details When a lookup is empty or refused

- A lookup shows a value only when the reader may read the related table, the linked record and the related field (and every value a formula there is built from). Otherwise it is left out, with every formula built on it. The link's key stays.
- Through a link to many records, the API narrows it to the values of linked records the reader may read; a server-drawn page leaves it out whole when any is hidden.
- Filters, sorts, groupings and aggregates treat a hidden lookup as empty.
- `filters` may not compare with `$currentUser`: every reader reads the same value. Filter a view on `$currentUser` instead.
- A link may point at its own table, as in an org chart. A lookup may read another lookup through it, such as a skip-level manager.
- A `one-to-many` link on the lookup's own table is read through the related table's key back to it. When that key is unclear (no relationship back and no `foreignKey`, or several), the config is refused, naming the lookup and the link: declare the `foreignKey`.
- Two tables may read each other's stored columns, but not each other's computed values: a lookup, rollup or count that reads a computed field (or uses `filters`) in a loop is refused, naming both fields.

:::

## `rollup`

A rollup aggregates one field across the linked records, such as the total of an order's lines.

```yaml
- id: 3
  name: order_total
  type: rollup
  relationshipField: line_items
  relatedField: amount
  aggregation: sum
```

`filters` takes one condition or an `and` / `or` group, as a view's filter does. Trashed records are skipped.

| Aggregation                   | Over no related rows |
| ----------------------------- | -------------------- |
| `avg`, `min`, `max`           | null                 |
| `arrayUnique`                 | an empty array       |
| `sum`, `count`, anything else | `0`                  |

A `sum`, `avg`, `min` or `max` over a `currency` field is shown in that field's currency. Declare a format key on the rollup to override one setting.

<!-- sovrium:options RollupFieldSchema -->

:::details Rollup limits and visibility

- `sum` and `avg` take `integer`, `decimal`, `number`, `currency`, `percentage`, `duration`, `rating`, `progress`, or a number formula. An `autonumber` is refused. A date `min` or `max` reads as the day.
- Within a table its reader may read, a rollup or count covers every linked record, even rows her row rule hides; `validate` prints a notice. If that total must stay private, declare no rollup over the link and keep a stored total current with an automation.
- Into a table or field the reader may not read, it is left out (an export keeps the column, empty) and filters treat it as empty.
- `filters` may not compare with `$currentUser`.
- A relative date in `filters` (`$today`, `$now-1h`) is the day of the read, never of the last change.
- A filter value that starts like a relative date and is not one (`$today+1m`) matches no record, and `sovrium validate` warns about it.
- It reads through every kind of link. Through a link to one record, a `count` reads `1` or `0`.

:::
