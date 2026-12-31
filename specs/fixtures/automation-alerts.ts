/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test, type APIRequestContext } from '@playwright/test'
import { RUN_FOLLOW_INTERVAL_MS, RUN_FOLLOW_TIMEOUT_MS } from './automations'
import { defaultDialect } from './default-database'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from './test-constants'
import type { DatabaseDialect } from './dialect-parameterize'
import type { MailpitEmail, MailpitHelper } from './email'
import type { ExecuteQueryFn } from './types'

/**
 * Helpers shared by the specs of the operator emails an automation sends:
 * interrupted runs, the failure roll-up, and the pause notices.
 *
 * Every address these specs read is a namespaced `mailpit.email(<local>)`
 * address, so the shared Mailpit inbox never lets one test read another's mail.
 */

/** Headers that open a token-gated internal trigger route. */
export const INTERNAL_SCHEDULER_HEADERS = {
  'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN,
} as const

/** A password every account in these specs shares; the value is irrelevant. */
export const ALERT_PASSWORD = 'AlertsPass123!'

/** Every message to `to` whose subject contains `subjectTerm`, as summaries. */
export async function mailTo(
  mailpit: MailpitHelper,
  to: string,
  subjectTerm: string
): Promise<readonly MailpitEmail[]> {
  return mailpit.searchMessages(`to:${to} subject:${subjectTerm}`)
}

/** How many messages to `to` carry `subjectTerm` in their subject. */
export async function mailCount(
  mailpit: MailpitHelper,
  to: string,
  subjectTerm: string
): Promise<number> {
  return (await mailTo(mailpit, to, subjectTerm)).length
}

/** Every message to `to` carrying `subjectTerm`, with bodies, without waiting. */
export async function mailBodies(
  mailpit: MailpitHelper,
  to: string,
  subjectTerm: string
): Promise<readonly MailpitEmail[]> {
  const summaries = await mailTo(mailpit, to, subjectTerm)
  return Promise.all(summaries.map((summary) => mailpit.getEmailById(summary.ID)))
}

/**
 * How long a mail wait lasts: the budget of `MailpitHelper.waitForEmail`,
 * raised locally from 10 s to 20 s because an operator email is sent after a
 * run settles or a job finishes, not on the request that caused it.
 */
const MAIL_WAIT_MS = process.env.CI ? 90_000 : 20_000
const MAIL_POLL_MS = process.env.CI ? 250 : 100

/**
 * The server log lines tagged `logTag` — or, when none is, the last lines of
 * every server this test spawned. Attached to a failed mail wait, so a send
 * the server swallowed and logged (`[weekly-digest] sendEmail failed`) names
 * itself instead of reading as a slow mailbox.
 */
export function serverLogTail(logTag: string, lines = 15): string {
  const buffers = ((test.info() as unknown as { _spawnedLogBuffers?: unknown })
    ._spawnedLogBuffers ?? []) as ReadonlyArray<{ text(): string }>
  const all = buffers.flatMap((buffer) => buffer.text().split('\n')).filter((line) => line !== '')
  const tagged = all.filter((line) => line.includes(logTag))
  const picked = (tagged.length > 0 ? tagged : all).slice(-lines)
  if (picked.length === 0) return '(no server output captured)'
  const heading = tagged.length > 0 ? `server log lines tagged ${logTag}` : 'last server log lines'
  return `${heading}:\n  ${picked.join('\n  ')}`
}

/**
 * Poll Mailpit until `query` matches at least `count` messages, then return
 * them all with their bodies. The pattern of `MailpitHelper.waitForEmail` —
 * a CI-scaled budget, a deadline handed to every fetch so a stalled Mailpit
 * cannot overrun it, a backoff after transport errors — plus, on a timeout,
 * the server's own account of the send (`serverLogTail(logTag)`).
 */
