# Action Type: Record

> **Feature Area**: Automations - Record Action
> **Schema**: `src/domain/models/app/automations/actions/record/index.ts`

## Overview

The record action provides full CRUD operations on app tables, plus batch variants for bulk operations. Single-record operators (`create`, `read`, `update`, `delete`) handle individual records, `list` reads an ordered set of them, `aggregate` computes figures over a set in the database, and batch operators (`batchCreate`, `batchUpdate`, `batchDelete`, `batchUpsert`) process many records in a single step.

> **Handler coverage.** Every operator is registered in `src/application/use-cases/automations/action-handlers/registry.ts`. The item-array batch operators share one loop in `action-handlers/record/batch.ts`, so `continueOnItemError` means the same thing in each: omitted or `false` stops at the first failing item; `true` attempts them all and tallies the failures.

The **`upsert`** operator (and its batch variant `batchUpsert`) provides atomic create-or-update semantics, filling a capability gap identified in competitive platforms (N8N, Make). This avoids the need for a read-then-conditionally-create-or-update pattern in automation workflows.

## `id` Shorthand vs `filter`

`update`, `delete` and `upsert` support an **`id` shorthand** as a concise alternative to `filter` for the common case of operating on a record by its primary key. On those three the props are mutually exclusive — providing both is a schema validation error (APP-AUTOMATION-ACTION-RECORD-IDSHORTHAND-001).

**`read` is the exception: it takes ONLY `id`.** `id` is required there and `filter` is not accepted at all, so on `read` the two are not alternatives. A condition-based read is a [`list`](list.md), which owns `filter` along with `sort`, `limit`, `offset` and `fields`. See **DEC-110** for why the set-shaped read is its own operator: the first match of an unordered query is whichever row the engine happens to return.

```yaml
# id shorthand — concise, targets one record by primary key
props:
  table: users
  id: '{{trigger.data.userId}}'

# filter — flexible, targets records matching conditions
# (on `update`, `delete`, `upsert`; on a read this is `operator: list`)
props:
  table: users
  filter:
    conditions:
      - field: email
        operator: equals
        value: '{{trigger.data.email}}'
```

## Operator Index

| Operator      | Category | Description                                                  | User Story                         |
| ------------- | -------- | ------------------------------------------------------------ | ---------------------------------- |
| `create`      | Single   | Insert a new record                                          | [create.md](create.md)             |
| `read`        | Single   | Fetch one record by primary key                              | [read.md](read.md)                 |
| `list`        | Set      | Filter, sort, page and trim rows                             | [list.md](list.md)                 |
| `aggregate`   | Set      | Count, sum, average, percentiles, per group, in the database | [aggregate.md](aggregate.md)       |
| `update`      | Single   | Update a record by id or filter                              | [update.md](update.md)             |
| `delete`      | Single   | Remove a record by id or filter                              | [delete.md](delete.md)             |
| `upsert`      | Single   | Create or update by id or filter                             | [upsert.md](upsert.md)             |
| `batchCreate` | Batch    | Insert multiple records                                      | [batch-create.md](batch-create.md) |
| `batchUpdate` | Batch    | Update matching records in bulk                              | [batch-update.md](batch-update.md) |
| `batchDelete` | Batch    | Remove matching records in bulk                              | [batch-delete.md](batch-delete.md) |
| `batchUpsert` | Batch    | Insert or update multiple records                            | [batch-upsert.md](batch-upsert.md) |

## Cross-Cutting Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                 | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-IDSHORTHAND-001 | `id` shorthand on read/update/delete/upsert is mutually exclusive with `filter` (schema validation error) | [ ]    |

## Cross-Cutting Capabilities

### Action Ownership (`runAs`)

By default every automation record write is attributed to the durable **system** actor: `created-by` / `updated-by` authorship fields are stamped with the system id (see [authority.md](authority.md)). The optional **`runAs`** prop on the `create`, `update`, and `upsert` operators lets a write instead be attributed to the person who triggered the automation.

| `runAs` value       | Behaviour                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| _omitted_           | Same as `'system'` (the default).                                                                                          |
| `'system'`          | Authorship (and the write session) is attributed to the durable system actor.                                              |
| `'triggering-user'` | Authorship (and the write session) is attributed to the user who triggered the automation, when one exists; else `system`. |

A **triggering user** exists when the run was initiated by a real person — a form submission by an authenticated submitter, a record-event on a row written by an authenticated user, or a webhook call that names its caller. A webhook names its caller from a user's API key in `x-api-key`; it takes a caller from a session cookie only when it declares `auth: { type: 'session' }`, so a page on another site cannot run an automation as the signed-in visitor. A session webhook's run is started by hand by its caller, and a run started by hand writes as that person whatever `runAs` says. Unattended triggers (cron, `automation:call`) have no triggering user and always fall back to the system actor. The triggering user is resolved by the runtime itself (never author-supplied config), so `runAs` can only ever attribute to the genuine trigger actor — it cannot spoof an arbitrary user.

```yaml
# Attribute the created ticket to whoever triggered the run (fallback: system)
- name: createTicket
  type: record
  operator: create
  props:
    table: tickets
    data:
      title: '{{trigger.data.title}}'
      status: open
    runAs: triggering-user
```

Scope: `create`, `update`, `upsert` (batch operators and the non-writing `read` / `delete` are out of scope). Acceptance criteria live in the per-operator user stories ([create.md](create.md), [update.md](update.md), [upsert.md](upsert.md), IDs `APP-AUTOMATION-ACTION-RECORD-RUN-AS-001..006`). Decision record: **DEC-049** (`docs/user-stories/decisions.md`).

## Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/` (create, read, list, update, delete, upsert, batch-create, batch-update, batch-delete, batch-upsert)
- **Index**: `src/domain/models/app/automations/actions/record/index.ts`
