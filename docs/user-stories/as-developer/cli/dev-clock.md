# Development Clock

> **Feature Area**: CLI - running a development server at a chosen instant
> **Environment variable**: `SOVRIUM_DEV_CLOCK` (not an AppSchema option: which instant a server answers at is the operator's, per run)
> **E2E Specs**: `specs/cli/dev-clock.spec.ts`, `specs/cli/seeding-data.spec.ts` (`CLI-SEED-045`, in the seed command's story)
> **Decision**: DEC-244 point 8

---

## Overview

`sovrium seed --today 2026-09-24` writes a data set anchored on one day: a task due "two days ago", a deal closing "in a week". Read on that day, the app answers as its designer drew it. Read six days later, every question the server answers from its own clock has moved: a filter on `$today` lists more rows, a formula over `CURRENT_DATE` flags more tasks as overdue. (A calendar opening on another week is the browser's clock, not the server's.) A browser clock can be pinned; the server's cannot.

The development clock is one environment variable that makes the server answer every "today" and "now" at a chosen instant, so a seeded app can be demonstrated, reviewed, measured or tested on the day it was written for.

**Competitive context**: Rails ships `travel_to` (ActiveSupport time helpers) and Laravel `Carbon::setTestNow()` for exactly this; libfaketime does it for any process. Both are test-only helpers: a frozen clock in production is a data-integrity defect (a record stamped with the wrong date is permanent), which is why the variable is refused, loudly, in production.

---

## US-CLI-DEV-CLOCK: A Development Server Answers Today at a Pinned Instant

**As a** developer demonstrating or testing a seeded app,
**I want to** start the server with `SOVRIUM_DEV_CLOCK=<ISO 8601 instant>` and have every "today" and "now" it computes answer at that instant,
**so that** an app seeded for one day reads the same whatever day I open it, and a review compares like with like.

### Configuration

```bash
sovrium seed app.yaml --today 2026-09-24
SOVRIUM_DEV_CLOCK=2026-09-24T10:00:00+02:00 sovrium start app.yaml
```

### Scope

Every server-side reading of the current day or instant: a relative-date filter value (`$today`, `$today+14d`, `$startOfMonth`), a formula over `CURRENT_DATE` / `NOW()` computed when a record is written, an automation template's `{{today}}` / `{{now}}`, and an overdue or due-soon predicate. The day a calendar or timeline opens on is not in it: those islands read the **browser's** clock, which a harness pins on its own (`--clock`), so a server-supplied opening day is not specified (DEC-247 point 12). Timestamps a record carries about itself (`created_at`, `updated_at`) and session and token expiry stay on the real clock: they record what happened, and a session that never expires is not a development convenience.

**Activity the console reads as a timeline is the exception.** A page view, a link click, an automation run and a conversation with its messages are stamped at the pinned instant, so an analytics period, a run history or a conversation list drawn for the pinned day holds them. These stamps start at the pinned instant and keep the order things happened in (`-005`, `-006`): two runs started one after the other are listed newest first, as on any host. A record's own `created_at` and `updated_at`, and session and token expiry, stay on the real clock. One exception follows from the same reasoning: a row `sovrium seed` writes without a `created_at` of its own is part of the data set drawn for the pinned day, so on a pinned host it is created at the pinned instant (`CLI-SEED-045`, in the seed command's story); a `created_at` the seed file writes is the source's own and wins, and an unpinned seed is unchanged.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                    | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CLI-DEV-CLOCK-001        | With `SOVRIUM_DEV_CLOCK` set, a filter on `$today` answers on the pinned day                                                                                                                                                                                                 | ✅     |
| APP-CLI-DEV-CLOCK-002        | With `SOVRIUM_DEV_CLOCK` set, a formula over `CURRENT_DATE` is computed on the pinned day when a record is written                                                                                                                                                           | ✅     |
| APP-CLI-DEV-CLOCK-003        | A server started with `NODE_ENV=production` refuses to boot while `SOVRIUM_DEV_CLOCK` is set, naming the variable                                                                                                                                                            | ✅     |
| APP-CLI-DEV-CLOCK-004        | A `SOVRIUM_DEV_CLOCK` that is not an ISO 8601 instant is refused at boot, naming the value and the format it expects                                                                                                                                                         | ✅     |
| APP-CLI-DEV-CLOCK-005        | With `SOVRIUM_DEV_CLOCK` set, an automation run is stamped at the pinned instant, and two runs keep the order they started in                                                                                                                                                | ✅     |
| APP-CLI-DEV-CLOCK-006        | With `SOVRIUM_DEV_CLOCK` set, a conversation and its messages are stamped at the pinned instant, and two conversations keep the order they were held in                                                                                                                      | ✅     |
| APP-CLI-DEV-CLOCK-007        | With `SOVRIUM_DEV_CLOCK` set, the console's run figures count the runs the pinned host made: the 24-hour totals, the success rate and the Overview's Runs figure include them, failures since the instance started count them, and the chart's last bucket is the pinned day | ✅     |
| APP-CLI-DEV-CLOCK-008        | With `SOVRIUM_DEV_CLOCK` set, pausing an automation stamps the pause at the pinned instant, not at the real time                                                                                                                                                             | ✅     |
| APP-CLI-DEV-CLOCK-009        | With `SOVRIUM_DEV_CLOCK` set, a form submission is received at the pinned instant (plus the real time elapsed since boot), as runs and conversations are                                                                                                                     | ✅     |
| APP-CLI-DEV-CLOCK-010        | With `SOVRIUM_DEV_CLOCK` set, a file uploaded to a bucket is dated at the pinned instant (plus the real time elapsed since boot)                                                                                                                                             | ✅     |
| APP-CLI-DEV-CLOCK-011        | With `SOVRIUM_DEV_CLOCK` set, an API key reads created at the pinned instant (plus the real time elapsed since boot), in the answer that creates it and in the list                                                                                                          | ✅     |
| APP-CLI-DEV-CLOCK-012        | With `SOVRIUM_DEV_CLOCK` set, the console counts the form submissions received since the pinned host started: the attention list names them and the Submissions figure reads « 2 since this instance started »                                                               | ✅     |
| APP-CLI-DEV-CLOCK-013        | A server whose public origin is not loopback refuses to boot while `SOVRIUM_DEV_CLOCK` is set, naming the variable and `BASE_URL`, even with `NODE_ENV` unset                                                                                                                | ✅     |
| APP-CLI-DEV-CLOCK-014        | A `SOVRIUM_DEV_RETRY_DELAY` other than `max` is refused at boot, naming the variable and the value                                                                                                                                                                           | ✅     |
| APP-CLI-DEV-CLOCK-015        | A server whose public origin is not loopback refuses to boot while `SOVRIUM_DEV_RETRY_DELAY` is set, naming the variable                                                                                                                                                     | ✅     |
| APP-CLI-DEV-CLOCK-REGRESSION | A template reviewed days after its seed still answers on the seed day                                                                                                                                                                                                        | ✅     |

### Implementation References

- **Relative-date tokens**: `src/domain/models/app/pages/components/relative-date-filter.ts` resolves `$today` per request, from the pinned instant when one is set and from the real clock otherwise.
- **Formulas over `CURRENT_DATE`**: `src/infrastructure/database/formula/formula-trigger-generators.ts` — a volatile formula is computed by a write trigger that reads the database's own clock, so the pinned day has to reach the trigger (both dialects).
- **Env model**: `src/domain/models/process-env/dev-clock.ts` reads an env snapshot, as the `SOVRIUM_TIMEZONE` reader does; the empty string means unset. The pinned instant reaches the formula triggers through `src/infrastructure/database/formula/formula-dev-clock.ts`.
- **Seeded rows**: `sovrium seed` (`src/cli/commands/seed/write.ts`) stamps an undated row from the same pinned instant when the variable is set; its criterion is the seed command's `CLI-SEED-045` (`specs/cli/seeding-data.spec.ts`).

---

## Coverage Summary

| User Story       | Title                                                  | Spec Count        | Status   |
| ---------------- | ------------------------------------------------------ | ----------------- | -------- |
| US-CLI-DEV-CLOCK | A Development Server Answers Today at a Pinned Instant | 15 + 1 regression | Complete |
