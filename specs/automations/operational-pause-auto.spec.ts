/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rowActionNames } from '@/specs/admin/_row-actions'
import { expect, test } from '@/specs/fixtures'
import {
  ALERT_PASSWORD,
  mailBodies,
  mailCount,
  settledRunCount,
  triggerAndSettle,
  waitForMail,
  webhookCalling,
} from '@/specs/fixtures/automation-alerts'
import type { MailpitEmail } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E specs for the AUTOMATIC operational pause, and for the notices every
 * pause and resume sends.
 *
 * User Story: US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO
 *   docs/user-stories/as-developer/automations/operational-pause-auto.md
 *
 * Schemas:
 *   - API — src/domain/models/api/admin/automations/pause.ts (`reason`)
 *   - Storage — src/infrastructure/database/drizzle/schema/automation.ts (`automationPauses`)
 *
 * ## What is being tested
 *
 * With `SOVRIUM_AUTOMATION_AUTOPAUSE=<n>`, the platform pauses an automation
 * itself once its last `n` final failures since the last resume were all
 * failures. The pause is the SAME pause an operator sets — one row in
 * `system.automation_pauses`, read by the same twelve gates — so these specs do
 * not re-test what a pause does (`operational-pause.spec.ts` owns that). They
 * test WHEN the platform sets one, how it is told apart from an operator's, and
 * who is emailed when any pause or resume happens.
 *
 * Failures are real: webhook automations call a mock seeded with a 500, and
 * each trigger waits for its run to settle, so "consecutive" is a sequence of
 * runs, never a race between them.
 */

/** A side-effect-free automation, for the pause/resume notices. */
function noopWebhook(name: string) {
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

/** The app every test boots: email auth and the given automations. */
function pauseApp(
  automations: ReadonlyArray<ReturnType<typeof webhookCalling | typeof noopWebhook>>
) {
  return {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations,
  } as const
}

/** The env that turns automatic pausing on at three consecutive failures. */
const AUTOPAUSE_AT_3 = { env: { SOVRIUM_AUTOMATION_AUTOPAUSE: '3' } } as const

interface CatalogItem {
  readonly name: string
  readonly state: string
  readonly pausedBy?: string | null
  readonly reason?: string | null
}

/** The console catalog's row for `name`, as an admin reads it. */
async function catalogItem(request: APIRequestContext, name: string): Promise<CatalogItem> {
  const response = await request.get('/api/admin/automations')
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as { items: readonly CatalogItem[] }
  const item = items.find((candidate) => candidate.name === name)
  if (item === undefined) throw new Error(`No catalog row for "${name}"`)
  return item
}

/** Fail `name` `times` times in a row, each run settled before the next. */
async function failTimes(
  request: APIRequestContext,
  executeQuery: Parameters<typeof triggerAndSettle>[1],
  name: string,
  times: number
): Promise<void> {
  const already = await settledRunCount(executeQuery, name)
  let settled = already
  for (let attempt = 0; attempt < times; attempt++) {
    settled = await triggerAndSettle(request, executeQuery, name, settled)
  }
}

/**
 * A harbour's shipments table, watched by two record automations, in this
 * order: `customs-filing` calls the customs API once, with no retry (seeded
 * with a 500, it fails on every record), and `shipment-log` succeeds on every
 * record. Each record event dispatches the first, then the second, each run
 * awaited, so the log's run for a record proves the filing for that record was
 * started or skipped already.
 */
function shipmentsApp(customsUrl: string) {
  return {
    name: 'harbour-shipments',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'shipments',
        fields: [{ id: 1, name: 'container', type: 'single-line-text', required: true }],
      },
    ],
    automations: [
      {
        name: 'customs-filing',
        trigger: { type: 'record', table: 'shipments', events: ['create'] },
        retry: { maxAttempts: 1 },
        actions: [
          {
            name: 'file_declaration',
            type: 'http',
            operator: 'request',
            props: { url: customsUrl, method: 'GET' },
          },
        ],
      },
      {
        name: 'shipment-log',
        trigger: { type: 'record', table: 'shipments', events: ['create'] },
        actions: [
          {
            name: 'noted',
            type: 'flow',
            operator: 'stop',
            props: { status: 'success' },
          },
        ],
      },
    ],
  } as const
}

