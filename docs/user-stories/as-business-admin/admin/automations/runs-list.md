# US-ADMIN-AUTOMATIONS-RUNS-LIST: List automation runs with operator-grade extras

> **Feature Area**: Admin Dashboard API — Automations
> **Schemas**:
>
> - API — `src/domain/models/api/admin/automations/runs-list.ts`
> - API shared (`_admin` envelope) — `src/domain/models/api/admin/envelope/admin-envelope.ts`
> - API shared (cursor pagination) — `src/domain/models/api/cursor-pagination.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`automation.runs.list.queried`, `automation.runs.detail.queried`)
> - Public counterpart (extended, never duplicated) — `src/domain/models/api/automations/automations.ts` (`runSchema`)
> - Route handler — `src/presentation/api/admin/automations-routes.ts`
>
> **API Routes**:
>
> - `GET /api/admin/automations/runs`
> - `GET /api/admin/automations/runs/:runId`
>
> **E2E Specs**: `specs/admin/automations/runs-list.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`GET /api/admin/automations/runs` lists automation runs for an operator, and `GET /api/admin/automations/runs/:runId` reads one. Three rules shape both, and the other admin lists share them:

1. **D2** — the `?include_deleted` parameter, `false` by default, which four admin lists declare: automation runs, forms, form submissions and buckets. Only the form submissions list honours it. On this list it changes nothing: a run is never soft-deleted (`automation_runs` has no `deleted_at` column), so `true`, `false` and no parameter answer the same runs, and sending it is never a 400.
2. **D3** — the `_admin` envelope namespace. Every item in the response carries a `_admin: { lastModifiedBy, deletedAt }` block (plus optional `metadata` for domain-specific extras). The shape is defined once in `src/domain/models/api/admin/envelope/admin-envelope.ts` and extends the public run schema.
3. **Per-endpoint audit codes** — `automation.runs.list.queried` and `automation.runs.detail.queried`, so the audit log distinguishes "operator scrolled through the list" from "operator drilled into a specific run" (D10).

### Why the list and the detail are one story

The detail endpoint shares the same `_admin` envelope shape, the same admin tiers, and the same logic for resolving `auditTrailCount` per row. The answer to "how do I drill from the list into a single run?" is the same `_admin.auditTrailCount` link in both shapes.

### Vision alignment (docs/vision/VISION.md)

Operators must be able to answer "which automation runs failed in the last hour, and which actor last touched them?" in a single round-trip. Sovrium's automation engine produces side effects against tables, webhooks, and external services; operators triaging a flaky integration need to see, at a glance, **(a)** which runs failed, **(b)** how many audit-log entries each run produced, and **(c)** who last interacted with the run. This endpoint is that view, and the detail endpoint is the drill-down with the per-run step trace.

---

## US-ADMIN-AUTOMATIONS-RUNS-LIST: List automation runs with operator-grade extras

> **Three personas** — same endpoint, three role contexts. RBAC tiers are set by ADR-012; the operator and auditor tiers read the identical response shape.

**As a** Sovrium admin, **I want to** list automation runs with cursor pagination, filter by status / automation name / time window, and read the operator-grade `_admin` block on every item, **so that** I can decide which run to drill into without opening the audit log in a second tab.

**As a** Sovrium operator, **I want to** read the same list and per-run detail, **so that** I can include automation incident summaries in on-call handoffs, retry the right run by id, and confirm at a glance which actor last interacted with each run.

**As a** Sovrium auditor, **I want to** read the same shape my admins and operators see, **so that** my SOC2 / GDPR review documentation reflects the exact set of runs that produced the audit-log entries I am cross-checking. A run is never soft-deleted, so `?include_deleted=true` answers the same list; a run past its retention is gone from both.

### API Contract

