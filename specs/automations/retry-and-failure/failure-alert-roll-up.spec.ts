/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  ALERT_PASSWORD,
  INTERNAL_SCHEDULER_HEADERS,
  latestRunError,
  mailCount,
  settledRunCount,
  triggerAndSettle,
  waitForMail,
  webhookCalling,
} from '@/specs/fixtures/automation-alerts'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Failure Alert Roll-up
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-009
 * Source: docs/user-stories/as-developer/automations/retry-and-failure.md
 *
 * An automation that fails every minute must not send sixty emails an hour. The
 * first final failure of an automation is emailed at once; every further final
 * failure of that automation within the next 60 minutes is held back and
 * collected into ONE hourly roll-up, which names each automation, how many
 * more times it failed, its last error, and when it recovered if it did.
 *
 * ─── DETERMINISM ──────────────────────────────────────────────────────────────
 *
 * The roll-up is an hourly job; no test waits an hour. Each test runs it on
 * demand through `POST /api/internal/notifications/automation-rollup`, the
 * token-gated route (404 without `X-Internal-Scheduler-Token`, like
 * `POST /api/account/purge-due`). It answers
 * `{ sent: boolean, automations: [{ name, extraFailures, recoveredAt }] }`, so
 * a test can read WHAT was rolled up without parsing an email. Failures are
 * produced for real, by webhook automations calling a mock seeded with a 500.
 *
 * ─── MAILBOXES ────────────────────────────────────────────────────────────────
 *
 * Each test's admin has a namespaced address, so every message in it belongs to
 * that test. The roll-up email is found by elimination — the message that is
 * not the immediate alert — rather than by a subject line, whose wording is not
 * part of the contract.
 *
 * ─── WHEN THE RUN HISTORY CANNOT BE WRITTEN ───────────────────────────────────
 *
 * The hold-back is decided from the run history, so a database that refuses
 * writes (a full disk, a read-only file) must not turn it off. -046 and -047
 * make the runs table refuse every write with a trigger and count the emails.
 * A run that cannot be recorded never starts (its caller is answered `500`,
 * its upstream is never called), and that refused start alerts the operators
 * like a failure: the server keeps its own count of the hold-back in memory,
 * so neither depends on a row being written.
 *
 * ─── SQLITE ───────────────────────────────────────────────────────────────────
 *
 * -048 and -049 boot on SQLite (spawned, since an in-process worker stays
 * bound to PostgreSQL) and move failures into the past by rewriting their
 * epoch-ms timestamps, so the hour windows are read on the engine most
 * installs run.
 */

/** Everything in `to`'s mailbox, with bodies. */
async function inbox(mailpit: MailpitHelper, to: string): Promise<readonly MailpitEmail[]> {
  const summaries = await mailpit.searchMessages(`to:${to}`)
  return Promise.all(summaries.map((summary) => mailpit.getEmailById(summary.ID)))
}

/** Run the roll-up now, through the token-gated trigger route. */
async function runRollup(request: APIRequestContext): Promise<{
  readonly status: number
  readonly body: {
    readonly sent: boolean
    readonly automations: ReadonlyArray<{
      readonly name: string
      readonly extraFailures: number
      readonly recoveredAt: string | null
    }>
  }
}> {
  const response = await request.post('/api/internal/notifications/automation-rollup', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status()).toBe(200)
  return { status: response.status(), body: await response.json() }
}

/** An app with one failing webhook automation per name, plus email auth. */
function rollupApp(
  automations: ReadonlyArray<ReturnType<typeof webhookCalling> | ReturnType<typeof cronCalling>>
) {
  return {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations,
  } as const
}

/**
 * Make the run history unwritable, as a full disk or a read-only database
 * would: every insert into or update of the runs table is refused, while the
 * rest of the database keeps working. Reads still answer — with nothing.
 */
async function refuseRunHistoryWrites(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    `CREATE OR REPLACE FUNCTION public.refuse_run_history_write() RETURNS trigger
     LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'could not extend file: No space left on device'; END $$`
  )
  await executeQuery(
    `CREATE TRIGGER refuse_run_history_write BEFORE INSERT OR UPDATE ON system.automation_runs
     FOR EACH ROW EXECUTE FUNCTION public.refuse_run_history_write()`
  )
}

/**
 * Call the webhook of `name` while the run history refuses every write: the
 * run cannot be recorded, so it never starts and the caller is answered the
 * start failure, `500`.
 */
async function callRefusedStart(request: APIRequestContext, name: string): Promise<void> {
  const response = await request.post(`/api/automations/${name}/webhook`, { data: {} })
  expect(response.status()).toBe(500)
}

