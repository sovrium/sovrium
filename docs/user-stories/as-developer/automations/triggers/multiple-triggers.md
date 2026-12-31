# Multiple Triggers

> **Feature Area**: Automations - Triggers
> **Schema**: `src/domain/models/app/automations/automation.ts` (`triggers`, beside `trigger`)
> **E2E Specs**: `specs/automations/triggers/multiple-triggers.spec.ts`
> **Decision**: DEC-408

## US-AUTOMATIONS-TRIGGERS-MULTIPLE-TRIGGERS: Multiple triggers

**As a** developer automating a business process,
**I want to** start one automation from several triggers — a schedule and a webhook, a record change and a button — and know inside the run which one started it,
**so that** "nightly and on demand" is one automation with one list of steps, not two copies that drift apart.

### Overview

The shape:

```yaml
automations:
  - name: sync-stock
    triggers:
      - name: nightly
        type: cron
        expression: '0 2 * * *'
        timezone: Europe/Paris
      - name: warehouse
        type: webhook
        method: POST
      - name: operator
        type: manual
        requiredRole: admin
    actions:
      - name: sync
        type: http
        operator: get
        props: { url: 'https://erp.example.com/stock' }
```

- **`triggers` or `trigger`, never both.** `triggers` lists 1 to 10 triggers; the single `trigger` keeps working and means a list of one.
- **Two schedules due at the same moment start one run**, named after the first of them in the list — the same minute for a five-field expression, the same second for a six-field one.
- **Each trigger has a name.** It defaults to the trigger's type, and is required when two triggers share a type (two schedules, two record triggers). Names are kebab-case, at most 50 characters, and unique within the automation.
- **The run knows what started it.** `{{trigger.type}}` and `{{trigger.name}}` resolve in every run, including runs of a single-trigger automation, whose trigger is named after its type.
- **The run history names the trigger**, and filters on it: `GET /api/automations/runs?automationName=sync-stock&triggerName=nightly`.
- **One webhook, one manual, one form and one automation-call trigger at most**, because the automation has one address for each. Schedules, record, auth, comment and failure triggers may repeat, named; two record triggers watching the same table for the same event are refused.
- **Each trigger keeps its own rules.** A webhook's authentication, a manual trigger's `requiredRole` and an automation-call's input contract apply on their own road only. A `webhook/response` step answers the webhook's caller only; on any other road it is skipped and the run goes on.
- **An AI client reaches the manual trigger only.** An automation with a manual trigger among its triggers is an MCP tool for exactly the accounts that trigger admits; its other triggers are not tools (DEC-1741).

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                           | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-MULTIPLE-001        | an automation with a schedule and a webhook runs on each, and every run records the trigger that started it                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-002        | a run reads the type and the name of the trigger that started it                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-003        | the run history filters the runs of one automation by the trigger that started them                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-004        | each trigger keeps its own access rule, so a role refused on the manual trigger can still use the public webhook                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-005        | a webhook response step answers only the webhook caller, and a manual run of the same automation passes over it                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-006        | validate refuses both trigger forms together, a repeated webhook or manual trigger, a repeated name, an unnamed repeated type and a doubled record watch            | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-007        | named triggers of the same type are accepted, and a record trigger names its runs after its entry                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-008        | an automation with one trigger names its runs and its trigger after the trigger type                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-009        | an automation with a manual trigger among several is an MCP tool for an account its manual trigger admits, and an automation with no manual trigger is never a tool | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-010        | two schedules of one automation that fall due at the same moment start one run, named after the first of them                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-011        | validate refuses an automation with no trigger, an empty or an over-long trigger list, a repeated form or automation-call trigger and a malformed name              | ✅     |
| APP-AUTOMATION-TRIGGER-MULTIPLE-REGRESSION | an automation started by several triggers runs on each, says which one fired and keeps each trigger rules                                                           | ✅     |

### E2E Spec File

- `specs/automations/triggers/multiple-triggers.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` — `triggers` (1–10 entries of the trigger union plus an optional `name`), exclusive with `trigger`.
- **Normalisation**: one helper turns either form into a named list; every consumer that branches on `trigger.type` (scheduler, record/auth/comment/failure dispatch, the webhook, manual, form and automation-call handlers) reads that list.
- **Context**: `src/application/use-cases/automations/resolve-trigger-data.ts` — `type` and `name` are among the keys lifted under `trigger.*`.
- **Run history**: `automation_runs.trigger_name` (nullable, read as `trigger_type` when null); `runSchema` and the run-list queries in `src/domain/models/api/automations/` and `src/domain/models/api/admin/automations/runs-list.ts` carry `triggerName`.
- **Config refusals**: the list rules of `-006` and `-011` in `src/domain/models/app/automations/trigger-list-validation.ts`, checked on each automation; `-009` is the MCP tool rule of `server-automations.md`, read through the normalised trigger list.
- **Coinciding schedules** (`-010`): the scheduler registers one job per cron entry and, per automation, starts one run per tick, under the first entry due at that tick.
