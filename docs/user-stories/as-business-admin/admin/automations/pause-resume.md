# US-ADMIN-AUTOMATIONS-PAUSE-RESUME: Pause and resume an automation from the console

> **Feature Area**: Admin Dashboard API — Automations
> **Schemas**:
>
> - API — `src/domain/models/api/admin/automations/pause.ts`
> - Domain state resolver (shared with the runtime gate) — `src/domain/models/app/automations/automation-operational-state.ts`
> - Storage — `src/infrastructure/database/drizzle/schema/automation.ts` (`automationPauses`) and its sqlite mirror
> - Audit emit — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`automation.paused`, `automation.resumed`)
>
> **API Routes**:
>
> - `GET  /api/admin/automations`
> - `POST /api/admin/automations/:name/pause`
> - `POST /api/admin/automations/:name/resume`
>
> **E2E Specs**: `specs/admin/automations/pause-resume.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The console's automations catalog, and the two controls that make it useful.

**Where the catalog lives.** The Runs route carries a sub-view strip and the catalog is its SECOND half, addressed by `/_admin/runs?tab=automations`; History — the run feed — is the default. The strip resolves server-side, so a bare `/_admin/runs` carries no catalog rows at all. Every console criterion below is read on that half. The strip itself is not this story's: it belongs to [`US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS`](../console/dashboard/automations-runs.md), which asserts the halves and the address; this story asserts only what the catalog rows offer.

The capability itself — what a pause means and where it is enforced — belongs to [`US-AUTOMATIONS-OPERATIONAL-PAUSE`](../../../as-developer/automations/operational-pause.md), which owns the twelve-gate predicate and its platform specs. **This story owns only the console surface and its three endpoints.** The split matters: the pause must stay tested even if this console page were deleted, so the capability's own coverage lives in the platform tree, not here.

### Three operator-visible states, and why the third has no controls

| State      | Meaning                                                   | Controls offered |
| ---------- | --------------------------------------------------------- | ---------------- |
| `active`   | Running normally                                          | **Pause**        |
| `paused`   | Operationally paused; a row in `system.automation_pauses` | **Resume**       |
| `disabled` | `enabled: false` in the app config                        | **neither**      |

A config-disabled automation offers no Resume button because resuming would not make it run — only a config edit can. Offering the control would be a lie. The console expresses this declaratively, with no special case: each action carries a `visibleWhen` predicate (`state eq active` for Pause, `state eq paused` for Resume), and a `disabled` row satisfies neither.

`state` is computed on the server by `resolveAutomationOperationalState` — the same function the runtime gates derive their verdict from, so what the console displays and what the engine enforces cannot disagree.

### Status codes

| Case                                | Code  | Why                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pause/resume succeeded              | `200` | —                                                                                                                                                                                                                                                                                |
| Already in the requested state      | `200` | Idempotent. An operator hammering **Pause** during an incident must not be handed an error for succeeding twice.                                                                                                                                                                 |
| No automation of that name          | `404` | —                                                                                                                                                                                                                                                                                |
| Non-admin or unauthenticated caller | `404` | Anti-enumeration (S1) — never 401/403.                                                                                                                                                                                                                                           |
| Automation is `disabled` in config  | `409` | The caller is an authenticated admin who can **see** the row, so a 404 would be a lie. But neither pausing nor resuming can change a config-disabled automation's behaviour. 409 says exactly that: understood, addressed to a real resource, incoherent with its current state. |

### Copy

Page intro, under the **Runs** heading (`$t:admin.automations.blurb`):

> Every run this app has made, and the automations they came from. Pause one to stop it running without changing your config; an automation disabled in your app config can only be re-enabled there. Runs and counts refresh every 15 seconds.

The middle sentences are load-bearing: they name both off-states and tell the operator what to do about each. The last one says how fresh the page is, since the run list and its figure cards re-read on their own. ADR-024 D4 cuts ornament, not guidance.

Pause confirmation gate (object form):

- Title: **Pause this automation?**
- Message: **New runs stop until you resume. A run already in progress is not cancelled.**
- Confirm label: **Pause** · Cancel label: **Cancel**

The message is a factual claim about the implementation, and it is true: all gates sit at dispatch/resolve time, the run loop contains no `enabled` check, and `automation_delayed_steps` has no reader — so there is no path that re-evaluates mid-run. `APP-AUTOMATION-PAUSE-012` pins it. If a mid-run re-check is ever added, this sentence must be rewritten.

**Resume gets no confirmation** — it is the reversal of a reversible action; a gate there is friction without consequence.

**Both confirm labels are set explicitly in config, and asserted** (`-011`), so the dialog never mixes two languages.

### State column is plain text

The State column renders through `valueLabels` — `{ active: 'Active', paused: 'Paused', disabled: 'Disabled in config' }` — with **no `cellStyle` and no colour**. ADR-024 A7: admin status pills are chrome, not `success`/`warning` semantics.

### Vision alignment (docs/vision/VISION.md)

ADR-022 makes the Admin Space a read-only _configuration_ console, not a read-only _console_. The distinction is the whole of this story: an operator acting on a running system is operations, not configuration. Pause writes to operational storage, exactly where run history and audit entries already live, and the config file remains the single source of truth for what the app _is_.

---

## US-ADMIN-AUTOMATIONS-PAUSE-RESUME: Pause and resume an automation from the console

**As a** Sovrium operator, **I want to** see every automation my app declares alongside its current state, and pause or resume any of them in one click, **so that** I can contain a misfiring workflow during an incident without editing config, and later restore it just as quickly.

**As a** Sovrium admin, **I want** every pause and resume recorded in the audit log with the actor and timestamp, **so that** I can answer "who stopped this, and when?" during a post-incident review.

### API Contract

| Endpoint                              | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | ------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/automations`              | GET    | admin / operator | Returns `{ items: [...] }` per `automationsCatalogResponseSchema` — every automation declared in config, in config order, each with `state` and (when paused) `pausedBy` / `pausedAt`. Uncursored: the catalog enumerates config, which is bounded by the app file. Anti-enumeration 404 for non-admin or unauthenticated. |
| `/api/admin/automations/:name/pause`  | POST   | admin / operator | 200 (idempotent) · 404 unknown name, non-admin, unauthenticated · 409 when config-disabled. Emits `automation.paused`.                                                                                                                                                                                                     |
| `/api/admin/automations/:name/resume` | POST   | admin / operator | 200 (idempotent) · 404 unknown name, non-admin, unauthenticated · 409 when config-disabled. Emits `automation.resumed`.                                                                                                                                                                                                    |