export async function waitForMailMatching(
  mailpit: MailpitHelper,
  query: string,
  options: { readonly count?: number; readonly logTag: string }
): Promise<readonly MailpitEmail[]> {
  const count = options.count ?? 1
  const startedAt = Date.now()
  const deadline = startedAt + MAIL_WAIT_MS
  let seen = 0
  let lastError: unknown = null
  let consecutiveFailures = 0
  while (Date.now() < deadline) {
    try {
      const summaries = await mailpit.searchMessages(query, deadline)
      consecutiveFailures = 0
      seen = summaries.length
      if (seen >= count) {
        return Promise.all(summaries.map((summary) => mailpit.getEmailById(summary.ID)))
      }
    } catch (error) {
      lastError = error
      consecutiveFailures += 1
    }
    const pause = Math.min(MAIL_POLL_MS * (1 + consecutiveFailures), 1000)
    await new Promise((resolve) => setTimeout(resolve, pause))
  }
  const transport = lastError === null ? '' : ` (last Mailpit error: ${String(lastError)})`
  throw new Error(
    `Expected ${count} message(s) matching "${query}" within ${MAIL_WAIT_MS} ms; ` +
      `${seen} after ${Date.now() - startedAt} ms${transport}\n${serverLogTail(options.logTag)}`
  )
}

/**
 * Wait until at least `count` messages to `to` carry `subjectTerm`, and return
 * them all with their bodies (the search API returns summaries only).
 */
export async function waitForMail(
  mailpit: MailpitHelper,
  to: string,
  subjectTerm: string,
  count = 1
): Promise<readonly MailpitEmail[]> {
  return waitForMailMatching(mailpit, `to:${to} subject:${subjectTerm}`, {
    count,
    logTag: '[automation-notice]',
  })
}

/**
 * A webhook automation calling `url` once, with no retry. Pointed at a mock
 * seeded with a 500 it fails on every trigger; re-seeding the same path with a
 * 200 makes the next run succeed.
 */
export function webhookCalling(name: string, url: string) {
  return {
    name,
    trigger: { type: 'webhook', method: 'POST' },
    retry: { maxAttempts: 1 },
    actions: [
      {
        name: 'call_upstream',
        type: 'http',
        operator: 'request',
        props: { url, method: 'GET' },
      },
    ],
  } as const
}

/**
 * The email address a failing run's error names. A PostgreSQL unique violation
 * echoes the colliding value in its payload — `Key (email)=(<this>)` — so an
 * operator email that printed the error verbatim would leak a record value.
 */
export const COLLIDING_EMAIL = 'leak@private.example'

/**
 * An upstream's 500 body carrying its own database's unique-violation text,
 * payload included. Seeded on the mock server behind `webhookCalling`, it
 * becomes the run's error verbatim (`HTTP 500 upstream_error — <body>`): the
 * way a driver payload reaches an operator email. Sovrium's own record actions
 * cannot produce it — they already report a bare "Unique constraint violation".
 */
export const UPSTREAM_CONSTRAINT_ERROR = {
  error: `duplicate key value violates unique constraint "subscribers_email_key" DETAIL: Key (email)=(${COLLIDING_EMAIL}) already exists.`,
} as const

const tables = (dialect: DatabaseDialect) =>
  dialect === 'sqlite'
    ? {
        runs: 'system_automation_runs',
        definitions: 'system_automation_definitions',
        delayed: 'system_automation_delayed_steps',
      }
    : {
        runs: 'system.automation_runs',
        definitions: 'system.automation_definitions',
        delayed: 'system.automation_delayed_steps',
      }

/** Numbered placeholders: `$1, $2…` on Postgres, `?` on SQLite. */
const placeholders = (dialect: DatabaseDialect, count: number): string =>
  Array.from({ length: count }, (_, index) => (dialect === 'sqlite' ? '?' : `$${index + 1}`)).join(
    ', '
  )

/** A timestamp as each dialect stores it: ISO text on Postgres, epoch ms on SQLite. */
const storedTime = (dialect: DatabaseDialect, at: Date): string | number =>
  dialect === 'sqlite' ? at.getTime() : at.toISOString()