| Endpoint                             | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------ | ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/automations/runs`        | GET    | admin / operator | Returns the canonical `AutomationsRunsListResponse` shape (cursor-paginated, items extended with `_admin`). Anti-enumeration 404 for any non-admin tier or unauthenticated. `Cache-Control: no-store` (cursor-paginated; per ADR-012 §"Cache-Control conventions"). Emits `automation.runs.list.queried` audit event on success per HTTP call (one emit, NOT one-per-cursor). Accepts cursor pagination (`?cursor`, `?limit` 1..200 default 50), filter (`?status`, `?automationName`, `?triggerName`, `?automationId`, `?from`, `?to`), and `?include_deleted`, accepted without a 400 and without effect (runs are never soft-deleted). The endpoint runs in both runtime modes (`postgres` and `sqlite-aio`). |
| `/api/admin/automations/runs/:runId` | GET    | admin / operator | Returns a single `AutomationRunAdminItem`. 404 for any non-admin tier, unauthenticated, or when the run id does not exist (the same anti-enumeration contract as the list — operators do not see a 403 or 401 for a run they cannot access). Emits `automation.runs.detail.queried`. `Cache-Control: no-store`.                                                                                                                                                                                                                                                                                                                                                                                                  |

### Response shape — list

```jsonc
{
  "items": [
    {
      // ── public fields (extended verbatim from runSchema) ────────────────
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "automationName": "send-welcome",
      "status": "completed",
      "triggerType": "webhook",
      "triggerData": { "email": "alice@example.com" },
      "startedAt": "2026-05-09T10:00:00.000Z",
      "completedAt": "2026-05-09T10:00:01.234Z",
      "durationMs": 1234,
      "attempt": 1,
      "error": null,
      // ── operator extras ─────────────────────────────────────────────────
      "_admin": {
        "auditTrailCount": 3,
        "lastModifiedBy": {
          "id": "usr_op_001",
          "type": "user",
          "role": "operator",
          "email": "ops@example.com",
        },
        "deletedAt": null,
      },
    },
    // ... up to ?limit (default 50) more items
  ],
  "nextCursor": "eyJ0aW1lc3RhbXAiOjE3NDY3ODc2MDAwMDAsImlkIjoiNTUwZTg0MDAtZTI5Yi00MWQ0LWE3MTYifQ==",
}
```

| Field                            | Type                              | Source                                                                                                                  | Constraint                                                                                                                |
| -------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `items`                          | array of `AutomationRunAdminItem` | Cursor-paginated subset of `automation_runs` rows                                                                       | Length ≤ `?limit` (default 50, max 200). Ordered descending by `startedAt`, ascending by `id` for ties (cursor stability) |
| `items[].id`                     | UUID string                       | `automation_runs.id`                                                                                                    | Public schema field — extended verbatim                                                                                   |
| `items[].automationName`         | string                            | Joined from `automation_definitions.name`                                                                               | Public schema field — extended verbatim                                                                                   |
| `items[].status`                 | enum                              | `automation_runs.status` (one of `pending` / `running` / `completed` / `failed` / `skipped` / `cancelled` / `retrying`) | Public schema field — extended verbatim                                                                                   |
| `items[].triggerType`            | string                            | Resolved from the app schema's `automations[].trigger.type`                                                             | Public schema field — extended verbatim                                                                                   |
| `items[].triggerData`            | unknown / null                    | `automation_runs.trigger_data` (JSONB)                                                                                  | Public schema field — extended verbatim                                                                                   |
| `items[].startedAt`              | ISO 8601 datetime                 | `automation_runs.started_at`                                                                                            | Public schema field — extended verbatim                                                                                   |
| `items[].completedAt`            | ISO 8601 datetime / null          | `automation_runs.completed_at`                                                                                          | Public schema field — extended verbatim                                                                                   |
| `items[].durationMs`             | non-negative int / null           | `automation_runs.duration_ms`                                                                                           | Public schema field — extended verbatim                                                                                   |
| `items[].attempt`                | positive int                      | `automation_runs.attempt`                                                                                               | Public schema field — extended verbatim                                                                                   |
| `items[].error`                  | string / null                     | `automation_runs.error`                                                                                                 | Public schema field — extended verbatim                                                                                   |
| `items[]._admin.auditTrailCount` | non-negative int                  | `count(*) over audit_log where resource.type = 'automation.run' and resource.id = items[].id`                           | Same shape across every admin endpoint with a public counterpart                                                          |
| `items[]._admin.lastModifiedBy`  | `actorSchema` / null              | Latest mutating audit-log row's `actor` block                                                                           | null when the run has not been mutated since creation (creation actor is logged on the audit trail, not echoed here)      |
| `items[]._admin.deletedAt`       | ISO 8601 datetime / null          | — (`automation_runs` has no such column)                                                                                | Always present in the response, and always `null`: a run is never soft-deleted.                                           |
| `items[]._admin.metadata`        | record / undefined                | Domain-specific extras (omitted for runs)                                                                               | The runs list does not surface metadata                                                                                   |
| `nextCursor`                     | opaque base64 string / null       | Encoded `(startedAt, id)` tuple of the last item                                                                        | `null` signals stream end. Non-null is opaque — clients must NOT parse it (per `cursor-pagination.ts` contract)           |

### Response shape — detail (single item, same `_admin` envelope)

```jsonc
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "automationName": "send-welcome",
  "status": "completed",
  "triggerType": "webhook",
  "triggerData": { "email": "alice@example.com" },
  "startedAt": "2026-05-09T10:00:00.000Z",
  "completedAt": "2026-05-09T10:00:01.234Z",
  "durationMs": 1234,
  "attempt": 1,
  "error": null,
  "_admin": {
    "auditTrailCount": 3,
    "lastModifiedBy": {
      "id": "usr_op_001",
      "type": "user",
      "role": "operator",
      "email": "ops@example.com",
    },
    "deletedAt": null,
  },
}
```

The detail endpoint is structurally identical to a single list item; the OpenAPI doc names it `AutomationsRunsDetailResponse` so client SDKs differentiate the two response surfaces, but the runtime types are equal.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-AUTOMATIONS-RUNS-LIST-001          | `admin` role receives 200 with the canonical cursor envelope (parses against `automationsRunsListResponseSchema`)                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-002          | `operator` role receives 200 with the same canonical shape                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-004          | Unauthenticated caller receives 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-005          | Cursor pagination round-trips: first page returns `nextCursor`, applying that cursor returns the next batch, and the final page returns `nextCursor: null`                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-006          | `?status=failed` returns only items whose `status` field equals `failed`                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-007          | `?automationName=<name>` scopes the response to runs of one automation; mixing it with `?status=` AND-combines                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-008          | Every item carries `_admin: { lastModifiedBy, deletedAt }`, the **D3 lock**. Field names match the canonical block exactly; `auditTrailCount >= 0`; `deletedAt` is null on every run                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-009          | `?include_deleted=false` is accepted without a 400 and answers the same list as no parameter: the same runs, in the same order, with the same `total`                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-010          | `?include_deleted=true` is accepted without a 400 and changes nothing: the same runs, in the same order, with the same `total`, every `_admin.deletedAt` null, because a run is never soft-deleted                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-011          | Each successful list call emits exactly one `automation.runs.list.queried` audit-log entry per HTTP call (NOT one-per-cursor) with `resource.type='automation.run'`, severity `info`, result `success`                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-012          | `GET /api/admin/automations/runs/:runId` returns a single item with the same `_admin` block; emits `automation.runs.detail.queried` once per call; returns 404 for unknown ids (anti-enum)                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-013          | `?q=` finds a run that lies beyond the first page: the search runs over the whole history, not over the page the client holds                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-014          | `?q=` matches the failure `error` text, a column the grid never renders, and the response echoes `appliedQuery` so the client suppresses its own filter                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-015          | `appliedQuery` is present on every response and `null` when no term applied; empty and whitespace-only terms mean "no search"; a real term is echoed trimmed                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-016          | `?q=` composes with `?status` as AND rather than replacing it, and a term matching nothing returns an empty page rather than the unfiltered history                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-017          | Run `status` is NOT part of the free-text haystack: it has its own `?status` filter, so `?q=completed` matches nothing                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-018          | A member caller still receives the anti-enumeration 404 when `?q=` is present: a new query parameter opens no new path                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-019          | The run detail gives every step a `logs` array: what a code step wrote, in call order, as `{ level, message }` entries; a step that logged nothing has an empty array; and a stored entry that is not a `{ level, message }` pair is dropped rather than failing the read                                                                                                                                                                                      | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-020          | `?triggerName=<name>` scopes the list to runs started by the trigger of that name (the trigger's own `name`, else its type) and AND-combines with `?automationName=`; a webhook named `warehouse` is not found by `?triggerName=webhook`                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-021          | A run started by a record or comment trigger names the record it concerns as `recordTable` and `recordId` (the trigger's declared table and the record id from the run's own payload) on the list and on the detail; a run started any other way carries both as `null`                                                                                                                                                                                        | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-022          | Every run carries `stepsRun`, the number of top-level steps it ran (finished or failed, a skipped step not counted), and `stepCount`, the number of top-level steps its automation declares today, so a run that failed on its second of three steps reads 2 of 3; `stepCount` is `null` once the automation is no longer declared                                                                                                                             | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-023          | Every run also carries `stepsLabel`, the same progress as one reading built on the server in the operator's language (`2 of 3` in English, `2 sur 3` in French), or just the number of steps that ran (`2`) once the automation is no longer declared; the operator's language is their account language, else their `sovrium_language` preference, and English otherwise; `stepsRun` and `stepCount` stay on the row, and the detail carries the same reading | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-024          | An operator whose account language is French, with no `sovrium_language` cookie, reads a run that stopped on its second of three steps as `2 sur 3`, on the list and on the detail. The account language alone names the language                                                                                                                                                                                                                              | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-025          | The account language wins over a conflicting `sovrium_language` cookie: an operator whose account is French and whose browser remembers English reads `2 sur 3`, not `2 of 3`                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-026          | The run detail names the automation as `automationLabel` (its declared `label`, else its `name` made readable) beside `automationName`, and each step as `label`: the step's declared `label`, else its `name` made readable                                                                                                                                                                                                                                   | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-027          | On Runs › History the automation and status filters are toolbar facets on the search box's row: each keeps its accessible name (`Filter by automation`, `Filter by status`) with its caption not painted, draws a dashed border, and sits on the search box's row at 1440px; the trigger filter keeps its name (`Filter by trigger`) in the panel the Filters button opens; choosing a status still narrows the grid                                           | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-028          | On Runs › History the Duration cell is set in the console's sans face, the same as Started, never a monospace face, with tabular figures (`font-variant-numeric: tabular-nums`)                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-029          | The run detail of a failed run says whose fault it is as `failureKind`: `defect` for a run the engine stopped on an internal error, the one run whose report read answers an address, and `step` for a run that failed on its own step, whose report read answers 404; a run that completed carries no `failureKind`                                                                                                                                           | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-030          | A schedule an operator starts by hand reads its schedule followed by ` · run on demand` as its `triggerLabel` (`Schedule · daily 03:00 · run on demand`, ` · lancée à la demande` in French), and every run carries `invokedOnDemand`, true exactly when it was started by hand, on the list and on the detail; a run its own trigger started keeps its reading                                                                                                | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-031          | `?onDemand=true` keeps only the runs started by hand and `?onDemand=false` only the others; either AND-combines with `?automationName=`, and any other value is a 400                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-032          | A run that failed on one of its steps names that step in `failedStep`, beside `failureKind`: its `index` and its `label`, as the steps list carries them; a completed run carries `failedStep: null`                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-033          | Every step of the run detail carries `startedAt` and `completedAt` (ISO 8601 instants) and `durationMs` (a whole number of milliseconds), read from the step's own record: each step ends no earlier than it starts, the next step starts once it has ended, every step lies inside the run, and a step that failed is timed like one that finished                                                                                                            | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-034          | `?from=` and `?to=` take a calendar day (`2026-10-17`) as well as an ISO 8601 date-time: a day `from` starts at the first instant of that day and a day `to` runs through its last, both days included, so `?from=2026-10-17&to=2026-10-17` answers exactly that day's runs; a date-time `to` stays exclusive, and a period ending before it starts is a 400                                                                                                   | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-035          | A calendar day is counted in the operator timezone: with `SOVRIUM_TIMEZONE=Europe/Paris`, `?from=2026-10-17&to=2026-10-17` answers the runs started on the 17th on a Paris clock, from 22:00 UTC on the 16th up to 22:00 UTC on the 17th                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-036          | The step a run failed on carries `number` in `failedStep`, beside its zero-based `index` and its `label`: the step counted from 1 among the run's top-level steps, so the second of three reads `{ index: 1, number: 2 }`                                                                                                                                                                                                                                      | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-037          | With no `?routine`, the history leaves out the completed runs of a trigger declared `history: minimal`, `total` counts what remains and the response echoes `appliedRoutine: false`; `?routine=true` lists them with `appliedRoutine: true`; the public `GET /api/automations/runs` still lists every run                                                                                                                                                      | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-038          | A failed run is never routine: the default history lists the failures of a `minimal` trigger and of a `history: none` trigger, `?status=failed` finds them with routine runs hidden, and `counts.failed` counts them                                                                                                                                                                                                                                           | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-039          | The completed runs of a schedule firing every minute are routine and those of a quarter-hourly schedule are not; a run of the every-minute schedule that failed, or that an operator started by hand, stays in the default history                                                                                                                                                                                                                             | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-040          | `?routine` takes exactly `true` or `false`, any other value is a 400, and a signed-out caller passing `?routine=true` still receives the anti-enumeration 404                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-041          | Runs › History hides routine runs behind a `Show routine runs` switch, off by default; turning it on lists them and writes the choice in the page address, and a reload keeps it on                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-042          | `?submissionId` keeps exactly the runs one form submission started (the run of a `form` trigger for that submission and the run a record trigger started for the record it created, the runs its `_admin.runCount` counts), never another submission's, AND-combined with the other filters; an id that names no submission reads an empty page, never a 400                                                                                                   | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-043          | `?q=` searches the failure text as the list shows it: a password the list shows as `***`, or a part of it, finds no run and is not counted, while the words around it find the run                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION   | Operator workflow: list → drill into one run via the detail endpoint → audit log shows BOTH `automation.runs.list.queried` AND `automation.runs.detail.queried` entries scoped to the operator's actor id                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION-4 | An operator narrows the run history to the runs one trigger started                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                                   | Spec file                                   |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| ADMIN-AUTOMATIONS-RUNS-LIST-001 .. ADMIN-AUTOMATIONS-RUNS-LIST-043 + ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION(-4) | `specs/admin/automations/runs-list.spec.ts` |

### Server-side run search (`?q=`) — AC13..AC18

`?q=` matches the run's `automationName` and its failure `error` message, case-insensitively, as a literal substring, over the whole history — not over the one page a grid holds, where a run further down would read as absent. `error` is **not a rendered column** (the grid shows Automation / Status / Started / Duration), which is why the response echoes `appliedQuery`: a client that re-ran its own filter over the visible cells would discard the very row the server matched.

The failure text searched is the one the reader is shown (`-043`): what the list replaces with `***` is not found by its value.

Deliberately excluded from the haystack, each for its own reason: `status` (it has `?status` and a dedicated combobox — folding it in would make `?q=failed` return every failed run, burying the one the operator wanted, and the cell is client-localized so a text match would agree only by accident); `startedAt` (bounded by `?from`/`?to`); `triggerData` (an unbounded JSON blob whose text form differs per dialect); `id` (the detail endpoint addresses runs by id exactly).

### Step logs on the detail (`steps[].logs`) — AC19

The admin step row carries what a code step wrote with `context.log`, masked and capped, as the public run read (`GET /api/automations/runs/:id`) does, and three rules make it safe to
draw from config without a gate:

- **Always an array.** A step that logged nothing — or any step that is not a
  code step — carries `[]`, never an absent key and never `null`. A console lists
  the entries and shows its own "nothing logged" line on an empty list; a missing
  key would make it tell those two cases apart with a gate it cannot author.
- **Facts, not a rendering.** Each entry is the stored `{ level, message }` pair
  — `level` is the engine's word (`debug`, `info`, `warn`, `error`) and
  `message` is the stored text, already masked. No pre-composed line (DEC-117).
- **A malformed stored entry is dropped, not fatal.** The column is JSON written
  by the engine, but it is persisted data a read must survive: an entry that is
  not an object with a known `level` and a string `message` is left out, and the
  rest of the step's entries are returned in order. Failing the whole read would
  take the run's detail page down over one bad row.

### Routine runs (`?routine`) — AC37..AC41

Decided in [DEC-896](../../../decisions.md). A busy app's history is mostly ticks:
an app with a few every-minute schedules writes tens of thousands of runs a day,
almost all from triggers declared `history: minimal`, so one failed run is a row
among thousands. The admin history leaves the **routine** runs out by default.

- **Routine** = started by a trigger declaring `history: minimal` or `history: none`,
  or by a schedule whose expression fires every minute or more often (the shortest
  gap between two fires is one minute or less, a six-field expression with seconds
  included), read from the configuration as it is now.
- **Never routine**, whatever the trigger: a run that failed, timed out, exhausted
  its retries, completed with errors, was cancelled or rejected, or waits on an
  approval or a delay — and a run an operator started by hand
  (`invokedOnDemand: true`). The switch hides noise, never failures.
- **`?routine=true`** lists every run; absent or `false` leaves routine runs out.
  The response echoes `appliedRoutine`. Other filters AND-combine and never bring a
  routine run back on their own; `total`, `counts` and `resultSummary` count the
  runs listed.
- **The public `GET /api/automations/runs`** takes no such parameter and lists every run.
- **The console's switch is page state, not a preference**: off on every visit, and
  mirrored in the address (`?automation-runs-filter.routine=true`) so a reload or a
  shared link opens the same way. Nothing is stored per operator.

### Implementation References

- **API Schema (list)**: `src/domain/models/api/admin/automations/runs-list.ts`
- **API Shared (`_admin` envelope)**: `src/domain/models/api/admin/envelope/admin-envelope.ts`
- **API Shared (cursor pagination)**: `src/domain/models/api/cursor-pagination.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`automation.runs.list.queried`, `automation.runs.detail.queried`)
- **Public counterpart (extended, never duplicated)**: `src/domain/models/api/automations/automations.ts` (`runSchema`)
- **Route handler**: `src/presentation/api/admin/automations-routes.ts`
- **E2E Spec**: `specs/admin/automations/runs-list.spec.ts`

