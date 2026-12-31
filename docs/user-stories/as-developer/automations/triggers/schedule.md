# Trigger Type: Schedule (Cron)

> **Feature Area**: Automations - Schedule Trigger
> **Schema**: `src/domain/models/app/automations/trigger/cron.ts`, `src/domain/models/app/automations/trigger/trigger-history.ts` (`history: none`)
> **Decision**: DEC-877 (`history: none`)

## US-AUTOMATIONS-TRIGGERS-SCHEDULE: Schedule (Cron) Trigger

**As a** developer,
**I want to** configure cron-based schedule triggers,
**so that** automations can execute on recurring time-based schedules.

### Overview

The cron trigger enables scheduled execution of automations using standard cron expressions. It supports 5-field (minute through day-of-week) and optional 6-field (with seconds) expressions, plus IANA timezone configuration so schedules respect business hours in the correct locale. When timezone is omitted, the operator timezone is used: `SOVRIUM_TIMEZONE`, which is UTC when unset (see [Operator Timezone](../../infrastructure/operator-timezone.md)).

### Configuration

```yaml
automations:
  # Weekday morning report
  - name: daily-report
    trigger:
      type: cron
      expression: '0 9 * * 1-5'
      timezone: America/New_York

  # Every 15 minutes
  - name: sync-inventory
    trigger:
      type: cron
      expression: '*/15 * * * *'

  # Monthly on the 1st at midnight UTC
  - name: monthly-cleanup
    trigger:
      type: cron
      expression: '0 0 1 * *'

  # Hourly during business hours (Tokyo)
  - name: jp-status-check
    trigger:
      type: cron
      expression: '0 9-17 * * 1-5'
      timezone: Asia/Tokyo
```

### Cron Expression Reference

| Field        | Values | Special Characters |
| ------------ | ------ | ------------------ |
| Minute       | 0-59   | `*` `,` `-` `/`    |
| Hour         | 0-23   | `*` `,` `-` `/`    |
| Day of Month | 1-31   | `*` `,` `-` `/`    |
| Month        | 1-12   | `*` `,` `-` `/`    |
| Day of Week  | 0-7    | `*` `,` `-` `/`    |

> Day of Week accepts both `0` and `7` for Sunday (POSIX); `7` is normalized to `0`.

Sovrium also supports the optional 6-field form (with seconds) accepted by Effect's Cron module, e.g. `*/2 * * * * *` (every 2 seconds).

### Validation Library

Cron expressions are parsed by **Effect's `Cron` module** ([docs](https://effect.website/docs/scheduling/cron/)). This means:

- Field ranges are **strictly enforced** at boot — a value of `60` for minute, `24` for hour, `32` for day-of-month, `13` for month, or `8` for weekday will reject the configuration.
- Step expressions like `*/0` (division by zero) are rejected.
- Garbage strings (`every 5 minutes`, `not-a-cron`) are rejected.

### Aliases Are Not Supported

Cron alias shorthands (`@daily`, `@hourly`, `@weekly`, `@monthly`, `@yearly`, `@reboot`) are **rejected**. Use explicit cron expressions instead:

| Instead of | Use         |
| ---------- | ----------- |
| `@hourly`  | `0 * * * *` |
| `@daily`   | `0 0 * * *` |
| `@weekly`  | `0 0 * * 0` |
| `@monthly` | `0 0 1 * *` |
| `@yearly`  | `0 0 1 1 *` |

### Timezone Validation

The `timezone` field is validated as an **IANA identifier** (e.g. `UTC`, `America/New_York`, `Europe/Paris`, `Asia/Tokyo`, `Australia/Sydney`). Unknown or malformed zones (e.g. `Not/A_Real_Zone`, `EST`, `GMT+5`) cause a schema validation error at server boot.

When `timezone` is omitted, it defaults to the operator timezone, `SOVRIUM_TIMEZONE`, which is UTC when unset — so on an instance that never sets it, omitting the zone is semantically identical to `timezone: 'UTC'`. `GET /api/automations` reports the effective zone in `trigger.timezone`. An explicit `timezone` always wins over the operator timezone.

