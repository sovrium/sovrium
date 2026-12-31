# Record Actions: a stated bound on one batch

> **Feature Area**: Automations - Actions (Record)
> **Schema**: `src/domain/models/app/automations/actions/record/batch-create.ts`
> **E2E Specs**: none yet (planned)
> **Status**: `[ ]` Not Started — planned, no schema change and no spec yet.

---

## Context

**The need.** A log ingest writes every line of one OTLP request with one `record/batchCreate`. An exporter batches 512 lines by default and a client may send more, so an app has to cap the batch itself, guessing a number by analogy with the records API, because the action states none.

**What exists.**

- `record/batchCreate` takes `items` (or the older `records`) and `continueOnItemError`; `batchUpdate` and `batchUpsert` take `items` the same way. None states a maximum, in its schema or in its handler (`actions/record/batch-*.ts`, `action-handlers/record/batch.ts`, which writes item by item).
- `record/batchDelete` does state one: an optional `limit` from 1 to 10 000 (`batch-delete.ts`).
- The records API's batch routes refuse more than 1000 records with a `413` (`batch-routes.ts`, `batch-permission-helpers.ts`, documented in `api-reference.docs.md`).
- The bound that applies today is therefore implicit: the run's duration, the run log's step output (every item's result is recorded unless the trigger keeps `history: 'minimal'`) and the database's own limits.

**The irreducible gap.** A number an author can read before sizing an ingest, enforced where it is read. No new option is needed to state it.

**Options (not decided yet).**

1. **The records API's 1000, refused before any write.** A resolved list longer than 1000 fails the step, naming the action, the count and the bound; nothing is written. One number across the HTTP batch and the automation batch. The author splits with `loop` or caps in a `code` step.
2. **A larger automation bound (for example 10 000, `batchDelete`'s)**, on the grounds that a run is not a request. Costs a run log that can hold ten thousand item results.
3. **No bound, documented chunking.** The engine writes in chunks of 1000 inside one step. Removes the author's work and hides the cost.

The recommendation is option 1: it is the bound users already meet on the records API, it fails loudly before any partial write, and it makes an app's own cap a restatement rather than a guess.

---

## US-AUTOMATIONS-ACTIONS-RECORD-BATCH-SIZE-BOUND: A batch record step states how many items it accepts

**As a** developer writing an automation that stores what a caller sends — log lines, imported rows, webhook payloads,
**I want to** know how many items one batch step accepts, and have a larger batch refused before anything is written,
**so that** I size my ingest once, and a burst never leaves a half-written batch I have to reconcile.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                       | Status |
| --------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | A `batchCreate` of exactly the bound writes every item                                                          | [ ]    |
| _planned_ | A `batchCreate` of one item more fails the step, naming the action, the count and the bound, and writes nothing | [ ]    |
| _planned_ | `batchUpdate` and `batchUpsert` apply the same bound in the same way                                            | [ ]    |
| _planned_ | `continueOnItemError` does not let a batch over the bound write its first items                                 | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/batch-create.ts` (and `batch-update.ts`, `batch-upsert.ts`; `batch-delete.ts` for the existing `limit`)
- **Handler**: `src/application/use-cases/automations/action-handlers/record/batch.ts`
- **The records API bound to align with**: `src/presentation/api/tables/batch-routes.ts`, `src/presentation/api/openapi/api-reference.docs.md`
- **The action's own story**: `batch-create.md` in this directory
