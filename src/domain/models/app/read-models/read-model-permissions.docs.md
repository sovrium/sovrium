# What Each Reader Sees in a Read Model

> A read model runs as the person reading it: her table access, row rules and field permissions remove rows, columns, figures and linked records.

Use when the person asks: "will members see the salaries in the summary?", "can a visitor read this read model?", "why does a figure count fewer rows for her?", "hide a column from viewers in the read model".

## Operation

No operation ships for a read model's permissions: they come from the tables it reads. To change those, call `set_access` with the table, an optional field, `can` (`see`, `add`, `change` or `delete`) and `who` (`anyone`, `signed-in` or roles).

## Config

```yaml
tables:
  - name: staff
    fields:
      [
        { id: 1, name: name, type: single-line-text },
        { id: 2, name: salary, type: currency, currency: EUR },
      ]
    permissions: { read: authenticated, fields: [{ field: salary, read: [admin] }] }
readModels:
  - { name: payroll, kind: query, table: staff, metrics: [{ name: total, op: sum, field: salary }] }
```

An admin reads `total`; a member gets the row without it.

## Constraints

- A reader who may not read the base table gets a 404, the same as for an unknown name.
- A figure counts only the rows she may read.
- A field she may not read is absent from her rows, with every figure or computed column that uses it.
- Linked records from a table she may not read are absent, as are those reached through a relationship field she may not read.
- Grouping by a field she may not read answers her a 404, and so does a param that sets a condition on such a field.
- A declared order over a column she does not get is dropped. Asking to sort by one is refused as an unknown column.
- A condition the author wrote on a field she may not read still filters her rows, as a view's filter does. She never gets the field. `sovrium validate` names each such read model, the field and who may not read it, and the config still loads.
- A visitor reads a read model only when every table it reads is open to visitors (for `code`, every table of its `reads`).

## Prove it live

Read `GET /api/read-models/payroll` as an admin, then as a member: the admin's row carries `total`, the member's does not.
