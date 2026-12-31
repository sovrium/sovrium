# Record Action: System Authority

> **Feature Area**: Automations - Record Action - System Authority
> **Schema**: `src/domain/models/app/automations/actions/record/create.ts`, `src/domain/models/app/automations/actions/record/update.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: Record writes from automations act with system authority

**As a** developer,
**I want to** have `record/create` and `record/update` actions run with a durable **system actor** identity,
**so that** trusted server-side automations satisfy authorship columns and write attributable rows.

### Overview

Automation record actions are trusted, server-side logic — part of the app's declared behavior, not an end-user request. A run nobody started by hand (a schedule, a webhook, a record event) writes with **system authority**: a durable actor id that satisfies authorship columns.

1. **`record/create` into a table with a `created-by` field** writes the row with the system actor as its author. `created-by` columns are generated `TEXT NOT NULL`, and the system actor's id fills them.
2. **`record/update`** stamps `updated_by` with the system actor, so the row's last writer is always a known one.

A run a person starts by hand reads and writes as that person instead (`-003`, `-005` to `-016`).

### Configuration

```yaml
tables:
  - name: tickets
    fields:
      - { name: title, type: single-line-text }
      - { name: status, type: single-line-text }
      # generated TEXT NOT NULL — filled with the system actor
      - { name: created_by, type: created-by }
      - { name: updated_by, type: updated-by }

