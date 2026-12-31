# Record Action: Batch Update

> **Feature Area**: Automations - Record Action - Batch Update
> **Schema**: `src/domain/models/app/automations/actions/record/batch-update.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPDATE: Batch Update Records

**As a** developer,
**I want to** configure a record batch update action,
**so that** an automation can apply many targeted updates in one step instead of chaining one `record/update` action per row.

### Overview

`batchUpdate` takes an `items` array — each entry a `{ filter, data }` pair — and applies each item's `data` to the records its `filter` matches. Items are independent: `continueOnItemError` decides whether one item failing abandons the rest.

`items` is a template reference (e.g. `'{{trigger.data.items}}'` or `'{{steps.parseCsv.data}}'`), so the batch is normally assembled by an earlier step rather than written literally in config.

### Configuration

```yaml
automations:
  - name: bulk-update
    trigger:
      type: webhook
    actions:
      - name: updateAll
        type: record
        operator: batchUpdate
        props:
          table: contacts
          items: '{{trigger.data.items}}'
          continueOnItemError: true
```

An `items` payload:

```json
[
  {
    "filter": {
      "conditions": [{ "field": "email", "operator": "equals", "value": "a@example.com" }]
    },
    "data": { "status": "active" }
  }
]
```

### Error Handling

| `continueOnItemError` | An item whose filter matches nothing, or whose update fails                     |
| --------------------- | ------------------------------------------------------------------------------- |
| `true`                | Counted in `failed`; the remaining items are still applied; the run continues.  |
| omitted / `false`     | The step fails, the run is recorded `failed`, and later actions do not execute. |

An item matching nothing counts as a **failure**, not a silent success: a typo'd filter that reports `failed: 0` is indistinguishable from a correct one, and the operator would never learn the update never landed.

Output: `{ updated: number, failed: number }`.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                             | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-001 | batchUpdate applies every item to its filtered records                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-002 | continueOnItemError keeps the batch going past an item whose filter matches nothing                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-003 | without continueOnItemError a failed item halts the run                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-004 | An item whose filter names an operator no record filter compiles (`notEqual`, `neq`, `matches`) fails naming the operator, and no row changes                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-005 | In a run nobody started by hand, an item whose `data` names a column the engine keeps (`id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` or `deleted_by`) that the table does not declare fails the step with `Cannot write to readonly field '<name>'`, and no item of the batch is written | ✅     |

### A column the engine keeps (`-005`)

An item never names an engine column such as `deleted_at`. The rule (DEC-1337, point 8): every run refuses such a name, written in the configuration or filled by a template, before any item is written and whatever `continueOnItemError` says; the step fails with the records API's sentence. A run moves a row to the trash with `record/delete`.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/batch-update.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/record/batch.ts`
- **E2E Spec**: `specs/automations/actions/record/batch-update.spec.ts`
- **Registry**: `src/application/use-cases/automations/action-handlers/index.ts`
