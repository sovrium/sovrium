# US-ADMIN-NOTIFICATIONS-WEEKLY-DIGEST: A weekly summary of the instance, by email

> **Feature Area**: Admin Dashboard — Operator notifications
> **Schemas**:
>
> - API — `src/domain/models/api/admin/notifications/weekly-digest.ts` (the digest document, `v: 1`, and the trigger route's response)
> - Storage — `system.admin_digest_snapshots` (PostgreSQL) and `system_admin_digest_snapshots` (SQLite): one row per summary, its `metrics` holding the digest document
>
> **API Routes**:
>
> - `POST /api/internal/notifications/weekly-digest` — token-gated trigger, answers `{ sent, recipients, digest }`
>
> **E2E Specs**: `specs/admin/notifications/weekly-digest.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The failure alerts tell an operator when something breaks. Nothing tells them how the instance is doing when nothing breaks: how many runs went through, which tables grew, how much disk the database takes, whether an invitation is still waiting. Most weeks nobody opens the admin console, and a quiet instance should still say it is fine.

This story sends one email a week to the people who operate the instance, summarising the week in five sections. It is on by default, and every operator can switch it off for themselves.

### What the summary reports

Every figure covers the week that just ended, `[start, end)`, and is a **count** — never a stored value.

| Section         | Figures                                                                                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Automations** | Runs, failures (timed-out and interrupted runs included, and each also counted on its own), the success rate, the five automations that failed most with the first line of their last error, and every paused automation — an automatic pause marked as such |
| **Data**        | Rows per table with the change since last week, rows written this week, new accounts, active accounts, form submissions, and files uploaded (count and bytes)                                                                                                |
| **System**      | Database size and file-storage size with their change since last week, healthy connections out of those declared, engine version changes, whether the engine needs an upgrade, and error and critical audit entries grouped by action (five at most)         |
| **Attention**   | Required environment variables that are not set, expired connection tokens, invitations still awaiting acceptance, and security alerts on the running engine                                                                                                 |
| **Header**      | The app's name, opening the subject as `[<app>]`, and the period, written in the operator timezone. The app's version and the engine version sit in the footer                                                                                               |

### What the summary never contains

No record value, no user's email address or name, no secret. A table appears by its name and its counts; an account appears only inside a count; an automation's last error appears as a one-line summary capped at 200 characters, with connection strings redacted and any value a database constraint echoes replaced — a unique violation reads `Key (email)=(…)`, naming the column and never the colliding value. The email goes to a list of people, and it must be safe to forward.

In the HTML part, a section's per-item lines — one per table, per failing automation, per paused automation — render as a list; the plain-text part keeps them as hyphenated lines. A size under ten of its unit keeps one decimal (`2.5 KB`), so a small figure is not rounded by up to a fifth; from ten upward it is a whole number (`12 MB`).

There is deliberately **no "what changed in your configuration" section**. The configuration is a file the operator edits, under version control; its history belongs to that file, and a summary that re-reported it would be a second, weaker record of the same thing.

### When it is sent

On the schedule `SOVRIUM_NOTIFY_DIGEST_CRON`, which defaults to `0 8 * * 1` — Monday at 08:00 — read in the operator timezone `SOVRIUM_TIMEZONE` (UTC when unset). `weekly`, the default for `SOVRIUM_NOTIFY_DIGEST`, keeps it on. `SOVRIUM_NOTIFY_DIGEST=off` switches the summary off for the whole instance: no weekly job is scheduled, nothing is caught up at boot, and a summary run on demand is computed but neither stored nor sent — so a switched-off instance keeps no baseline, and the first summary after switching it back on is a baseline week again.

### To whom

- Every admin-tier account that is not banned and has **Weekly summary** switched on in the Notifications section of its profile — only when the app declares `auth:`, since without it there are no accounts.
- Every address listed in `SOVRIUM_NOTIFY_TO`, whatever the app declares. An app with no accounts at all still gets its summary this way.

An address that is both an admin's and listed in `SOVRIUM_NOTIFY_TO` receives one email.

### The baseline week, and the week after

Each summary is kept, with its figures, so the next one can say what changed. The first summary an instance ever sends has nothing to compare with: it says it is a **baseline week**, and every "change since last week" figure is empty rather than zero. From the second summary on, sizes and row counts show their change against the one before.

### After a restart

A server that was stopped over its Monday morning must not skip the week. When it starts, if the last summary covers a period that ended more than a week ago, it sends **one** summary at once, for the whole stretch since that period ended, with the real dates — not one per missed week. It names a security alert or a newer engine release the instance already knew from its last check, and never waits for a new one. An instance that has never sent a summary waits for its first scheduled one.

---

## US-ADMIN-NOTIFICATIONS-WEEKLY-DIGEST: A weekly summary of the instance, by email

**As a** Sovrium operator, **I want to** receive a short email every week that tells me how my automations, my data and my instance did, and what is waiting on me, **so that** I know the instance is healthy without having to open the console, and I notice a slow drift — a growing database, a quietly failing automation — before it becomes an incident.

**As an** operator who does not want it, **I want to** switch the weekly summary off for myself, **so that** the email reaches only the people who read it.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                             | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-001        | The trigger route answers 404 without the scheduler token                                                                                                                                             | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-002        | The digest reports runs, failures and success rate for the past 7 days                                                                                                                                | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-003        | It lists the top failing automations with their failure counts                                                                                                                                        | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-004        | It lists paused automations, marking automatic pauses                                                                                                                                                 | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-005        | It reports rows per table and rows written this week                                                                                                                                                  | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-006        | It reports new users and form submissions this week                                                                                                                                                   | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-007        | It reports storage and database size                                                                                                                                                                  | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-008        | It reports error and critical audit entries grouped by action                                                                                                                                         | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-009        | The first digest is marked as a baseline week; the second shows changes against the first                                                                                                             | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-010        | No record value, user email or user name appears in the email                                                                                                                                         | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-011        | Admins who switched the weekly summary off receive nothing                                                                                                                                            | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-012        | `SOVRIUM_NOTIFY_DIGEST=off` stores nothing and sends nothing                                                                                                                                          | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-013        | The subject names the app, the footer carries its identity, and the period is in the operator timezone                                                                                                | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-014        | On boot, a missed week is caught up with a single digest                                                                                                                                              | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-015        | The failing automation's error line shows a constraint payload as `Key (email)=(…)`, never the value                                                                                                  | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-016        | List lines render as list items and a size under ten units prints one decimal                                                                                                                         | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-017        | An OAuth2 connection nobody has authorized is not counted healthy, and is counted as waiting on an operator                                                                                           | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-018        | A newer engine release is one line of the Instance section, ending with the upgrade command, and does not count as waiting on the operator. It says when the security advisories could not be checked | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-019        | A security alert on the running engine is counted in the headline and under "Waiting on you", and named in the Instance section with the release that fixes it                                        | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-020        | A summary stored before the release status existed is still compared against, and so is one that carries it                                                                                           | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-021        | A failed release check is said in the Instance section and never reads as up to date; with the check switched off the summary says nothing about releases                                             | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-022        | A security alert found before a release check failed is still counted in the headline and named in the Instance section, which says the last check failed                                             | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-023        | A summary caught up at boot counts and names a security alert the instance already knew, however long it was down, without waiting for a new check                                                    | ✅     |
| ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-REGRESSION | An operator receives a weekly summary of real activity, a baseline first and a compared week next, with nothing personal in it                                                                        | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                                                     | Spec file                                         |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-001` … `ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-023`, `ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-REGRESSION` | `specs/admin/notifications/weekly-digest.spec.ts` |

### Implementation References

- Digest document and route response: `src/domain/models/api/admin/notifications/weekly-digest.ts`
- Recipients (the `weeklyDigest` preference, `SOVRIUM_NOTIFY_TO`): `src/application/use-cases/admin/resolve-notification-recipients.ts`
- Email layout shared with the automation alerts: `src/infrastructure/email/system-notification-template.ts`
- Token gate shared with the other scheduled jobs: `src/presentation/api/runtime/internal-scheduler-gate.ts`
- Sibling stories: the failure alerts and their hourly roll-up ([US-AUTOMATIONS-RETRY-AND-FAILURE-009](../../../as-developer/automations/retry-and-failure.md)), automatic pauses ([US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO](../../../as-developer/automations/operational-pause-auto.md))

### Implementation Notes

- **Tests do not wait a week.** The summary is a scheduled job; `POST /api/internal/notifications/weekly-digest` runs it on demand. It is gated like `POST /api/account/purge-due`: without a matching `X-Internal-Scheduler-Token` — and always when `INTERNAL_SCHEDULER_TOKEN` is unset, which is the production posture — it answers 404 as if it did not exist. It returns the computed digest, so a test reads the figures from JSON and uses the mailbox only for delivery, recipients and the exclusion check.
- **A summary nobody receives is still kept.** When the summary is on but resolves to zero recipients — every admin switched it off, and `SOVRIUM_NOTIFY_TO` is empty — the snapshot row is written anyway, so the following week still has something to compare with; its `sent_at` stays empty when delivery failed. This covers the zero-recipients case only: `SOVRIUM_NOTIFY_DIGEST=off` stores nothing and sends nothing, and registers no scheduled job.
- **Single instance.** Two servers on one database would each send the summary. Run one.
