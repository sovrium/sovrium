# Record Action: Batch Delete

> **Feature Area**: Automations - Record Action - Batch Delete
> **Schema**: `src/domain/models/app/automations/actions/record/batch-delete.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-BATCH-DELETE: Batch Delete Records

**As a** developer,
**I want to** configure a record batch delete action,
**so that** an automation can purge every record matching a condition in one step, with a cap that prevents an over-broad filter from wiping a table.

### Overview

Unlike the other batch operators, `batchDelete` takes **no `items` array**. Its props are `{ table, filter, limit }` — it is a query-then-delete, not a per-item loop. The interesting behaviours are therefore _how many matched_ and the `limit` safety valve, not per-item error handling.

### Configuration

```yaml
automations:
  - name: purge-stale
    trigger:
      type: cron
      expression: '0 3 * * *'
    actions:
      - name: purge
        type: record
        operator: batchDelete
        props:
          table: events
          filter:
            conditions:
              - field: kind
                operator: equals
                value: stale
          limit: 500
```

### The `limit` Safety Valve

`limit` (1-10000, optional) is a **safety limit**, not a page size. When the filter matches **more** records than `limit`, the action **fails without deleting anything** and reports both numbers — how many matched and what the cap was.

Deleting the first `limit` records and reporting success would be the worse behaviour: the table is left half-purged, the next run purges another slice, and the operator sees a "successful" run each time while never learning their filter is broader than they intended. Refusing outright makes the mismatch visible on the first run.

A filter matching **nothing** is a normal outcome (nothing to clean up), not a safety violation — the run succeeds with a zero tally.

Output: `{ deleted: number, matched: number }`.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                 | Status |
| -------------------------------------------- | ------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-001 | batchDelete removes every record matching the filter and leaves the rest  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-002 | exceeding the limit fails the run WITHOUT deleting anything               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-003 | a filter matching nothing deletes nothing and succeeds                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-004 | a lookup that fails fails the run instead of reporting an empty match set | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/batch-delete.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/record/batch.ts`
- **E2E Spec**: `specs/automations/actions/record/batch-delete.spec.ts`
- **Registry**: `src/application/use-cases/automations/action-handlers/index.ts`
