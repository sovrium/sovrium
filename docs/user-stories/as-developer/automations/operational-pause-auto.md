# US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO: Pause an automation after repeated failures

> **Feature Area**: Automations — operational control
> **Builds on**: [US-AUTOMATIONS-OPERATIONAL-PAUSE](./operational-pause.md) — the pause itself, its storage and its twelve gates
> **Schemas**:
>
> - API — `src/domain/models/api/admin/automations/pause.ts` (`reason` on the catalog item)
> - Storage (PostgreSQL) — `src/infrastructure/database/drizzle/schema/automation.ts` (`automationPauses`)
> - Storage (SQLite mirror) — `src/infrastructure/database/drizzle/schema-sqlite/automation.ts` (`automationPauses`)
>
> **E2E Specs**: `specs/automations/operational-pause-auto.spec.ts`
> **Status**: `[x]` Complete — `APP-AUTOMATION-PAUSE-013`…`-021` and `-AUTO-REGRESSION` pass.

---

## Overview

An automation whose upstream is down fails on every trigger. The failure alerts tell the operators, but until someone acts, the automation keeps running, keeps failing, and may keep doing damage — half-written records, repeated calls to a service that is already struggling. Zapier and Make both switch such a workflow off by themselves after a run of failures.

This story lets the platform do the same, **only when the operator asks for it**, and it announces every pause and resume — automatic or not — to the people who operate the instance.

### Turning it on

`SOVRIUM_AUTOMATION_AUTOPAUSE=<n>` in the environment. **Unset, nothing is ever paused automatically.** It is an operational decision, not app configuration, so it lives in the environment rather than in `app.ts`.

With it set, when an automation's last `n` final runs since its last resume were **all** final failures (`failed`, `exhausted` or `timed-out`), the platform pauses it. Runs that were `skipped` or `cancelled` do not break the sequence and do not count toward it.

### What an automatic pause is

The same pause an operator sets from the console — one row in `system.automation_pauses`, honoured by the same twelve gates, lifted by the same Resume. Two things tell it apart:

- The catalog reports it with **`reason: 'consecutive-failures'`** (an operator's pause has `reason: null`), and no operator in `pausedBy`. `pausedBy` alone cannot say "nobody paused it": it is already `null` when the operator who paused an automation has since been deleted.
- The audit log records **`automation.auto_paused`**, not the `automation.paused` an operator's click writes.

The console shows the automation as **paused automatically** and offers **Resume**. Resuming starts the count again: failures before the last resume never count toward the threshold.

### Inside a batch write

A batch write (an import, a bulk create) starts its record automations one record after another, waiting for each run to finish or to park before starting the next. When a run the batch waited for ends in the failure that reaches the threshold, the batch starts no further run of the automation, so an import of 10,000 rows into a table watched by an automation whose every run fails straight away fails `n` times, not 10,000 (`-021`).

A pause written anywhere else reaches the batch within 30 seconds, or sooner when another of its runs ends in a failure: a pause or resume set from the console, and an automatic pause completed by a run the batch did not see fail — a run held back by flood protection and released later, a run that parked on a delay or an approval and failed after it resumed, or a run from another trigger. Records dispatched while the automation was paused are skipped, not replayed. Runs already started are never stopped by a pause: with a delay step before the failing call, the runs that parked before the pause, and those the batch started in the 30 seconds after it, each fail when their delay ends.

### Who is told

- An automatic pause emails the same people as the failure alerts, naming the automation and the threshold that was reached.
- A pause or a resume from the console emails the **other** recipients, naming the operator who did it. The operator who acted is not emailed about their own action.

Every email follows the "Automation alerts" preference of each recipient and `SOVRIUM_NOTIFY_AUTOMATIONS`, like the failure alerts.

### Vision alignment (docs/vision/VISION.md)

- **Configuration over coding** — the threshold is one environment variable; no app config changes, and the pause never writes `automations[].enabled` (ADR-022 D2).
- **Digital sovereignty** — the whole loop (count, pause, email) runs inside the binary against the operator's own SMTP.

---

## US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO: Pause an automation after repeated failures

**As a** Sovrium operator,
**I want to** have an automation that keeps failing stop itself after a number of failures I choose, and be told when any automation is paused or resumed,
**so that** a broken upstream cannot keep an automation failing all night, and nobody is surprised by a pause they did not make.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                      | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-PAUSE-013             | With `SOVRIUM_AUTOMATION_AUTOPAUSE=3`, a third consecutive final failure pauses the automation                                                                                                 | ✅     |
| APP-AUTOMATION-PAUSE-014             | An automatic pause emails recipients, naming the automation and the threshold                                                                                                                  | ✅     |
| APP-AUTOMATION-PAUSE-015             | The console shows the automation as paused by System (its Paused column reads `System · <when>`) and offers Resume                                                                             | ✅     |
| APP-AUTOMATION-PAUSE-016             | Failures before the last resume do not count toward the threshold                                                                                                                              | ✅     |
| APP-AUTOMATION-PAUSE-017             | With the variable unset, nothing is paused automatically                                                                                                                                       | ✅     |
| APP-AUTOMATION-PAUSE-018             | An automatic pause writes an `automation.auto_paused` audit entry                                                                                                                              | ✅     |
| APP-AUTOMATION-PAUSE-019             | Pausing from the console emails the other recipients, naming who paused it                                                                                                                     | ✅     |
| APP-AUTOMATION-PAUSE-020             | Resuming from the console emails the other recipients                                                                                                                                          | ✅     |
| APP-AUTOMATION-PAUSE-021             | A batch write into a table watched by an automation whose every run fails straight away pauses it inside the batch: with the threshold at 3, the batch starts 3 runs of it, not one per record | ✅     |
| APP-AUTOMATION-PAUSE-AUTO-REGRESSION | Incident workflow: a failing automation pauses itself, is marked and resumed from the console, the count restarts, and every pause and resume is announced                                     | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                   | Spec file                                          |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `APP-AUTOMATION-PAUSE-013` … `APP-AUTOMATION-PAUSE-021`, `APP-AUTOMATION-PAUSE-AUTO-REGRESSION` | `specs/automations/operational-pause-auto.spec.ts` |

The ids continue the `APP-AUTOMATION-PAUSE-` series of the [operational pause](./operational-pause.md) story, but the specs live in their own file: that story's file holds one story, so a second story beside it would move its expected spec path.

### Implementation References

- Pause API contract: `src/domain/models/api/admin/automations/pause.ts`
- Console surface + endpoints: [`US-ADMIN-AUTOMATIONS-PAUSE-RESUME`](../../as-business-admin/admin/automations/pause-resume.md)
- Failure alerts and their recipients: [`US-AUTOMATIONS-RETRY-AND-FAILURE-002`](./retry-and-failure.md#us-automations-retry-and-failure-002-platform-failure-notifications)
