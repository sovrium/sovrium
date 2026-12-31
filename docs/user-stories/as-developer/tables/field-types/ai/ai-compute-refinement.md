# AI-Compute Field Refinement (Two-Phase: Baseline-then-Refined)

> **Feature Area**: Tables - Field Types - AI - Compute Refinement (cross-dialect)
> **Schema**: `src/domain/models/app/tables/`
> **E2E Specs**: `specs/tables/field-types/ai/ai-compute-refinement.spec.ts`,
> `specs/tables/field-types/ai/ai-compute-user-override-clears-status.spec.ts`,
> `specs/tables/field-types/ai/ai-compute-baseline-bulk-write.spec.ts`

---

## US-TABLES-FIELD-TYPES-AI-AI-COMPUTE-REFINEMENT: AI-Compute Field Refinement

**As a** developer,
**I want to** have AI-compute fields write a guaranteed deterministic baseline synchronously and then refine it with the real AI provider asynchronously,
**so that** records are never empty immediately after a write (on either database engine), yet still converge to a genuinely AI-generated value when a provider is configured — without re-firing automations or webhooks.

> **Status**: Complete for the criteria below (DEC-030).

### The two-phase contract

1. **Baseline (synchronous, guaranteed)** — a deterministic value computed
   locally inside the same write-transaction on BOTH dialects. It is the FINAL
   value when AI is disabled/unreachable.
2. **Refinement (async, best-effort)** — a shared worker calls the real AI
   provider and writes the result back, refining the baseline, respecting manual
   user overrides, origin-marked so realtime broadcasts it but
   automations/webhooks do NOT re-fire.

### Observable signal (the only thing specs poll)

The record API response carries a gated `_aiCompute` projection — never raced on the value:

```jsonc
{
  "id": 1,
  "fields": { "summary": "AI refined: ..." },
  // gated projection — present only for tables with AI-compute fields
  "_aiCompute": { "summary": { "status": "refined" } },
}
```

