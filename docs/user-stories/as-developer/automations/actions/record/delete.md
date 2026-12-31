# Record Action: Delete

> **Feature Area**: Automations - Record Action - Delete
> **Schema**: `src/domain/models/app/automations/actions/record/delete.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-DELETE: Delete Record

**As a** developer,
**I want to** configure a record delete action,
**so that** automations can remove existing records from app tables by primary key or filter conditions.

### Overview

### Configuration

```yaml
automations:
  - name: order-workflow
    trigger:
      type: webhook
    actions:
      # Single record delete (id shorthand)
      - name: removeOrder
        type: record
        operator: delete
        props:
          table: orders
          id: '{{trigger.data.orderId}}'

      # Single record delete (filter)
      - name: removeTemp
        type: record
        operator: delete
        props:
          table: temp_records
          filter:
            conditions:
              - field: createdAt
                operator: lessThan
                value: '{{thirtyDaysAgo}}'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                  | Status |
| --------------------------------------- | ---------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-DELETE-001 | Record action supports the `delete` operator               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-DELETE-002 | `delete` operator requires `filter` or `id` to be provided | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/delete.ts`
