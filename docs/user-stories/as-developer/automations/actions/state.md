# Action Types: State Actions

> **Feature Area**: Automations - Cross-Run Key-Value State
> **Schema**: `src/domain/models/app/automations/actions/state/index.ts`

---

## US-AUTOMATIONS-ACTIONS-STATE: State Actions

**As a** developer,
**I want to** configure state actions (get, set, increment, delete, list),
**so that** automations can persist and retrieve key-value data across runs, enabling stateful workflows, atomic counters, and cursor tracking.

### Configuration

```yaml
automations:
  - name: sync-order-cursor
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: getLastProcessedId
        type: state
        operator: get
        props:
          key: last-processed-order-id
          namespace: order-sync

      - name: saveLastProcessedId
        type: state
        operator: set
        props:
          key: last-processed-order-id
          value: '{{steps.processOrder.record.id}}'
          namespace: order-sync
          ttl: 30d

      - name: bumpCounter
        type: state
        operator: increment
        props:
          key: daily-email-count
          amount: 1
          namespace: rate-limits

      - name: clearState
        type: state
        operator: delete
        props:
          key: sync-cursor
          namespace: order-sync

      - name: listCursors
        type: state
        operator: list
        props:
          prefix: sync-cursor-
          namespace: order-sync
          limit: 100
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                     | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-STATE-DELETE-001    | State delete action removes a key from state                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-STATE-GET-001       | State get action retrieves value by key from state                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-STATE-INCREMENT-001 | State increment atomically increases a numeric value by amount                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-STATE-LIST-001      | State list action returns keys matching the optional prefix                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-STATE-SET-001       | State set action persists a key-value pair                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-STATE-SET-002       | TTL causes automatic expiration after the specified duration                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-STATE-SQLITE-001    | State set/get/increment round-trip under the SQLite engine (locks the `encodeJsonbValue` + atomic-increment SQLite branches of the AutomationStateRepository) | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/state/index.ts`
- **Schema**: `src/domain/models/app/automations/actions/state/delete.ts`
- **Schema**: `src/domain/models/app/automations/actions/state/get.ts`
- **Schema**: `src/domain/models/app/automations/actions/state/increment.ts`
- **Schema**: `src/domain/models/app/automations/actions/state/list.ts`
- **Schema**: `src/domain/models/app/automations/actions/state/set.ts`