/** How many runs of `name` have settled (left running/queued/pending). */
export async function settledRunCount(
  executeQuery: ExecuteQueryFn,
  name: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<number> {
  const t = tables(dialect)
  const result = await executeQuery(
    `SELECT r.status FROM ${t.runs} r JOIN ${t.definitions} d ON d.id = r.automation_id
     WHERE d.name = ${placeholders(dialect, 1)}`,
    [name]
  )
  return result.rows.filter(
    (row: { status: string }) => !['running', 'queued', 'pending'].includes(row.status)
  ).length
}

/**
 * Fire the webhook of `name` and wait until its run has settled, so the next
 * trigger is a run that starts after this one ended. `settledBefore` is how
 * many settled runs existed before this trigger.
 *
 * Bounded like every run-starting helper ({@link RUN_FOLLOW_TIMEOUT_MS},
 * counted from the call): the webhook answers within the server's answer
 * budget, `202` when the run outlasts it, so the settling is read off the
 * runs table whatever the answer was.
 */
export async function triggerAndSettle(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  name: string,
  settledBefore: number
): Promise<number> {
  const deadline = Date.now() + RUN_FOLLOW_TIMEOUT_MS
  await request.post(`/api/automations/${name}/webhook`, {
    data: {},
    timeout: RUN_FOLLOW_TIMEOUT_MS,
  })
  await expect
    .poll(async () => settledRunCount(executeQuery, name), {
      // At least one read past the answer, however late the answer came.
      timeout: Math.max(RUN_FOLLOW_INTERVAL_MS * 4, deadline - Date.now()),
      message: `run ${String(settledBefore + 1)} of "${name}" settled`,
    })
    .toBe(settledBefore + 1)
  return settledBefore + 1
}

/** The id of the definition row of `name` (created by its first run). */
export async function definitionIdOf(
  executeQuery: ExecuteQueryFn,
  name: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<string> {
  const t = tables(dialect)
  const result = await executeQuery(
    `SELECT id FROM ${t.definitions} WHERE name = ${placeholders(dialect, 1)}`,
    [name]
  )
  const id = result.rows[0]?.id as string | undefined
  if (id === undefined) throw new Error(`No definition row for automation "${name}"`)
  return id
}

/**
 * Insert a run row directly, as a previous process would have left it, and
 * return its id. `startedAt` is set in the past by the caller so the row
 * predates the current server's boot.
 *
 * `createdAt` — the trigger instant — defaults to `startedAt`. Pass `new Date()`
 * to make a row the CURRENT server created and then lost track of: which
 * process a row belongs to is decided by its creation, and only its start is
 * old (see `stuck-run-sweep.spec.ts`).
 */
export async function seedRun(
  executeQuery: ExecuteQueryFn,
  input: {
    readonly automationId: string
    readonly status: string
    readonly startedAt: Date
    readonly createdAt?: Date
    readonly dialect?: DatabaseDialect
  }
): Promise<string> {
  const dialect = input.dialect ?? defaultDialect()
  const t = tables(dialect)
  const id = crypto.randomUUID()
  await executeQuery(
    `INSERT INTO ${t.runs} (id, automation_id, status, started_at, created_at)
     VALUES (${placeholders(dialect, 5)})`,
    [
      id,
      input.automationId,
      input.status,
      storedTime(dialect, input.startedAt),
      storedTime(dialect, input.createdAt ?? input.startedAt),
    ]
  )
  return id
}

/** Attach a pending delayed step to `runId`, due one hour from now. */
export async function seedPendingDelayedStep(
  executeQuery: ExecuteQueryFn,
  runId: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<void> {
  const t = tables(dialect)
  const now = new Date()
  await executeQuery(
    `INSERT INTO ${t.delayed} (id, run_id, step_index, resume_at, status, created_at)
     VALUES (${placeholders(dialect, 6)})`,
    [
      crypto.randomUUID(),
      runId,
      1,
      storedTime(dialect, new Date(now.getTime() + 60 * 60 * 1000)),
      'waiting',
      storedTime(dialect, now),
    ]
  )
}

/** The status and error of one run row. */
export async function runRow(
  executeQuery: ExecuteQueryFn,
  runId: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<{ readonly status: string; readonly error: string | null }> {
  const t = tables(dialect)
  const result = await executeQuery(
    `SELECT status, error FROM ${t.runs} WHERE id = ${placeholders(dialect, 1)}`,
    [runId]
  )
  const row = result.rows[0] as { status: string; error: string | null } | undefined
  if (row === undefined) throw new Error(`No run row with id "${runId}"`)
  return row
}

/** The error of the most recent run of `name`. */
export async function latestRunError(executeQuery: ExecuteQueryFn, name: string): Promise<string> {
  const dialect = defaultDialect()
  const t = tables(dialect)
  const result = await executeQuery(
    `SELECT r.error FROM ${t.runs} r
     JOIN ${t.definitions} d ON d.id = r.automation_id
     WHERE d.name = ${placeholders(dialect, 1)} ORDER BY r.created_at DESC LIMIT 1`,
    [name]
  )
  const error = result.rows[0]?.error as string | null | undefined
  if (!error) throw new Error(`The latest run of "${name}" carries no error`)
  return error
}