automations:
  - name: log-ticket
    trigger: { type: webhook, method: POST }
    actions:
      # Writes the row with the system actor as created_by.
      - name: createTicket
        type: record
        operator: create
        props:
          table: tickets
          data: { title: '{{trigger.data.title}}', status: open }

  - name: escalate-ticket
    trigger: { type: webhook, method: POST }
    actions:
      # Stamps updated_by with the system actor.
      - name: updateTicket
        type: record
        operator: update
        props:
          table: tickets
          filter:
            { conditions: [{ field: title, operator: equals, value: '{{trigger.data.title}}' }] }
          data: { status: escalated }
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                                                    | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-001 | `record/create` into a table with a NOT-NULL `created-by` field writes the row with a system actor                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-002 | `record/update` stamps `updated_by` with a system actor                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-003 | A run someone starts by hand writes as that person: a member closes their own ticket through a manual automation, and a ticket the row-level rules keep from them is refused. The run fails and the ticket is left untouched                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-004 | A scheduled run nobody started still writes as the system, whatever the row-level rules                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-005 | A manual run paused on an approval resumes as the member who started it: the approval never widens what the run may write, so a ticket they may not touch stays untouched whoever approved                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-006 | A manual run stamps the member who started it as the author and last editor of the rows it creates and updates                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-007 | A manual run reads records as the member who started it: a record hidden from them fails the step with `Resource not found` and nothing of it reaches the run's output, a list holds only the records they may read, and a field they may not read is left out                                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-008 | A manual run whose starter is banned while it waits on an approval fails when it resumes, and writes nothing                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-009 | A manual run that clears a many-to-many field unlinks only the links its starter may read, and a run nobody started unlinks them all                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-010 | A batch update or batch upsert that clears a many-to-many field unlinks as `record/update` does: only the links its starter may read for a manual run, every link for a run nobody started                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-011 | A manual run that reads a record, or lists them, leaves out the `lookup` of a linked record its starter may not read, and keeps the link's key; a list step's filter on that lookup finds no record through the hidden value                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-012 | A manual run whose starter is banned while it waits on an approval runs none of the steps after it: it fails with `Resource not found` before any step, and an `email` step sends nothing                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-013 | A manual run that reads a record, or lists them, carries a `lookup` through a many-to-many link with only the values of the linked records its starter may read                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-014 | A manual run that reads a record, or lists them, receives each record exactly as the records API answers its starter for that record: string ids and relationship values, the many-to-many links, the display labels, and the lookups and fields that starter may read                                                                       | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-015 | A manual run that links a row its starter may not read (hidden by the row-level rule, or on a table she may not read) fails exactly as one linking a row that does not exist, and files nothing                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-016 | A manual run updating a row the read rule hides from its starter fails, and leaves the row as it was, even where the write rule admits it                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-017 | An approver of a run nobody started is shown no output of a record step whose table carries a lookup, a rollup, a count or a formula over one that she may not read                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-018 | An approver of a run nobody started is shown no output of a record step whose table carries a lookup whose linked record a row-level rule hides from her, at any hop                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-019 | An approver of a run nobody started is shown the output of a record step when every related record it carries is one her row-level rule admits, at every hop, and none when it carries one the rule hides                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-020 | An approver of a record-triggered run is shown, in the run list and the run's detail, no related value of the captured record that she may not read                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-021 | An approver of a run another run started (a call or a failure handler) is shown no value, in its trigger data, its steps or its request's message, that the starting run read and she may not read                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-022 | An approver of a run another run started is shown the value it was handed when she may read everything the starting run had read before handing it on                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-023 | An approver of a run two calls away from the run that read a value is shown it only when she may read what every run before hers read                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-024 | An approver of a run another run started is shown, as captured, a value the starting run was handed from outside the app, such as a webhook's request                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-025 | An approver reads a request's message as `null` when it was rendered from a value she may not read, and as written when she may read what fed it                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-026 | An approver is shown no step output of a run whose trigger data is withheld from her (a record trigger's captured record or a relay alike) and still sees each step's name and status                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-027 | An approver is shown that a step failed, without its error when its output is withheld from her and with it when she may read its output; a run's error is withheld when any step's would be                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-028 | An approver is shown the output of a synchronous call when she may read the records the called run read, and none when it read one hidden from her                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-029 | An approver is shown the output of a script, and of the steps after it, when every record the script read through the actions it called is one she may read                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-030 | An approver is shown no output of a script that read a record hidden from her, nor of the steps after it                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-031 | An approver is shown no output of a script that called an action whose reads are not judged (a stored file, stored state, a digest, a link), nor of the steps after it                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-032 | A manual run whose update or delete filters on a field its starter may not read fails the same way whatever rows the value matches, and changes nothing                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-033 | A manual run whose update or delete filters on fields its starter may read reaches only the rows she may read, and a matching row a rule hides from her changes nothing in its output                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-034 | A manual run, started by hand or by an AI client over MCP, whose write is refused because another record already holds the value fails with `Resource not found`, alike whether its starter may read that record, on the trigger's answer, in the run detail she reads and in the tool's result; the operator's run history keeps the reason | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-035 | A manual upsert whose match a row-level rule hides from its starter creates a record exactly as a match nobody holds does, and one matching on a field she may not read fails with `Resource not found` and writes nothing                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-036 | A manual batch update whose item matches only records a row-level rule hides from its starter fails as an item matching nobody does, and changes nothing                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-037 | A manual batch upsert whose match field its starter may not read fails with `Resource not found` whatever records the values match, and writes nothing                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-038 | A manual batch delete whose filter names a field its starter may not read reports that it matched and deleted nothing, and fails with `Resource not found`                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-039 | A manual batch create, update or upsert whose item is refused because another record already holds the value fails with `Resource not found`, alike whether its starter may read that record, on the trigger's answer and in the run detail she reads; the operator's run history keeps the reason                                           | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-040 | An approver of a run nobody started is shown no output of a record step whose record holds a link to many records in a table she may not read                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-041 | A manual `loop/each` whose item is refused because another record already holds the value fails with `Resource not found` on the trigger's answer, in the loop's own error and in its `results` when it goes past the item, as the item's own step does; the operator's run history keeps the reason                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-042 | On a table listed in `auth.scopeTables`, a manual run whose starter's own role reads no field lists her only the records a grant admits her, on the trigger's answer and in the run detail she reads, and a read of any other record fails with `Resource not found`, as the records API answers her                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-043 | On such a table, a manual run whose starter holds no grant fails its list with `Resource not found`, as the records API answers her the table as one that does not exist                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-044 | On such a table, a manual `loop/each` over the run's own list goes through only the records a grant admits its starter                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-045 | On such a table, a manual run reads a record a grant admits its starter with the fields the granted role reads, exactly as the records API answers her that record                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-046 | On a table listed in `auth.scopeTables`, an approver of a run nobody started is shown no record a step read that her records list does not admit: a viewer granted one quote sees no other quote, and a viewer holding no grant sees none                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-047 | An approver is shown no output of an `ai` `agent` step whose agent reads a table her records list admits her no row of, even when the agent's role reads none of that table's fields                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-048 | A manual run retried after its write collides with a value another row holds shows its starter each attempt with the same error the run shows, never the database's reason, while an admin keeps the reason                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-049 | A retried run started by hand, from the trigger, a page press or a replay, whose write collides with a value another row holds shows its starter the same error for each attempt, in the run detail and in the answer of the trigger and the replay, whether the run stops there or goes on, while an admin reads the write's own reason     | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AUTHORITY-050 | The same run started through an automation MCP tool answers a member's AI client each attempt with the error the run detail shows her, while an admin's key reads the write's own reason                                                                                                                                                     | ✅     |

