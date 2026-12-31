/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures'
import {
  ALERT_PASSWORD,
  COLLIDING_EMAIL,
  INTERNAL_SCHEDULER_HEADERS,
  UPSTREAM_CONSTRAINT_ERROR,
  settledRunCount,
  triggerAndSettle,
  webhookCalling,
} from '@/specs/fixtures/automation-alerts'
import {
  WEEKLY_DIGEST_ROUTE,
  backdateDigestSnapshots,
  calendarDate,
  digestSnapshots,
  inbox,
  lateEveningUtc,
  runWeeklyDigest,
  seedAuditEntries,
  seedDigestSnapshot,
  settle,
  succeedingWebhook,
  waitForInbox,
} from '@/specs/fixtures/weekly-digest'
import {
  ageKeptCheck,
  checkingServerEnv,
  CURRENT_VERSION,
  expectInstanceReleaseStatus,
  expectReleaseStatusKept,
  FAKE_VERSION,
  freshHome,
  RATE_LIMITED_REPLY,
  RATE_LIMIT_RESET_EPOCH_SECONDS,
  SESSION_ADVISORY,
  startReleaseServer,
} from '@/specs/helpers/release-host'
import type { AuthResult, ExecuteQueryFn, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Weekly Summary Email
 *
 * User Story: US-ADMIN-NOTIFICATIONS-WEEKLY-DIGEST
 * Source: docs/user-stories/as-business-admin/admin/notifications/weekly-digest.md
 * Schema: src/domain/models/api/admin/notifications/weekly-digest.ts
 *
 * Once a week the instance emails its operators a summary: what the
 * automations did, what the data did, the size and health of the instance,
 * and what is waiting on someone. Counts only — never a record value, an
 * account's email or name.
 *
 * ─── DETERMINISM ──────────────────────────────────────────────────────────────
 *
 * The summary is a weekly job; no test waits a week. Each test runs it on
 * demand through `POST /api/internal/notifications/weekly-digest`, gated like
 * `POST /api/account/purge-due` (404 without `X-Internal-Scheduler-Token`). It
 * answers `{ sent, recipients, digest }`, so the figures are read from JSON and
 * compared with what the test itself created; Mailpit is read only for
 * delivery, recipients, the exclusion check and the rendered period.
 *
 * Every summary is kept in `system.admin_digest_snapshots`; a test that needs
 * "an earlier week" back-dates or seeds a row there.
 *
 * ─── MAILBOXES ────────────────────────────────────────────────────────────────
 *
 * Each address is a namespaced `mailpit.email(<local>)`. An admin whose mailbox
 * is read for the summary switches automation alerts OFF first, so the only
 * message that can land there is the summary — found by elimination, never by
 * a subject wording that is not part of the contract.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** Two tables, a public form writing into the first, and email auth. */
function digestApp(
  automations: ReadonlyArray<
    ReturnType<typeof webhookCalling> | ReturnType<typeof succeedingWebhook>
  > = []
) {
  return {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true },
          { id: 2, name: 'company', type: 'single-line-text' },
        ],
        permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
      },
      {
        id: 2,
        name: 'deals',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'amount', type: 'number' },
        ],
        permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'contact',
        title: 'Contact us',
        submitTo: { table: 'contacts' },
        fields: [
          { kind: 'table-field', column: 'name', required: true },
          { kind: 'table-field', column: 'company' },
        ],
      },
    ],
    automations,
  } as const
}

/**
 * Create an admin (who becomes the session on `request`) and switch their
 * automation alerts off, so their mailbox can only ever hold the summary.
 */
async function digestReader(
  createAuthenticatedAdmin: (data?: Partial<SignUpData>) => Promise<AuthResult>,
  request: APIRequestContext,
  email: string,
  name = 'Digest Reader'
): Promise<void> {
  await createAuthenticatedAdmin({ email, password: ALERT_PASSWORD, name })
  const response = await request.post('/api/auth/update-user', {
    data: { notifyAutomationAlerts: false },
  })
  expect(response.status(), 'the alerts preference was switched off').toBe(200)
}

/** Create a record through the records API, as the admin on `request`. */
async function createRecord(
  request: APIRequestContext,
  table: string,
  fields: Record<string, string | number>
): Promise<number | string> {
  const response = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(response.status(), `a ${table} record was created`).toBe(201)
  return ((await response.json()) as { id: number | string }).id
}

/** Submit the public contact form once. */
async function submitContactForm(
  request: APIRequestContext,
  data: { readonly name: string; readonly company: string }
): Promise<void> {
  const response = await request.post('/api/forms/contact/submissions', { data })
  expect(response.status(), 'the contact form accepted the submission').toBe(201)
}

/** Fire a webhook automation `times` times, each run settled before the next. */
async function fireSettled(
  request: APIRequestContext,
  executeQuery: Parameters<typeof triggerAndSettle>[1],
  name: string,
  times: number
): Promise<void> {
  let settled = await settledRunCount(executeQuery, name)
  for (let index = 0; index < times; index++) {
    settled = await triggerAndSettle(request, executeQuery, name, settled)
  }
}

/**
 * Write two connections into `system.connections`, the store the console's
 * connections list reads: a Google Drive OAuth2 connection nobody has
 * authorized — it holds no token, so it cannot call Google — and a Stripe
 * API-key connection, which holds no token by design and is healthy as it
 * stands. Written by hand rather than declared, because a declared OAuth2
 * connection is handed a token by the E2E token seeder, and the case under
 * test is one that holds none.
 */