`status` is one of `pending` | `refined` | `failed` | `skipped`; an optional
`error` string accompanies `failed`. Non-AI tables carry NO `_aiCompute` block.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                  | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-REFINE-001   | Baseline present immediately in the create response; signal reaches `refined`; stored value becomes the provider refinement; exactly one provider call                     | ✅     |
| APP-TABLES-FIELD-AI-REFINE-002   | A user-set value at insert is preserved: the worker marks `skipped` and never clobbers the manual value                                                                    | ✅     |
| APP-TABLES-FIELD-AI-REFINE-003   | A user edit made between baseline and refinement is preserved (worker override re-check marks `skipped`/`failed`)                                                          | ✅     |
| APP-TABLES-FIELD-AI-REFINE-004   | The refinement write-back starts no `update` automation and owes no webhook delivery: only the user's edit, and any write an automation then makes, are delivered          | ✅     |
| APP-TABLES-FIELD-AI-REFINE-005   | Provider failure marks `failed`, baseline is the final stored value, and no 5xx is surfaced to the original write                                                          | ✅     |
| APP-TABLES-FIELD-AI-REFINE-006   | The `_aiCompute` signal lifecycle is observable and well-formed; gated off for non-AI tables                                                                               | ✅     |
| APP-TABLES-FIELD-AI-REFINE-007   | `ai-sentiment` refines into the structured `{ label, score }` shape                                                                                                        | ✅     |
| APP-TABLES-FIELD-AI-REFINE-008   | `ai-extract` refines into the structured JSON shape (one key per requested property)                                                                                       | ✅     |
| APP-TABLES-FIELD-AI-REFINE-009   | On PostgreSQL a long product description written in Japanese is saved and translated whole, whatever its length in bytes                                                   | ✅     |
| APP-TABLES-FIELD-AI-REFINE-010   | A read that reports a field `refined` carries the refined value, never the earlier one, for a single record and in a list, on both engines                                 | ✅     |
| APP-TABLES-FIELD-AI-REFINE-011   | When the source changes during a refinement, the field ends refined from the latest source; the earlier refinement writes nothing, on both engines                         | ✅     |
| APP-TABLES-FIELD-AI-REFINE-012   | After a write changes the source, no read reports the field `refined` until it holds the refinement of the new source, on both engines                                     | ✅     |
| APP-TABLES-FIELD-AI-REFINE-013   | An automation step that reads a record reports a field `refined` only with its refined value                                                                               | ✅     |
| APP-TABLES-FIELD-AI-REFINE-014   | The provider receives number, decimal, checkbox and date sources as the record shows them, on both engines                                                                 | ✅     |
| APP-TABLES-FIELD-AI-REFINE-015   | An upsert, an import that overwrites and an automation update step that change the source mark the field like any other write, on both engines                             | ✅     |
| APP-TABLES-FIELD-AI-REFINE-016   | At start, a mark on a field switched to `manual` is settled `skipped`, and one on a deleted record is not refined, without a provider call                                 | ✅     |
| APP-TABLES-FIELD-AI-REFINE-017   | With no AI provider configured, a read reports an AI field `failed` for want of a provider, never `pending`, on both engines                                               | ✅     |
| APP-TABLES-FIELD-AI-REFINE-018   | On PostgreSQL, a trigger function from an earlier release is rewritten at start, once, keeps `refined` statuses and keys its marks by the table's name                     | ✅     |
| APP-TABLES-FIELD-AI-REFINE-019   | On PostgreSQL, removing an AI field drops its trigger, its function and its statuses, and the table is written as one that never had it                                    | ✅     |
| APP-TABLES-FIELD-AI-REFINE-020   | On PostgreSQL, a field switched to `manual` loses its trigger: a write stores no first draft, marks nothing and calls no provider for it                                   | ✅     |
| APP-TABLES-FIELD-AI-REFINE-021   | On PostgreSQL, renaming an AI field gives it the trigger of its new name, and turning it into a plain field removes its trigger                                            | ✅     |
| APP-TABLES-FIELD-AI-REFINE-022   | On PostgreSQL, a leftover AI-field trigger from an earlier release is dropped at the next start, though the config is unchanged                                            | ✅     |
| APP-TABLES-FIELD-AI-REFINE-023   | A record deleted for good (permanently or purged) takes its refinement statuses with it; a soft-deleted one keeps them, and reads as before once restored                  | ✅     |
| APP-TABLES-FIELD-AI-REFINE-024   | Erasing a person removes the refinement statuses of the records the erasure deletes, and leaves those of another author                                                    | ✅     |
| APP-TABLES-FIELD-AI-REFINE-025   | A table the config stops declaring is dropped with every refinement status recorded under its name, on both engines                                                        | ✅     |
| APP-TABLES-FIELD-AI-REFINE-026   | A source padded with tabs, line breaks and Unicode spaces gives the same trimmed first draft on both engines; one made only of whitespace gives none                       | ✅     |
| APP-TABLES-FIELD-AI-REFINE-027   | A refinement whose write-back the database refuses reads `failed`, and is logged by table, field, record id and error code, with nothing the record or the provider held   | ✅     |
| APP-TABLES-FIELD-AI-REFINE-028   | A record deleted for good while its refinement waits for the provider is never sent to it, and leaves no status, on both engines                                           | ✅     |
| APP-TABLES-FIELD-AI-REFINE-029   | An upsert or an overwriting import that matches on a date finds the row it wrote: a value typed into the AI field reads `skipped` and is never refined, on both engines    | ✅     |
| APP-TABLES-FIELD-AI-REFINE-030   | When one upsert sends the same merge value twice, the last row wins: the record holds its values, and the AI statuses follow it, on both engines                           | ✅     |
| APP-TABLES-FIELD-AI-REFINE-031   | An upsert or an overwriting import that changes the source rewrites the first draft, and one that repeats the source drafts nothing and calls no provider, on both engines | ✅     |
| APP-TABLES-FIELD-AI-REFINE-032   | A write that clears the source leaves the AI field empty, with no status and no provider call, on both engines                                                             | ✅     |
| APP-TABLES-FIELD-AI-REFINE-033   | A form that posts a default value into an AI field stores it as written: it reads `skipped` and is never refined, on both engines                                          | ✅     |
| APP-TABLES-FIELD-AI-REFINE-034   | A record moved to the trash while its refinement waits is not sent to the provider; its field stays `pending` and is refined at the next start once it is restored         | ✅     |
| APP-TABLES-FIELD-AI-REFINE-035   | The status of a record removed outside the engine (directly in SQL) is deleted at the next start and by the daily sweep; a record in the trash keeps its status            | ✅     |
| APP-TABLES-FIELD-AI-REFINE-036   | An AI field's stored value sent back unchanged beside a changed source is redrafted and refined; a value that differs from it is kept and reads `skipped`, on both engines | ✅     |
| APP-TABLES-FIELD-AI-REFINE-037   | On PostgreSQL, batch updates that land while an AI field is being refined start no second run of an `update` automation watching that field                                | ✅     |
| APP-TABLES-FIELD-AI-REFINE-038   | Several writes that set a source to the same new value at the same moment ask the provider once for it, on both engines                                                    | ✅     |
| APP-TABLES-FIELD-AI-REFINE-039   | On PostgreSQL, a save that sends back the refined value an AI field holds when the save applies keeps the field refined, never marked `skipped`                            | ✅     |
| APP-TABLES-FIELD-AI-OVERRIDE-001 | Hand-writing an AI column whose `computeOn` is left at its default clears the `failed` status + error                                                                      | ✅     |
| APP-TABLES-FIELD-AI-OVERRIDE-002 | The same edit on a `computeOn: 'both'` column keeps clearing it                                                                                                            | ✅     |
| APP-TABLES-FIELD-AI-OVERRIDE-003 | A write that never supplies the AI column leaves its `failed` status and error intact                                                                                      | ✅     |
| APP-TABLES-FIELD-AI-OVERRIDE-004 | A batch write clears the status exactly as a single-record write does                                                                                                      | ✅     |
| APP-TABLES-FIELD-AI-BASELINE-030 | A BATCH-created row carries a non-empty baseline in the batch-create response itself, on both engines. The SQLite in-process merge reaches the bulk route too              | ✅     |
| APP-TABLES-FIELD-AI-BASELINE-031 | A 1000-row batch write keeps the server answering while it is refined, and every row reaches its refined value through exactly one provider call, on both engines          | ✅     |
| APP-TABLES-FIELD-AI-BASELINE-032 | When one person's batch write exceeds their share of the refinement budget, their remaining rows wait while another person's row is refined, on both engines               | ✅     |
| APP-TABLES-FIELD-AI-BASELINE-033 | Signed-out visitors share one person's share of the refinement budget, so an anonymous flood waits while a signed-in person's row is refined, on both engines              | ✅     |

