# Read-Only Webhook Runs

> **Feature Area**: Automations - Run History
> **Schema**: `src/domain/models/app/automations/trigger/trigger-history.ts` (the `history` levels this story completes), `src/domain/models/api/admin/automations/pause.ts` (`unkeptRuns24h` on the catalog row)
> **API Routes**: `GET /api/automations/runs`, `GET /api/admin/automations`, `GET /api/admin/automations/overview`

## US-AUTOMATIONS-READ-ONLY-RUNS: A webhook run that only reads is counted, not kept

> **Status**: `[x]` Complete. Decision DEC-1637. A page whose data comes from a webhook automation runs it on every view; a full run with its steps stored for each view would be thousands of rows a day nobody reads one by one.

**As a** developer whose pages read their data through webhook automations,
**I want to** have a run that only read data and answered to be counted rather than stored,
**so that** a page view costs no run-history write, while every failure is still kept in full and I still see how often and how fast those runs went.

### How It Works

A run is **read-only** when everything it did was reading and answering: it read at least one record, and its steps only read records (`record` `list`, `read`, `aggregate`), ran code whose own calls only read records, checked conditions, or answered the webhook through a `webhook/response` step. A run that read no record (code that only computed) is kept, and so is a run with no `webhook/response` step: its default answer `{ id, status }` names the run, which must still open (DEC-1637 A1, A2). A run that created, updated or deleted a record, sent a message, called a connection or another automation, or asked an AI is not read-only. The engine decides this from what the run actually did, when it ends; nothing is declared.

| A webhook run that                                                                                                 | is                                                                                |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| was read-only and ended successfully, answering a status under 400                                                 | counted, not kept                                                                 |
| was read-only and ended successfully, answering a 4xx (the automation chose it, such as 404 for an unknown record) | counted as a client error, not kept                                               |
| answered a 5xx, failed, timed out, exhausted its retries or was cancelled                                          | kept in full, with its trigger data, its steps and its error, as every failure is |
| wrote, sent or called anything                                                                                     | kept as its trigger's `history` says (in full by default)                         |

**A trigger that reveals is always kept.** A webhook trigger that declares `revealWriteOnly` hands a stored secret to the machine that pulls it, so each of its runs is kept, read-only or not, as the trace of that disclosure; its write-only values stay masked in the run and its steps (DEC-1637 A6, `APP-TABLES-WRITE-ONLY-020`).

**A trigger's own `history` wins.** A webhook trigger that declares `history: full` keeps every run, read-only or not; `minimal` keeps the run without its steps. A trigger that declares nothing gets the behaviour above. `history: none` keeps no successful run, and its runs are counted too.

**What is counted.** For each automation, per hour: how many runs were counted, how many of them answered a 4xx, their total and their longest duration. The admin automations catalog (`GET /api/admin/automations`) shows the last 24 hours of it on each automation as `unkeptRuns24h`: `count`, `clientErrors`, `averageMs` and `slowestMs`, absent when there was none. The admin overview counts these runs among its routine runs (`routineRuns`, `routine_runs_24h`). The counts are kept as long as the run history keeps runs.

**While a run goes.** The run is written to the run history when it starts, as every run is, and a counted run is deleted when it ends: a run that hangs, or that a crash of the server interrupts, stays listed, and is closed as timed out or interrupted and alerted on like any other run. So a page view costs a write and a delete on the run history (DEC-1637 A3).

**What an operator does not have.** A counted run has no row: `GET /api/automations/runs` does not list it, it has no detail page, and it cannot be replayed. To look at one run in full, set `history: full` on the trigger while investigating.

**In the console.** The counts are served by the catalog read; the console's automation page does not draw them.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                          | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTOMATION-READ-RUNS-001        | A webhook run that only reads records and answers 200 leaves no row in the run history, while a run of a webhook automation that writes a record is listed                                                                         | ✅     |
| API-AUTOMATION-READ-RUNS-002        | After three read-only runs of one automation, two answering 200 and one answering 404, the admin automations catalog reports for it a count of 3, one client error, and an average no slower than its slowest run, both above zero | ✅     |
| API-AUTOMATION-READ-RUNS-003        | A read-only webhook run whose code step throws is kept with its steps and its error, and one whose answer is a 500 is kept too                                                                                                     | ✅     |
| API-AUTOMATION-READ-RUNS-004        | A webhook trigger that declares `history: full` keeps each of its read-only runs                                                                                                                                                   | ✅     |
| API-AUTOMATION-READ-RUNS-005        | The successful runs of a trigger declaring `history: none` are counted in the catalog, and the admin overview counts every counted run among its routine runs of the last 24 hours                                                 | ✅     |
| API-AUTOMATION-READ-RUNS-006        | A webhook run whose code step only computes and reads no record is kept, and so is a run that reads records but has no answer step, whose answer names a run the run history opens                                                 | ✅     |
| API-AUTOMATION-READ-RUNS-REGRESSION | Every criterion above holds in one journey                                                                                                                                                                                         | ✅     |

### Implementation Notes

- **Read-only is observed, not declared.** The run knows each step it ran and, for a code step, each action the code called. A run is read-only when all of them were reads, conditions or the webhook answer. Decided at the run's end, so the same automation can be read-only on one call and not on the next (a code step that writes only sometimes).
- **Where the count lives** is an internal table per automation per hour (count, client errors, total and maximum duration), on both database engines, swept with the run history's own retention.
- **A failure is never lost.** The first thing decided at the run's end is whether it failed; only a successful run can be counted instead of kept.
- **Confidential automations** follow the same rule: a counted run stores nothing of its values.

### Implementation References

- **Decision**: DEC-1637 (`docs/user-stories/decisions.md`)
- **History levels**: `src/domain/models/app/automations/trigger/trigger-history.ts`
- **Catalog contract**: `src/domain/models/api/admin/automations/pause.ts` (`automationCatalogItemSchema.unkeptRuns24h`)
- **Overview counts**: `src/application/use-cases/admin/automations-overview-tally.ts`
- **E2E Spec**: `specs/automations/read-only-runs.spec.ts`
