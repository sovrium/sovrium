# Record Action: Upsert

> **Feature Area**: Automations - Record Action - Upsert
> **Schema**: `src/domain/models/app/automations/actions/record/upsert.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-UPSERT: Upsert Record

**As a** developer,
**I want to** configure a record upsert action,
**so that** automations can atomically create a record if it does not exist or update it if it does, avoiding the need for a read-then-conditionally-create-or-update pattern.

### Overview

This operator fills a capability gap identified in competitive platforms (N8N, Make), where
developers otherwise chain a read + conditional branch + create/update to achieve the same result.

### Configuration

```yaml
automations:
  - name: sync-workflow
    trigger:
      type: webhook
    actions:
      # Upsert (create-or-update by id)
      - name: syncContact
        type: record
        operator: upsert
        props:
          table: contacts
          id: '{{trigger.data.contactId}}'
          data:
            name: '{{trigger.data.name}}'
            email: '{{trigger.data.email}}'
            lastSynced: '{{currentDateTime}}'

      # Upsert (create-or-update by filter)
      - name: syncByEmail
        type: record
        operator: upsert
        props:
          table: contacts
          filter:
            conditions:
              - field: email
                operator: equals
                value: '{{trigger.data.email}}'
          data:
            name: '{{trigger.data.name}}'
            lastSynced: '{{currentDateTime}}'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                               | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-UPSERT-001 | `upsert` operator creates record if not found or updates existing record by `id` or `filter` + data                                                     | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPSERT-002 | `upsert` operator requires `data` and at least one of `id` or `filter`                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPSERT-003 | `upsert` operator creates a new record when no existing record matches the `id` or `filter`                                                             | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPSERT-004 | An upsert that updates an existing row returns `{ operation: 'updated', id }`, the same pair a create returns, including when a code step calls it      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPSERT-005 | An upsert whose `data` template reads a key the item does not carry updates the existing row instead of failing, never sending a column without a value | ✅     |
| APP-AUTOMATION-ACTION-RECORD-RUN-AS-006 | `upsert` create-branch + `runAs: triggering-user` stamps created-by with the triggering user rather than the system actor                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/upsert.ts`