#### On the batch-write baseline criterion

The two engines reach "never empty after write" by different mechanisms.
**PostgreSQL** computes the baseline in a synchronous `BEFORE` trigger, so any
statement that inserts a row gets it. **SQLite** has no procedural language, so
the baseline is merged into the field map in-process, immediately before the
insert, by every handler that writes rows. `APP-TABLES-FIELD-AI-BASELINE-030` is
therefore pinned on both engines.

#### On a large batch write

A batch write may create up to 1000 rows at once, and each AI column of each row is one provider call. Refinement is therefore bounded by default, on both engines: at most 4 provider calls are in flight per app on any provider, and on a hosted provider at most 600 refinements start per app per window (`AI_CHAT_RATE_WINDOW`, 60 seconds by default; `AI_CHAT_RATE_LIMIT=0` lifts it). Within it, the rows one signed-in person wrote start at most 500 refinements per window, counted in a window of their own, so a single large import leaves room for everyone else; a write no person made (the seed, a command-line import, an automation step) counts against the app's budget only. On both engines the refinement knows who wrote its row. Rows past any bound wait their turn, and a log line says so; none is dropped, and the baseline stays readable until its refinement lands. A row waiting on its writer's share never holds back another person's refinements (`APP-TABLES-FIELD-AI-BASELINE-032`). `APP-TABLES-FIELD-AI-BASELINE-031` pins the outcome a reader can observe (every row refined exactly once, the server still answering). The in-flight bound itself is not observable through the test provider, so no criterion asserts it.

