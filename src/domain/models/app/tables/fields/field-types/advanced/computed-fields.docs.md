# Count & Autonumber Fields

> Two columns the engine fills in: a count of related records, and a sequence the database allocates.

Nobody types a value into these. A `count` follows a relationship, and an `autonumber` is allocated by the database on insert.

## `count`

A `count` counts the records linked through a `relationship` field of the same table.

```yaml
- {
    id: 2,
    name: completed_task_count,
    type: count,
    relationshipField: tasks,
    filters: { field: status, operator: equals, value: completed },
  }
```

`filters` narrows what is counted, with a view's filter grammar. Trashed records never count: trashing one lowers the count at once, and restoring it raises it again.

Through a `one-to-many` or `many-to-many` link it counts the linked records. Through a `many-to-one` or `one-to-one` link it reads `1` or `0`.

:::details When a count is refused or left out

- A `relationshipField` that names no `relationship` field of the same table stops the boot. Fix the name.
- `filters` may not compare with `$currentUser`, since every reader reads the same value. Filter a view on `$currentUser` instead.
- A count covers only the linked records its reader may list. If she may list none, the count is left out of the record.
- For such a reader, filters, sorts, groups, totals and formulas read the count as empty. An export leaves out the column.

:::

## `autonumber`

An `autonumber` numbers records `1`, `2`, `3` on every insert, the type behind invoice and order references. No create, form or automation has to name it.

```yaml
- { id: 3, name: invoice_number, type: autonumber }
```

It takes no prefix, offset or padding. For a reference such as `INV-01000`, add a `formula` field that formats the number.

:::details Gaps and reused numbers

- A rolled-back insert still consumes its number, so the sequence can have gaps.
- On SQLite the next number is the largest in the column plus one. Permanently deleting the newest record lets its number be issued again. PostgreSQL never reissues one.

:::

## Writing to them

Neither field is writable through the records API, the edit form or the MCP update tool.

:::details When a write names one

- A caller who may otherwise write the field gets `400` and `Cannot write to readonly field '<name>'`. Remove the field from the request.
- A single create, a single update and the edit form name every readonly field touched. Batch, bulk, upsert and the MCP update tool name only the first.

:::

## Configuration

<!-- sovrium:options CountFieldSchema -->

<!-- sovrium:options AutonumberFieldSchema -->