async function seedUnauthorizedAndStaticConnections(executeQuery: ExecuteQueryFn): Promise<void> {
  const rows = [
    { id: 'conn-drive-unauthorized', name: 'google-drive', provider: 'google', type: 'oauth2' },
    { id: 'conn-stripe-static', name: 'stripe-api', provider: 'stripe', type: 'apiKey' },
  ] as const
  for (const row of rows) {
    await executeQuery(
      `INSERT INTO system.connections (id, name, provider, type, credentials, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [
        row.id,
        row.name,
        row.provider,
        row.type,
        JSON.stringify({ clientId: 'atelier-marceau' }),
        '2026-10-01T09:00:00.000Z',
      ]
    )
  }
}

test.describe('US-ADMIN-NOTIFICATIONS-WEEKLY-DIGEST: A weekly summary of the instance, by email', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-001: The trigger route answers 404 without the scheduler token',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: an app with an admin who would receive a summary
      await startServerWithSchema(digestApp())
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin)

      // WHEN: the route is called with no token, then with a forged one
      const bare = await request.post(WEEKLY_DIGEST_ROUTE)
      const forged = await request.post(WEEKLY_DIGEST_ROUTE, {
        headers: { 'X-Internal-Scheduler-Token': 'not-the-scheduler-token' },
      })

      // THEN: both answer 404, as if the route did not exist — even for a
      // signed-in admin, since the token, not the session, is the gate
      expect(bare.status()).toBe(404)
      expect(forged.status()).toBe(404)

      // AND: nothing was sent by either call
      await settle()
      expect(await inbox(mailpit, admin)).toHaveLength(0)

      // AND: the CONTROL — the real token opens the route. Without it, a route
      // that did not exist at all would satisfy both refusals above.
      const genuine = await request.post(WEEKLY_DIGEST_ROUTE, {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(genuine.status()).toBe(200)
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-002: The digest reports runs, failures and success rate for the past 7 days',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: one automation whose upstream answers 500, and one that succeeds
      await mockServer.seedResponse('orders', { error: 'upstream unavailable' }, 500)
      await startServerWithSchema(
        digestApp([
          webhookCalling('order-sync', mockServer.getApiUrl('orders')),
          succeedingWebhook('lead-routing'),
        ])
      )
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))

      // AND: this week, the first fails twice and the second succeeds three times
      await fireSettled(request, executeQuery, 'order-sync', 2)
      await fireSettled(request, executeQuery, 'lead-routing', 3)

      // WHEN: the weekly summary runs.
      const { digest } = await runWeeklyDigest(request)

      // THEN: it counts five runs, two of them failed, a 60 % success rate
      expect(digest.automations.runs).toBe(5)
      expect(digest.automations.failures).toBe(2)
      expect(digest.automations.successRate).toBeCloseTo(0.6, 5)
      expect(digest.automations.timedOut).toBe(0)
      expect(digest.automations.interrupted).toBe(0)

      // AND: its period is the seven days that end now
      const start = Date.parse(digest.period.start)
      const end = Date.parse(digest.period.end)
      expect(end - start).toBe(7 * DAY_MS)
      expect(Math.abs(Date.now() - end)).toBeLessThan(5 * 60 * 1000)
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-003: It lists the top failing automations with their failure counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: two failing automations with different upstream errors, and one
      // that succeeds
      await mockServer.seedResponse('orders', { error: 'orders upstream unavailable' }, 500)
      await mockServer.seedResponse('stock', { error: 'warehouse API down' }, 500)
      await startServerWithSchema(
        digestApp([
          webhookCalling('order-sync', mockServer.getApiUrl('orders')),
          webhookCalling('stock-levels', mockServer.getApiUrl('stock')),
          succeedingWebhook('lead-routing'),
        ])
      )
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))

      // AND: order-sync fails three times, stock-levels once, lead-routing never
      await fireSettled(request, executeQuery, 'order-sync', 3)
      await fireSettled(request, executeQuery, 'stock-levels', 1)
      await fireSettled(request, executeQuery, 'lead-routing', 2)

      // WHEN: the weekly summary runs.
      const { digest } = await runWeeklyDigest(request)

      // THEN: the failing automations are listed most-failed first, with their
      // counts; the one that never failed is not listed
      expect(
        digest.automations.topFailing.map(({ name, failures }) => ({ name, failures }))
      ).toEqual([
        { name: 'order-sync', failures: 3 },
        { name: 'stock-levels', failures: 1 },
      ])

      // AND: each carries the first line of its last error, at most 200 characters
      for (const failing of digest.automations.topFailing) {
        expect(failing.lastError).not.toBeNull()
        expect(failing.lastError!.length).toBeLessThanOrEqual(200)
        expect(failing.lastError).not.toContain('\n')
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-004: It lists paused automations, marking automatic pauses',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: automatic pauses switched on after two consecutive failures, a
      // failing automation, and two that succeed
      await mockServer.seedResponse('orders', { error: 'upstream unavailable' }, 500)
      await startServerWithSchema(
        digestApp([
          webhookCalling('order-sync', mockServer.getApiUrl('orders')),
          succeedingWebhook('lead-routing'),
          succeedingWebhook('invoice-export'),
        ]),
        { env: { SOVRIUM_AUTOMATION_AUTOPAUSE: '2' } }
      )
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))

      // AND: order-sync fails twice, so the platform pauses it by itself
      await fireSettled(request, executeQuery, 'order-sync', 2)
      await expect
        .poll(async () => {
          const catalog = (await (await request.get('/api/admin/automations')).json()) as {
            items: ReadonlyArray<{ name: string; state: string }>
          }
          return catalog.items.find((item) => item.name === 'order-sync')?.state
        })
        .toBe('paused')

      // AND: an operator pauses lead-routing from the console
      const manual = await request.post('/api/admin/automations/lead-routing/pause')
      expect(manual.status()).toBe(200)

      // WHEN: the weekly summary runs.
      const { digest } = await runWeeklyDigest(request)

      // THEN: both paused automations are listed, the automatic pause marked as
      // such, the operator's not; the automation still running is absent
      const paused = digest.automations.paused
        .map(({ name, automatic }) => ({ name, automatic }))
        .toSorted((a, b) => a.name.localeCompare(b.name))
      expect(paused).toEqual([
        { name: 'lead-routing', automatic: false },
        { name: 'order-sync', automatic: true },
      ])

      // AND: each says since when it has been paused — within this test's span
      for (const entry of digest.automations.paused) {
        expect(Math.abs(Date.now() - Date.parse(entry.since))).toBeLessThan(10 * 60 * 1000)
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-005: It reports rows per table and rows written this week',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: three contacts and two deals created this week through the API
      await startServerWithSchema(digestApp())
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))
      const firstContact = await createRecord(request, 'contacts', {
        name: 'Ada Lovelace',
        company: 'Analytical Engines',
      })
      await createRecord(request, 'contacts', { name: 'Grace Hopper', company: 'Navy' })
      await createRecord(request, 'contacts', { name: 'Alan Turing', company: 'Bletchley' })
      await createRecord(request, 'deals', { title: 'Engine retrofit', amount: 12_000 })
      await createRecord(request, 'deals', { title: 'Compiler audit', amount: 4500 })

      // AND: one contact is edited — written twice, but still ONE row written
      const edited = await request.patch(`/api/tables/contacts/records/${firstContact}`, {
        data: { fields: { company: 'Analytical Engines Ltd' } },
      })
      expect(edited.status()).toBe(200)

      // WHEN: the weekly summary runs.
      const { digest } = await runWeeklyDigest(request)

      // THEN: each table reports its rows and the distinct rows written this
      // week; nothing earlier exists, so there is no change figure yet
      const byName = Object.fromEntries(digest.data.tables.map((table) => [table.name, table]))
      expect(byName['contacts']).toEqual({ name: 'contacts', rows: 3, rowsDelta: null, written: 3 })
      expect(byName['deals']).toEqual({ name: 'deals', rows: 2, rowsDelta: null, written: 2 })
      expect(digest.data.tables).toHaveLength(2)
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-006: It reports new users and form submissions this week',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      mailpit,
    }) => {
      // GIVEN: three accounts created this week — two members and an admin
      await startServerWithSchema(digestApp())
      await createAuthenticatedMember({
        email: mailpit.email('member-one'),
        password: ALERT_PASSWORD,
        name: 'Member One',
      })
      await createAuthenticatedMember({
        email: mailpit.email('member-two'),
        password: ALERT_PASSWORD,
        name: 'Member Two',
      })
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))

      // AND: the public contact form is submitted twice
      await submitContactForm(request, { name: 'Visitor One', company: 'Acme' })
      await submitContactForm(request, { name: 'Visitor Two', company: 'Globex' })

      // WHEN: the weekly summary runs.
      const { digest } = await runWeeklyDigest(request)

      // THEN: it counts the three new accounts and the two submissions
      expect(digest.data.newUsers).toBe(3)
      expect(digest.data.submissions).toBe(2)

      // AND: every account that signed in this week is active, and no more
      // accounts are active than exist
      expect(digest.data.activeUsers).toBeGreaterThanOrEqual(1)
      expect(digest.data.activeUsers).toBeLessThanOrEqual(3)
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-007: It reports storage and database size',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: two files of known sizes uploaded this week to the default bucket
      await startServerWithSchema(digestApp())
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))
      for (const [name, bytes] of [
        ['quarterly-report.txt', 1000],
        ['board-minutes.txt', 2500],
      ] as const) {
        const upload = await request.post('/api/buckets/system/files', {
          multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.alloc(bytes, 'A') } },
        })
        expect(upload.ok(), `${name} was uploaded`).toBe(true)
      }

      // WHEN: the weekly summary runs.
      const { digest } = await runWeeklyDigest(request)

      // THEN: the week's uploads are counted exactly
      expect(digest.data.uploads).toEqual({ files: 2, bytes: 3500 })

      // AND: storage holds at least those bytes, the database has a size, and
      // neither has a change figure on a first summary
      expect(digest.system.storageBytes).toBeGreaterThanOrEqual(3500)
      expect(digest.system.databaseBytes).toBeGreaterThan(0)
      expect(digest.system.storageBytesDelta).toBeNull()
      expect(digest.system.databaseBytesDelta).toBeNull()
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-008: It reports error and critical audit entries grouped by action',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: six actions with error or critical entries this week, 6 down to 1
      await startServerWithSchema(digestApp())
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))
      const failing = [
        { action: 'connection.token.refresh.failed', severity: 'error', count: 6 },
        { action: 'account.deletion.purged', severity: 'critical', count: 5 },
        { action: 'webhook.delivery.failed', severity: 'error', count: 4 },
        { action: 'storage.write.failed', severity: 'error', count: 3 },
        { action: 'email.send.failed', severity: 'critical', count: 2 },
        { action: 'backup.export.failed', severity: 'error', count: 1 },
      ] as const
      for (const entry of failing) await seedAuditEntries(executeQuery, entry)

      // AND: more warning and info entries than any of them — which must not count
      await seedAuditEntries(executeQuery, {
        action: 'auth.sign-in.failed',
        severity: 'warning',
        count: 9,
      })
      await seedAuditEntries(executeQuery, {
        action: 'table.overview.queried',
        severity: 'info',
        count: 8,
      })

      // WHEN: the weekly summary runs.
      const { digest } = await runWeeklyDigest(request)

      // THEN: the five actions with the most error or critical entries are
      // listed, most first; the sixth and every lower severity are left out
      expect(digest.system.errors).toEqual([
        { action: 'connection.token.refresh.failed', count: 6 },
        { action: 'account.deletion.purged', count: 5 },
        { action: 'webhook.delivery.failed', count: 4 },
        { action: 'storage.write.failed', count: 3 },
        { action: 'email.send.failed', count: 2 },
      ])
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-009: The first digest is marked as a baseline week; the second shows changes against the first',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: two contacts and one deal
      await startServerWithSchema(digestApp())
      await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))
      await createRecord(request, 'contacts', { name: 'Ada Lovelace', company: 'Engines' })
      await createRecord(request, 'contacts', { name: 'Grace Hopper', company: 'Navy' })
      await createRecord(request, 'deals', { title: 'Engine retrofit', amount: 12_000 })

      // WHEN: the first summary the instance ever sends runs.
      const first = (await runWeeklyDigest(request)).digest

      // THEN: it is a baseline week — nothing to compare with, every change empty
      expect(first.period.baseline).toBe(true)
      expect(first.previous).toBeNull()
      for (const table of first.data.tables) expect(table.rowsDelta).toBeNull()
      expect(first.system.databaseBytesDelta).toBeNull()
      expect(first.system.storageBytesDelta).toBeNull()

      // AND: it was kept, so a later week can compare against it
      const [kept] = await digestSnapshots(executeQuery)
      expect(kept?.periodEnd).toBe(new Date(first.period.end).toISOString())

      // GIVEN: that summary is moved a week into the past, as if sent last week
      await backdateDigestSnapshots(executeQuery, 7)
      const [lastWeek] = await digestSnapshots(executeQuery)

      // AND: three more contacts are created since
      await createRecord(request, 'contacts', { name: 'Alan Turing', company: 'Bletchley' })
      await createRecord(request, 'contacts', { name: 'Katherine Johnson', company: 'NASA' })
      await createRecord(request, 'contacts', { name: 'Hedy Lamarr', company: 'MGM' })

      // WHEN: the next summary runs
      const second = (await runWeeklyDigest(request)).digest

      // THEN: it is no longer a baseline, and names the week it compares with
      expect(second.period.baseline).toBe(false)
      expect(second.previous?.periodEnd).toBe(lastWeek!.periodEnd)
      expect(new Date(second.period.start).toISOString()).toBe(lastWeek!.periodEnd)

      // AND: row counts carry their change against that week
      const byName = Object.fromEntries(second.data.tables.map((table) => [table.name, table]))
      expect(byName['contacts']?.rows).toBe(5)
      expect(byName['contacts']?.rowsDelta).toBe(3)
      expect(byName['deals']?.rowsDelta).toBe(0)

      // AND: sizes carry a numeric change too
      expect(typeof second.system.databaseBytesDelta).toBe('number')
      expect(typeof second.system.storageBytesDelta).toBe('number')
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-010: No record value, user email or user name appears in the email',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      mailpit,
    }) => {
      // GIVEN: a member and an admin, each with a name no email template holds
      await startServerWithSchema(digestApp())
      const member = mailpit.email('member')
      await createAuthenticatedMember({
        email: member,
        password: ALERT_PASSWORD,
        name: 'Zébulon Marchand',
      })
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin, 'Philippa Ravensworth')

      // AND: records and a form submission carrying distinctive values
      await createRecord(request, 'contacts', {
        name: 'ZEBRA-RECORD-77',
        company: 'QUOKKA-CORP-19',
      })
      await createRecord(request, 'deals', { title: 'NARWHAL-DEAL-58', amount: 987_654 })
      await submitContactForm(request, { name: 'PANGOLIN-SUBMISSION-31', company: 'Ocelot SARL' })

      // WHEN: the weekly summary runs and reaches the admin.
      const response = await runWeeklyDigest(request)
      expect(response.sent).toBe(true)
      const [email] = await waitForInbox(mailpit, admin)

      // THEN: the email does carry the figures — the control that it is the
      // summary and not an empty shell: the tables appear by name
      const bodies = [email!.Text, email!.HTML]
      for (const body of bodies) expect(body).toContain('contacts')

      // AND: neither body holds a record value, a submitted value, an account's
      // email address or an account's name
      const forbidden = [
        'ZEBRA-RECORD-77',
        'QUOKKA-CORP-19',
        'NARWHAL-DEAL-58',
        '987654',
        '987,654',
        'PANGOLIN-SUBMISSION-31',
        'Ocelot SARL',
        member,
        admin,
        'Zébulon Marchand',
        'Z&eacute;bulon',
        'Philippa Ravensworth',
      ]
      for (const body of bodies) {
        for (const value of forbidden) expect(body).not.toContain(value)
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-011: Admins who switched the weekly summary off receive nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: two admins, the first of whom switched the weekly summary off from
      // their own session — the same write the profile page's switch makes
      await startServerWithSchema(digestApp())
      const optedOut = mailpit.email('opted-out')
      await digestReader(createAuthenticatedAdmin, request, optedOut, 'Quiet Admin')
      const switchedOff = await request.post('/api/auth/update-user', {
        data: { notifyWeeklyDigest: false },
      })
      expect(switchedOff.status()).toBe(200)
      const optedIn = mailpit.email('opted-in')
      await digestReader(createAuthenticatedAdmin, request, optedIn, 'Reading Admin')

      // WHEN: the weekly summary runs.
      const response = await runWeeklyDigest(request)

      // THEN: exactly one address was sent to, and the admin who left the
      // default on receives it — the control proving the send happened
      expect(response.sent).toBe(true)
      expect(response.recipients).toBe(1)
      expect(await waitForInbox(mailpit, optedIn)).toHaveLength(1)

      // AND: the admin who switched it off receives nothing
      await settle()
      expect(await inbox(mailpit, optedOut)).toHaveLength(0)
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-012: `SOVRIUM_NOTIFY_DIGEST=off` stores nothing and sends nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: the summary switched off for the whole instance, and an admin
      // who left their own preference on
      await startServerWithSchema(digestApp(), { env: { SOVRIUM_NOTIFY_DIGEST: 'off' } })
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin)
      await createRecord(request, 'contacts', { name: 'Ada Lovelace', company: 'Engines' })

      // WHEN: the summary job runs.
      const response = await runWeeklyDigest(request)

      // THEN: the figures are still computed — the control that the job ran —
      // but nothing is sent, to nobody
      expect(response.digest.data.tables.find((table) => table.name === 'contacts')?.rows).toBe(1)
      expect(response.sent).toBe(false)
      expect(response.recipients).toBe(0)

      // AND: no summary is kept — a switched-off instance leaves no baseline for
      // a later week to compare with, unlike a summary nobody was due to receive
      expect(await digestSnapshots(executeQuery)).toHaveLength(0)

      // AND: the admin's mailbox stays empty
      await settle()
      expect(await inbox(mailpit, admin)).toHaveLength(0)
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-013: The subject names the app, the footer carries its identity, and the period is in the operator timezone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: an app with its own name and version, running in Paris time
      await startServerWithSchema(
        { ...digestApp(), name: 'acme-ops', version: '2.3.1' },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin)

      // AND: last summary's period ended eight days ago at 23:30 UTC — already
      // the next calendar day in Paris, summer or winter — so the new period
      // starts on a date that differs between UTC and Paris
      const lastEnd = lateEveningUtc(8)
      await seedDigestSnapshot(executeQuery, {
        periodStart: new Date(lastEnd.getTime() - 7 * DAY_MS),
        periodEnd: lastEnd,
        sentAt: lastEnd,
      })

      // WHEN: the weekly summary runs
      const { digest } = await runWeeklyDigest(request)
      const [email] = await waitForInbox(mailpit, admin)

      // THEN: the period starts where the last one ended, in the operator zone
      expect(new Date(digest.period.start).toISOString()).toBe(lastEnd.toISOString())
      expect(digest.period.timezone).toBe('Europe/Paris')

      // AND: the subject opens with the app's name, like every operator email,
      // and the footer carries the full identity with both versions
      expect(email!.Subject).toMatch(/^\[acme-ops\] /)
      for (const body of [email!.Text, email!.HTML]) {
        expect(body).toMatch(/acme-ops v2\.3\.1 \(Sovrium v\d+\.\d+\.\d+[^)]*\)/)
      }

      // AND: the body writes the period's first and last day on the Paris
      // calendar, names the zone, and never the UTC date of the start
      const parisStart = calendarDate(digest.period.start, 'Europe/Paris')
      const parisEnd = calendarDate(digest.period.end, 'Europe/Paris')
      const utcStart = calendarDate(digest.period.start, 'UTC')
      expect(parisStart).not.toBe(utcStart)
      for (const body of [email!.Text, email!.HTML]) {
        expect(body).toContain(parisStart)
        expect(body).toContain(parisEnd)
        expect(body).toContain('Europe/Paris')
        expect(body).not.toContain(utcStart)
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-014: On boot, a missed week is caught up with a single digest',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: an instance with an admin, whose last summary covered a period
      // that ended eight days ago and was delivered — then the server stopped
      const app = digestApp()
      await startServerWithSchema(app)
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin)
      const lastEnd = new Date(Date.now() - 8 * DAY_MS)
      await seedDigestSnapshot(executeQuery, {
        periodStart: new Date(lastEnd.getTime() - 7 * DAY_MS),
        periodEnd: lastEnd,
        sentAt: lastEnd,
      })

      // WHEN: the server starts again against the same database — the boot
      // catch-up, not the on-demand route. Stopped first, as a real restart
      // is: two servers on one database would each catch up.
      await startServerWithSchema(app, { stopPreviousFirst: true })

      // THEN: one summary arrives
      await waitForInbox(mailpit, admin)

      // AND: exactly one — a single summary for the whole missed stretch, not
      // one per missed week
      await settle()
      expect(await inbox(mailpit, admin)).toHaveLength(1)

      // AND: it was kept, covering [that period's end, the restart)
      const snapshots = await digestSnapshots(executeQuery)
      expect(snapshots).toHaveLength(2)
      const caughtUp = snapshots[1]!
      expect(caughtUp.periodStart).toBe(lastEnd.toISOString())
      expect(Math.abs(Date.now() - Date.parse(caughtUp.periodEnd))).toBeLessThan(5 * 60 * 1000)
      expect(caughtUp.sentAt).not.toBeNull()
    }
  )

  test(
    "ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-015: The failing automation's error line shows a constraint payload as `Key (email)=(…)`, never the value",
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an automation syncing subscribers to an upstream whose own
      // database refuses a duplicate: its 500 body is the driver's
      // unique-violation text, with the colliding address in the payload
      await mockServer.seedResponse('subscribers', UPSTREAM_CONSTRAINT_ERROR, 500)
      await startServerWithSchema(
        digestApp([webhookCalling('subscriber-sync', mockServer.getApiUrl('subscribers'))])
      )
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin)

      // AND: the automation fails once this week on that response
      await fireSettled(request, executeQuery, 'subscriber-sync', 1)

      // WHEN: the weekly summary runs and reaches the admin
      const { digest, sent } = await runWeeklyDigest(request)
      expect(sent).toBe(true)
      const [email] = await waitForInbox(mailpit, admin)

      // THEN: the automation is listed as failing once, and its error line is
      // the upstream's constraint error — the control that the line describes it
      const failing = digest.automations.topFailing.find(
        (entry) => entry.name === 'subscriber-sync'
      )
      expect(failing?.failures).toBe(1)
      expect(failing?.lastError).toContain('unique constraint')

      // AND: the line keeps the column the constraint was about, with the value
      // replaced
      expect(failing?.lastError).not.toContain(COLLIDING_EMAIL)
      expect(failing?.lastError).toContain('Key (email)=(…)')

      // AND: neither part of the email carries the address either
      for (const body of [email!.Text, email!.HTML]) {
        expect(body).toContain('subscriber-sync')
        expect(body).not.toContain(COLLIDING_EMAIL)
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-016: List lines render as list items and a size under ten units prints one decimal',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: two tables — so the Data section holds a list of two lines — and
      // one upload this week of exactly 2560 bytes, which is 2.5 KB. The file
      // goes to the built-in `system` bucket, as in -007: this app declares no
      // bucket of its own, so there is no `default` bucket to write to
      await startServerWithSchema(digestApp())
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin)
      await createRecord(request, 'contacts', { name: 'Ada Lovelace', company: 'Analytical' })
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'supplier-contract.txt',
            mimeType: 'text/plain',
            buffer: Buffer.alloc(2560, 'A'),
          },
        },
      })
      expect(upload.ok(), 'the contract was uploaded').toBe(true)

      // WHEN: the weekly summary runs and reaches the admin
      const { digest, sent } = await runWeeklyDigest(request)
      expect(sent).toBe(true)
      expect(digest.data.uploads).toEqual({ files: 1, bytes: 2560 })
      const [email] = await waitForInbox(mailpit, admin)

      // THEN: in the HTML part the per-table lines are items of a list, not
      // paragraphs that start with a hyphen
      expect(email!.HTML).toMatch(/<ul[^>]*>\s*<li[^>]*>/)
      expect(email!.HTML).toMatch(/<li[^>]*>\s*contacts: /)
      expect(email!.HTML).toMatch(/<li[^>]*>\s*deals: /)
      expect(email!.HTML).not.toMatch(/>\s*- contacts: /)

      // AND: the plain-text part keeps its hyphenated lines
      expect(email!.Text).toContain('- contacts: ')

      // AND: the upload, under ten kilobytes, prints with one decimal rather
      // than rounded to a whole unit
      for (const body of [email!.Text, email!.HTML]) {
        expect(body).toMatch(/Uploads: 1 file, 2\.5 KB/)
        expect(body).not.toMatch(/Uploads: 1 file, 3 KB/)
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-017: An OAuth2 connection nobody has authorized is not counted healthy, and is counted as waiting on an operator',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: an admin who reads the summary, a Google Drive OAuth2 connection
      // nobody has authorized, and a Stripe API-key connection
      await startServerWithSchema(digestApp())
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin)
      await seedUnauthorizedAndStaticConnections(executeQuery)

      // AND: the CONTROL — the connections list already tells them apart, so a
      // summary counting one healthy connection cannot be a seed that never landed
      const listed = (await (await request.get('/api/admin/connections')).json()) as {
        connections: ReadonlyArray<{ name: string; status: string }>
      }
      expect(
        Object.fromEntries(listed.connections.map((entry) => [entry.name, entry.status]))
      ).toEqual({ 'google-drive': 'not-connected', 'stripe-api': 'active' })

      // WHEN: the weekly summary runs and reaches the admin
      const { digest, sent } = await runWeeklyDigest(request)
      expect(sent).toBe(true)
      const [email] = await waitForInbox(mailpit, admin)

      // THEN: both connections are counted, and only the API-key one is healthy.
      // An OAuth2 connection that cannot call its provider has no expiry to fall due,
      // and that absence is not health
      expect(digest.system.connections).toEqual({ healthy: 1, total: 2 })
      expect(email!.Text).toContain('Connections: 1 of 2 healthy')

      // AND: what is waiting on the operator counts it — it needs connecting
      expect(digest.attention.expiredTokens).toBe(1)
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-018: A newer engine release is one line of the Instance section, ending with the upgrade command, and does not count as waiting on the operator; it says when the advisories could not be checked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signIn, mailpit }) => {
      // GIVEN: an instance a newer release exists for, its check answered
      const release = await startReleaseServer({ withChecksum: false })
      const halfReading = await startReleaseServer({
        withChecksum: false,
        advisoriesReply: RATE_LIMITED_REPLY,
      })
      const home = await freshHome()
      const otherHome = await freshHome()
      try {
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          env: checkingServerEnv(release, home),
        })
        const admin = mailpit.email('admin')
        await digestReader(createAuthenticatedAdmin, request, admin)
        const facts = await expectInstanceReleaseStatus(request, 'update-available')

        // WHEN: the weekly summary runs
        const { digest } = await runWeeklyDigest(request)
        const [email] = await waitForInbox(mailpit, admin)

        // THEN: the summary holds the status the console reads
        expect(digest.system.release).toEqual({
          status: 'update-available',
          checkedAt: facts['releaseCheckedAt'],
          latestVersion: FAKE_VERSION,
          securityAdvisories: [],
        })

        // AND: the email says it in one line, and calls it nobody's chore
        expect(email!.Text).toContain(
          `Engine: v${FAKE_VERSION} is available, this instance runs v${CURRENT_VERSION}. To upgrade: sovrium update`
        )
        expect(email!.Text).toContain('Nothing needs you this week.')
        expect(email!.Text).toContain('Nothing is waiting on you.')
        expect(email!.Text).not.toContain('could not be checked')

        // WHEN: the release is named, its advisories are refused, and the
        // summary runs again
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          stopPreviousFirst: true,
          env: checkingServerEnv(halfReading, otherHome),
        })
        await signIn({ email: admin, password: ALERT_PASSWORD })
        await expectInstanceReleaseStatus(request, 'update-available')
        const { digest: half } = await runWeeklyDigest(request)
        const emails = await waitForInbox(mailpit, admin, 2)

        // THEN: the line says the advisories were not checked, before the command
        expect(half.system.release?.securityAdvisories).toBeNull()
        expect(
          emails.filter(({ Text }) =>
            Text.includes(
              `Engine: v${FAKE_VERSION} is available, this instance runs v${CURRENT_VERSION}. Security advisories could not be checked. To upgrade: sovrium update`
            )
          )
        ).toHaveLength(1)
      } finally {
        await release.close()
        await halfReading.close()
        await Promise.all([home, otherHome].map((dir) => rm(dir, { recursive: true, force: true })))
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-019: A security alert on the running engine is counted in the headline and under "Waiting on you", and named in the Instance section with its fixed release',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: an instance a published advisory covers, its check answered
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          env: checkingServerEnv(release, home),
        })
        const admin = mailpit.email('admin')
        await digestReader(createAuthenticatedAdmin, request, admin)
        await expectInstanceReleaseStatus(request, 'security-update')

        // WHEN: the weekly summary runs
        const { digest } = await runWeeklyDigest(request)
        const [email] = await waitForInbox(mailpit, admin)

        // THEN: the summary holds the advisory's identifiers, and not its prose
        expect(digest.system.release?.securityAdvisories).toEqual([
          { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: FAKE_VERSION },
        ])

        // AND: the email never opens on a quiet week
        expect(email!.Text).toContain('1 thing needs you: 1 security alert.')
        expect(email!.Text).not.toContain('Nothing needs you this week.')
        expect(email!.Text).toContain('- 1 security alert')

        // AND: the Instance section says which one, what fixes it, and how
        expect(email!.Text).toContain(
          `Engine: 1 security alert covers v${CURRENT_VERSION}: GHSA-r7q2-4m8x-9vfc (high), fixed in v${FAKE_VERSION}. Upgrade now: sovrium update`
        )
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-020: A summary stored before the release status existed is still compared against, and so is one that carries it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: an instance a newer release exists for, and last week's summary
      // as an earlier version of the engine stored it, with no release status
      const release = await startReleaseServer({ withChecksum: false })
      const home = await freshHome()
      const lastWeek = new Date(Date.now() - 7 * DAY_MS)
      try {
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          env: checkingServerEnv(release, home),
        })
        await digestReader(createAuthenticatedAdmin, request, mailpit.email('admin'))
        await seedDigestSnapshot(executeQuery, {
          periodStart: new Date(lastWeek.getTime() - 7 * DAY_MS),
          periodEnd: lastWeek,
          sentAt: lastWeek,
          tables: [{ name: 'contacts', rows: 0 }],
        })
        await expectInstanceReleaseStatus(request, 'update-available')

        // WHEN: this week's summary runs
        const { digest } = await runWeeklyDigest(request)

        // THEN: it is compared against the older one, and carries the status
        expect(digest.period.baseline).toBe(false)
        expect(digest.previous?.periodEnd).toBe(lastWeek.toISOString())
        expect(digest.system.release?.status).toBe('update-available')

        // WHEN: a week passes and the next summary runs
        await backdateDigestSnapshots(executeQuery, 7)
        const { digest: next } = await runWeeklyDigest(request)

        // THEN: the one that carries the status is read back the same way
        expect(next.period.baseline).toBe(false)
        expect(Date.parse(next.previous!.periodEnd)).toBe(
          Date.parse(digest.period.end) - 7 * DAY_MS
        )
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-021: A failed release check is said in the Instance section and never reads as up to date; with the check switched off the summary says nothing about releases',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signIn, mailpit }) => {
      // GIVEN: an instance whose release host refuses to answer
      const release = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          env: checkingServerEnv(release, home),
        })
        const admin = mailpit.email('admin')
        await digestReader(createAuthenticatedAdmin, request, admin)
        await expectInstanceReleaseStatus(request, 'unknown')

        // WHEN: the weekly summary runs
        const { digest } = await runWeeklyDigest(request)
        const [failed] = await waitForInbox(mailpit, admin)

        // THEN: the summary and the email both say it is not known
        expect(digest.system.release).toMatchObject({
          status: 'unknown',
          latestVersion: null,
          securityAdvisories: null,
        })
        expect(failed!.Text).toContain(
          `Engine: this instance runs v${CURRENT_VERSION}, and the last check for a newer version failed.`
        )
        expect(failed!.Text).not.toMatch(/up[ -]to[ -]date/i)

        // WHEN: the check is switched off and the summary runs again
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          stopPreviousFirst: true,
          env: { ...checkingServerEnv(release, home), SOVRIUM_UPDATE_CHECK: 'off' },
        })
        await signIn({ email: admin, password: ALERT_PASSWORD })
        const { digest: silent } = await runWeeklyDigest(request)
        const emails = await waitForInbox(mailpit, admin, 2)

        // THEN: it says nothing about releases, not even the kept failure
        expect(silent.system.release).toBeUndefined()
        expect(emails.filter((email) => email.Text.includes('Engine: '))).toHaveLength(1)
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-022: A security alert found before a release check failed is still counted in the headline and named in the Instance section, which says the last check failed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signIn, mailpit }) => {
      // GIVEN: an instance a published advisory was found to cover, a day ago
      const alerting = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          env: checkingServerEnv(alerting, home),
        })
        const admin = mailpit.email('admin')
        await digestReader(createAuthenticatedAdmin, request, admin)
        await expectInstanceReleaseStatus(request, 'security-update')
        await ageKeptCheck(home, 25)

        // AND: the check made since was refused
        const since = Date.now()
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          stopPreviousFirst: true,
          env: checkingServerEnv(refusing, home),
        })
        await signIn({ email: admin, password: ALERT_PASSWORD })
        const facts = await expectReleaseStatusKept(request, 'security-update', since)

        // WHEN: the weekly summary runs
        const { digest } = await runWeeklyDigest(request)
        const [email] = await waitForInbox(mailpit, admin)

        // THEN: the summary holds the finding, and both dates the console reads
        expect(digest.system.release).toEqual({
          status: 'security-update',
          checkedAt: facts['releaseCheckedAt'],
          checkFailedAt: facts['releaseCheckFailedAt'],
          latestVersion: FAKE_VERSION,
          securityAdvisories: [
            { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: FAKE_VERSION },
          ],
        })

        // AND: the email counts the alert, names it, and says it was not checked again
        expect(email!.Text).toContain('1 thing needs you: 1 security alert.')
        expect(email!.Text).toContain(
          `Engine: 1 security alert covers v${CURRENT_VERSION}: GHSA-r7q2-4m8x-9vfc (high), fixed in v${FAKE_VERSION}. The last check failed, so this comes from an earlier one. Upgrade now: sovrium update`
        )
      } finally {
        await Promise.all([alerting, refusing].map((release) => release.close()))
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-023: A summary caught up at boot counts and names a security alert the instance already knew, however long it was down, without waiting for a new check',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: an instance that knew of an advisory covering it, then was down
      // for nine days, over its weekly summary
      const alerting = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const refusing = await startReleaseServer({
        withChecksum: false,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          env: checkingServerEnv(alerting, home),
        })
        const admin = mailpit.email('admin')
        await digestReader(createAuthenticatedAdmin, request, admin)
        await expectInstanceReleaseStatus(request, 'security-update')
        const lastEnd = new Date(Date.now() - 9 * DAY_MS)
        await seedDigestSnapshot(executeQuery, {
          periodStart: new Date(lastEnd.getTime() - 7 * DAY_MS),
          periodEnd: lastEnd,
          sentAt: lastEnd,
        })
        await ageKeptCheck(home, 9 * 24)

        // WHEN: it starts again, on a release host that will not answer: what
        // the summary knows can only be what was kept
        await startServerWithSchema(digestApp(), {
          mode: 'spawn',
          stopPreviousFirst: true,
          env: checkingServerEnv(refusing, home),
        })
        const [email] = await waitForInbox(mailpit, admin)

        // THEN: the caught-up summary does not open on a quiet week
        expect(email!.Text).not.toContain('Nothing needs you this week.')
        expect(email!.Text).toContain('1 thing needs you: 1 security alert.')

        // AND: it names the alert, and speaks of no failed check: none was
        // waited for
        expect(email!.Text).toContain(
          `Engine: 1 security alert covers v${CURRENT_VERSION}: GHSA-r7q2-4m8x-9vfc (high), fixed in v${FAKE_VERSION}. Upgrade now: sovrium update`
        )
      } finally {
        await Promise.all([alerting, refusing].map((release) => release.close()))
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence
  // ============================================================================

  test(
    'ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-REGRESSION: An operator receives a weekly summary of real activity, a baseline first and a compared week next, with nothing personal in it',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      signIn,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: an app in Paris time with a failing and a succeeding automation,
      // automatic pauses after two failures, a member and two admins. The failing
      // upstream answers with its own database's unique violation, payload
      // included, so the error line the summary carries has a value to redact
      await mockServer.seedResponse('orders', UPSTREAM_CONSTRAINT_ERROR, 500)
      const app = {
        ...digestApp([
          webhookCalling('order-sync', mockServer.getApiUrl('orders')),
          succeedingWebhook('lead-routing'),
        ]),
        name: 'acme-ops',
        version: '2.3.1',
      }
      const env = { SOVRIUM_TIMEZONE: 'Europe/Paris', SOVRIUM_AUTOMATION_AUTOPAUSE: '2' }
      await startServerWithSchema(app, { env })
      const member = mailpit.email('member')
      await createAuthenticatedMember({
        email: member,
        password: ALERT_PASSWORD,
        name: 'Zébulon Marchand',
      })
      const quiet = mailpit.email('quiet')
      await digestReader(createAuthenticatedAdmin, request, quiet, 'Quiet Admin')
      await request.post('/api/auth/update-user', { data: { notifyWeeklyDigest: false } })
      const admin = mailpit.email('admin')
      await digestReader(createAuthenticatedAdmin, request, admin, 'Philippa Ravensworth')

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-001: the route answers 404 without the token', async () => {
        expect((await request.post(WEEKLY_DIGEST_ROUTE)).status()).toBe(404)
        const forged = await request.post(WEEKLY_DIGEST_ROUTE, {
          headers: { 'X-Internal-Scheduler-Token': 'not-the-scheduler-token' },
        })
        expect(forged.status()).toBe(404)
      })

      // AND: a week of activity
      const contactId = await createRecord(request, 'contacts', {
        name: 'ZEBRA-RECORD-77',
        company: 'QUOKKA-CORP-19',
      })
      await createRecord(request, 'contacts', { name: 'Grace Hopper', company: 'Navy' })
      await createRecord(request, 'deals', { title: 'NARWHAL-DEAL-58', amount: 987_654 })
      await request.patch(`/api/tables/contacts/records/${contactId}`, {
        data: { fields: { company: 'QUOKKA-CORP-20' } },
      })
      await submitContactForm(request, { name: 'PANGOLIN-SUBMISSION-31', company: 'Ocelot SARL' })
      await fireSettled(request, executeQuery, 'order-sync', 2)
      await fireSettled(request, executeQuery, 'lead-routing', 2)
      await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'report.txt', mimeType: 'text/plain', buffer: Buffer.alloc(2560, 'A') },
        },
      })
      await seedAuditEntries(executeQuery, {
        action: 'connection.token.refresh.failed',
        severity: 'error',
        count: 2,
      })
      await seedAuditEntries(executeQuery, {
        action: 'auth.sign-in.failed',
        severity: 'warning',
        count: 4,
      })
      await expect
        .poll(async () => {
          const catalog = (await (await request.get('/api/admin/automations')).json()) as {
            items: ReadonlyArray<{ name: string; state: string }>
          }
          return catalog.items.find((item) => item.name === 'order-sync')?.state
        })
        .toBe('paused')
      expect((await request.post('/api/admin/automations/lead-routing/pause')).status()).toBe(200)
      // AND: an OAuth2 connection nobody has authorized, beside a healthy API-key one
      await seedUnauthorizedAndStaticConnections(executeQuery)

      const first = await runWeeklyDigest(request)
      const { digest } = first

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-002: runs, failures and success rate', async () => {
        expect(digest.automations.runs).toBe(4)
        expect(digest.automations.failures).toBe(2)
        expect(digest.automations.successRate).toBeCloseTo(0.5, 5)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-003: the top failing automations', async () => {
        expect(
          digest.automations.topFailing.map(({ name, failures }) => ({ name, failures }))
        ).toEqual([{ name: 'order-sync', failures: 2 }])
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-004: paused automations, automatic ones marked', async () => {
        const paused = digest.automations.paused
          .map(({ name, automatic }) => ({ name, automatic }))
          .toSorted((a, b) => a.name.localeCompare(b.name))
        expect(paused).toEqual([
          { name: 'lead-routing', automatic: false },
          { name: 'order-sync', automatic: true },
        ])
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-005: rows per table and rows written', async () => {
        const byName = Object.fromEntries(digest.data.tables.map((table) => [table.name, table]))
        expect(byName['contacts']).toMatchObject({ rows: 3, written: 3 })
        expect(byName['deals']).toMatchObject({ rows: 1, written: 1 })
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-006: new users and form submissions', async () => {
        expect(digest.data.newUsers).toBe(3)
        expect(digest.data.submissions).toBe(1)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-007: storage and database size', async () => {
        expect(digest.data.uploads).toEqual({ files: 1, bytes: 2560 })
        expect(digest.system.storageBytes).toBeGreaterThanOrEqual(2560)
        expect(digest.system.databaseBytes).toBeGreaterThan(0)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-008: error and critical audit entries by action', async () => {
        expect(digest.system.errors).toContainEqual({
          action: 'connection.token.refresh.failed',
          count: 2,
        })
        expect(digest.system.errors.map((entry) => entry.action)).not.toContain(
          'auth.sign-in.failed'
        )
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-017: an unauthorized OAuth2 connection is not healthy, and waits on the operator', async () => {
        expect(digest.system.connections).toEqual({ healthy: 1, total: 2 })
        expect(digest.attention.expiredTokens).toBe(1)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-011: the admin who switched it off receives nothing', async () => {
        expect(first.sent).toBe(true)
        expect(first.recipients).toBe(1)
        await waitForInbox(mailpit, admin)
        await settle()
        expect(await inbox(mailpit, quiet)).toHaveLength(0)
      })

      const [email] = await inbox(mailpit, admin)

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-010: nothing personal in the email', async () => {
        for (const body of [email!.Text, email!.HTML]) {
          expect(body).toContain('contacts')
          for (const value of [
            'ZEBRA-RECORD-77',
            'QUOKKA-CORP-20',
            'NARWHAL-DEAL-58',
            'PANGOLIN-SUBMISSION-31',
            member,
            admin,
            'Zébulon Marchand',
            'Philippa Ravensworth',
          ]) {
            expect(body).not.toContain(value)
          }
        }
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-013: the app in the subject, its identity in the footer, the period in Paris time', async () => {
        expect(email!.Subject).toMatch(/^\[acme-ops\] /)
        expect(email!.Text).toMatch(/acme-ops v2\.3\.1 \(Sovrium v\d+\.\d+\.\d+[^)]*\)/)
        expect(digest.period.timezone).toBe('Europe/Paris')
        expect(email!.Text).toContain(calendarDate(digest.period.end, 'Europe/Paris'))
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-009: a baseline first, then a compared week', async () => {
        expect(digest.period.baseline).toBe(true)
        expect(digest.previous).toBeNull()
        await backdateDigestSnapshots(executeQuery, 7)
        await createRecord(request, 'contacts', { name: 'Hedy Lamarr', company: 'MGM' })
        const second = (await runWeeklyDigest(request)).digest
        expect(second.period.baseline).toBe(false)
        const contacts = second.data.tables.find((table) => table.name === 'contacts')
        expect(contacts?.rowsDelta).toBe(1)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-014: a missed week is caught up once at boot', async () => {
        const before = (await inbox(mailpit, admin)).length
        await backdateDigestSnapshots(executeQuery, 8)
        await startServerWithSchema(app, { env, stopPreviousFirst: true })
        await waitForInbox(mailpit, admin, before + 1)
        await settle()
        expect(await inbox(mailpit, admin)).toHaveLength(before + 1)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-012: SOVRIUM_NOTIFY_DIGEST=off stores and sends nothing', async () => {
        const before = (await inbox(mailpit, admin)).length
        const kept = (await digestSnapshots(executeQuery)).length
        await startServerWithSchema(app, {
          env: { ...env, SOVRIUM_NOTIFY_DIGEST: 'off' },
          stopPreviousFirst: true,
        })
        const off = await runWeeklyDigest(request)
        expect(off.sent).toBe(false)
        expect(await digestSnapshots(executeQuery)).toHaveLength(kept)
        await settle()
        expect(await inbox(mailpit, admin)).toHaveLength(before)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-015: the error line shows `Key (email)=(…)`, never the value', async () => {
        const lastError = digest.automations.topFailing[0]?.lastError
        expect(lastError).toContain('unique constraint')
        expect(lastError).not.toContain(COLLIDING_EMAIL)
        expect(lastError).toContain('Key (email)=(…)')
        for (const body of [email!.Text, email!.HTML]) expect(body).not.toContain(COLLIDING_EMAIL)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-016: list lines are list items; a size under ten units keeps a decimal', async () => {
        expect(email!.HTML).toMatch(/<li[^>]*>\s*contacts: /)
        expect(email!.HTML).not.toMatch(/>\s*- contacts: /)
        expect(email!.Text).toMatch(/Uploads: 1 file, 2\.5 KB/)
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-021: with the release check off, the summary says nothing about releases', async () => {
        expect(digest.system.release).toBeUndefined()
        expect(email!.Text).not.toContain('Engine: ')
      })

      // One boot per distinct answer of the release host. Each weekly run below
      // follows a stored one, so the engine line is found by its own text.
      const runChecked = async (
        host: Parameters<typeof startReleaseServer>[0],
        level: Parameters<typeof expectInstanceReleaseStatus>[1],
        read: (
          summary: Awaited<ReturnType<typeof runWeeklyDigest>>['digest'],
          home: string
        ) => Promise<void>
      ): Promise<void> => {
        const release = await startReleaseServer(host)
        const home = await freshHome()
        try {
          await startServerWithSchema(app, {
            mode: 'spawn',
            stopPreviousFirst: true,
            env: { ...env, ...checkingServerEnv(release, home) },
          })
          await signIn({ email: admin, password: ALERT_PASSWORD })
          await expectInstanceReleaseStatus(request, level)
          await read((await runWeeklyDigest(request)).digest, home)
        } finally {
          await release.close()
          await rm(home, { recursive: true, force: true })
        }
      }
      const emailSaying = (line: string): Promise<string> =>
        expect
          .poll(async () => (await inbox(mailpit, admin)).some(({ Text }) => Text.includes(line)))
          .toBe(true)
          .then(async () => {
            const said = (await inbox(mailpit, admin)).find(({ Text }) => Text.includes(line))
            return said!.Text
          })

      const halfReading = { withChecksum: false, advisoriesReply: RATE_LIMITED_REPLY }
      await runChecked(halfReading, 'update-available', async (newer) => {
        await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-018: a newer engine release is one line, its unread advisories said, and nobody’s chore', async () => {
          expect(newer.system.release).toMatchObject({
            status: 'update-available',
            latestVersion: FAKE_VERSION,
            securityAdvisories: null,
          })
          const text = await emailSaying(
            `Engine: v${FAKE_VERSION} is available, this instance runs v${CURRENT_VERSION}. Security advisories could not be checked. To upgrade: sovrium update`
          )
          expect(text).not.toContain('security alert')
        })

        await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-020: summaries stored with and without the status are both compared against', async () => {
          expect(newer.period.baseline).toBe(false)
          await backdateDigestSnapshots(executeQuery, 7)
          const { digest: next } = await runWeeklyDigest(request)
          expect(next.period.baseline).toBe(false)
          expect(Date.parse(next.previous!.periodEnd)).toBe(
            Date.parse(newer.period.end) - 7 * DAY_MS
          )
        })
      })

      const alerting = { withChecksum: false, advisories: [SESSION_ADVISORY] }
      await runChecked(alerting, 'security-update', async (alerted, home) => {
        const alert = `Engine: 1 security alert covers v${CURRENT_VERSION}: GHSA-r7q2-4m8x-9vfc (high), fixed in v${FAKE_VERSION}.`
        const alertLine = `${alert} Upgrade now: sovrium update`

        await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-019: a security alert is counted, and named with its fixed release', async () => {
          expect(alerted.system.release?.securityAdvisories).toEqual([
            { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: FAKE_VERSION },
          ])
          const text = await emailSaying(alertLine)
          expect(text).toMatch(/things need you: [^.]*1 security alert/)
          expect(text).toContain('- 1 security alert')
        })

        const refusing = await startReleaseServer({
          withChecksum: false,
          rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
        })
        try {
          const restartedAt =
            await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-023: a summary caught up at boot names the alert the instance already knew', async () => {
              await backdateDigestSnapshots(executeQuery, 9)
              await ageKeptCheck(home, 9 * 24)
              const since = Date.now()
              await startServerWithSchema(app, {
                mode: 'spawn',
                stopPreviousFirst: true,
                env: { ...env, ...checkingServerEnv(refusing, home) },
              })
              // The second email to say it: the first is the step above's.
              await expect
                .poll(
                  async () =>
                    (await inbox(mailpit, admin)).filter(({ Text }) => Text.includes(alertLine))
                      .length
                )
                .toBe(2)
              return since
            })

          await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-022: once a check has failed, the alert is still counted, and the line says so', async () => {
            await signIn({ email: admin, password: ALERT_PASSWORD })
            const facts = await expectReleaseStatusKept(request, 'security-update', restartedAt)
            const { digest: kept } = await runWeeklyDigest(request)
            expect(kept.system.release).toMatchObject({
              status: 'security-update',
              checkedAt: facts['releaseCheckedAt'],
              checkFailedAt: facts['releaseCheckFailedAt'],
            })
            const text = await emailSaying(
              `${alert} The last check failed, so this comes from an earlier one. Upgrade now: sovrium update`
            )
            expect(text).toMatch(/things need you: [^.]*1 security alert/)
          })
        } finally {
          await refusing.close()
        }
      })

      await test.step('ADMIN-NOTIFICATIONS-WEEKLY-DIGEST-021: a failed release check is said, never read as up to date', async () => {
        await runChecked(
          {
            withChecksum: false,
            rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
          },
          'unknown',
          async (failed) => {
            expect(failed.system.release).toMatchObject({
              status: 'unknown',
              latestVersion: null,
              securityAdvisories: null,
            })
            const text = await emailSaying(
              `Engine: this instance runs v${CURRENT_VERSION}, and the last check for a newer version failed.`
            )
            expect(text).not.toMatch(/up[ -]to[ -]date/i)
          }
        )
      })
    }
  )
})