#### On long source text (PostgreSQL)

On PostgreSQL the refinement is started by a notification the AI field's trigger sends from the write's transaction, and PostgreSQL refuses a notification longer than 8000 bytes by failing the statement that sent it. The notification therefore carries what identifies the work (the field, the record, who wrote it, and a fixed-size fingerprint of the baseline it wrote), never the record's text: the refinement reads its source fields when it starts, exactly as on SQLite, so a description of any length and any alphabet is saved, and the provider is sent the same text on both engines. A stored value that no longer matches the fingerprint is a person's edit, and the refinement leaves it alone (`APP-TABLES-FIELD-AI-REFINE-003`). `APP-TABLES-FIELD-AI-REFINE-009` pins a description of about 2,700 characters, more than 8000 bytes in UTF-8.

#### On writes that land while a field is being refined

A write is judged against the record as it stands when the write applies, never as it stood when the request arrived. A write that leaves the sources as they already stood queues no refinement, so several editors saving the same revision at once cost one provider call (`APP-TABLES-FIELD-AI-REFINE-038`). A save that sends an AI field the value it already holds when the save applies is not a person taking the field over: a field refined a moment before the save stays refined (`APP-TABLES-FIELD-AI-REFINE-039`). A save that sends a different value is still the person's value, kept and reported `skipped` (`APP-TABLES-FIELD-AI-REFINE-003`).

#### On the user-override criteria

A value the user supplied by hand is not a computed fallback under any setting,
so the status stops claiming it is. `computeOn` governs whether the WORKER runs;
it does not govern whether a hand-written value is still described as a failed
computation.

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` — DEC-030
- **Shared worker**: `src/application/use-cases/ai/refine-field.ts`
- **Shared baseline + guard**: `src/domain/models/app/tables/ai-compute-baseline.ts`
- **Status table**: `system.ai_compute_status` (`drizzle/schema/` + `drizzle/schema-sqlite/`)

---

## Regression Tests

| Spec ID                                          | Workflow                                                                                                  | Status |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ------ |
| `APP-TABLES-FIELD-AI-REFINE-REGRESSION`          | Full baseline-then-refined workflow: refine, override-preserved, provider-failure, no-double-fire, signal | `[ ]`  |
| `APP-TABLES-FIELD-AI-REFINE-BASELINE-REGRESSION` | Cross-dialect (`eachDialect`): baseline present immediately + byte-identical with AI off (PG + SQLite)    | `[ ]`  |
| `APP-TABLES-FIELD-AI-REFINE-XDIALECT-REGRESSION` | Cross-dialect (`eachDialect`): refined value lands on both engines via the shared worker (PG + SQLite)    | `[ ]`  |
| `APP-TABLES-FIELD-AI-OVERRIDE-REGRESSION`        | Cross-dialect (`eachDialect`): a hand-written AI value stops being reported as a failed fallback          | ✅     |

---

## Coverage Summary

| User Story                                     | Title                       | Spec Count               | Status |
| ---------------------------------------------- | --------------------------- | ------------------------ | ------ |
| US-TABLES-FIELD-TYPES-AI-AI-COMPUTE-REFINEMENT | AI-Compute Field Refinement | 14 @spec + 4 @regression | `[ ]`  |
| **Total**                                      |                             | **17 tests**             |        |