---

## Out of scope

- **Retrying or cancelling a run** — this story is read-only.
- **The console's Runs page** — [`US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS`](../console/dashboard/automations-runs.md).
- **A live stream of run state changes.**
- **The public `/api/automations/runs`** — a parallel surface with its own pagination (`?page` / `?pageSize`). The admin item extends the same `runSchema`, so an edit to that schema reaches both.

---

## Implementation Notes

- **`_admin` envelope is shared**: `adminEnvelopeSchema` is exported from `envelope/admin-envelope.ts` and reused by every admin list. No story re-declares it — domain-specific extras nest under `_admin.metadata.*`.
- **Schema reuse from the public counterpart**: the admin item extends `runSchema`. **Do not duplicate the canonical fields here.**
- **Cursor pagination contract**: `?cursor` is opaque base64 — clients must NOT parse it. Cursor stability requires sorting by `(started_at DESC, id ASC)`: ties on `started_at` are broken by `id` so the same row never appears on two consecutive pages.
- **Audit emit**: a single `automation.runs.list.queried` event is emitted per HTTP call.
- **`?include_deleted` is accepted and changes nothing**: the `automation_runs` table has no `deleted_at` column and nothing soft-deletes a run; a run past its retention is removed for good. The parameter is decoded, never refused, and never reaches the read.
- **Detail endpoint returns 404 on unknown id (anti-enum)**: NOT 400, NOT 403. The 404 contract matches the list endpoint's.
- **`Cache-Control: no-store`** on the list and on the detail: neither answer is kept.
- **Both engines**: the list and the detail answer the same on SQLite and PostgreSQL.
- **`auditTrailCount`** is a `count(*)` over `audit_log` filtered by `resource.id`, on the `(resource_type, resource_id)` index; the page size caps it at 200 rows.

