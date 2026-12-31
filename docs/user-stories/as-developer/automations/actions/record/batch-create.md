# Record Action: Batch Create

> **Feature Area**: Automations - Record Action - Batch Create
> **Schema**: `src/domain/models/app/automations/actions/record/batch-create.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-BATCH-CREATE: Batch Create Records

**As a** developer,
**I want to** configure a record batch create action,
**so that** an automation can insert many rows in one step instead of chaining one `record/create` action per row.

### Overview

`batchCreate` takes an `items` array — each entry a field map — and inserts one row per entry into the target table. Items are independent: `continueOnItemError` decides whether one item failing abandons the rest.

`items` is a template reference (e.g. `'{{trigger.data.items}}'` or `'{{steps.parseCsv.data}}'`), so the batch is normally assembled by an earlier step rather than written literally in config. `records` is accepted as an alias of `items`.

### Configuration

```yaml
automations:
  - name: bulk-create
    trigger:
      type: webhook
    actions:
      - name: createAll
        type: record
        operator: batchCreate
        props:
          table: contacts
          items: '{{steps.parseCsv.data}}'
          continueOnItemError: true
```

An `items` payload:

```json
[
  { "email": "a@example.com", "status": "active" },
  { "email": "b@example.com", "status": "pending" }
]
```

### Error Handling

| `continueOnItemError` | An item whose insert is rejected (unique violation, NOT NULL, bad value)                          |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `true`                | Counted in `failed`; the remaining items are still inserted; the run continues.                   |
| omitted / `false`     | The batch **stops at that item**, the run is recorded `failed`, and later actions do not execute. |

Rows committed before the failing item are **not** rolled back — the batch loops the single-record create program (so every write goes through the same permission, audit and cascade pipeline a single-record action uses) rather than running inside one transaction. Stopping at the failure keeps the committed prefix aligned with the declared item order, so an operator can tell exactly where the batch stopped.

Output: `{ created: number, failed: number }`.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                   | Status |
| -------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-001 | batchCreate inserts every item of the array                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-002 | continueOnItemError keeps the batch going past an item that fails to insert | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-003 | without continueOnItemError a failed item stops the batch and halts the run | ✅     |

The bound on the number of items one `batchCreate` writes is a planned story: [US-AUTOMATIONS-ACTIONS-RECORD-BATCH-SIZE-BOUND](batch-size-bound.md) (DEC-466).

`batchCreate`, `batchUpdate` and `batchUpsert` share one loop, so the default (stop at the first failing item) means the same thing in all three.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/batch-create.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/record/batch.ts`
- **E2E Spec**: `specs/automations/actions/record/batch-create.spec.ts`
- **Registry**: `src/application/use-cases/automations/action-handlers/index.ts`
