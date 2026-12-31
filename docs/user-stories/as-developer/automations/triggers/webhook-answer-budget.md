# Webhook Trigger: The Answer Budget of a Synchronous Call

> **Feature Area**: Automations - Webhook Trigger
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` (no new key: `respondImmediately` absent or `false`)
> **E2E Specs**: `specs/automations/triggers/webhook-answer-budget.spec.ts`
> **Decision**: DEC-1794
> **Status**: `[x]` Complete **Parent story**: `US-AUTOMATIONS-TRIGGERS-WEBHOOK` (`webhook.md`)

## US-AUTOMATIONS-TRIGGERS-WEBHOOK-ANSWER-BUDGET: A synchronous webhook answers within its budget

**As a** developer whose webhook's caller waits for the run (`respondImmediately` off),
**I want to** have a slow run answered `202` with its id before the request deadline, and its writes kept,
**so that** a caller is never told "timed out" about a run that goes on, and a run never does half its work.

### Behaviour

A synchronous call waits for its run's answer only as long as the engine's answer budget: two seconds before the earlier of the idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`) and the request deadline (`API_TIMEOUT_MS`), so 8 seconds by default, never under 1 second. It is the budget a button press, the manual trigger and the MCP automation tool answer within.

- **A run that ends within the budget** is answered with its own response: its `webhook/response`, its `trigger.response`, or the default `{ id, status }`.
- **A run still going when the budget runs out** is answered `202` with `{ "id": "<id>", "runId": "<id>", "status": "running" }`, before the deadline could answer `504`. The run goes on, and its writes commit: the answer no longer stops them. Its outcome is read in its run history (`GET /api/automations/runs/{id}`) by whoever may read the run. A `webhook/response` step that runs after the `202` answers nobody; its output stays in the history (`-001`). This holds for a run that only reads and answers too: the run history otherwise keeps no such run of a trigger declaring no `history`, but one answered `202` is kept, so its id opens it (`-004`).
- **A call arriving while every slot of the automation is taken** (`concurrency.limit`) waits within the same budget: its run is recorded `queued` at once and never dropped. A run that gets its slot and ends in time answers its caller as if the slot had been free (`-003`); one still waiting when the budget runs out is answered `202` with `"status": "queued"` (`-002`). Past 100 waiting runs a call is still refused `503` with `Retry-After` at once and records no run (`APP-AUTOMATION-TRIGGER-WEBHOOK-034`), whatever the mode.
- **The budget is counted from the moment the run is dispatched**, after the request has waited its turn in the server's line (`SOVRIUM_MAX_ACTIVE_REQUESTS`), which the request deadline does not count either. Only the checks between the deadline's start and the dispatch (the session, the trigger's own guards) can eat into the two seconds of margin; should they take longer, the deadline answers in the budget's place, and the run's records are not written.
- **A caller that retries on `202` starts a second run.** The webhook trigger does not read `Idempotency-Key`; an integrator whose sender retries declares a `deduplicationKey`, which drops a repeat of the same event within its window.

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                                                                                                                                                      | Status |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-001        | A synchronous webhook whose run is still going when its answer budget runs out is answered `202` before the request deadline, with the run's `id`, `runId` and `status`, and the run goes on to write its record and complete, on PostgreSQL and SQLite                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-002        | A synchronous webhook called while every slot of its automation is taken by a run outlasting the budget waits its budget, then is answered `202` with its run's `id` and `status: "queued"`; the run waits its turn, writes its record and completes, on PostgreSQL and SQLite | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-003        | Calls sent together to a synchronous webhook above its concurrency limit, whose runs end within the budget, are each answered with their own run's response once a slot frees, on PostgreSQL and SQLite                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-004        | A synchronous webhook run that only reads and answers, still going when its budget runs out, is answered `202` and kept in the run history, where its id opens it once it completes, on PostgreSQL and SQLite                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-REGRESSION | A slow synchronous webhook is answered within its budget and its arrivals are filed, on PostgreSQL and SQLite                                                                                                                                                                  | ✅     |

### Competitive Analysis

| Platform                                      | Behaviour of a slow synchronous webhook                                                                   | Note                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Zapier (Catch Hook)                           | Answers at once; a "Return" step is not offered on the default hook                                       | Synchronous answers are not its model                                    |
| n8n (Webhook node, "When last node finishes") | Holds the call until the workflow ends; a timeout in front of it cuts the call while the workflow goes on | The caller cannot tell a cut call from a failure                         |
| Make (custom webhook + Webhook response)      | Holds the call for a limited time, then answers that the request was accepted while the scenario goes on  | The shape Sovrium follows, with the run's id so the caller can follow it |

### Inspiration Sources

- Make's webhook response time limit (a late answer becomes an acceptance).
- HTTP semantics: `202 Accepted` means the request was accepted for processing that has not completed.

### Implementation References

- `src/presentation/api/automations/webhook-dispatch.ts` (`dispatchSync`)
- `src/presentation/api/runtime/run-within-answer-budget.ts` and `run-answer-budget.ts` (the budget the other roads answer within)