### What an approver is shown of a record step (`-017` to `-019`)

A run nobody started reads with the engine's authority, so a record step's output holds every related value of the rows it read. An approver who is not an admin is shown that output only when she could read all of it through the records API: every column of the step's table, and every related value it carries. A step's output is withheld from her when its table holds a related column (a lookup, a rollup, a count, a formula over one) the schema refuses her (`-017`), and so is every later step's output.

Related values are judged per record. She is shown the output when every related record it carries is one her row-level rule admits, at every hop of a lookup chain (`-019`), and it is withheld when the rule hides one of them (`-018`).

### The trigger data of a record-triggered run (`-020`)

A run started by a record trigger captures the record as its trigger data, with each related row expanded whole. That trigger data is withheld from an approver, in the run list and in the run's detail, exactly as a step's output is.

### What one run hands another (`-021` to `-031`)

A run started by another run (a call, a failure handler) carries in its trigger data what the starting run handed on. It records which run fed it, ids only: its **relay** (DEC-258). The rules an approver's reading follows:

- What the run was handed is judged by everything the starting run had read before it handed it on, back through every run that fed it (`-021` to `-023`).
- A value that came from outside the app is shown as captured (`-024`).
- A request's message is judged as a step's output at its place in the run (`-025`).
- A run whose trigger data is withheld has every step's output, logs and error withheld; each step's name and status stay (`-026`, `-027`).
- A synchronous call records the run it started and is judged by what that run read (`-028`).
- A script's reads are the union of what the actions it called read (`-029` to `-031`).

> **Webhooks and record automations (DEC-396).** A `record` step's create, update, delete and upsert, single or batch, fire the written table's webhooks as well as its record automations, through the same write road as the records API, under system authority and the record-event depth limit. A step's delete and create run the app's cascade, many-to-many and link checks, and a batch step starts record automations once per row. The criteria live with the webhooks: [table-webhooks.md — US-TABLES-TABLE-WEBHOOKS-007](../../../tables/table-webhooks.md).

### A manual run's update or delete filters as its starter's list does (`-032`, `-033`)

A hand-started `record/list` refuses a filter on a field its starter may not read and lists only the rows she may read (`-007`). A hand-started `record/update` and `record/delete` resolve their filter the same way: a filter on a field she may not read fails the step, alike whatever rows the value matches, with no count and no row id, and writes nothing (`-032`); a filter on fields she may read reaches only the rows she may read, and a matching row a rule hides from her changes neither the rows written nor the step's output (`-033`). A run nobody started keeps resolving its filter over the whole table.

### A manual run's other writes by match, and a refused unique value (`-034` to `-041`)

An upsert, a batch update, a batch upsert and a batch delete name their records by a filter or a match field, and a run started by hand resolves it as its starter's `list` does: a hidden match is no match, so an upsert creates (`-035`) and a batch update item reports "matched no records" (`-036`); a match field or a filter field she may not read is refused before any record is looked up (`-035`, `-037`, `-038`).

A write the database refuses because another record already holds the value is a refusal like any other for the person who started the run (`-034`): the step fails with `Resource not found`, on the manual trigger, in the run detail its starter reads and in an MCP tool's result, alike whether she may read that record. The operator's run history keeps the write's own failure and the database's reason. The records API's `409` is a separate decision.

