# Record Action: Update

> **Feature Area**: Automations - Record Action - Update
> **Schema**: `src/domain/models/app/automations/actions/record/update.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-UPDATE: Update Record

**As a** developer,
**I want to** configure a record update action,
**so that** automations can modify existing records in app tables by primary key or filter conditions.

### Overview

### Configuration

```yaml
automations:
  - name: order-workflow
    trigger:
      type: webhook
    actions:
      # Single record update (id shorthand)
      - name: markProcessed
        type: record
        operator: update
        props:
          table: orders
          id: '{{trigger.data.orderId}}'
          data:
            status: processed

      # Single record update (filter)
      - name: markAllPending
        type: record
        operator: update
        props:
          table: orders
          filter:
            conditions:
              - field: status
                operator: equals
                value: draft
          data:
            status: pending
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                      | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-001          | Record action supports the `update` operator                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-002          | `update` operator requires `data` and (`filter` or `id`)                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-003          | An update called from a code step with neither an `id` nor a `filter` fails the step with an error naming what is missing, and changes no row                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-004          | The update step's output is `{ updated, ids }`, so a later step reads how many rows it changed as `{{steps.<name>.updated}}`                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-RUN-AS-005          | `update` + `runAs: triggering-user` stamps updated-by with the triggering user, not the original author or the system actor                                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-006          | A `data` template that resolves to an empty value writes NULL into an integer column, never 0 or the empty string, on SQLite and PostgreSQL                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-007          | A `data` template that resolves to an empty value writes NULL into a relationship column, so the step succeeds instead of failing the foreign key, on SQLite and PostgreSQL    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-008          | A configured `update` step that names its row by `id` changes that row and leaves every other row as it was                                                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-009          | A configured `update` step that gives both an `id` and a `filter`, or neither, is refused when the config loads, saying which                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-010          | An update step cleans a `rich-text` value as the records API does, and a `url` value that is not a web address fails the run with the field's message and changes nothing      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-011          | An update step whose `filter` is `id equals` alone updates that row, and completes with `{ updated: 0, ids: [] }` when no row has that id, as any filter matching nothing does | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-012          | A `record/update` step that would change a stored signature fails the step with the field's already-signed refusal, and the stored signature is unchanged                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-013          | A `record/update` step that writes into an AI field stores its value as written: the field reads `skipped`, not an earlier `refined`, and is never refined, on both engines    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-UPDATE-REGRESSION-2 | A webhook that leaves out optional values clears them on the record it updates (regression, folded into `APP-AUTOMATION-ACTION-RECORD-UPDATE-REGRESSION`)                      | ✅     |

### An empty template value clears a typed column (`-006`, `-007`, DEC-466)

A record step's `data` is written from templates, and a template naming a value the trigger did not carry resolves to the empty string. For a typed column — a number, a relationship, a user — the empty string is not a value: the step writes NULL, so a payload that leaves out an optional value clears the field. A text column keeps the empty string it was given. The same coercion applies to `create`, `upsert` and the batch operators, which share the write path.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/update.ts`