/** How many calls reached the upstream at `subpath`: none, when no run started. */
async function upstreamCalls(mockServer: MockServer, subpath: string): Promise<number> {
  return (await mockServer.getApiRequests()).filter((call) => call.path.endsWith(`/${subpath}`))
    .length
}

/** The SQLite name of the runs table, beside the definitions it joins. */
const SQLITE_RUNS = 'system_automation_runs'
const SQLITE_DEFINITIONS = 'system_automation_definitions'

/** `triggerAndSettle` on SQLite, where the run rows live in flat-named tables. */
async function triggerAndSettleOnSqlite(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  name: string,
  settledBefore: number
): Promise<number> {
  await request.post(`/api/automations/${name}/webhook`, { data: {} })
  await expect
    .poll(async () => settledRunCount(executeQuery, name, 'sqlite'), { timeout: 20_000 })
    .toBe(settledBefore + 1)
  return settledBefore + 1
}

/** A cron automation calling `url` every two seconds, with no retry. */
function cronCalling(name: string, url: string) {
  return {
    name,
    trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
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

/** How many runs of `name` ended on SQLite with `status`. */
async function countRunsOnSqlite(
  executeQuery: ExecuteQueryFn,
  name: string,
  statuses: readonly string[]
): Promise<number> {
  const result = await executeQuery(
    `SELECT r.status FROM ${SQLITE_RUNS} r JOIN ${SQLITE_DEFINITIONS} d ON d.id = r.automation_id
      WHERE d.name = ?`,
    [name]
  )
  return result.rows.filter((row: { status: string }) => statuses.includes(row.status)).length
}

const finalFailureCountOnSqlite = (executeQuery: ExecuteQueryFn, name: string) =>
  countRunsOnSqlite(executeQuery, name, ['failed', 'exhausted', 'timed-out'])

const completedCountOnSqlite = (executeQuery: ExecuteQueryFn, name: string) =>
  countRunsOnSqlite(executeQuery, name, ['completed'])

/**
 * Move every FAILED run of `name` `hours` hours into the past, as if it had
 * failed then; its later successes stay where they are. SQLite stores each
 * timestamp as epoch milliseconds.
 */
async function backdateFailuresOnSqlite(
  executeQuery: ExecuteQueryFn,
  name: string,
  hours: number
): Promise<void> {
  const shift = hours * 60 * 60 * 1000
  await executeQuery(
    `UPDATE ${SQLITE_RUNS}
        SET created_at = created_at - ?, started_at = started_at - ?, completed_at = completed_at - ?
      WHERE status IN ('failed', 'exhausted', 'timed-out')
        AND automation_id = (SELECT id FROM ${SQLITE_DEFINITIONS} WHERE name = ?)`,
    [shift, shift, shift, name]
  )
}

/** A failing webhook automation whose trigger keeps little run history. */
function keepingLittle(name: string, url: string, history: 'none' | 'minimal') {
  const automation = webhookCalling(name, url)
  return { ...automation, trigger: { ...automation.trigger, history } }
}

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-009: Failure Alert Roll-up', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-034: a second failure within the hour sends no immediate email',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an automation whose upstream answers 500, and one admin
      await mockServer.seedResponse('orders', { error: 'upstream unavailable' }, 500)
      await startServerWithSchema(
        rollupApp([webhookCalling('order-sync', mockServer.getApiUrl('orders'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })

      // WHEN: it fails once, and the admin is told at once — the control
      let settled = await triggerAndSettle(request, executeQuery, 'order-sync', 0)
      await waitForMail(mailpit, admin, 'order-sync')

      // AND: it fails a second time, a few seconds later
      settled = await triggerAndSettle(request, executeQuery, 'order-sync', settled)
      expect(settled).toBe(2)

      // THEN: after a settle long enough for a second alert to arrive, there is still exactly
      // one.
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await mailCount(mailpit, admin, 'order-sync')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-035: the hourly roll-up lists each automation with its extra failure count and last error',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an automation that fails three times in a row — one immediate
      // alert, two failures held back
      await mockServer.seedResponse('stock', { error: 'warehouse API down' }, 500)
      await startServerWithSchema(
        rollupApp([webhookCalling('stock-levels', mockServer.getApiUrl('stock'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      let settled = 0
      for (let attempt = 0; attempt < 3; attempt++) {
        settled = await triggerAndSettle(request, executeQuery, 'stock-levels', settled)
      }
      const [immediate] = await waitForMail(mailpit, admin, 'stock-levels')
      const lastError = await latestRunError(executeQuery, 'stock-levels')

      // WHEN: the hourly roll-up runs
      const { body } = await runRollup(request)

      // THEN: it reports the automation with the two failures that were held back.
      expect(body.sent).toBe(true)
      expect(body.automations).toEqual([
        { name: 'stock-levels', extraFailures: 2, recoveredAt: null },
      ])

      // AND: one roll-up email reached the admin, besides the immediate alert,
      // naming the automation, its extra count and its last error
      await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(2)
      const rollup = (await inbox(mailpit, admin)).find((email) => email.ID !== immediate!.ID)
      expect(rollup!.Text).toContain('stock-levels')
      expect(rollup!.Text).toMatch(/\b2\b/)
      expect(rollup!.Text).toContain(lastError)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-036: the roll-up says when an automation recovered',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an automation that fails twice, then succeeds once its upstream
      // is back
      await mockServer.seedResponse('rates', { error: 'rate feed timeout' }, 500)
      await startServerWithSchema(
        rollupApp([webhookCalling('currency-rates', mockServer.getApiUrl('rates'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      let settled = await triggerAndSettle(request, executeQuery, 'currency-rates', 0)
      settled = await triggerAndSettle(request, executeQuery, 'currency-rates', settled)
      const [immediate] = await waitForMail(mailpit, admin, 'currency-rates')
      await mockServer.seedResponse('rates', { eur: 1, usd: 1.08 }, 200)
      await triggerAndSettle(request, executeQuery, 'currency-rates', settled)

      // WHEN: the roll-up runs
      const { body } = await runRollup(request)

      // THEN: the automation is listed with its one held-back failure and the time it recovered.
      expect(body.automations).toHaveLength(1)
      expect(body.automations[0]).toMatchObject({ name: 'currency-rates', extraFailures: 1 })
      expect(body.automations[0]!.recoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

      // AND: the roll-up email tells the operator it recovered, so nobody
      // investigates a failure that has already fixed itself
      await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(2)
      const rollup = (await inbox(mailpit, admin)).find((email) => email.ID !== immediate!.ID)
      expect(rollup!.Text).toContain('currency-rates')
      expect(rollup!.Text).toMatch(/recovered/i)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-037: no roll-up is sent when nothing failed after an immediate alert',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an automation that failed once — its alert went out at once, and
      // nothing failed after it
      await mockServer.seedResponse('leads', { error: 'CRM rejected the batch' }, 500)
      await startServerWithSchema(
        rollupApp([webhookCalling('lead-import', mockServer.getApiUrl('leads'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      await triggerAndSettle(request, executeQuery, 'lead-import', 0)
      await waitForMail(mailpit, admin, 'lead-import')

      // WHEN: the roll-up runs
      const { body } = await runRollup(request)

      // THEN: it reports that it sent nothing, and why — there was nothing to roll up.
      expect(body).toEqual({ sent: false, automations: [] })

      // AND: the admin's mailbox still holds only the immediate alert
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await inbox(mailpit, admin)).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-038: the roll-up trigger route answers 404 without the scheduler token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: a running app
      await startServerWithSchema(
        rollupApp([webhookCalling('report-mailer', mockServer.getApiStatusUrl(500, 'report'))])
      )

      // WHEN: the roll-up route is called without the header, and with a wrong one
      // THEN: the route does not exist as far as the caller can tell
      const bare = await request.post('/api/internal/notifications/automation-rollup')
      expect(bare.status()).toBe(404)
      const forged = await request.post('/api/internal/notifications/automation-rollup', {
        headers: { 'X-Internal-Scheduler-Token': 'not-the-token' },
      })
      expect(forged.status()).toBe(404)

      // AND (control): with the right token it answers — so the 404s above are the gate, not a
      // route that is simply missing.
      const allowed = await request.post('/api/internal/notifications/automation-rollup', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(allowed.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-046: when the run history cannot be written, a run never starts and repeated refused starts send one immediate email',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: a webhook automation whose upstream answers, one admin, and a
      // database that refuses every write to the run history (a full disk)
      await mockServer.seedResponse('payouts', { paid: 12 }, 200)
      await startServerWithSchema(
        rollupApp([webhookCalling('payout-sync', mockServer.getApiUrl('payouts'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      await refuseRunHistoryWrites(executeQuery)

      // WHEN: it is called once — its run cannot be recorded
      await callRefusedStart(request, 'payout-sync')

      // THEN: the admin is told at once, and the email says why the run did
      // not start
      const [immediate] = await waitForMail(mailpit, admin, 'payout-sync')
      expect(immediate!.Text).toMatch(/could not be recorded/i)

      // AND: four more calls within the same minute are refused alike
      for (let attempt = 0; attempt < 4; attempt++) {
        await callRefusedStart(request, 'payout-sync')
      }

      // THEN: no run started — the upstream was never called — and after a
      // settle long enough for further alerts to arrive there is still exactly
      // one email, though the run history holds no row to decide from
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await upstreamCalls(mockServer, 'payouts')).toBe(0)
      expect(await mailCount(mailpit, admin, 'payout-sync')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-047: starts refused while the run history cannot be written are counted in the next roll-up',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: a webhook automation called four times against an unwritable
      // run history — one immediate alert, then three refused starts held back
      await mockServer.seedResponse('tickets', { imported: 4 }, 200)
      await startServerWithSchema(
        rollupApp([webhookCalling('ticket-import', mockServer.getApiUrl('tickets'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      await refuseRunHistoryWrites(executeQuery)
      for (let attempt = 0; attempt < 4; attempt++) {
        await callRefusedStart(request, 'ticket-import')
      }
      const [immediate] = await waitForMail(mailpit, admin, 'ticket-import')

      // WHEN: the hourly roll-up runs
      const { body } = await runRollup(request)

      // THEN: the held-back starts are not lost with the history — the roll-up
      // counts them, though it reads an empty history, and none recovered
      expect(body.sent).toBe(true)
      expect(body.automations).toEqual([
        { name: 'ticket-import', extraFailures: 3, recoveredAt: null },
      ])

      // AND: one roll-up email reached the admin besides the immediate alert,
      // and no run ever reached the upstream
      await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(2)
      const rollup = (await inbox(mailpit, admin)).find((email) => email.ID !== immediate!.ID)
      expect(rollup!.Text).toContain('ticket-import')
      expect(rollup!.Text).toMatch(/\b3\b/)
      expect(await upstreamCalls(mockServer, 'tickets')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-048: on SQLite, failures from two hours ago are not rolled up again',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: on SQLite, a scheduled automation that failed run after run —
      // one immediate alert, the rest held back — then recovered, its upstream
      // back; its failures all date from two hours ago, so the hour they
      // belonged to was rolled up an hour since
      await mockServer.seedResponse('shipments', { error: 'carrier API down' }, 502)
      await startServerWithSchema(
        rollupApp([cronCalling('shipment-track', mockServer.getApiUrl('shipments'))]),
        { databaseEngine: 'sqlite', mode: 'spawn' }
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      await expect
        .poll(async () => finalFailureCountOnSqlite(executeQuery, 'shipment-track'), {
          timeout: 20_000,
        })
        .toBeGreaterThanOrEqual(3)
      await waitForMail(mailpit, admin, 'shipment-track')
      await mockServer.seedResponse('shipments', { status: 'in transit' }, 200)
      await expect
        .poll(async () => completedCountOnSqlite(executeQuery, 'shipment-track'), {
          timeout: 20_000,
        })
        .toBeGreaterThanOrEqual(1)
      await backdateFailuresOnSqlite(executeQuery, 'shipment-track', 2)

      // WHEN: the hourly roll-up runs now
      const { body } = await runRollup(request)

      // THEN: nothing failed in the last hour, so there is nothing to send. A stale summary is
      // not sent again every hour, on SQLite as on PostgreSQL.
      expect(body).toEqual({ sent: false, automations: [] })

      // AND: the admin's mailbox still holds only the immediate alert
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await inbox(mailpit, admin)).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-049: on SQLite, a success before the last failure is never reported as a recovery',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: on SQLite, an automation that succeeded once, then broke and
      // failed twice — one immediate alert, one failure held back — with no
      // success since
      await mockServer.seedResponse('prices', { usd: 1.08 }, 200)
      await startServerWithSchema(
        rollupApp([webhookCalling('price-feed', mockServer.getApiUrl('prices'))]),
        { databaseEngine: 'sqlite', mode: 'spawn' }
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      let settled = await triggerAndSettleOnSqlite(request, executeQuery, 'price-feed', 0)
      await mockServer.seedResponse('prices', { error: 'price feed offline' }, 500)
      settled = await triggerAndSettleOnSqlite(request, executeQuery, 'price-feed', settled)
      await triggerAndSettleOnSqlite(request, executeQuery, 'price-feed', settled)
      await waitForMail(mailpit, admin, 'price-feed')

      // WHEN: the roll-up runs
      const { body } = await runRollup(request)

      // THEN: the held-back failure is reported as still failing — the success
      // came BEFORE it and recovers nothing: a recovery is only ever a success
      // completed strictly after the last failure, on SQLite as on PostgreSQL.
      expect(body.automations).toEqual([
        { name: 'price-feed', extraFailures: 1, recoveredAt: null },
      ])
    }
  )

  test(
    'APP-AUTOMATION-RETRY-056: the roll-up says when an automation recovered even when its trigger keeps no history of a success',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: two frequent syncs whose authors keep little history: one keeps
      // no row of a run that succeeds (`none`), the other keeps only the run
      // row (`minimal`). Both fail twice, so one failure each is held back.
      await mockServer.seedResponse('stock', { error: 'warehouse API down' }, 500)
      await mockServer.seedResponse('payroll', { error: 'payroll API down' }, 500)
      await startServerWithSchema({
        ...rollupApp([]),
        automations: [
          keepingLittle('stock-sync', mockServer.getApiUrl('stock'), 'none'),
          keepingLittle('payroll-export', mockServer.getApiUrl('payroll'), 'minimal'),
        ],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      for (const name of ['stock-sync', 'payroll-export']) {
        const settled = await triggerAndSettle(request, executeQuery, name, 0)
        await triggerAndSettle(request, executeQuery, name, settled)
      }
      await waitForMail(mailpit, admin, 'stock-sync')
      await waitForMail(mailpit, admin, 'payroll-export')

      // WHEN: both upstreams are back and each automation succeeds once (the
      // webhook answers once its run has ended)
      await mockServer.seedResponse('stock', { items: 1240 }, 200)
      await mockServer.seedResponse('payroll', { exported: 38 }, 200)
      const stockRecovered = await request.post('/api/automations/stock-sync/webhook', {
        data: {},
      })
      const payrollRecovered = await request.post('/api/automations/payroll-export/webhook', {
        data: {},
      })
      expect(stockRecovered.status()).toBe(200)
      expect(payrollRecovered.status()).toBe(200)

      // AND: the roll-up runs
      const { body } = await runRollup(request)

      // THEN: both are listed with their held-back failure and the time they
      // recovered: a success that keeps no row is still a success the server
      // saw
      expect(body.automations).toHaveLength(2)
      for (const entry of body.automations) {
        expect(entry.extraFailures).toBe(1)
        expect(entry.recoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      }
      expect(body.automations.map((entry) => entry.name).toSorted()).toEqual([
        'payroll-export',
        'stock-sync',
      ])

      // AND: the email says so, and never that they are still failing
      await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(3)
      const summary = (await inbox(mailpit, admin)).find(
        (email) => email.Text.includes('stock-sync') && email.Text.includes('payroll-export')
      )
      expect(summary!.Text.match(/recovered/gi)?.length ?? 0).toBeGreaterThanOrEqual(2)
      expect(summary!.Text).not.toContain('no run has succeeded since')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-057: a failure that was emailed at once is never also counted in the roll-up',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an hourly carrier sync that failed an hour and a minute ago
      // (its alert went out then) and fails again now
      await mockServer.seedResponse('carrier', { error: 'carrier API down' }, 500)
      await startServerWithSchema(
        rollupApp([webhookCalling('carrier-sync', mockServer.getApiUrl('carrier'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      const settled = await triggerAndSettle(request, executeQuery, 'carrier-sync', 0)
      await waitForMail(mailpit, admin, 'carrier-sync')
      const [earlier] = (
        await executeQuery(
          `SELECT r.id FROM system.automation_runs r
             JOIN system.automation_definitions d ON d.id = r.automation_id
            WHERE d.name = $1`,
          ['carrier-sync']
        )
      ).rows as Array<{ id: string }>
      await executeQuery(
        `UPDATE system.automation_runs
            SET created_at = created_at - interval '61 minutes',
                started_at = started_at - interval '61 minutes',
                completed_at = completed_at - interval '61 minutes'
          WHERE id = $1`,
        [earlier!.id]
      )

      // WHEN: it fails again, more than an hour after the previous failure
      await triggerAndSettle(request, executeQuery, 'carrier-sync', settled)

      // THEN: the new failure is emailed at once, as the first failure of a
      // new hour
      await waitForMail(mailpit, admin, 'carrier-sync', 2)

      // WHEN: the two failures end up exactly one hour apart in the run
      // history, as they do when the recorded completion time of the earlier
      // run and the moment the later failure was decided differ by a few
      // milliseconds on the hour boundary
      await executeQuery(
        `UPDATE system.automation_runs
            SET completed_at = (
              SELECT completed_at - interval '1 hour' FROM system.automation_runs
               WHERE automation_id = (SELECT automation_id FROM system.automation_runs WHERE id = $1)
                 AND id <> $1
            )
          WHERE id = $1`,
        [earlier!.id]
      )

      // AND: the roll-up runs
      const { body } = await runRollup(request)

      // THEN: the failure already emailed is not counted again, so nothing is
      // rolled up and no third email is sent
      expect(body).toEqual({ sent: false, automations: [] })
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await inbox(mailpit, admin)).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-058: the roll-up email names the hour it covers, which ends when it runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an automation that failed twice, so one failure is held back.
      // The roll-up runs at a minute of the hour that differs per instance, so
      // a reader must be told which hour a summary covers.
      await mockServer.seedResponse('shipments', { error: 'carrier API down' }, 500)
      await startServerWithSchema(
        rollupApp([webhookCalling('shipment-sync', mockServer.getApiUrl('shipments'))])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
      const settled = await triggerAndSettle(request, executeQuery, 'shipment-sync', 0)
      await triggerAndSettle(request, executeQuery, 'shipment-sync', settled)
      const [immediate] = await waitForMail(mailpit, admin, 'shipment-sync')

      // WHEN: the roll-up runs
      const ranAt = Date.now()
      const { body } = await runRollup(request)
      expect(body.sent).toBe(true)

      // THEN: its email says which hour it covers: from one hour before it ran
      // to when it ran, so consecutive roll-ups leave no gap and count no
      // failure twice
      await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(2)
      const rollup = (await inbox(mailpit, admin)).find((email) => email.ID !== immediate!.ID)
      const span = rollup!.Text.match(
        /from (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z) to (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z)/
      )
      expect(span, rollup!.Text).not.toBeNull()
      const from = Date.parse(span![1]!)
      const to = Date.parse(span![2]!)
      expect(to - from).toBe(60 * 60 * 1000)
      expect(Math.abs(to - ranAt)).toBeLessThan(60_000)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-FAILURE-ALERT-ROLL-UP-REGRESSION: repeated failures become one alert and one hourly summary',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      await mockServer.seedResponse('invoices', { error: 'billing API down' }, 500)
      await mockServer.seedResponse('contacts', { error: 'contacts API down' }, 500)
      await startServerWithSchema(
        rollupApp([
          webhookCalling('invoice-sync', mockServer.getApiUrl('invoices')),
          webhookCalling('contact-sync', mockServer.getApiUrl('contacts')),
        ])
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })

      await test.step('APP-AUTOMATION-RETRY-038: the roll-up route answers 404 without the token', async () => {
        const bare = await request.post('/api/internal/notifications/automation-rollup')
        expect(bare.status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-RETRY-034: a second failure within the hour sends no immediate email', async () => {
        let settled = 0
        for (let attempt = 0; attempt < 3; attempt++) {
          settled = await triggerAndSettle(request, executeQuery, 'invoice-sync', settled)
        }
        await waitForMail(mailpit, admin, 'invoice-sync')
        await triggerAndSettle(request, executeQuery, 'contact-sync', 0)
        await waitForMail(mailpit, admin, 'contact-sync')
        expect(await mailCount(mailpit, admin, 'invoice-sync')).toBe(1)
      })

      await mockServer.seedResponse('invoices', { ok: true }, 200)
      await triggerAndSettle(request, executeQuery, 'invoice-sync', 3)
      const { body } = await runRollup(request)

      await test.step('APP-AUTOMATION-RETRY-035: the roll-up lists the automation with its extra failures and last error', async () => {
        expect(body.sent).toBe(true)
        expect(body.automations.map((entry) => entry.name)).toEqual(['invoice-sync'])
        expect(body.automations[0]!.extraFailures).toBe(2)
      })

      await test.step('APP-AUTOMATION-RETRY-036: the roll-up says when the automation recovered', async () => {
        expect(body.automations[0]!.recoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
        await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(3)
        const rollup = (await inbox(mailpit, admin)).find((email) => /recovered/i.test(email.Text))
        expect(rollup!.Text).toContain('invoice-sync')
      })

      await test.step('APP-AUTOMATION-RETRY-037: an automation with only its immediate alert is not rolled up', async () => {
        expect(body.automations.map((entry) => entry.name)).not.toContain('contact-sync')
      })

      // Reboot on a fresh database whose run history refuses every write: a run
      // that cannot be recorded never starts, and its refused start alerts once,
      // then rolls up. One boot serves both steps.
      await mockServer.seedResponse('payouts', { paid: 12 }, 200)
      await startServerWithSchema(
        rollupApp([webhookCalling('payout-sync', mockServer.getApiUrl('payouts'))]),
        { freshDatabase: true }
      )
      const diskFullAdmin = mailpit.email('disk-full-admin')
      await createAuthenticatedAdmin({
        email: diskFullAdmin,
        password: ALERT_PASSWORD,
        name: 'Disk Full Admin',
      })
      await refuseRunHistoryWrites(executeQuery)

      await test.step('APP-AUTOMATION-RETRY-046: when the run history cannot be written, a run never starts and repeated refused starts send one immediate email', async () => {
        await callRefusedStart(request, 'payout-sync')
        const [immediate] = await waitForMail(mailpit, diskFullAdmin, 'payout-sync')
        expect(immediate!.Text).toMatch(/could not be recorded/i)
        for (let attempt = 0; attempt < 3; attempt++) {
          await callRefusedStart(request, 'payout-sync')
        }
        await new Promise((resolve) => setTimeout(resolve, 3000))
        expect(await upstreamCalls(mockServer, 'payouts')).toBe(0)
        expect(await mailCount(mailpit, diskFullAdmin, 'payout-sync')).toBe(1)
      })

      await test.step('APP-AUTOMATION-RETRY-047: starts refused while the run history cannot be written are counted in the next roll-up', async () => {
        const { body: diskFullBody } = await runRollup(request)
        expect(diskFullBody.sent).toBe(true)
        expect(diskFullBody.automations).toEqual([
          { name: 'payout-sync', extraFailures: 3, recoveredAt: null },
        ])
        await expect.poll(async () => (await inbox(mailpit, diskFullAdmin)).length).toBe(2)
        expect(await upstreamCalls(mockServer, 'payouts')).toBe(0)
      })

      await test.step('APP-AUTOMATION-RETRY-056: the roll-up says when an automation recovered even when its trigger keeps no history of a success', async () => {
        // GIVEN: two frequent syncs whose authors keep little history: one keeps
        // no row of a run that succeeds (`none`), the other keeps only the run
        // row (`minimal`). Both fail twice, so one failure each is held back.
        await mockServer.seedResponse('stock', { error: 'warehouse API down' }, 500)
        await mockServer.seedResponse('payroll', { error: 'payroll API down' }, 500)
        await startServerWithSchema(
          {
            ...rollupApp([]),
            automations: [
              keepingLittle('stock-sync', mockServer.getApiUrl('stock'), 'none'),
              keepingLittle('payroll-export', mockServer.getApiUrl('payroll'), 'minimal'),
            ],
          },
          { freshDatabase: true }
        )
        const admin = mailpit.email('recovery-admin')
        await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
        for (const name of ['stock-sync', 'payroll-export']) {
          const settled = await triggerAndSettle(request, executeQuery, name, 0)
          await triggerAndSettle(request, executeQuery, name, settled)
        }
        await waitForMail(mailpit, admin, 'stock-sync')
        await waitForMail(mailpit, admin, 'payroll-export')

        // WHEN: both upstreams are back and each automation succeeds once (the
        // webhook answers once its run has ended)
        await mockServer.seedResponse('stock', { items: 1240 }, 200)
        await mockServer.seedResponse('payroll', { exported: 38 }, 200)
        const stockRecovered = await request.post('/api/automations/stock-sync/webhook', {
          data: {},
        })
        const payrollRecovered = await request.post('/api/automations/payroll-export/webhook', {
          data: {},
        })
        expect(stockRecovered.status()).toBe(200)
        expect(payrollRecovered.status()).toBe(200)

        // AND: the roll-up runs
        const { body } = await runRollup(request)

        // THEN: both are listed with their held-back failure and the time they
        // recovered: a success that keeps no row is still a success the server
        // saw
        expect(body.automations).toHaveLength(2)
        for (const entry of body.automations) {
          expect(entry.extraFailures).toBe(1)
          expect(entry.recoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
        }
        expect(body.automations.map((entry) => entry.name).toSorted()).toEqual([
          'payroll-export',
          'stock-sync',
        ])

        // AND: the email says so, and never that they are still failing
        await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(3)
        const summary = (await inbox(mailpit, admin)).find(
          (email) => email.Text.includes('stock-sync') && email.Text.includes('payroll-export')
        )
        expect(summary!.Text.match(/recovered/gi)?.length ?? 0).toBeGreaterThanOrEqual(2)
        expect(summary!.Text).not.toContain('no run has succeeded since')
      })

      await test.step('APP-AUTOMATION-RETRY-057: a failure that was emailed at once is never also counted in the roll-up', async () => {
        // GIVEN: an hourly carrier sync that failed an hour and a minute ago
        // (its alert went out then) and fails again now
        await mockServer.seedResponse('carrier', { error: 'carrier API down' }, 500)
        await startServerWithSchema(
          rollupApp([webhookCalling('carrier-sync', mockServer.getApiUrl('carrier'))]),
          { freshDatabase: true }
        )
        const admin = mailpit.email('boundary-admin')
        await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
        const settled = await triggerAndSettle(request, executeQuery, 'carrier-sync', 0)
        await waitForMail(mailpit, admin, 'carrier-sync')
        const [earlier] = (
          await executeQuery(
            `SELECT r.id FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = $1`,
            ['carrier-sync']
          )
        ).rows as Array<{ id: string }>
        await executeQuery(
          `UPDATE system.automation_runs
              SET created_at = created_at - interval '61 minutes',
                  started_at = started_at - interval '61 minutes',
                  completed_at = completed_at - interval '61 minutes'
            WHERE id = $1`,
          [earlier!.id]
        )

        // WHEN: it fails again, more than an hour after the previous failure
        await triggerAndSettle(request, executeQuery, 'carrier-sync', settled)

        // THEN: the new failure is emailed at once, as the first failure of a
        // new hour
        await waitForMail(mailpit, admin, 'carrier-sync', 2)

        // WHEN: the two failures end up exactly one hour apart in the run
        // history, as they do when the recorded completion time of the earlier
        // run and the moment the later failure was decided differ by a few
        // milliseconds on the hour boundary
        await executeQuery(
          `UPDATE system.automation_runs
              SET completed_at = (
                SELECT completed_at - interval '1 hour' FROM system.automation_runs
                 WHERE automation_id = (SELECT automation_id FROM system.automation_runs WHERE id = $1)
                   AND id <> $1
              )
            WHERE id = $1`,
          [earlier!.id]
        )

        // AND: the roll-up runs
        const { body } = await runRollup(request)

        // THEN: the failure already emailed is not counted again, so nothing is
        // rolled up and no third email is sent
        expect(body).toEqual({ sent: false, automations: [] })
        await new Promise((resolve) => setTimeout(resolve, 3000))
        expect(await inbox(mailpit, admin)).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-RETRY-058: the roll-up email names the hour it covers, which ends when it runs', async () => {
        // GIVEN: an automation that failed twice, so one failure is held back.
        // The roll-up runs at a minute of the hour that differs per instance, so
        // a reader must be told which hour a summary covers.
        await mockServer.seedResponse('shipments', { error: 'carrier API down' }, 500)
        await startServerWithSchema(
          rollupApp([webhookCalling('shipment-sync', mockServer.getApiUrl('shipments'))]),
          { freshDatabase: true }
        )
        const admin = mailpit.email('span-admin')
        await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })
        const settled = await triggerAndSettle(request, executeQuery, 'shipment-sync', 0)
        await triggerAndSettle(request, executeQuery, 'shipment-sync', settled)
        const [immediate] = await waitForMail(mailpit, admin, 'shipment-sync')

        // WHEN: the roll-up runs
        const ranAt = Date.now()
        const { body } = await runRollup(request)
        expect(body.sent).toBe(true)

        // THEN: its email says which hour it covers: from one hour before it ran
        // to when it ran, so consecutive roll-ups leave no gap and count no
        // failure twice
        await expect.poll(async () => (await inbox(mailpit, admin)).length).toBe(2)
        const rollup = (await inbox(mailpit, admin)).find((email) => email.ID !== immediate!.ID)
        const span = rollup!.Text.match(
          /from (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z) to (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z)/
        )
        expect(span, rollup!.Text).not.toBeNull()
        const from = Date.parse(span![1]!)
        const to = Date.parse(span![2]!)
        expect(to - from).toBe(60 * 60 * 1000)
        expect(Math.abs(to - ranAt)).toBeLessThan(60_000)
      })

      // Reboot on SQLite: the same windows, read on the other engine. One boot
      // serves both steps — the success comes first, the failures after it.
      await mockServer.seedResponse('orders', { ok: true }, 200)
      await startServerWithSchema(
        rollupApp([webhookCalling('order-sync', mockServer.getApiUrl('orders'))]),
        { databaseEngine: 'sqlite', mode: 'spawn', freshDatabase: true }
      )
      const sqliteAdmin = mailpit.email('sqlite-admin')
      await createAuthenticatedAdmin({
        email: sqliteAdmin,
        password: ALERT_PASSWORD,
        name: 'SQLite Admin',
      })
      let settled = await triggerAndSettleOnSqlite(request, executeQuery, 'order-sync', 0)
      await mockServer.seedResponse('orders', { error: 'orders API down' }, 500)
      settled = await triggerAndSettleOnSqlite(request, executeQuery, 'order-sync', settled)
      await triggerAndSettleOnSqlite(request, executeQuery, 'order-sync', settled)
      await waitForMail(mailpit, sqliteAdmin, 'order-sync')

      await test.step('APP-AUTOMATION-RETRY-049: on SQLite, a success before the last failure is not a recovery', async () => {
        const { body: sqliteBody } = await runRollup(request)
        expect(sqliteBody.automations).toEqual([
          { name: 'order-sync', extraFailures: 1, recoveredAt: null },
        ])
      })

      await test.step('APP-AUTOMATION-RETRY-048: on SQLite, failures from two hours ago are not rolled up again', async () => {
        await backdateFailuresOnSqlite(executeQuery, 'order-sync', 2)
        const { body: laterBody } = await runRollup(request)
        expect(laterBody).toEqual({ sent: false, automations: [] })
      })
    }
  )
})
