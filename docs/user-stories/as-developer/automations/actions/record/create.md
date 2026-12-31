# Record Action: Create

> **Feature Area**: Automations - Record Action - Create
> **Schema**: `src/domain/models/app/automations/actions/record/create.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-CREATE: Create Record

**As a** developer,
**I want to** configure a record create action,
**so that** automations can insert new records into app tables programmatically.

### Overview

The `create` operator inserts a single new record into a specified table. It requires a `table` name and a `data` object containing the field values for the new record. Template variables can be used to populate field values dynamically from previous automation steps.

### Configuration

```yaml
automations:
  - name: order-workflow
    trigger:
      type: webhook
    actions:
      # Single record create
      - name: saveContact
        type: record
        operator: create
        props:
          table: contacts
          data:
            name: '{{getUser.name}}'
            email: '{{getUser.email}}'
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-RECORD-CREATE-001          | Record action supports the `create` operator                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-002          | `create` operator requires `data` to be provided                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-003          | A record created by the `create` operator leaves an audit-trail entry attributed to no user                                                                              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-SQLITE-001   | `create` operator persists a record under the SQLite engine (locks the dialect-resolved dynamic-record INSERT path)                                                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-RUN-AS-001          | `create` + `runAs: triggering-user` stamps created-by with the authenticated triggering user rather than the system actor                                                | ✅     |
| APP-AUTOMATION-ACTION-RECORD-RUN-AS-002          | `create` + `runAs: triggering-user` falls back to the system actor for a user-less trigger                                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-RUN-AS-003          | `create` WITHOUT `runAs` stays system-attributed even when a triggering user exists (backward-compatible default)                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-RUN-AS-004          | `create` + `runAs: triggering-user` attributes the triggering user under the SQLite engine                                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-004          | A record created by an automation's `create` step starts the record automations watching its table, exactly as the same record posted to the records API does            | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-005          | The `create` step's output carries the new record's `id`, so a later step can reference it as `{{<step>.result.id}}`                                                     | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-REGRESSION-2 | A lead captured by webhook is logged by the lead automation and referenced by id                                                                                         | [ ]    |
| APP-AUTOMATION-ACTION-RECORD-CREATE-006          | A run started by another automation's write is finished, or recorded as stopped by the shutdown, when the server stops. It is never left running in run history          | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-007          | A create step cleans a `rich-text` value as the records API does, and a `url` value that is not a web address fails the run with the field's message and creates nothing | ✅     |
| APP-AUTOMATION-ACTION-RECORD-CREATE-REGRESSION-3 | An operator stops the server while a chained invoice run waits, and run history says how it ended                                                                        | [ ]    |

### A record an automation creates is a record like any other (`-004`, `-005`)

A write by an automation step dispatches the record triggers of its table as the records API does, and its output carries the new record's id (DEC-187). What keeps a chain from running away is the record-event loop rule (`US-AUTOMATIONS-SAFETY-INFINITE-LOOP-DETECTION`, `-005` … `-007`): a loop the config shows is refused at validation, and a cycle it cannot show stops at the depth limit.

### A chained run at shutdown (`-006`)

A run started by an automation's write is dispatched in the background. It belongs to the server runtime's scope like any other resource: on shutdown it finishes within the grace window or is recorded as stopped by the shutdown, with an error saying so (DEC-204). See the background dispatch in `src/application/use-cases/automations/action-handlers/record/record.ts` and `createStopEffect` (`src/infrastructure/server/bun-listener.ts`).

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/create.ts`
