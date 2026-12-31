# Count & Autonumber Fields

> Two columns the engine fills in: a count of related records, and a sequence the database allocates.

Use when the person asks: "how many tasks each project has", "count the completed tasks", "number the invoices 1, 2, 3", "an order number that increases by itself".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: projects
    fields:
      - { id: 1, name: tasks, type: relationship, relatedTable: tasks, relationType: one-to-many }
      - {
          id: 2,
          name: completed_task_count,
          type: count,
          relationshipField: tasks,
          filters: { field: status, operator: equals, value: completed },
        }
      - { id: 3, name: project_number, type: autonumber } # 1, 2, 3 on every insert
  - name: tasks
    fields:
      - {
          id: 1,
          name: project,
          type: relationship,
          relatedTable: projects,
          relationType: many-to-one,
        }
      - { id: 2, name: status, type: single-select, options: [open, completed] }
```

<!-- sovrium:options CountFieldSchema -->

<!-- sovrium:options AutonumberFieldSchema -->

## Constraints

- `filters` narrows what a `count` counts, with a view's filter grammar. Trashed records never count: trashing one lowers the count at once, restoring it raises it.
- Through a `one-to-many` or `many-to-many` link it counts the linked records; through a `many-to-one` or `one-to-one` link it reads `1` or `0`.
- A `relationshipField` naming no `relationship` field of the same table stops the boot. Fix the name.
- Refused: `filters` comparing with `$currentUser` (every reader reads the same value). Filter a view on `$currentUser` instead.
- A count covers only the linked records its reader may list; if she may list none, it is left out. For her, filters, sorts, groups, totals and formulas read it as empty, and an export leaves out the column.
- An `autonumber` takes no prefix, offset or padding. For `INV-01000`, add a `formula` that formats it (**Formula Fields**).
- A rolled-back insert still consumes its number: the sequence can have gaps.
- On SQLite the next number is the largest in the column plus one: permanently deleting the newest record lets its number be issued again. PostgreSQL never reissues one.
- Refused with `400` `Cannot write to readonly field '<name>'`: a write naming either field, through the records API, the edit form or the MCP update tool. A single create, update and the edit form name every such field; batch, bulk, upsert and the MCP update tool name only the first.

## Prove it live

Creating three projects answers `project_number` `1`, `2`, `3`; marking a task `completed` raises its project's `completed_task_count` by one.