A loop carries what its items did (`-041`): it tells the starter what its item's step tells her, on the trigger, in the loop's error and in its `results`. The operator keeps the item's own failure.

### A manual run reads the records its starter reads (`-042` to `-045`)

A run started by hand reads as its starter (`-007`, `-014`): exactly the records, and on each the fields, she reads through the records API (DEC-699). On a table where a record showing her no field is closed to her (a table listed in `auth.scopeTables`, one declaring `permissions.fields`, or one holding a write-only field), that is the records a grant names with a role that reads a field. The run lists those, fails a read of any other as a missing one, and fails on the table as on one that does not exist when no grant admits a record. A record a grant admits reaches the run with the fields the granted role reads.

### An approver reads only the rows her records list admits (`-046`, `-047`)

What an approver is shown of a run is judged against what she may read through the records API (`-017` to `-019`). On a table where a record showing her no field is closed to her, that is the rows her records list admits: those a grant names, or none. A record step's output is judged row by row against that list (`-046`). An `ai` `agent` step is judged by every table its agent's role may read: it is within an approver's reach only when every one of them admits her every row, whatever columns the agent reads of it (`-047`).

### What starting a retried run answers (`-048` … `-050`)

A step that runs under a retry policy records its attempts, each with its error. The run detail shows the person who started the run each attempt as it shows the step: `Resource not found` where the write was refused for a value another record holds (`-048`). The answer she gets when she starts the run lists the same attempts under `output.attempts`, each reading the same way. The rule (DEC-2033): **the answer to starting a run shows its starter exactly what the run detail shows her**, on every road that answers one: the trigger, a page press, a replay (`-049`) and an automation's MCP tool (`-050`). The shown error is the step's, not the run's, so a step with `continueOnError` whose run goes on is answered the same way. An admin reads the whole on every road.

### Implementation References

- **Handlers**: `src/application/use-cases/automations/action-handlers/record/record.ts` (create, update), `read.ts` (read, list), `batch.ts`, `upsert.ts`
- **Sessions**: `src/application/use-cases/automations/build-guest-session.ts` (`buildSystemSession`, the actor of a run nobody started)
- **Authorship injection**: `src/infrastructure/database/table-queries/mutation-helpers/authorship-helpers.ts`
- **Schema**: `src/domain/models/app/automations/actions/record/create.ts`, `src/domain/models/app/automations/actions/record/update.ts`
- **Caller gate** (DEC-217, DEC-220): `src/application/use-cases/automations/action-handlers/record/caller-gate.ts` — every write of a hand-started run is authorised for its starter before any row is touched, and its many-to-many links are read as she reads them (-009, -010).
- **Reads as the starter** (-007, -014, -042 to -045): `src/application/use-cases/automations/action-handlers/run-read-admission.ts` narrows a hand-started run to the rows and fields the records API answers its starter, and `record/read-output.ts` shapes each record through the records API's own shaper. `{{step.record.<field>}}` templates read every field at the top level, beside `fields`.
- **Lookups through a hidden link** (-011, -013): `src/application/use-cases/tables/linked-row-visibility.ts`, shared with the records API
- **Banned starter** (-008, -012; DEC-220, DEC-221): `src/application/use-cases/automations/run/starter-standing.ts` — the check is the run's, made before its first step after a pause.
- **What an approver is shown** (-017 to -031, -046, -047): `src/application/use-cases/automations/run-step-reach.ts` judges, over what each step reads as `classifyStepRead` (`src/domain/models/app/automations/step-read-service.ts`) says it. The relay walk is bounded (`src/domain/models/app/automations/run-relay-service.ts`); past a bound the data is withheld. A replay copies the relay.
- **A refused unique value** (-034, -039, -041, -048 to -050): `src/application/use-cases/automations/action-handlers/record/write-failure.ts`, and `src/application/use-cases/automations/run/client-error.ts` for what the starter is shown
- **A call from a hand-started run** reads and writes as the starter (DEC-650): `APP-AUTOMATION-ACTION-AUTOMATION-CALL-014` in [../automation/call.md](../automation/call.md)
