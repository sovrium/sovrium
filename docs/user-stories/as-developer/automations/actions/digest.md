# Action Types: Digest Actions

> **Feature Area**: Automations - Cross-Run Data Accumulation
> **Schema**: `src/domain/models/app/automations/actions/digest/index.ts`

---

## US-AUTOMATIONS-ACTIONS-DIGEST-COLLECT: Collect

**As a** developer,
**I want to** configure a digest collect action,
**so that** automations can accumulate items into a named bucket across multiple runs for later batch processing.

### Configuration

```yaml
automations:
  - name: collect-new-orders
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: addToDigest
        type: digest
        operator: collect
        props:
          digestKey: daily-order-summary
          item: '{{json trigger.record}}'
          deduplicateBy: id
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                     | Status |
| ---------------------------------------- | ------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DIGEST-COLLECT-001 | Digest collect adds an item to the named bucket               | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-COLLECT-002 | Optional deduplicateBy prevents duplicate items in the bucket | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/digest/collect.ts`

---

## US-AUTOMATIONS-ACTIONS-DIGEST-RELEASE: Release

**As a** developer,
**I want to** configure a digest release action,
**so that** automations can emit all collected items from a bucket and clear it, enabling batch processing patterns like daily summaries.

### Configuration

```yaml
automations:
  - name: send-daily-summary
    trigger:
      type: cron
      expression: '0 18 * * *'
    actions:
      - name: getOrders
        type: digest
        operator: release
        props:
          digestKey: daily-order-summary
          sort:
            field: createdAt
            direction: desc
          limit: 100
      - name: sendSummary
        type: email
        operator: send
        props:
          to: admin@example.com
          subject: 'Daily Order Summary'
          body: '{{steps.getOrders.items.length}} new orders today'
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                                                                                     | Status |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-001          | Digest release emits all collected items and clears the bucket                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-002          | `digest:release` supports `sort` and `limit` to return a subset of the collected items: the two most recent are released, newest first                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-003          | A digest sorts by the key it names, one with an apostrophe too. A key sent in the release request is only ever a key name: a key written to rewrite the query completes the run and releases every collected item, on both engines                                                                            | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-004          | A release whose sort key is written as a JSON path (`$.priority`) is refused when the config is validated, naming the key; the same release sorting by `priority` validates                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-2 | A support desk releases its ticket digest in the order each release asks for, on either engine                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-3 | A support desk learns at validation that its release sorts by a key, not a JSON path                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-005          | A refused sort key (`$.priority`, or an empty key) is reported against `sort.field` alone: the message names the property, says it must name a key of the collected items and, for a JSON path, the key to write (`"priority"`), and never blames the step's correct `operator: release` as an unexpected key | ✅     |
| APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-4 | A support desk whose sort key is refused reads which property to fix and what to write                                                                                                                                                                                                                        | ✅     |

### The sort key is a key name, whoever supplies it (`-003`)

`sort.field` may come from the release request (`{{trigger.data.sortBy}}`), so it is caller input, and the query binds it as a value: it only ever names a key of the collected items, on both engines. A key starting with `$`, or an empty key, is refused when the config is validated (`-004`); a key written as a template is checked once it is filled, and the release fails with the same message.

### A refused key is blamed on `sort.field` alone (`-005`)

The report names `sort.field`, says what it must hold and, for a JSON path, the key to write, and
stops there.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/digest/release.ts`