### Response shape — catalog

```jsonc
{
  "items": [
    {
      "name": "send-welcome",
      "label": "Send welcome email",
      "trigger": "webhook",
      "triggers": [{ "type": "webhook", "name": "webhook" }],
      "state": "active",
    },
    {
      "name": "nightly-sync",
      "trigger": "cron",
      "triggers": [
        { "type": "cron", "name": "nightly" },
        { "type": "manual", "name": "on-demand" },
      ],
      "state": "paused",
      "pausedBy": "ops@example.com",
      "pausedAt": "2026-08-13T09:14:00.000Z",
    },
    {
      "name": "legacy-export",
      "trigger": "record",
      "triggers": [{ "type": "record", "name": "record" }],
      "state": "disabled",
    },
  ],
  "triggerNames": [
    { "name": "webhook" },
    { "name": "nightly" },
    { "name": "on-demand" },
    { "name": "record" },
  ],
}
```

**Every trigger, by name.** `trigger` is the FIRST trigger's type. `triggers` lists every trigger the automation starts on, in declaration order, each with its `type` and its `name` — the trigger's own `name`, else its type, which is the word a run it starts records as `triggerName`. A single `trigger` reads as a one-entry list. `triggerNames` is every distinct name across the catalog, in config order of first appearance: the choices of the console's « Filter by trigger », which narrows the history through `GET /api/admin/automations/runs?triggerName=`.

`pausedBy` is **nullable**, not merely optional: `automation_pauses.paused_by_user_id` is `ON DELETE SET NULL`, so a pause whose author has since been erased renders with an unknown actor — never as un-paused.