### API Contract: `nextRunAt`

`GET /api/automations` returns `trigger.nextRunAt` as an **ISO-8601 UTC string** for cron triggers, computed on read from the cron expression and timezone:

```json
{
  "name": "noon-utc",
  "trigger": {
    "type": "cron",
    "expression": "0 12 * * *",
    "timezone": "UTC",
    "nextRunAt": "2026-05-05T12:00:00.000Z"
  },
  "actions": [...]
}
```

The value is always in the future, always UTC, and respects DST when the timezone is a DST-observing zone (e.g. `America/New_York`).

### Scheduler Lifecycle

Cron jobs are registered with a live `CronScheduler` adapter when the server boots and are **cancelled when the server shuts down** via Effect's `Layer.scoped` cleanup. Restarting the server with a different schema tears down the previous scheduler before standing up a new one — no zombie timers leak across restarts.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                           | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-SCHEDULE-001 | Cron trigger accepts valid cron expression + timezone                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-002 | Cron trigger defaults timezone to the operator timezone (UTC when `SOVRIUM_TIMEZONE` is unset) when omitted                                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-003 | Rejects out-of-range cron fields (minute>59, hour>23, day>31, month>12, dow>6)                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-004 | Rejects zero-step expression (`*/0 * * * *`)                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-005 | Rejects non-cron garbage strings                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-006 | Rejects cron aliases (`@daily`, `@hourly`, `@weekly`)                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-007 | Rejects invalid IANA timezone identifiers                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-008 | Accepts common IANA timezones (UTC, NY, Tokyo, Paris, Sydney)                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-009 | `GET /api/automations` exposes well-formed ISO-8601 `trigger.nextRunAt`                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-010 | `nextRunAt` is DST-aware (UTC vs America/New_York → 4-5h delta)                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-011 | Omitted timezone produces same `nextRunAt` as explicit `'UTC'`                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-012 | Cron-triggered automation actually fires (live scheduler observed via run history)                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-013 | Scheduler lifecycle: no zombie timers after server teardown                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-014 | Cron automation can be manually invoked on demand ("run now") by an operator                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-015 | On-demand cron invocation is operator-gated (anonymous caller rejected)                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-016 | After its first fire, a scheduled one-record read issues at most 6 database statements per run: the automation's definition is read once per boot, not again on every fire                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-017 | A schedule declaring `history: none` keeps no run row for a run that succeeds, while its work is done and a twin schedule keeping `minimal` history still records its runs                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-018 | A schedule declaring `history: none` still records a run that fails, with its error and without trigger data or steps                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-019 | A cron trigger whose expression is a phrase of the schedule grammar runs when the phrase says, in its timezone: every weekday, a named day, every day, a day of the month and every few minutes                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-020 | Validate refuses a phrase outside the schedule grammar or out of range, naming it and pointing to a cron expression, and accepts the grammar in any case with a 12-hour time                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-021 | An automation scheduled every few seconds in words runs on the live scheduler                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-022 | Validate refuses a phrase whose count does not divide its unit, every 7 minutes, every 45 seconds or every 23 hours, naming the phrase and the nearest counts that work, and accepts every 6 minutes and every 8 hours                                              | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-023 | A schedule run on demand whose run is still running when the request budget runs out answers `202` with `{ runId, status }` before the idle guard would cut the connection, as a manual trigger does, and the run completes with its output kept in the run history | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-024 | When a sprint has ended, the nightly rollover moves its unfinished tasks to the next sprint and leaves its finished tasks where they are                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-025 | A task the rollover moved is not moved again by a later run, and a later sprint ending moves its own unfinished tasks in turn                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-026 | With no sprint after the one that ended, the rollover leaves its unfinished tasks where they are and creates no sprint, and moves them once the next sprint is planned                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-027 | The rollover runs as the app and moves tasks that only an admin may move by hand, while a member can neither set a task's sprint nor run the rollover on demand                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-028 | With two servers running one app on the same PostgreSQL database, a scheduled automation runs once per tick, never once per server                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-SCHEDULE-029 | When a server cannot record its claim on a tick, the tick does not run on it, is not run late, and is counted on `/api/metrics` as `automation_ticks_skipped_total` for that automation                                                                             | ✅     |

