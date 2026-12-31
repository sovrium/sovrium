# Trigger Types Overview

> **Feature Area**: Automations - Trigger Types
> **Schema**: `src/domain/models/app/automations/trigger/`

## Trigger Type Index

Every trigger defines the event source that starts an automation. Triggers are configured via the `trigger` property on an automation definition.

| Type                 | Description                                  | User Story                                     |
| -------------------- | -------------------------------------------- | ---------------------------------------------- |
| `webhook`            | Receives external HTTP calls                 | [webhook.md](webhook.md)                       |
| `cron`               | Scheduled execution via cron expressions     | [schedule.md](schedule.md)                     |
| `record`             | Fires on table record CRUD events            | [record.md](record.md)                         |
| `auth`               | Fires on authentication events               | [auth.md](auth.md)                             |
| `form`               | Fires on form submissions                    | [form.md](form.md)                             |
| `manual`             | Admin-initiated via button or API            | [manual.md](manual.md)                         |
| `automation-call`    | Fires when another automation calls this one | [automation-call.md](automation-call.md)       |
| `automation-failure` | Fires when another automation fails          | [automation-failure.md](automation-failure.md) |

---

## Cross-Cutting Concerns

The following features apply to ALL trigger types.

## US-AUTOMATIONS-TRIGGERS-001: Trigger Type Validation

**As a** developer,
**I want to** have trigger configurations validated against their schema at startup,
**so that** misconfigured triggers are caught early before runtime.

### Acceptance Criteria

| Spec ID                               | Criterion                                                          | Status |
| ------------------------------------- | ------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-TRIGGER-VALIDATION-001 | Webhook trigger validates required properties at startup           | ✅     |
| APP-AUTOMATION-TRIGGER-VALIDATION-002 | Cron trigger validates cron expression at startup                  | ✅     |
| APP-AUTOMATION-TRIGGER-VALIDATION-003 | Record trigger rejects when referenced table doesn't exist         | ✅     |
| APP-AUTOMATION-TRIGGER-VALIDATION-004 | Auth trigger rejects invalid auth event type                       | ✅     |
| APP-AUTOMATION-TRIGGER-VALIDATION-005 | Form trigger rejects when referenced form doesn't exist            | ✅     |
| APP-AUTOMATION-TRIGGER-VALIDATION-006 | Manual trigger validates config                                    | ✅     |
| APP-AUTOMATION-TRIGGER-VALIDATION-007 | Automation-call trigger rejects non-existent automation reference  | ✅     |
| APP-AUTOMATION-TRIGGER-VALIDATION-008 | Automation-failure trigger validates automations filter references | ✅     |

### Implementation References

- **Schema union**: `src/domain/models/app/automations/trigger/index.ts` (TriggerSchema union of all types)
- **Webhook**: `src/domain/models/app/automations/trigger/webhook.ts`
- **Cron**: `src/domain/models/app/automations/trigger/cron.ts`
- **Record**: `src/domain/models/app/automations/trigger/record.ts`
- **Auth**: `src/domain/models/app/automations/trigger/auth.ts`
- **Form**: `src/domain/models/app/automations/trigger/form.ts`
- **Manual**: `src/domain/models/app/automations/trigger/manual.ts`
- **Automation Call**: `src/domain/models/app/automations/trigger/automation-call.ts`
- **Automation Failure**: `src/domain/models/app/automations/trigger/automation-failure.ts`
- **Cross-validation**: `src/domain/models/app/index.ts` (AppSchema filters)