A paused item also carries **`reason`**: `null` for a pause an operator set here, `'consecutive-failures'` for one the platform set itself after repeated failures (`SOVRIUM_AUTOMATION_AUTOPAUSE`). How the console marks an automatic pause, and the emails every pause and resume from this page sends to the other operators, are specified once, in [US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO](../../../as-developer/automations/operational-pause-auto.md) (`APP-AUTOMATION-PAUSE-015`, `-019`, `-020`) — not repeated as criteria here, so each behaviour has one home.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-AUTOMATIONS-PAUSE-001          | `GET /api/admin/automations` returns 200 with every config automation, in config order, parsing against `automationsCatalogResponseSchema`; all report `state: 'active'` on a fresh app                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-002          | `POST .../:name/pause` returns 200; the catalog then reports that automation `paused` with `pausedBy` set to the acting operator and an ISO 8601 `pausedAt`, while its siblings stay `active`                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-003          | Resuming returns the automation to `active` and clears its pause metadata: `POST .../:name/resume` returns 200, and `pausedBy` / `pausedAt` are absent from the catalog                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-004          | Pause and resume are **idempotent**: a second identical call returns 200 (not 409) and leaves exactly one row / no row respectively                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-005          | An unknown automation name returns 404 from both pause and resume, and creates no row                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-006          | A **config-disabled** automation reports `state: 'disabled'` in the catalog, and both pause and resume return **409**                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-007          | A `member` (non-admin) caller and an unauthenticated caller both receive **404** (never 401 or 403) from the catalog, pause, and resume (anti-enumeration, S1)                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-008          | A successful pause emits exactly one `automation.paused` audit entry with `resource.type='automation'`, the acting actor, severity `info`, result `success`; resume emits `automation.resumed` likewise                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-009          | On the console, an `active` row offers **Pause** and no Resume; after pausing, the same row offers **Resume** and no Pause                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-010          | On the console, a **config-disabled** row offers **neither** control: no Pause and no Resume affordance exists on that row                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-011          | The Pause confirmation dialog shows the configured title, message, and **both** labels (confirm `Pause` and cancel `Cancel`) with no French fallback leaking through; dismissing it leaves the automation `active`                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-012          | The catalog lists every trigger of each automation as `triggers: [{ type, name }]`, in declaration order, beside `trigger` (the first entry's type); a single unnamed trigger reads as one entry named after its type, and `triggerNames` lists each distinct trigger name once, in config order                                                                                                                                                                                                                              | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-013          | Each catalog item carries a nullable `pausedLabel`, the pause as one reading in the operator's console language: the operator's name then the moment written as the run history writes one for a pause an operator set (`Camille Martin · Today 10:12`, `Camille Martin · Oct 9, 10:12` for an earlier day, on a 24-hour clock), `System` (French `Système`) then the date-time for a pause the platform set after repeated failures, and `null` on a row nobody paused; `reason`, `pausedBy` and `pausedAt` stay on the item | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-014          | On the console the catalogue shows ONE `Paused` column (French `En pause`) in place of `Pause reason`, `Paused by` and `Paused at`: a paused row reads its `pausedLabel`, an active row reads the muted `—`                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-015          | Each catalogue row's action menu trigger is named after the automation's label (`Actions for Send welcome email`) at desktop width (1440px) and at phone width (390px), never after its machine name or its position                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-016          | The catalogue counts the distinct `{{todo.*}}` placeholders an automation still holds and names each with the step or trigger holding it, and carries neither for an automation holding none                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-017          | On the Automations tab, an automation still holding placeholders reads `Needs setup · 2` with their count and names the step and the placeholders, and an automation holding none shows no such signal                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-REGRESSION   | Operator incident workflow: read the catalog → pause a misfiring automation through the confirm gate → see it reported `paused` with actor and timestamp → resume it → confirm the audit log holds both `automation.paused` and `automation.resumed` scoped to that operator                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-AUTOMATIONS-PAUSE-REGRESSION-2 | An operator reads which triggers start each automation from the catalog                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                                        | Spec file                                      |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `ADMIN-AUTOMATIONS-PAUSE-001` … `ADMIN-AUTOMATIONS-PAUSE-017`, `ADMIN-AUTOMATIONS-PAUSE-REGRESSION`, `-REGRESSION-2` | `specs/admin/automations/pause-resume.spec.ts` |

### Implementation References

- API contract: `src/domain/models/api/admin/automations/pause.ts`
- Route template (guards, `runRequestEffect`, `resolveActor`, audit emit): `src/presentation/api/admin/automations-routes.ts`
- Platform capability + its own specs: [`US-AUTOMATIONS-OPERATIONAL-PAUSE`](../../../as-developer/automations/operational-pause.md)

### Implementation Notes

- **Audit actions.** `emitAuditEvent` **silently drops** an action absent from `ACTION_CATALOG` (a warning only), so both `automation.paused` and `automation.resumed` must be registered in the catalog map _and_ the hand-synced `AUDIT_ACTIONS` constants. - **Confirm gate.** The Pause action uses `ActionColumnItemSchema.confirm` (the `ConfirmGateSchema` object form, `message` required) — **not** `FetchActionSchema.confirm`, which is a bare boolean paired with `confirmMessage` and silently drops the title and both labels.
