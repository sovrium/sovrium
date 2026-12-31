# Record Action: Read

> **Feature Area**: Automations - Record Action - Read
> **Schema**: `src/domain/models/app/automations/actions/record/read.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-READ: Read Record

**As a** developer,
**I want to** configure a record read action,
**so that** automations can fetch a single existing record from an app table by its primary key.

### Overview

`read` does exactly one thing: it fetches the row whose primary key equals `props.id`. `id` is
**required** — there is no filter form and no "at least one of" rule to remember, because a required
`id` states the rule in the type where a reader will find it.

Condition-based reads live on the sibling [`list`](list.md) operator, which owns `filter`, `sort`,
`limit`, `offset` and `fields`. The split exists because the two operations disagree about what a
result IS. `read` returns one identified row. A filter returns a SET, and the first row of an
**unordered** query is whichever row the engine happens to return first. Ordering is a property of a
set, so it belongs on the operator that admits it has one. See **DEC-110**.

`read` and `list` share the same `{ record, records }` output envelope, so `{{getUser.record.email}}`
reads identically whichever operator produced it.

### Configuration

```yaml
automations:
  - name: order-workflow
    trigger:
      type: webhook
    actions:
      # Fetch one record by primary key. `id` is required and templatable.
      - name: getUser
        type: record
        operator: read
        props:
          table: users
          id: '{{trigger.data.userId}}'
```

Looking a record up by a business key (email, status) is a `list` with a `filter`, not a `read`:

```yaml
automations:
  - name: lookup-by-email
    trigger:
      type: webhook
    actions:
      - name: getUserByEmail
        type: record
        operator: list
        props:
          table: users
          filter:
            conditions:
              - field: email
                operator: equals
                value: '{{trigger.data.email}}'
          limit: 1
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                           | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-READ-001 | `read` returns the row whose primary key equals `props.id`                                                                          | ✅     |
| APP-AUTOMATION-ACTION-RECORD-READ-002 | `read` without `props.id` is rejected at config decode                                                                              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-READ-003 | `read` carrying `props.filter` is rejected at config decode                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-READ-004 | A `user` field on the read record reads as the person (`id`, `name`, `email`), and the field itself still renders as the account id | ✅     |

`props.filter` is not accepted on `read`: `sovrium validate` refuses a config carrying it, before a
run rather than during one.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/read.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/record/record.ts` (`handleRecordRead`)
- **Decision record**: **DEC-110** (`docs/user-stories/decisions.md`)
- **E2E Spec**: `specs/automations/actions/record/read.spec.ts`
