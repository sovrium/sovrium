# Code Read Models

> **Feature Area**: Pages - Data Loading
> **Schema**: `src/domain/models/app/read-models/read-model-code.ts` (the `code` kind), `src/domain/models/api/tables/read-models.ts` (the answer)
> **API Routes**: `GET /api/read-models/:name`, `GET /api/automations/runs`

## US-PAGES-DATA-LOADING-READ-MODELS-CODE-READ-MODELS: A read the declaration cannot say, written as code that can only read

> **Status**: `[x]` Complete. Decision DEC-1679.

**As a** developer whose page needs a figure the query vocabulary cannot express, such as a score across three tables with business rules,
**I want to** write that read in TypeScript, declaring the tables it reads,
**so that** it reads only as the reader, cannot write or call anything, fails loudly when it reads more than it declared, and costs a page view no run history.

### How It Works

```yaml
readModels:
  - name: account-health
    kind: code
    params:
      - { name: account, type: id, required: true }
    reads: [accounts, tickets, invoices]
    code: |
      async function execute(context) {
        const tickets = await context.actions.record.list({
          table: 'tickets',
          filter: { and: [{ field: 'account', operator: 'eq', value: context.params.account }] },
        })
        const open = tickets.records.filter((t) => t.fields.status !== 'closed').length
        return { account: context.params.account, open_tickets: open, health: open > 3 ? 'at risk' : 'healthy' }
      }
```

The function returns a list of rows, or one row. The bridge it runs on offers record reads only (`list`, `read`, `aggregate`), made **as the reader**: her table grants, row rules and field permissions apply to what the code sees, so it cannot answer a value she could not read.

| The code                                                                                                | Then                                                             |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| reads records of tables in `reads`                                                                      | answers its rows                                                 |
| reads a table `reads` does not name                                                                     | the run fails, naming the table                                  |
| creates, updates or deletes a record, calls `http`, an AI, an email, a connection or another automation | the run fails, naming the action, and nothing is written or sent |
| throws                                                                                                  | the run fails                                                    |

A failed run answers the sanitised error (`500`) and is kept in the run history in full, listed under the read model's name, which is why a read model may not share its name with an automation. A successful run leaves no row there: it is counted, never stored one per page view. Each run gets a fresh worker and the engine's own limits (10 seconds, 100 record reads, 10,000 rows and 4 MB of answer); there is no timeout, cache or freshness key. A run past a limit answers the reader the same sanitised `500` as a crash, and the kept run names the limit for the operator. Params are checked against their types before the code runs, and the code is type-checked against exactly `context.params` and the three record reads, so a write or an automation step's member is refused at `sovrium validate`.

The server runs a bounded number of code runs at once (its CPU cores, at least 2, or `SOVRIUM_CODE_READ_MODEL_CONCURRENCY`). A run that finds them all busy waits at most 2 seconds, then answers `503` with `Retry-After`; one caller holds at most 4 runs at once and a visitor's address 2, beyond which she is answered `429` with `Retry-After`; visitors together hold at most half the slots. A refused run never ran and keeps nothing. A failure repeated within the hour is kept once per read model and kind of failure, with how often it happened. The tables an answer names in its read set include those its rows reach through a lookup, a rollup or a label, which `reads` never has to list (DEC-1679 Amendment A2).

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                    | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-READ-MODELS-CODE-001        | A code read model answers the rows its function returns, given its params, and one row when the function returns a single object                                                                             | ✅     |
| API-READ-MODELS-CODE-002        | The records the code reads are the reader's: a member's answer counts only the tickets her row rule lets her read, and carries no field she may not read                                                     | ✅     |
| API-READ-MODELS-CODE-003        | Code that creates a record fails the run with a message naming the action, answers 500, and the record is not there                                                                                          | ✅     |
| API-READ-MODELS-CODE-004        | Code that calls `http` or an AI fails the run naming the action, and no request reaches the outside server                                                                                                   | ✅     |
| API-READ-MODELS-CODE-005        | Code that reads a table its `reads` does not name fails the run naming that table                                                                                                                            | ✅     |
| API-READ-MODELS-CODE-006        | A code read model whose tables the member may read none of answers her the same 404 as an unknown name, without running                                                                                      | ✅     |
| API-READ-MODELS-CODE-007        | A param of the wrong type is refused 400 naming it, and the code does not run                                                                                                                                | ✅     |
| API-READ-MODELS-CODE-008        | A successful run leaves no row in the run history, while a failed run is listed there under the read model's name with its error                                                                             | ✅     |
| API-READ-MODELS-CODE-009        | After a record of a table the code read is changed, the next read answers the change                                                                                                                         | ✅     |
| API-READ-MODELS-CODE-010        | `sovrium validate` refuses a code read model whose `reads` names a table that does not exist or whose name is an automation's, and a start refuses one whose code does not type-check, naming the read model | ✅     |
| API-READ-MODELS-CODE-011        | When every code run the server allows at once is taken, another read waits at most two seconds, then is answered 503 with Retry-After, long before the slot frees                                            | ✅     |
| API-READ-MODELS-CODE-012        | A visitor already holding two code runs is refused a third at once, 429 with Retry-After, and is answered again once her runs end                                                                            | ✅     |
| API-READ-MODELS-CODE-013        | A failure repeated within the hour keeps one run for the read model and kind of failure, whose occurrences count the repeats, while another read model's failure is kept on its own                          | ✅     |
| API-READ-MODELS-CODE-014        | `sovrium validate` refuses code calling a record write or reading an automation step's input, naming the read model and saying that a read model only reads records                                          | ✅     |
| API-READ-MODELS-CODE-015        | A code read model reaching a table only through a lookup names that table in its read set, and a write to it shows on the next read                                                                          | ✅     |
| API-READ-MODELS-CODE-016        | A run past the record-read limit answers the reader the same sanitised 500 as code that throws, and its kept run names the read model and the limit                                                          | ✅     |
| API-READ-MODELS-CODE-REGRESSION | Code reads as the reader, can only read, and fails loudly when it does anything else                                                                                                                         | ✅     |