### Once per tick, whatever the number of servers (`-028`)

Several servers on one PostgreSQL database are a supported deployment. Each server arms the app's schedules, so without a claim shared through the database every tick runs once per server: a digest goes out twice, a nightly job creates its records twice, and `concurrency.limit: 1` no longer means one at a time. Record templates already create each period's record once across servers; a schedule makes the same promise. Whichever server claims a tick first runs it, and the others let it pass. SQLite runs one server, so the criterion is PostgreSQL's.

### A tick that cannot be claimed is skipped, counted, never run late (`-029`, DEC-1770)

A schedule runs at most once per tick. A server that cannot record its claim on a tick (the database refuses the write, the connection is gone) does not run that tick: running without a claim could run it twice. It does not run it late either, and does not retry: the next tick runs as usual. The skip is never silent: the server logs the automation, the tick and the cause, and counts it on `/api/metrics` as `automation_ticks_skipped_total{automation}`, so an operator can alert on it. The spec makes the database refuse the claim from its own connection (a trigger on the claims table that raises), then lifts the refusal and sees the next tick run, so the absence of a run is shown to be the skip and not a stopped scheduler. An event-triggered automation is the other guarantee: at least once, with its event key.

### Sprints that roll their unfinished tasks over (`-024` to `-027`)

A team that plans in sprints wants the tasks it did not finish to move to the next sprint when a sprint ends, without anyone moving them by hand. This is a recipe, not a new key (DEC-1571): a `sprints` table with `starts_on` and `ends_on` dates, a `tasks` table whose many-to-one `sprint` relationship and `status` say where each task stands, and a nightly cron automation of three record steps. It lists the sprints whose `ends_on` is before `{{today "UTC"}}`; for each, it lists the next sprint (the earliest whose `starts_on` is after that end and whose `ends_on` is not yet past, `limit: 1`); inside a loop over that zero-or-one result, one `record/update` with a filter moves the ended sprint's tasks whose status is not `Done` into it.

- **Unfinished** is any status other than `Done`. `status` is required with a default, so no task is without one.
- **Finished tasks stay** in the sprint they were finished in, so a past sprint still lists what it delivered.
- **Repeating is safe**: a moved task no longer belongs to the ended sprint, so a later run finds nothing more to move from it, and writes nothing.
- **No next sprint**: the tasks stay where they are and no sprint is created; the first run after the next sprint is planned moves them.
- **Rights**: the automation runs as the app, as every scheduled run does, and an admin's "run now" runs it the same way. Members change a task's status; only an admin plans sprints or sets a task's sprint by hand (a field-level write permission), and a member can neither set it through the records API nor run the rollover on demand. Both are answered 404.

### What one scheduled run costs

Every fire of a scheduled automation is booked in the system tables (a run row, its step rows) and
runs its actions. The per-run cost histograms
(`automation.run.db.statements|transactions|catalog_probes`,
`US-INFRASTRUCTURE-OBSERVABILITY-TRACING`) count it. The pause check is read on every fire on
purpose, so a resume applies at the next tick.

SCHEDULE-016 bounds the rest: an automation's definition is read once per boot and kept, so a run
issues at most 6 statements. A config reload restarts the scheduler with the new definition
(`CLI-SERVER-024`), so a kept definition never outlives the config that declared it. The catalog
lookup and the transaction are the read path's, pinned by `API-RECORDS-QUERY-COST-006` and `-007`.

### A tick that keeps no history (`history: none`)

