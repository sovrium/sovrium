# Record Action: Batch Upsert

> **Feature Area**: Automations - Record Action - Batch Upsert
> **Schema**: `src/domain/models/app/automations/actions/record/batch-upsert.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPSERT: Batch Upsert Records

**As a** developer,
**I want to** configure a record batch upsert action,
**so that** an automation can synchronise a feed of records without knowing which of them already exist — and can safely re-run when the same feed is delivered twice.

### Overview

`batchUpsert` takes an `items` array and a `matchField`. For each item, a record whose `matchField` value matches is **updated**; if none matches, the item is **created**. This is the batch counterpart of the single-record [`upsert`](upsert.md) operator, and it exists for the same reason: without it, an integration has to chain read + conditional branch + create/update per row.

Idempotency under replay is the property that matters in practice — a webhook that fires twice must update the customer's records in place, not double their contact list.

### Configuration

```yaml
automations:
  - name: sync-contacts
    trigger:
      type: webhook
    actions:
      - name: syncAll
        type: record
        operator: batchUpsert
        props:
          table: contacts
          items: '{{trigger.data.items}}'
          matchField: external_id
          continueOnItemError: true
```

### Error Handling

An item that carries no value for the declared `matchField` can be neither matched nor meaningfully created, and is counted as a **failure**. With `continueOnItemError: true` the remaining items are still processed and the run succeeds; omitted or `false`, the step fails and later actions do not execute.

Output: `{ created: number, updated: number, failed: number }` — `created` and `updated` are reported separately so an operator can see whether a sync is actually syncing or quietly re-inserting.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                      | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-001 | batchUpsert creates unmatched items and updates matched ones in a single run   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-002 | re-running the same batch updates in place instead of duplicating              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-003 | continueOnItemError keeps the batch going past an item missing its match field | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/batch-upsert.ts`
- **Union**: `src/domain/models/app/automations/actions/record/index.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/record/batch.ts`
- **E2E Spec**: `specs/automations/actions/record/batch-upsert.spec.ts`
- **Registry**: `src/application/use-cases/automations/action-handlers/index.ts`