### Recipe: people who may be there twice

An address book that lets a contact have no email cannot refuse a repeat, so the person who keeps it wants to see the records that look like the same one. That is a read, and the engine has it already: no option, no action and no criterion of its own.

```yaml
readModels:
  - name: contacts-possibly-twice
    kind: code
    reads: [contacts]
    code: |
      async function execute(context) {
        const { records } = await context.actions.record.list({
          table: 'contacts',
          fields: ['name', 'email', 'phone'],
          sort: [{ field: 'name' }],
          limit: 10000,
        })
        const contacts: Record<string, unknown>[] = records
        const plain = (value: unknown) =>
          String(value ?? '').normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
        const signs = [
          { why: 'Same name', of: (c: Record<string, unknown>) => plain(c.name) },
          { why: 'Same email', of: (c: Record<string, unknown>) => String(c.email ?? '').trim().toLowerCase() },
          { why: 'Same phone', of: (c: Record<string, unknown>) => String(c.phone ?? '').replace(/\D/g, '').slice(-9) },
        ]
        return signs.flatMap(({ why, of }) => {
          const groups = new Map<string, Record<string, unknown>[]>()
          for (const contact of contacts) {
            const key = of(contact)
            if (key !== '') groups.set(key, [...(groups.get(key) ?? []), contact])
          }
          return [...groups.values()]
            .filter((group) => group.length > 1)
            .flatMap((group) =>
              group.map((c) => ({ id: c.id, why, name: c.name, email: c.email, phone: c.phone }))
            )
        })
      }
pages:
  - name: twice
    path: /twice
    components:
      - type: table
        dataSource: { readModel: contacts-possibly-twice }
        columns:
          - { field: why, label: Why }
          - { field: name, label: Name }
          - { field: email, label: Email }
          - { field: phone, label: Phone }
        onRowClick: { action: openSheet, component: contact }
        emptyMessage: Nobody looks like somebody else.
      - type: sheet
        id: contact
        dataSource: { table: contacts }
```

Two contacts are listed when they share a name (case, accents, spaces and punctuation aside), an email, or the last nine digits of a phone number. Choosing a row opens that contact, where it is corrected or deleted. The list is read as the reader, so a contact she may not read neither shows nor counts, and it is read again after each write.

One read takes 10,000 records at most, and a run 10 seconds; a longer list is cut by name, so give the read model a param, such as the owner, beyond that. Joining two contacts into one is not covered: the person moves what is worth keeping, then deletes the other.

### Not in this story

- **The declarative kind**: [Query read models](query-read-models.md). Prefer it; code is for what it cannot say.
- **Caching the answer.** That is the read-set cache (ADR-070); DEC-1679 Amendment A2 point 3 fixes what an answer's read set must name before any answer is cached.
- **What a page draws when a read model's read is refused.** The component's usual failed-read state with its Retry.
- **A worker pool.** One fresh worker per run (ADR-050) unless that record is amended on a measured start-up over 50 ms at p95 in the compiled binary.
- **Where an operator sees the counts of successful runs.** The console has no read-model view.

### Implementation References

- **Decision**: DEC-1679 (Amendment A2 for the ceiling on runs at once, outside tables, the read set, repeated failures, the type context, the limits and the stripped worker); the read-only classification reuses DEC-1637's (`US-AUTOMATIONS-READ-ONLY-RUNS`).
- **Schema**: `src/domain/models/app/read-models/read-model-code.ts`; **wire contract**: `src/domain/models/api/tables/read-models.ts`.
- **Runner**: the code-step worker of the automations runtime, given a read-only bridge whose record reads go through the records read plan as the reader.
- **Inspiration**: Retool's JavaScript transformers (code over query results), Supabase's database functions declared `security_invoker` (code that runs as the caller).
- **E2E Spec**: `specs/pages/data-loading/read-models/code-read-models.spec.ts`