A schedule firing every minute writes one run row per fire, and those rows record nothing the app's own tables do not already hold. `history: none` (DEC-877) keeps no row for a run that succeeds; a run that fails, times out or is cancelled keeps the row `history: minimal` keeps — its status, trigger name, timings and error, without trigger data or steps — so failures stay visible in the console and keep feeding the failure trigger. The run itself is unchanged: it executes, counts in the run metrics, and does its work (SCHEDULE-017, -018). `none` is accepted on every trigger type; the schedule is where it is specified because a tick is its first use.

### On-Demand Invocation ("Run Now")

A `cron`-triggered automation is normally fired only by the live scheduler when its schedule comes due. An authorized operator (admin) can also invoke it **on demand** — running its action chain once immediately without waiting for the next scheduled fire. This is the "Run now" affordance every scheduling product exposes (it is also what an integration test needs to exercise a scheduled flow deterministically rather than racing the clock).

- The invocation runs the automation's actions exactly once and returns the same trigger-response body shape as the webhook/manual triggers (`id`, `status`, last-action `output`).
- It does **not** alter or reschedule the cron timer — the next scheduled fire is unaffected.
- It is **operator-gated**: an anonymous caller cannot fire a scheduled, system-triggered workflow on demand (rejected with 404, matching the manual trigger's anti-enumeration convention).

### A schedule in plain English (`-019` to `-021`)

A cron trigger's `expression` also takes a phrase from a small, fixed English grammar, translated when the config loads into the cron expression it means (DEC-1448). Everything else is the cron trigger's: `timezone`, `nextRunAt`, run now, history.

| Phrase                                       | Means                                                 |
| -------------------------------------------- | ----------------------------------------------------- |
| `every 30 seconds`, `every second`           | `*/30 * * * * *`, `* * * * * *` (a count dividing 60) |
| `every 15 minutes`, `every minute`           | `*/15 * * * *` (a count dividing 60)                  |
| `every 2 hours`, `every hour`                | `0 */2 * * *` (a count dividing 24), on the hour      |
| `every day at 18:00`                         | `0 18 * * *`                                          |
| `every weekday at 9:30am`                    | `30 9 * * 1-5`                                        |
| `every weekend day at 10:00`                 | `0 10 * * 0,6`                                        |
| `every monday, wednesday and friday at 8:00` | `0 8 * * 1,3,5`                                       |
| `on the 1st of every month at 07:00`         | `0 7 1 * *` (1st to 31st)                             |

- A time is `H:MM` on a 24-hour clock, or `H` or `H:MM` with `am` or `pm`. Case and extra spaces do not matter; day names are written in full.
- **A count divides its unit** (DEC-1452 point 16): seconds and minutes take 1, 2, 3, 4, 5, 6, 10, 12, 15, 20 or 30; hours take 1, 2, 3, 4, 6, 8 or 12. Cron restarts a count at the top of its unit, so any other count would leave a short gap at the turn (`every 7 minutes` ran at :56 and :00, `every 23 hours` at 23:00 and 00:00); such a phrase is refused, naming the nearest counts that work. A day of the month a month lacks is skipped (`31st`). The manual says both.
- **A phrase outside the grammar is refused** by `validate` and at boot, naming the phrase and saying that a cron expression is the alternative; so is a count out of range (`every 61 minutes`). Nothing is guessed: no other language, no "every other", no "last day".
- A valid cron expression keeps its meaning; a string is read as a phrase only when it is not cron syntax.

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/cron.ts` — uses Effect's `Cron.parse` for expression validation; timezone validated as IANA identifier.
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **Scheduler adapter**: live `CronScheduler` (Effect `Layer.scoped`) — registers/cancels jobs at boot/shutdown.
- **API surfacing**: `GET /api/automations` derives `trigger.nextRunAt` on read.
- **Run history**: `GET /api/automations/runs?automationName=<name>` — observable evidence that the scheduler fired.
- **On-demand invoke**: `POST /api/automations/:name/trigger`, through the `runCronAutomation` use-case.