---

## Resolved decisions

| #   | Decision                                                                                                                                                                                                                              | Source                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| D2  | `?include_deleted`, `false` by default, is declared by four admin lists: automation runs, forms, form submissions and buckets. Only the form submissions list honours it; here it has no effect, because a run is never soft-deleted. | ADR-012 D2                             |
| D3  | `_admin` namespace shape — `{ lastModifiedBy, deletedAt, metadata? }`, on every admin endpoint with a public counterpart. Domain-specific extras nest under `_admin.metadata.*`, never alongside the canonical fields.                | ADR-012 D3                             |
| C1  | RBAC: `auditor` is the minimum tier — read is allowed for all three admin tiers (list AND detail).                                                                                                                                    | ADR-012 §"RBAC tier per endpoint type" |
| C2  | Anti-enumeration 404 for non-admin tiers, unauthenticated callers, AND unknown run ids on the detail endpoint                                                                                                                         | ADR-012                                |
| C3  | `Cache-Control: no-store` on the list and on the detail                                                                                                                                                                               | Cache-Control conventions              |
| C4  | Action codes `automation.runs.list.queried` AND `automation.runs.detail.queried`                                                                                                                                                      | ADR-012 D10 (per-endpoint codes only)  |
| C5  | Cursor pagination from `src/domain/models/api/cursor-pagination.ts` — opaque base64 cursor, `nextCursor: null` signals stream end. Limit 1..200, default 50.                                                                          | cursor-pagination.ts contract          |
| C6  | The admin item extends `runSchema`. NEVER redefine the canonical fields.                                                                                                                                                              | Schema reuse across public/admin       |
