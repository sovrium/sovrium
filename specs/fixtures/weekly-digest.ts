/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, type APIRequestContext } from '@playwright/test'
import { INTERNAL_SCHEDULER_HEADERS, waitForMailMatching } from './automation-alerts'
import type { MailpitEmail, MailpitHelper } from './email'
import type { ExecuteQueryFn } from './types'
import type {
  WeeklyDigest,
  WeeklyDigestTriggerResponse,
} from '@/domain/models/api/admin/notifications/weekly-digest'

/**
 * Helpers for the weekly-summary specs.
 *
 * The summary is a scheduled job; the specs run it on demand through the
 * token-gated `POST /api/internal/notifications/weekly-digest`, which answers
 * `{ sent, recipients, digest }`. Figures are read from that JSON; Mailpit is
 * read only for delivery, recipients and what the email must never contain.
 *
 * Every snapshot helper targets the PostgreSQL table
 * `system.admin_digest_snapshots` — these specs run on the default engine.
 */

export const WEEKLY_DIGEST_ROUTE = '/api/internal/notifications/weekly-digest'

const DAY_MS = 24 * 60 * 60 * 1000

/** Run the weekly summary now and return its body; fails the test unless 200. */
export async function runWeeklyDigest(
  request: APIRequestContext
): Promise<WeeklyDigestTriggerResponse> {
  const response = await request.post(WEEKLY_DIGEST_ROUTE, { headers: INTERNAL_SCHEDULER_HEADERS })
  expect(response.status(), 'the weekly-digest trigger route answered').toBe(200)
  return (await response.json()) as WeeklyDigestTriggerResponse
}

/** Everything in `to`'s mailbox, with bodies, without waiting. */
export async function inbox(mailpit: MailpitHelper, to: string): Promise<readonly MailpitEmail[]> {
  const summaries = await mailpit.searchMessages(`to:${to}`)
  return Promise.all(summaries.map((summary) => mailpit.getEmailById(summary.ID)))
}

/**
 * Wait until `to` holds at least `count` messages, and return them all with
 * bodies. Searched on the recipient alone: a digest reader's mailbox is built
 * to hold only the summary, and the subject's wording is not part of the
 * contract. A timeout carries the server's `[weekly-digest]` log lines, so a
 * send that failed and was logged names itself.
 */
export async function waitForInbox(
  mailpit: MailpitHelper,
  to: string,
  count = 1
): Promise<readonly MailpitEmail[]> {
  return waitForMailMatching(mailpit, `to:${to}`, { count, logTag: '[weekly-digest]' })
}

/** A pause long enough for a stray email to have arrived, before asserting there is none. */
export const settle = (ms = 3000): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** A date as `YYYY-MM-DD` on the wall calendar of `timeZone`. */
export function calendarDate(at: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(at))
}

/**
 * An instant `daysAgo` days before now, at 23:30 UTC — which is already the
 * NEXT day in Europe/Paris in both summer (+2) and winter (+1). A period
 * starting there makes the operator zone observable on a calendar date.
 */
export function lateEveningUtc(daysAgo: number): Date {
  const at = new Date(Date.now() - daysAgo * DAY_MS)
  at.setUTCHours(23, 30, 0, 0)
  return at
}

/** A valid version-1 digest document, as an earlier summary would have stored it. */
export function storedDigest(input: {
  readonly periodStart: Date
  readonly periodEnd: Date
  readonly tables?: ReadonlyArray<{ readonly name: string; readonly rows: number }>
}): WeeklyDigest {
  return {
    v: 1,
    app: { name: 'test-app', version: null, engineVersion: '0.0.0' },
    period: {
      start: input.periodStart.toISOString(),
      end: input.periodEnd.toISOString(),
      timezone: 'UTC',
      baseline: true,
    },
    automations: {
      runs: 0,
      failures: 0,
      timedOut: 0,
      interrupted: 0,
      successRate: null,
      topFailing: [],
      paused: [],
    },
    data: {
      tables: (input.tables ?? []).map((table) => ({
        name: table.name,
        rows: table.rows,
        rowsDelta: null,
        written: 0,
      })),
      newUsers: 0,
      activeUsers: 0,
      submissions: 0,
      uploads: { files: 0, bytes: 0 },
    },
    system: {
      databaseBytes: 1,
      databaseBytesDelta: null,
      storageBytes: 0,
      storageBytesDelta: null,
      connections: { healthy: 0, total: 0 },
      versionChanges: [],
      errors: [],
    },
    attention: { unsetVariables: 0, expiredTokens: 0, pendingInvitations: 0 },
    previous: null,
  }
}

/**
 * Insert a summary row as an earlier week would have left it. `sentAt` null
 * means that summary was computed but its delivery failed.
 */
export async function seedDigestSnapshot(
  executeQuery: ExecuteQueryFn,
  input: {
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly sentAt: Date | null
    readonly tables?: ReadonlyArray<{ readonly name: string; readonly rows: number }>
  }
): Promise<void> {
  await executeQuery(
    `INSERT INTO system.admin_digest_snapshots
       (id, period_start, period_end, sent_at, recipient_count, metrics)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      crypto.randomUUID(),
      input.periodStart.toISOString(),
      input.periodEnd.toISOString(),
      input.sentAt === null ? null : input.sentAt.toISOString(),
      input.sentAt === null ? 0 : 1,
      JSON.stringify(storedDigest(input)),
    ]
  )
}

/** Every summary row, oldest period first, with its boundaries as ISO strings. */
export async function digestSnapshots(executeQuery: ExecuteQueryFn): Promise<
  ReadonlyArray<{
    readonly periodStart: string
    readonly periodEnd: string
    readonly sentAt: string | null
  }>
> {
  const result = await executeQuery(
    `SELECT period_start, period_end, sent_at FROM system.admin_digest_snapshots
     ORDER BY period_end ASC`
  )
  return result.rows.map(
    (row: { period_start: Date | string; period_end: Date | string; sent_at: Date | null }) => ({
      periodStart: new Date(row.period_start).toISOString(),
      periodEnd: new Date(row.period_end).toISOString(),
      sentAt: row.sent_at === null ? null : new Date(row.sent_at).toISOString(),
    })
  )
}

/** Move every summary row `days` days into the past, as if it had been sent then. */
export async function backdateDigestSnapshots(
  executeQuery: ExecuteQueryFn,
  days: number
): Promise<void> {
  await executeQuery(
    `UPDATE system.admin_digest_snapshots
     SET period_start = period_start - make_interval(days => $1),
         period_end = period_end - make_interval(days => $1),
         sent_at = sent_at - make_interval(days => $1)`,
    [days]
  )
}

/**
 * Write `count` audit entries of `action` at `severity`, dated now. The
 * summary groups the `error` and `critical` ones by action.
 */
export async function seedAuditEntries(
  executeQuery: ExecuteQueryFn,
  input: { readonly action: string; readonly severity: string; readonly count: number }
): Promise<void> {
  for (let index = 0; index < input.count; index++) {
    await executeQuery(
      `INSERT INTO system.audit_log
         (id, action, actor_type, actor_role, resource_type, resource_id, severity, result)
       VALUES ($1, $2, 'system', 'system', 'system', 'weekly-digest-spec', $3, 'failure')`,
      [crypto.randomUUID(), input.action, input.severity]
    )
  }
}

/** A webhook automation that always succeeds: a run that counts, and never alerts. */
export function succeedingWebhook(name: string) {
  return {
    name,
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'noop',
        type: 'code',
        operator: 'runTypescript',
        props: { code: 'async function execute() { return { ok: true } }' },
      },
    ],
  } as const
}
