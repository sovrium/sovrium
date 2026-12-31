# US-AUTOMATIONS-OPERATIONAL-PAUSE: Pause an automation without editing config

> **Feature Area**: Automations — operational control
> **Schemas**:
>
> - Domain predicate (the single gate) — `src/domain/models/app/automations/automation-operational-state.ts`
> - Storage (PostgreSQL) — `src/infrastructure/database/drizzle/schema/automation.ts` (`automationPauses`)
> - Storage (SQLite mirror) — `src/infrastructure/database/drizzle/schema-sqlite/automation.ts` (`automationPauses`)
> - API — `src/domain/models/api/admin/automations/pause.ts`
> - Audit emit — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`automation.paused`, `automation.resumed`)
>
> **Migrations**: `drizzle/20260813191315_quick_piledriver/migration.sql` (pg), `drizzle/sqlite/20260813191250_closed_black_bird/migration.sql` (sqlite)
>
> **E2E Specs**: `specs/automations/operational-pause.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The config's own off-switch is `enabled: false`, which takes a config edit and a redeploy. During an incident that is the wrong tool — it is slow, it requires a config change to undo, and it couples "stop the bleeding" to a deploy pipeline.

This story adds a second, **operational** off-switch that the operator controls at runtime and that leaves the configuration untouched.

### Two off-switches, never one

|                        | `enabled: false` (config)                 | Operational pause (this story)             |
| ---------------------- | ----------------------------------------- | ------------------------------------------ |
| Owner                  | The app author                            | The operator                               |
| Where it lives         | `automations[].enabled` in the app config | A row in `system.automation_pauses`        |
| How it changes         | Edit config, redeploy                     | `POST /api/admin/automations/:name/pause`  |
| How it reverts         | Edit config, redeploy                     | `POST /api/admin/automations/:name/resume` |
| Survives restart       | Yes (it is config)                        | Yes (it is persisted)                      |
| Operator-visible state | `disabled`                                | `paused`                                   |

The two compose but never merge: pausing does **not** write `automations[].enabled`, because doing so would be configuration mutation, which [ADR-022](../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) D2 forbids — the self-hosted product is config-code-only and the Admin Space is a read-only operational data console.

### Why the pause is a separate, name-keyed table

Three facts about the automation storage force the design:

1. **`automation_definitions` rows are created lazily, on an automation's FIRST RUN.** `resolveAutomationId` (`run-automation.ts`) and `resolveAutomationIdSilent` (`dispatch-automation-trigger.ts`) do a find-or-create; if a row already exists it is returned as-is and **never updated**. There is no boot-time sync.
2. **Consequently, an automation that has never run has no row at all.** A pause keyed on `automation_definitions.id` therefore could not express "pause an automation that has never run" — which is precisely the incident case an operator most wants (a newly deployed automation about to fire against production for the first time).
3. **`automation_definitions.enabled` is write-only.** Its sole write is the INSERT in `automation-repository-live.ts`; nothing anywhere reads it. Writing it would be a silent no-op.

So the pause is keyed on the automation **name** — the config's stable identity, which exists whether or not the automation has ever run — in its own table, with no foreign key to `automation_definitions`.

It is deliberately **not** stored in `automation_state` either: that table is the app author's `state:set` / `state:get` key-value namespace. Platform-owned operational state must not share a namespace the config can write to, or an author could resume their own paused automation from inside an action.

### The load-bearing requirement: one predicate, twelve gates

"May this automation run?" is asked at **twelve** separate sites, spread across three layers:

| #   | Site                                                                                     | Shape                 |
| --- | ---------------------------------------------------------------------------------------- | --------------------- |
| 1   | `application/use-cases/automations/run-automation.ts` (`resolveWebhookAutomation`)       | resolver → 404        |
| 2   | `application/use-cases/automations/run-manual-automation.ts` (`resolveManualAutomation`) | resolver → 404        |
| 3   | `application/use-cases/automations/replay-automation-run.ts` (`resolveReplayTarget`)     | resolver → 404        |
| 4   | `application/use-cases/automations/run-cron-automation.ts` (`resolveCronAutomation`)     | resolver → 404        |
| 5   | `application/use-cases/automations/run-cron-automation.ts` (on-demand cron)              | inline guard          |
| 6   | `application/use-cases/automations/trigger-record-event.ts`                              | `.filter()` predicate |
| 7   | `application/use-cases/automations/trigger-form-submission.ts`                           | `.filter()` predicate |
| 8   | `application/use-cases/automations/trigger-auth-event.ts`                                | `.filter()` predicate |
| 9   | `application/use-cases/automations/trigger-comment-event.ts`                             | `.filter()` predicate |
| 10  | `presentation/api/automations/webhook-handler.ts` (`findWebhookAutomation`)              | HTTP entry gate → 404 |
| 11  | `presentation/api/tables/record-update-handler.ts` (`hasUpdateRecordTrigger`)            | fast-path predicate   |
| 12  | `infrastructure/scheduling/register-cron-automations.ts`                                 | boot-time cron arming |

**A pause honoured at eleven of twelve is worse than no pause**, because the console would report "Paused" while the automation still fired on the twelfth path. Sites 1–11 are therefore all routed through one domain predicate, `isAutomationOperationallyEnabled`, and the console's displayed state comes from `resolveAutomationOperationalState` — the _same_ function. `state === 'active'` is not documented to agree with the gate; it is _defined_ as the gate. They cannot drift.

**Site 10 answers before authentication.** `findWebhookAutomation` runs inside `lookupAndMethodGate`, before `runWebhookAuth` and the rate-limit gate. A paused webhook automation and a config-disabled one therefore both answer 404 at once, whatever secret the request bears, and the two off-states are externally indistinguishable (`-002`).

**Site 12 is deliberately excluded.** Cron registration decides which jobs are armed at boot and reads config only. Gating it would create an obligation to _re-register on resume_; if that hook were ever missed, a resumed cron automation would stay silently dead until the next restart — a wrong answer. Gating only at fire time (site 4) means a paused cron job still wakes the scheduler and is then dropped: wasteful, but never wrong, and self-correcting the instant the pause lifts. The failure mode that is cheap and loud beats the one that is silent and wrong. `APP-AUTOMATION-PAUSE-003` pins the consequence that matters: a resumed cron automation runs again **without a restart**.

### Anti-enumeration

A paused automation and a config-disabled one produce **identical external behaviour at every seam** — the same 404 from the same layer, the same silent exclusion from the same filter. It is the property `APP-AUTOMATION-DEFINITION-006` holds.

### In-flight runs

The predicate is consulted at dispatch/resolve time only. The entire run loop (`application/use-cases/automations/run/`) contains **zero** references to `enabled`, and `automation_delayed_steps` has no reader (delay is in-process), so there is no mid-run re-resolution. Pausing stops **new** runs; a run already executing finishes normally. `APP-AUTOMATION-PAUSE-012` pins this, because the console's confirmation copy asserts it to the operator.

### Vision alignment (docs/vision/VISION.md)

Sovrium is a configuration-as-code interpreter whose self-hosted product ships a **read-only operational data console**. "Read-only" governs _configuration_, not _operations_: an operator must be able to act on a running system — retry a run, pause a misfiring workflow — without that action becoming a config edit. This story draws that line precisely. The config remains the single source of truth for what the app _is_; the pause is a fact about what the operator is _currently allowing to run_, held in operational storage where every other operational fact already lives.

---

## US-AUTOMATIONS-OPERATIONAL-PAUSE: Pause an automation without editing config

**As a** Sovrium operator, **I want to** stop a misbehaving automation from producing new runs at runtime, and start it again later, **so that** I can contain an incident in seconds without a config change and a redeploy — and without any doubt about whether some trigger path I forgot about is still firing it.

### Spec design — why every negative carries a positive control

Nine of the thirteen criteria below assert that **no run was created**. An assertion of absence is worthless unless the trigger demonstrably fired: a broken fixture, a mistyped webhook path, or a form that never submitted would all produce the same "zero runs" and pass.

Every such spec therefore boots **two automations on the same trigger**, pauses exactly one, fires the trigger **once**, and asserts both halves:

- the paused automation produced **0** runs, and
- the sibling automation produced **1** run.

The sibling is the positive control. It proves the trigger fired, on this boot, through this path — so the zero is a real zero and not a silent fixture failure. A spec that asserted only the absence would be vacuous.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                  | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-PAUSE-001        | An automation that has **never run** (no `automation_definitions` row exists) can be paused; the pause is stored keyed on its config `name` and a subsequent trigger creates no run                                                        | ✅     |
| APP-AUTOMATION-PAUSE-002        | A paused **webhook** automation returns 404 to its webhook URL and creates no run; a request bearing a wrong secret also returns **404, never 401**, identically to a config-disabled automation (anti-enumeration, site 10)               | ✅     |
| APP-AUTOMATION-PAUSE-003        | A paused **cron** automation starts no run after the pause while the scheduler keeps firing; resuming it makes it run again **without a server restart** (site 4 gates at fire time; registration is deliberately not gated)               | ✅     |
| APP-AUTOMATION-PAUSE-004        | A paused **record-event** automation creates no run on record insert or update, while an unpaused sibling on the same table and events runs (sites 6 and 11)                                                                               | ✅     |
| APP-AUTOMATION-PAUSE-005        | A paused **form-submission** automation creates no run on form submit, while an unpaused sibling on the same form runs (site 7)                                                                                                            | ✅     |
| APP-AUTOMATION-PAUSE-006        | A paused **auth-event** automation creates no run on sign-up, while an unpaused sibling on the same event runs (site 8)                                                                                                                    | ✅     |
| APP-AUTOMATION-PAUSE-007        | A paused **comment-event** automation creates no run when a comment is posted, while an unpaused sibling on the same table runs (site 9)                                                                                                   | ✅     |
| APP-AUTOMATION-PAUSE-008        | A paused **manual** automation returns 404 from the manual-run endpoint and creates no run, identically to a config-disabled one (site 2)                                                                                                  | ✅     |
| APP-AUTOMATION-PAUSE-009        | **Replaying** a historical run of a paused automation returns 404 and creates no new run, identically to a config-disabled one (site 3)                                                                                                    | ✅     |
| APP-AUTOMATION-PAUSE-010        | A pause set before a restart is **still in force after it**: the automation creates no run on the second boot, and resuming after the restart makes it run again                                                                           | ✅     |
| APP-AUTOMATION-PAUSE-011        | A **config-disabled** automation is distinct from a paused one: it reports `disabled`, resuming it does not make it run, and its pause row (if any) survives a config toggle so re-enabling in config returns it to `paused`, not `active` | ✅     |
| APP-AUTOMATION-PAUSE-012        | Pausing an automation **does not cancel a run already in progress**: an executing run completes normally, while the next trigger creates no new run                                                                                        | ✅     |
| APP-AUTOMATION-PAUSE-REGRESSION | Incident workflow: a webhook automation runs, is paused mid-incident, stops producing runs across webhook + record + cron paths while its sibling keeps running, survives a restart still paused, and resumes cleanly                      | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                              | Spec file                                     |
| ------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `APP-AUTOMATION-PAUSE-001` … `APP-AUTOMATION-PAUSE-012`, `APP-AUTOMATION-PAUSE-REGRESSION` | `specs/automations/operational-pause.spec.ts` |

### Implementation References

- Domain predicate: `src/domain/models/app/automations/automation-operational-state.ts`
- Storage: `src/infrastructure/database/drizzle/schema/automation.ts`, `src/infrastructure/database/drizzle/schema-sqlite/automation.ts`
- API contract: `src/domain/models/api/admin/automations/pause.ts`
- Console surface + endpoints: [`US-ADMIN-AUTOMATIONS-PAUSE-RESUME`](../../as-business-admin/admin/automations/pause-resume.md)
- Automatic pause after repeated failures, and the pause/resume notices: [`US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO`](./operational-pause-auto.md) (`APP-AUTOMATION-PAUSE-013`…`-020`, in its own spec file)

### Implementation Notes

- **Threading the paused set.** The predicate is pure and synchronous because eleven of its twelve call sites are pure synchronous functions of the in-memory config. Each _entry point_ loads the paused-name set once from the repository and threads it in; making the predicate return an `Effect` would force `Effect.filter` into four `.filter()` sites.
- **Both dialects.** Each dialect has its own incremental migration; a released migration is never edited (see `docs/infrastructure/database/drizzle.md` § Migration Immutability).
- **GDPR.** `paused_by_user_id` is `ON DELETE SET NULL`, mirroring `automation_runs.triggered_by_user_id`. Erasing the operator who paused an automation sheds the identifier while the pause survives — an incident pause must not lift because an account was deleted.