/** The runs of `name` that were started: every run, but those skipped or cancelled. */
async function startedRunCount(
  executeQuery: Parameters<typeof settledRunCount>[0],
  name: string
): Promise<number> {
  const result = await executeQuery(
    `SELECT CAST(COUNT(*) AS INTEGER) AS n FROM system.automation_runs r
       JOIN system.automation_definitions d ON d.id = r.automation_id
      WHERE d.name = $1 AND r.status NOT IN ('skipped', 'cancelled')`,
    [name]
  )
  return Number(result.rows[0]?.n ?? 0)
}

/** The message among `emails` that is about a pause or resume, by its wording. */
const aboutState = (emails: readonly MailpitEmail[], pattern: RegExp): MailpitEmail | undefined =>
  emails.find((email) => pattern.test(email.Subject) || pattern.test(email.Text))

test.describe('US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO: pause an automation after repeated failures', () => {
  // ==========================================================================
  // @spec tests — one binding decision per case
  // ==========================================================================

  test(
    'APP-AUTOMATION-PAUSE-013: with SOVRIUM_AUTOMATION_AUTOPAUSE=3, a third consecutive final failure pauses the automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: automatic pausing at three, and an automation whose upstream is down
      await mockServer.seedResponse('invoices', { error: 'billing API down' }, 500)
      await startServerWithSchema(
        pauseApp([webhookCalling('invoice-push', mockServer.getApiUrl('invoices'))]),
        AUTOPAUSE_AT_3
      )
      await createAuthenticatedAdmin()

      // WHEN: it fails twice
      await failTimes(request, executeQuery, 'invoice-push', 2)

      // THEN (control): two is below the threshold, so it is still active —
      // which makes the pause below the THIRD failure's doing, not the first's
      expect((await catalogItem(request, 'invoice-push')).state).toBe('active')

      // WHEN: it fails a third time
      await failTimes(request, executeQuery, 'invoice-push', 1)

      // THEN: it is paused, by the platform: the reason says so and no operator is named.
      await expect
        .poll(async () => catalogItem(request, 'invoice-push'))
        .toMatchObject({ state: 'paused', pausedBy: null, reason: 'consecutive-failures' })
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-014: an automatic pause emails recipients, naming the automation and the threshold',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: automatic pausing at three, an admin, and a failing automation
      await mockServer.seedResponse('payouts', { error: 'bank API refused' }, 500)
      await startServerWithSchema(
        pauseApp([webhookCalling('supplier-payouts', mockServer.getApiUrl('payouts'))]),
        AUTOPAUSE_AT_3
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin' })

      // WHEN: it fails three times in a row and is paused
      await failTimes(request, executeQuery, 'supplier-payouts', 3)

      // THEN: besides the failure alert, the admin receives the pause notice, which names the
      // automation and the threshold that tripped.
      await expect
        .poll(
          async () => aboutState(await mailBodies(mailpit, admin, 'supplier-payouts'), /paused/i),
          {
            timeout: 20_000,
          }
        )
        .toBeDefined()
      const notice = aboutState(await mailBodies(mailpit, admin, 'supplier-payouts'), /paused/i)!
      expect(notice.Subject).toContain('supplier-payouts')
      expect(notice.Text).toMatch(/\b3\b/)
      expect(notice.Text).toMatch(/in a row|consecutive/i)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-015: the console shows the automation as paused by System and offers Resume',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mockServer }) => {
      // GIVEN: an automation the platform paused after three failures
      await mockServer.seedResponse('tickets', { error: 'helpdesk API down' }, 500)
      await startServerWithSchema(
        pauseApp([webhookCalling('ticket-sync', mockServer.getApiUrl('tickets'))]),
        AUTOPAUSE_AT_3
      )
      await createAuthenticatedAdmin()
      await failTimes(page.request, executeQuery, 'ticket-sync', 3)

      // WHEN: an admin opens the automations catalogue in the console
      await page.goto('/_admin/runs?tab=automations')
      const row = page
        .getByRole('row')
        .filter({ hasText: /ticket-sync|Ticket sync/ })
        .first()
      await expect(row).toBeVisible()

      // THEN: the row reads paused, and its Paused column says the platform
      // did it — `System · <when>` — rather than naming an operator
      await expect(row).toContainText('Paused')
      await expect(row).toContainText(/System · /)

      // AND: the operator can lift it the usual way — Resume, not Pause
      const actions = await rowActionNames(row)
      expect(actions).toContain('Resume')
      expect(actions).not.toContain('Pause')
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-016: failures before the last resume do not count toward the threshold',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: automatic pausing at three, and an automation that fails twice
      await mockServer.seedResponse('shipments', { error: 'carrier API down' }, 500)
      await startServerWithSchema(
        pauseApp([webhookCalling('shipment-labels', mockServer.getApiUrl('shipments'))]),
        AUTOPAUSE_AT_3
      )
      await createAuthenticatedAdmin()
      await failTimes(request, executeQuery, 'shipment-labels', 2)

      // WHEN: an operator resumes it — the upstream is being fixed — and it
      // fails twice more
      expect((await request.post('/api/admin/automations/shipment-labels/resume')).status()).toBe(
        200
      )
      await failTimes(request, executeQuery, 'shipment-labels', 2)

      // THEN: four failures in a row, but only two since the resume, so it is
      // not paused
      expect((await catalogItem(request, 'shipment-labels')).state).toBe('active')

      // AND (control): a third failure since the resume does pause it — so the count restarted at
      // the resume rather than never counting at all.
      await failTimes(request, executeQuery, 'shipment-labels', 1)
      await expect
        .poll(async () => (await catalogItem(request, 'shipment-labels')).state)
        .toBe('paused')
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-017: with the variable unset, nothing is paused automatically',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: no SOVRIUM_AUTOMATION_AUTOPAUSE, and a failing automation
      await mockServer.seedResponse('newsletter', { error: 'mailing API down' }, 500)
      await startServerWithSchema(
        pauseApp([webhookCalling('newsletter-send', mockServer.getApiUrl('newsletter'))])
      )
      await createAuthenticatedAdmin()

      // WHEN: it fails five times in a row
      await failTimes(request, executeQuery, 'newsletter-send', 5)

      // THEN (control): all five failures happened
      expect(await settledRunCount(executeQuery, 'newsletter-send')).toBe(5)

      // AND: it is still active — automatic pausing is off unless asked for
      const item = await catalogItem(request, 'newsletter-send')
      expect(item.state).toBe('active')
      expect(item.reason).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-018: an automatic pause writes an automation.auto_paused audit entry',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: automatic pausing at three, and a failing automation
      await mockServer.seedResponse('ledger', { error: 'accounting API down' }, 500)
      await startServerWithSchema(
        pauseApp([webhookCalling('ledger-export', mockServer.getApiUrl('ledger'))]),
        AUTOPAUSE_AT_3
      )
      await createAuthenticatedAdmin()

      // WHEN: it fails three times and the platform pauses it
      await failTimes(request, executeQuery, 'ledger-export', 3)

      // THEN: the audit log holds exactly one `automation.auto_paused` entry for it, distinct
      // from the `automation.paused` an operator's click writes.
      await expect
        .poll(async () => {
          const response = await request.get('/api/admin/audit-log?action=automation.auto_paused')
          const body = (await response.json()) as {
            items: ReadonlyArray<{ resource: { type: string; id?: string } }>
          }
          return body.items.map((entry) => entry.resource)
        })
        .toEqual([{ type: 'automation', id: 'ledger-export' }])

      // AND: no operator pause was recorded — the platform is not an operator
      const operatorPauses = await request.get('/api/admin/audit-log?action=automation.paused')
      expect(((await operatorPauses.json()) as { items: unknown[] }).items).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-019: pausing from the console emails the other recipients, naming who paused it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: two admins. Bea first, Alice last, so the request context acts
      // as Alice.
      await startServerWithSchema(pauseApp([noopWebhook('weekly-report')]))
      const bea = mailpit.email('bea')
      const alice = mailpit.email('alice')
      await createAuthenticatedAdmin({ email: bea, password: ALERT_PASSWORD, name: 'Bea Admin' })
      await createAuthenticatedAdmin({
        email: alice,
        password: ALERT_PASSWORD,
        name: 'Alice Admin',
      })

      // WHEN: Alice pauses the automation from the console
      expect((await request.post('/api/admin/automations/weekly-report/pause')).status()).toBe(200)

      // THEN: Bea is told that it was paused, and by whom.
      const [notice] = await waitForMail(mailpit, bea, 'weekly-report')
      expect(notice!.Text).toMatch(/paused/i)
      expect(notice!.Text).toContain('Alice Admin')

      // AND: read only after Bea's arrival from the same send — Alice, who did
      // it, is not told what she just did
      expect(await mailCount(mailpit, alice, 'weekly-report')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-020: resuming from the console emails the other recipients',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: two admins, and an automation Alice paused
      await startServerWithSchema(pauseApp([noopWebhook('month-end-close')]))
      const bea = mailpit.email('bea')
      const alice = mailpit.email('alice')
      await createAuthenticatedAdmin({ email: bea, password: ALERT_PASSWORD, name: 'Bea Admin' })
      await createAuthenticatedAdmin({
        email: alice,
        password: ALERT_PASSWORD,
        name: 'Alice Admin',
      })
      expect((await request.post('/api/admin/automations/month-end-close/pause')).status()).toBe(
        200
      )
      // Bea's pause notice arrives first; the resume notice is the next one.
      const [pauseNotice] = await waitForMail(mailpit, bea, 'month-end-close')

      // WHEN: Alice resumes it
      expect((await request.post('/api/admin/automations/month-end-close/resume')).status()).toBe(
        200
      )

      // THEN: Bea receives a second notice, saying it was resumed and by whom
      const emails = await waitForMail(mailpit, bea, 'month-end-close', 2)
      const resumed = emails.find((email) => email.ID !== pauseNotice!.ID)
      expect(resumed!.Text).toMatch(/resumed/i)
      expect(resumed!.Text).toContain('Alice Admin')

      // AND: Alice receives neither
      expect(await mailCount(mailpit, alice, 'month-end-close')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-021: a batch write into a table watched by an automation that keeps failing pauses it inside the batch, after 3 runs, not one run per record',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: automatic pausing at three, and a harbour whose customs filing
      // automation fails on every shipment because the customs API is down
      await mockServer.seedResponse('customs', { error: 'customs API down' }, 500)
      await startServerWithSchema(shipmentsApp(mockServer.getApiUrl('customs')), AUTOPAUSE_AT_3)
      await createAuthenticatedAdmin()

      // WHEN: the harbour master imports eight shipments in one batch
      const records = [
        'MSCU-4471902',
        'MSCU-4471918',
        'CMAU-2290341',
        'CMAU-2290357',
        'HLXU-8812006',
        'HLXU-8812012',
        'TGHU-5530774',
        'TGHU-5530780',
      ].map((container) => ({ fields: { container } }))
      const response = await request.post('/api/tables/shipments/records/batch', {
        data: { records },
      })
      expect(response.status(), await response.text()).toBe(201)

      // THEN (control): the dispatch reached the last shipment: the log, which
      // runs after the filing for each record, has a settled run for all eight
      await expect
        .poll(async () => settledRunCount(executeQuery, 'shipment-log'), { timeout: 60_000 })
        .toBe(8)

      // AND: the filing was paused by the platform, inside the batch
      await expect
        .poll(async () => catalogItem(request, 'customs-filing'))
        .toMatchObject({ state: 'paused', reason: 'consecutive-failures' })

      // AND: the batch started three filings, the three failures that paused
      // it, and none for the five shipments after the pause
      expect(
        await startedRunCount(executeQuery, 'customs-filing'),
        'filings started by an 8-record batch with automatic pausing at 3'
      ).toBe(3)
    }
  )

  // ==========================================================================
  // @regression — one optimized workflow
  // ==========================================================================

  test(
    'APP-AUTOMATION-PAUSE-AUTO-REGRESSION: a failing automation pauses itself, is told apart and resumed, and every pause is announced',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      const request = page.request
      await mockServer.seedResponse('orders', { error: 'shop API down' }, 500)
      const app = pauseApp([
        webhookCalling('order-export', mockServer.getApiUrl('orders')),
        noopWebhook('daily-digest'),
      ])
      await startServerWithSchema(app, AUTOPAUSE_AT_3)
      const bea = mailpit.email('bea')
      const alice = mailpit.email('alice')
      await createAuthenticatedAdmin({ email: bea, password: ALERT_PASSWORD, name: 'Bea Admin' })
      await createAuthenticatedAdmin({
        email: alice,
        password: ALERT_PASSWORD,
        name: 'Alice Admin',
      })

      await test.step('APP-AUTOMATION-PAUSE-013: the third consecutive failure pauses it', async () => {
        await failTimes(request, executeQuery, 'order-export', 3)
        await expect
          .poll(async () => catalogItem(request, 'order-export'))
          .toMatchObject({ state: 'paused', reason: 'consecutive-failures' })
      })

      await test.step('APP-AUTOMATION-PAUSE-014: recipients are told, with the threshold', async () => {
        await expect
          .poll(async () => aboutState(await mailBodies(mailpit, bea, 'order-export'), /paused/i), {
            timeout: 20_000,
          })
          .toBeDefined()
        const notice = aboutState(await mailBodies(mailpit, bea, 'order-export'), /paused/i)!
        expect(notice.Text).toMatch(/\b3\b/)
      })

      await test.step('APP-AUTOMATION-PAUSE-018: the pause is on the audit record', async () => {
        const response = await request.get('/api/admin/audit-log?action=automation.auto_paused')
        const body = (await response.json()) as {
          items: ReadonlyArray<{ resource: { id?: string } }>
        }
        expect(body.items.map((entry) => entry.resource.id)).toEqual(['order-export'])
      })

      await test.step('APP-AUTOMATION-PAUSE-015: the console marks it paused by System and offers Resume', async () => {
        await page.goto('/_admin/runs?tab=automations')
        const row = page
          .getByRole('row')
          .filter({ hasText: /order-export|Order export/ })
          .first()
        // The Paused column names the platform as the one who paused it
        await expect(row).toContainText('Paused')
        await expect(row).toContainText(/System · /)
        expect(await rowActionNames(row)).toContain('Resume')
      })

      await test.step('APP-AUTOMATION-PAUSE-016: after a resume the count starts again', async () => {
        expect((await request.post('/api/admin/automations/order-export/resume')).status()).toBe(
          200
        )
        await failTimes(request, executeQuery, 'order-export', 2)
        expect((await catalogItem(request, 'order-export')).state).toBe('active')
      })

      await test.step('APP-AUTOMATION-PAUSE-019: a console pause tells the others, naming who', async () => {
        expect((await request.post('/api/admin/automations/daily-digest/pause')).status()).toBe(200)
        const [notice] = await waitForMail(mailpit, bea, 'daily-digest')
        expect(notice!.Text).toContain('Alice Admin')
      })

      await test.step('APP-AUTOMATION-PAUSE-020: a console resume tells the others', async () => {
        const [pauseNotice] = await waitForMail(mailpit, bea, 'daily-digest')
        expect((await request.post('/api/admin/automations/daily-digest/resume')).status()).toBe(
          200
        )
        const emails = await waitForMail(mailpit, bea, 'daily-digest', 2)
        const resumed = emails.find((email) => email.ID !== pauseNotice!.ID)
        expect(resumed!.Text).toMatch(/resumed/i)
        expect(await mailCount(mailpit, alice, 'daily-digest')).toBe(0)
      })

      await test.step('APP-AUTOMATION-PAUSE-017: without the variable nothing pauses itself', async () => {
        await startServerWithSchema(app)
        await failTimes(request, executeQuery, 'order-export', 3)
        expect((await catalogItem(request, 'order-export')).state).toBe('active')
      })

      await test.step('APP-AUTOMATION-PAUSE-021: a batch write pauses a failing automation inside the batch', async () => {
        await mockServer.seedResponse('customs', { error: 'customs API down' }, 500)
        await startServerWithSchema(shipmentsApp(mockServer.getApiUrl('customs')), {
          ...AUTOPAUSE_AT_3,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const records = [
          'MSCU-4471902',
          'MSCU-4471918',
          'CMAU-2290341',
          'CMAU-2290357',
          'HLXU-8812006',
          'HLXU-8812012',
          'TGHU-5530774',
          'TGHU-5530780',
        ].map((container) => ({ fields: { container } }))
        const response = await request.post('/api/tables/shipments/records/batch', {
          data: { records },
        })
        expect(response.status(), await response.text()).toBe(201)
        await expect
          .poll(async () => settledRunCount(executeQuery, 'shipment-log'), { timeout: 60_000 })
          .toBe(8)
        await expect
          .poll(async () => catalogItem(request, 'customs-filing'))
          .toMatchObject({ state: 'paused', reason: 'consecutive-failures' })
        expect(await startedRunCount(executeQuery, 'customs-filing')).toBe(3)
      })
    }
  )
})
