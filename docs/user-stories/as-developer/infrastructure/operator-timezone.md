# Operator Timezone

> **Feature Area**: Infrastructure - Operator-controlled runtime configuration
> **Schema**: `src/domain/models/app/automations/trigger/cron.ts` (`timezone` is optional, no decoding default); the `SOVRIUM_TIMEZONE` parser is `src/domain/models/process-env/timezone.ts`
> **API Routes**: `GET /api/automations` (`trigger.timezone`, `trigger.nextRunAt`), `GET /api/agents/:name/schedule` (`timezone`, `nextRunAt`), `GET /api/tables/:tableId/records?format=display`
> **E2E Specs**: `specs/infrastructure/operator-timezone.spec.ts`
> **Status**: Complete

---

## Overview

A self-hosted instance runs for one organisation in one place, and every time it shows or schedules is read by the people of that place. An operator in Paris writing `0 9 * * *` means nine o'clock in Paris, in every season.

Sovrium has **one operator timezone**, set by one environment variable:

```bash
SOVRIUM_TIMEZONE=Europe/Paris   # IANA zone name; UTC when unset
```

- **It is an IANA zone name** (`Europe/Paris`, `America/New_York`, `Asia/Tokyo`, `UTC`). Unset or empty resolves to `UTC`.
- **It is validated at boot.** An unknown zone refuses to start the server, and the error names both the variable and the value, so a typo is found on the first start rather than weeks later when a schedule fires at the wrong hour.
- **POSIX `TZ` is deliberately ignored.** `TZ` is set by container images, hosting platforms and shells for their own reasons; letting it move every schedule of the application would make a deploy change business behaviour silently. Only `SOVRIUM_TIMEZONE` does.
- **It is a default, never an override.** Anything that declares its own `timezone` keeps it: a cron trigger, an agent schedule, a date action, a `?timezone=` query parameter on the records API. The operator timezone only fills the gap where nothing was declared.
- **It is operator configuration, not app configuration.** It lives in the environment, never in the app schema, because the same app config deployed by two organisations in two countries must be able to run in two zones.

## Behavior

**What follows the operator timezone** when it declares no zone of its own:

- Cron-triggered automations: when they fire, and the `nextRunAt` the automation listing reports. The listing reports the effective `timezone` too, so a reader sees which zone a schedule actually runs in.
- Agent schedules: when they fire, and the `timezone` and `nextRunAt` their schedule readback reports.
- Date actions in automations (`format` and the other `date` operators, and the date helpers of templates): the calendar day and the wall-clock time they compute.
- Display formatting of records (`?format=display`): the date and time a `datetime` or `time` field shows, and the zone its answer names, unless the field or the request names a zone. A `date` is a day: it shows as stored and its answer names no zone (`-009`).
- The built-in system jobs (account purge, activity-log retention) and the day boundaries of retention and analytics counters: they cut at midnight in the operator timezone.
- The operator console's date and time stamps.

**What stays in UTC by contract**, whatever the operator timezone:

- An agent's daily token budget resets at midnight UTC. That boundary is part of the documented budget contract and does not move with the operator.
- Every timestamp stored in the database and every instant on the wire (`createdAt`, `nextRunAt`, run timestamps) stays an ISO 8601 instant. The operator timezone changes how an instant is shown or when a schedule fires, never how an instant is stored.

---

## US-INFRASTRUCTURE-OPERATOR-TIMEZONE: One operator timezone is the default for every timed feature

**As a** developer deploying Sovrium for an organisation,
**I want to** set the organisation's timezone once, in `SOVRIUM_TIMEZONE`, and have every schedule, date computation and displayed time follow it unless it names its own zone,
**so that** a job written for 09:00 runs at 09:00 where the people are, dates render on the right calendar day, and a mistyped zone stops the server at boot instead of shifting the business by hours.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                    | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-OPERATOR-TIMEZONE-001        | With no `SOVRIUM_TIMEZONE`, a cron trigger with no timezone reports its next run in UTC                                      | ✅     |
| APP-OPERATOR-TIMEZONE-002        | With `SOVRIUM_TIMEZONE=Europe/Paris`, a cron trigger with no timezone reports its next run at 09:00 Paris time               | ✅     |
| APP-OPERATOR-TIMEZONE-003        | A cron trigger's own `timezone` wins over `SOVRIUM_TIMEZONE`                                                                 | ✅     |
| APP-OPERATOR-TIMEZONE-004        | An agent schedule with no timezone follows `SOVRIUM_TIMEZONE`                                                                | ✅     |
| APP-OPERATOR-TIMEZONE-005        | A date action with no `timezone` formats in the operator timezone                                                            | ✅     |
| APP-OPERATOR-TIMEZONE-006        | Records read with `?format=display` render dates and times in the operator timezone                                          | ✅     |
| APP-OPERATOR-TIMEZONE-007        | An invalid `SOVRIUM_TIMEZONE` refuses to boot, naming the variable and the value                                             | ✅     |
| APP-OPERATOR-TIMEZONE-008        | `TZ` alone does not change the operator timezone                                                                             | ✅     |
| APP-OPERATOR-TIMEZONE-009        | Records read with `?format=display` name the operator timezone for a `datetime` and no timezone for a `date`, which is a day | ✅     |
| APP-OPERATOR-TIMEZONE-010        | A `date` declaring its own `timeZone`, read with `?format=display`, shows its stored day and names no timezone               | ✅     |
| APP-OPERATOR-TIMEZONE-REGRESSION | The operator timezone drives cron triggers, agent schedules, date actions and display formatting, and explicit zones win     | ✅     |

`-001` and `-008` are guards: they pin that an instance which never sets `SOVRIUM_TIMEZONE` schedules in UTC, and that a `TZ` injected by a container or platform cannot move it.

### Implementation References

- **Cron trigger schema**: `src/domain/models/app/automations/trigger/cron.ts` (`timezone` optional; validated as an IANA zone only when present)
- **Automation listing**: `src/presentation/api/automations/routes.ts` (`computeCronNextRunOverlay`)
- **Agent schedule readback**: `src/presentation/api/agents/schedule-routes.ts` (`computeNextRunAt`)
- **Cron scheduler**: `src/infrastructure/scheduling/cron-scheduler-live.ts`, `src/infrastructure/scheduling/register-cron-automations.ts`
- **Display formatting**: `src/domain/models/app/tables/display-formatter-service.ts`
- **E2E Spec**: `specs/infrastructure/operator-timezone.spec.ts`
