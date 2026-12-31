/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, test } from '@/specs/fixtures'
import {
  COLLIDING_EMAIL,
  INTERNAL_SCHEDULER_HEADERS,
  UPSTREAM_CONSTRAINT_ERROR,
  waitForMail,
  webhookCalling,
} from '@/specs/fixtures/automation-alerts'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Platform Failure Notifications
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-002
 * Source: docs/user-stories/as-developer/automations/retry-and-failure.md
 *
 * ─── WHY EVERY TEST ADDRESSES ITS OWN NAMESPACED MAILBOX ────────────────
 *
 * Mailpit is ONE inbox shared by every worker. The criteria from -021 on are
 * mostly about who is NOT emailed, and an absence read off a shared inbox can
 * pass on another test's silence or fail on another test's mail. So every
 * address below is `mailpit.email(<local>)` — `<local>-<testId>@…` — and every
 * absence is read only after a POSITIVE arrival in the same send (an opted-in
 * admin, an operator), which proves the notifier ran before the silence is
 * taken as meaningful. -026 has no recipient that may receive anything, so its
 * control is a user-declared `automation-failure` handler instead: it runs on
 * the same post-run dispatch the notifier does.
 */

/** A password every account in this file shares; the value is irrelevant. */
const PASSWORD = 'NotifyPass123!'

/**
 * Wait for the platform alert about `automation` to reach `to`, and return it
 * with its body. The search API returns summaries without Text/HTML, so the
 * full message is fetched by id.
 */
async function waitForAlert(
  mailpit: MailpitHelper,
  to: string,
  automation: string
): Promise<MailpitEmail> {
  const [first] = await waitForMail(mailpit, to, automation)
  return first!
}

/** How many alerts about `automation` reached `to` so far. */
async function alertCount(mailpit: MailpitHelper, to: string, automation: string): Promise<number> {
  return (await mailpit.searchMessages(`to:${to} subject:${automation}`)).length
}

/**
 * A webhook-triggered automation that fails on its first and only attempt. A
 * webhook rather than `manual` because the webhook route needs no session: the
 * tests below sign in as several different users, and the last one signed in is
 * not always an admin.
 */
function failingWebhookAutomation(name: string, mockServer: MockServer) {
  return {
    name,
    trigger: { type: 'webhook', method: 'POST' },
    retry: { maxAttempts: 1 },
    actions: [
      {
        name: 'call_upstream',
        type: 'http',
        operator: 'request',
        props: { url: mockServer.getApiStatusUrl(500, name), method: 'GET' },
      },
    ],
  } as const
}

/**
 * A poll an operator starts by hand in a test, standing for an every-minute
 * cron whose next run is its own retry: one attempt, calling `url`. Manual
 * rather than cron so each run happens exactly when the test asks for it.
 */
function pollingAutomation(name: string, url: string) {
  return {
    name,
    trigger: { type: 'manual' },
    retry: { maxAttempts: 1 },
    actions: [
      {
        name: 'get_state',
        type: 'http',
        operator: 'request',
        props: { url, method: 'GET' },
      },
    ],
  } as const
}

/** An app holding one poll whose failure-email threshold is `afterConsecutiveFailures`. */
function pollWithThreshold(afterConsecutiveFailures: number) {
  return {
    name: 'test-app',
    automations: [
      {
        ...pollingAutomation('pull-state', 'https://example.org/state'),
        notify: { afterConsecutiveFailures },
      },
    ],
  }
}

/** Run `name` once, as the signed-in admin, and wait for the run to end. */
async function runManually(request: APIRequestContext, name: string): Promise<void> {
  const response = await request.post(`/api/automations/${name}/trigger`)
  expect(response.status(), `run of ${name}`).toBe(200)
}

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-002: Platform Failure Notifications', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-003: platform sends email to admin role users on automation failure',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mailpit,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: An automation configured to fail (pointing to an invalid endpoint) with retries
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'always-fails',
            trigger: { type: 'manual' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'bad_call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiStatusUrl(500, 'fail'),
                  method: 'GET',
                },
              },
            ],
          },
        ],
      })
      const { user: adminUser } = await createAuthenticatedAdmin({
        email: 'admin@example.com',
        name: 'Admin User',
      })

      // WHEN: The automation is triggered and fails after all retries
      const response = await request.post('/api/automations/always-fails/trigger')
      expect(response.status()).toBe(200)

      // THEN: An email notification is sent to all admin role users
      const messages = await mailpit.searchMessages(`to:${adminUser.email} subject:always-fails`)
      expect(messages.length).toBeGreaterThan(0)

      // AND: Exactly one failed run is persisted to the database
      expect(await countRunsByName(executeQuery, 'always-fails')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-004: the notification names the automation and the error, and links absolutely to the console automations page built from BASE_URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: an app served behind a canonical public address, and an automation
      // that will fail. `SOVRIUM_ALLOW_INSECURE` keeps the harness's plain-http
      // loopback session working: an https non-loopback `BASE_URL` alone would
      // turn on secure cookies and CSRF, and the admin below could not sign in.
      // The link under test is built from `BASE_URL`, which that flag leaves alone.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'notification-content-test',
              trigger: { type: 'manual' },
              retry: { maxAttempts: 1 },
              actions: [
                {
                  name: 'failing_action',
                  type: 'http',
                  operator: 'request',
                  props: { url: mockServer.getApiStatusUrl(500, 'error'), method: 'POST' },
                },
              ],
            },
          ],
        },
        { env: { BASE_URL: 'https://ops.example.test', SOVRIUM_ALLOW_INSECURE: '1' } }
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: the automation fails and the alert goes out
      await request.post('/api/automations/notification-content-test/trigger')
      const email = await waitForAlert(mailpit, admin, 'notification-content-test')

      // THEN: the body names the automation and says it failed
      expect(email.Text).toContain('notification-content-test')
      expect(email.Text).toMatch(/error|fail/i)

      // AND: it links ABSOLUTELY to the console's automations page, built from BASE_URL — a link
      // a mail client can open.
      expect(email.Text).toContain('https://ops.example.test/_admin/runs')

      // AND: and it carries no link to the runs API, which is no page to open. Without this, an
      // email carrying BOTH links would satisfy the line above.
      expect(email.Text).not.toMatch(/\/api\/automations\/[^\s]*\/runs\//)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-005: notifications sent only after all retry attempts are exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mailpit,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: An automation with maxAttempts: 3 that always fails
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'retry-then-notify',
            trigger: { type: 'manual' },
            retry: { maxAttempts: 3 },
            actions: [
              {
                name: 'always_error',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiStatusUrl(500, 'always-fail'),
                  method: 'GET',
                },
              },
            ],
          },
        ],
      })
      // A namespaced mailbox, empty by construction: never a global wipe of the
      // shared Mailpit inbox, which deletes every other worker's mail mid-test
      const { user: adminUser } = await createAuthenticatedAdmin({
        email: mailpit.email('admin'),
        name: 'Admin User',
      })

      // WHEN: The automation is triggered and fails after 3 retry attempts
      await request.post('/api/automations/retry-then-notify/trigger')

      // Wait for retries to complete (exponential backoff: ~1s + 2s + 4s)
      // In test env, backoff is typically accelerated

      // THEN: Only ONE notification email is sent (after final retry, not after each attempt)
      const messages = await mailpit.searchMessages(
        `to:${adminUser.email} subject:retry-then-notify`
      )
      // Exactly 1 notification — not 3 (one per retry attempt)
      expect(messages).toHaveLength(1)

      // AND: Exactly one run row exists — retries do not create separate run rows
      expect(await countRunsByName(executeQuery, 'retry-then-notify')).toBe(1)
    }
  )

  // ============================================================================
  // WHO IS TOLD, AND WHAT THEY ARE TOLD (-021 .. -027)
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-021: the subject names the app; the app and engine versions appear in the footer',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: a versioned app with an automation that will fail
      await startServerWithSchema({
        name: 'acme-ops',
        version: '2.3.1',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [failingWebhookAutomation('nightly-sync', mockServer)],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: the automation fails
      await request.post('/api/automations/nightly-sync/webhook', { data: {} })

      // THEN: the subject opens with the app's name alone, so an operator running
      // several apps knows which one failed before opening it, and a mail client
      // that truncates subjects still shows the automation's name.
      const email = await waitForAlert(mailpit, admin, 'nightly-sync')
      expect(email.Subject).toMatch(/^\[acme-ops\] Automation failed: nightly-sync$/)

      // AND: the versions move to the footer — the same
      // `<app> v<ver> (Sovrium v<engine>)` string the startup banner prints
      expect(email.Text).toMatch(/acme-ops v2\.3\.1 \(Sovrium v\d+\.\d+\.\d+[^)]*\)/)
      expect(email.HTML).toMatch(/acme-ops v2\.3\.1 \(Sovrium v\d+\.\d+\.\d+[^)]*\)/)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-022: a timed-out run notifies admins, and the email says it timed out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: an automation whose whole-run budget is one second, and whose
      // first action waits for three
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'slow-export',
            trigger: { type: 'webhook', method: 'POST' },
            timeout: 1000,
            actions: [
              { name: 'wait_upstream', type: 'delay', operator: 'wait', props: { duration: '3s' } },
            ],
          },
        ],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: the run exceeds its budget
      await request.post('/api/automations/slow-export/webhook', { data: {} })

      // THEN: the admin is told, and told that it TIMED OUT rather than handed a generic failure.
      const email = await waitForAlert(mailpit, admin, 'slow-export')
      expect(email.Text).toMatch(/timed out/i)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-023: users with the operator and admin-editor roles are notified; banned admins and members are not',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      signUp,
      createAuthenticatedAdmin,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: one account per case. Sign-ups first, the admin LAST, because each
      // sign-up replaces the request context's session and the role and ban
      // calls below must be made as the admin.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [failingWebhookAutomation('ledger-import', mockServer)],
      })
      const addresses = {
        admin: mailpit.email('admin'),
        operator: mailpit.email('operator'),
        editor: mailpit.email('editor'),
        banned: mailpit.email('banned-admin'),
        member: mailpit.email('member'),
      }
      const operator = await signUp({
        email: addresses.operator,
        password: PASSWORD,
        name: 'Olga Operator',
      })
      const editor = await signUp({
        email: addresses.editor,
        password: PASSWORD,
        name: 'Eddie Editor',
      })
      const banned = await signUp({
        email: addresses.banned,
        password: PASSWORD,
        name: 'Bea Banned',
      })
      const member = await signUp({
        email: addresses.member,
        password: PASSWORD,
        name: 'Max Member',
      })
      await createAuthenticatedAdmin({
        email: addresses.admin,
        password: PASSWORD,
        name: 'Ada Admin',
      })

      const assignments: ReadonlyArray<readonly [string, string]> = [
        [operator.user.id, 'operator'],
        [editor.user.id, 'admin-editor'],
        [banned.user.id, 'admin'],
        [member.user.id, 'member'],
      ]
      for (const [userId, role] of assignments) {
        const assigned = await request.post('/api/auth/admin/set-role', { data: { userId, role } })
        expect(assigned.status()).toBe(200)
      }
      const ban = await request.post('/api/auth/admin/ban-user', {
        data: { userId: banned.user.id },
      })
      expect(ban.status()).toBe(200)

      // WHEN: the automation fails
      await request.post('/api/automations/ledger-import/webhook', { data: {} })

      // THEN: every admin-tier account in good standing is told. The admin is the control, and
      // the operator and admin-editor are the criterion.
      await waitForAlert(mailpit, addresses.admin, 'ledger-import')
      await waitForAlert(mailpit, addresses.operator, 'ledger-import')
      await waitForAlert(mailpit, addresses.editor, 'ledger-import')

      // AND: read only now, after three arrivals from the same send — a banned
      // admin and a member are not. A banned account cannot act on the alert,
      // and a member is not an operator.
      expect(await alertCount(mailpit, addresses.banned, 'ledger-import')).toBe(0)
      expect(await alertCount(mailpit, addresses.member, 'ledger-import')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-024: an admin who switched automation alerts off receives nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: two admins, the first of whom switched automation alerts off from
      // their own session — the same write the profile page's switch makes
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [failingWebhookAutomation('invoice-reminders', mockServer)],
      })
      const optedOut = mailpit.email('opted-out')
      const optedIn = mailpit.email('opted-in')
      await createAuthenticatedAdmin({ email: optedOut, password: PASSWORD, name: 'Quiet Admin' })
      await request.post('/api/auth/update-user', { data: { notifyAutomationAlerts: false } })
      await createAuthenticatedAdmin({ email: optedIn, password: PASSWORD, name: 'Loud Admin' })

      // WHEN: the automation fails
      await request.post('/api/automations/invoice-reminders/webhook', { data: {} })

      // THEN: the admin who left the default on is told — the control proving the
      // send happened
      await waitForAlert(mailpit, optedIn, 'invoice-reminders')

      // AND: the one who switched it off is not.
      expect(await alertCount(mailpit, optedOut, 'invoice-reminders')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-025: addresses in SOVRIUM_NOTIFY_TO are notified, also for an app with no auth',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      const ops = mailpit.email('ops')
      const oncall = mailpit.email('oncall')
      const notifyTo = `${ops}, ${oncall}`

      await test.step('an auth app: the listed addresses are told beside the admins', async () => {
        // GIVEN: an auth app with one admin, and two extra operator addresses
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [failingWebhookAutomation('crm-sync', mockServer)],
          },
          { env: { SOVRIUM_NOTIFY_TO: notifyTo } }
        )
        const admin = mailpit.email('admin')
        await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

        // WHEN: the automation fails
        await request.post('/api/automations/crm-sync/webhook', { data: {} })

        // THEN: the admin (control) and BOTH listed addresses are told.
        await waitForAlert(mailpit, admin, 'crm-sync')
        expect((await waitForAlert(mailpit, ops, 'crm-sync')).Subject).toContain('crm-sync')
        expect((await waitForAlert(mailpit, oncall, 'crm-sync')).Subject).toContain('crm-sync')
      })

      await test.step('an app with no auth block: the listed addresses are the only audience, and they are told', async () => {
        // GIVEN: a cron-style app with NO `auth:` — there are no users at all
        await startServerWithSchema(
          { name: 'test-app', automations: [failingWebhookAutomation('feed-refresh', mockServer)] },
          { env: { SOVRIUM_NOTIFY_TO: notifyTo } }
        )

        // WHEN: its automation fails
        await request.post('/api/automations/feed-refresh/webhook', { data: {} })

        // THEN: both listed addresses are told.
        expect((await waitForAlert(mailpit, ops, 'feed-refresh')).Subject).toContain('feed-refresh')
        expect((await waitForAlert(mailpit, oncall, 'feed-refresh')).Subject).toContain(
          'feed-refresh'
        )
      })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-026: SOVRIUM_NOTIFY_AUTOMATIONS=off sends no notification',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: alerts switched off for the whole instance, an admin AND a listed
      // address that would otherwise both be told, and a user-declared failure
      // handler recording every failure it sees — the control
      const ops = mailpit.email('ops')
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'failure_log',
              fields: [{ id: 1, name: 'automation', type: 'single-line-text' }],
            },
          ],
          automations: [
            failingWebhookAutomation('stock-sync', mockServer),
            {
              name: 'log-failures',
              trigger: { type: 'automation-failure' },
              actions: [
                {
                  name: 'record_failure',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'failure_log',
                    data: { automation: '{{trigger.data.automationName}}' },
                  },
                },
              ],
            },
          ],
        },
        { env: { SOVRIUM_NOTIFY_AUTOMATIONS: 'off', SOVRIUM_NOTIFY_TO: ops } }
      )
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: the automation fails
      await request.post('/api/automations/stock-sync/webhook', { data: {} })

      // THEN (control): the failure was processed — the handler that runs on the
      // same post-run dispatch as the platform alert has recorded it
      await expect
        .poll(
          async () => {
            const res = await request.get('/api/tables/failure_log/records')
            const body = (await res.json()) as { records?: ReadonlyArray<unknown> }
            return body.records?.length ?? 0
          },
          { timeout: 20_000 }
        )
        .toBeGreaterThan(0)

      // AND: after a settle long enough for an alert to have been delivered, neither the admin
      // nor the listed address received one.
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await alertCount(mailpit, admin, 'stock-sync')).toBe(0)
      expect(await alertCount(mailpit, ops, 'stock-sync')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-027: error text containing HTML is shown escaped in the email',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: an automation whose error message is markup — the shape an
      // upstream error page or a hostile payload echoed into an exception takes
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'html-error',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'throw_markup',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { throw new Error("<script>alert(1)</script>") }',
                },
              },
            ],
          },
        ],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: it fails and the alert goes out
      await request.post('/api/automations/html-error/webhook', { data: {} })
      const email = await waitForAlert(mailpit, admin, 'html-error')

      // THEN: the HTML part shows the error as TEXT — escaped entities — and never
      // as live markup a mail client could interpret
      expect(email.HTML).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(email.HTML).not.toContain('<script>alert(1)')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-039: The immediate failure alert shows a constraint payload as `Key (email)=(…)`, never the value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: an automation syncing subscribers to an upstream whose own
      // database refuses a duplicate: the 500 body is the driver's
      // unique-violation text, with the colliding address in its payload
      await mockServer.seedResponse('subscribers', UPSTREAM_CONSTRAINT_ERROR, 500)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [webhookCalling('subscriber-sync', mockServer.getApiUrl('subscribers'))],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: it fails — its first final failure in the hour, so it is alerted
      // at once rather than held for the roll-up
      await request.post('/api/automations/subscriber-sync/webhook', { data: {} })
      const [email] = await waitForMail(mailpit, admin, 'subscriber-sync')

      // THEN: the alert reports the upstream's constraint error — the control
      // that the error line is the one under test
      expect(email!.Text).toContain('unique constraint')

      // AND: the column survives with its value replaced.
      for (const body of [email!.Text, email!.HTML]) {
        expect(body).not.toContain(COLLIDING_EMAIL)
      }
      expect(email!.Text).toContain('Key (email)=(…)')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-045: the alert says the retries were used up only for a run that had retries to use',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: two automations calling an upstream that answers 500 — one with
      // no retry policy at all, one allowed two attempts.
      //
      // The run knows which case it is: an action whose policy allowed more than one attempt and
      // spent them ends `exhausted`, anything else ends `failure`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'quote-export',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'push_quote',
                type: 'http',
                operator: 'request',
                props: { url: mockServer.getApiStatusUrl(500, 'quote-export'), method: 'GET' },
              },
            ],
          },
          {
            name: 'invoice-export',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 2 },
            actions: [
              {
                name: 'push_invoice',
                type: 'http',
                operator: 'request',
                props: { url: mockServer.getApiStatusUrl(500, 'invoice-export'), method: 'GET' },
              },
            ],
          },
        ],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: both fail
      await request.post('/api/automations/quote-export/webhook', { data: {} })
      await request.post('/api/automations/invoice-export/webhook', { data: {} })

      // THEN: the alert for the run that had no retry says it failed, and
      // does not claim retries were used up
      const noRetry = await waitForAlert(mailpit, admin, 'quote-export')
      expect(noRetry.Text).toContain('The automation "quote-export" failed')
      expect(noRetry.Text).not.toContain('after using all of its retries')

      // AND: the alert for the run that spent its two attempts says so
      const retried = await waitForAlert(mailpit, admin, 'invoice-export')
      expect(retried.Text).toContain(
        'The automation "invoice-export" failed after using all of its retries'
      )
    }
  )

  // ── `notify.afterConsecutiveFailures` ─────────────────────────────────────

  test(
    'APP-AUTOMATION-RETRY-059: with `notify.afterConsecutiveFailures: 3`, two failures followed by a completed run send no email and hold nothing back for the hourly summary',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: an every-minute style poll allowed three failures in a row
      // before it alerts, and a control automation with no threshold; both
      // call an upstream that answers 502
      await mockServer.seedResponse('pull-state-059', { error: 'bad gateway' }, 502)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            ...pollingAutomation('pull-state', mockServer.getApiUrl('pull-state-059')),
            notify: { afterConsecutiveFailures: 3 },
          },
          failingWebhookAutomation('control-sync', mockServer),
        ],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: the poll fails twice
      await runManually(request, 'pull-state')
      await runManually(request, 'pull-state')

      // AND: the upstream heals and the next run completes
      await mockServer.seedResponse('pull-state-059', { state: 'ok' }, 200)
      await runManually(request, 'pull-state')

      // AND: it then fails twice more (a fresh count, since the completed run reset it)
      await mockServer.seedResponse('pull-state-059', { error: 'bad gateway' }, 502)
      await runManually(request, 'pull-state')
      await runManually(request, 'pull-state')

      // AND: the control automation fails once, and its alert arrives
      // (positive control: the notifier ran after every run above)
      await request.post('/api/automations/control-sync/webhook', { data: {} })
      await waitForAlert(mailpit, admin, 'control-sync')

      // THEN: nothing was emailed about the poll
      expect(await alertCount(mailpit, admin, 'pull-state')).toBe(0)

      // AND: the hourly summary has nothing held back for it
      const rollup = await request.post('/api/internal/notifications/automation-rollup', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(rollup.status()).toBe(200)
      const { automations } = (await rollup.json()) as {
        readonly automations: ReadonlyArray<{ readonly name: string }>
      }
      expect(automations.map((entry) => entry.name)).not.toContain('pull-state')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-060: with `notify.afterConsecutiveFailures: 3`, the third failure in a row sends one email saying how many runs failed in a row, with the last error, and a fourth is held back',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: the same poll, allowed three failures in a row, against an upstream answering 502
      await mockServer.seedResponse('pull-state-060', { error: 'bad gateway' }, 502)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            ...pollingAutomation('pull-state', mockServer.getApiUrl('pull-state-060')),
            notify: { afterConsecutiveFailures: 3 },
          },
          failingWebhookAutomation('control-sync', mockServer),
        ],
      })
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: it fails twice, and a control failure's alert arrives after them
      await runManually(request, 'pull-state')
      await runManually(request, 'pull-state')
      await request.post('/api/automations/control-sync/webhook', { data: {} })
      await waitForAlert(mailpit, admin, 'control-sync')

      // THEN: no email yet about the poll
      expect(await alertCount(mailpit, admin, 'pull-state')).toBe(0)

      // WHEN: it fails a third time in a row
      await runManually(request, 'pull-state')

      // THEN: one email arrives, saying three runs failed in a row, and naming the last error
      const alert = await waitForAlert(mailpit, admin, 'pull-state')
      expect(alert.Text).toMatch(/\b3\b[^\n]*\bin a row\b/i)
      expect(alert.Text).toContain('502')

      // WHEN: it fails a fourth time, within the hour
      await runManually(request, 'pull-state')

      // THEN: that failure is held back for the hourly summary, as any other repeat failure is
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await alertCount(mailpit, admin, 'pull-state')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-061: the count of failures in a row survives a server restart, so the third failure after a restart still sends the email',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: the poll allowed three failures in a row, against an upstream answering 502
      await mockServer.seedResponse('pull-state-061', { error: 'bad gateway' }, 502)
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [
          {
            ...pollingAutomation('pull-state', mockServer.getApiUrl('pull-state-061')),
            notify: { afterConsecutiveFailures: 3 },
          },
        ],
      }
      await startServerWithSchema(app)
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: PASSWORD, name: 'Admin User' })

      // WHEN: it fails twice, and the server restarts on the same database
      await runManually(request, 'pull-state')
      await runManually(request, 'pull-state')
      await startServerWithSchema(app, { stopPreviousFirst: true })

      // AND: it fails a third time after the restart
      await runManually(request, 'pull-state')

      // THEN: the email for three failures in a row is sent
      const alert = await waitForAlert(mailpit, admin, 'pull-state')
      expect(alert.Text).toMatch(/\b3\b[^\n]*\bin a row\b/i)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-062: `notify.afterConsecutiveFailures` below 1 or not a whole number is refused at boot, naming the option',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a poll whose threshold is written as each value below (`pollWithThreshold`)
      const appWith = pollWithThreshold

      // WHEN / THEN: zero and a fraction are each refused, naming the option
      for (const value of [0, 2.5]) {
        await expect(startServerWithSchema(appWith(value)), String(value)).rejects.toThrow(
          /afterConsecutiveFailures/
        )
      }

      // AND: three boots (positive control: the refusal is about the value)
      await startServerWithSchema(appWith(3))
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-RETRY-PLATFORM-FAILURE-NOTIFICATIONS-REGRESSION: user can complete full failure notification workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mailpit,
      mockServer,
      signUp,
    }) => {
      // GIVEN: Server with a failing automation and retry config
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'failure-notify-test',
            trigger: { type: 'manual' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'will_fail',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiStatusUrl(500, 'fail'),
                  method: 'GET',
                },
              },
            ],
          },
        ],
      })
      const { user: adminUser } = await createAuthenticatedAdmin({
        email: 'admin@example.com',
        name: 'Admin User',
      })

      await test.step('APP-AUTOMATION-RETRY-003: sends email to admin on failure', async () => {
        await request.post('/api/automations/failure-notify-test/trigger')
        const msgs = await mailpit.searchMessages(
          `to:${adminUser.email} subject:failure-notify-test`
        )
        expect(msgs.length).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-RETRY-004: notification names the automation and the error', async () => {
        const msgs = await mailpit.searchMessages(
          `to:${adminUser.email} subject:failure-notify-test`
        )
        if (msgs.length > 0) {
          // Mailpit search returns summaries; pull the full body via the ID.
          const full = await mailpit.getEmailById(msgs[0]!.ID)
          expect(full.Text).toContain('failure-notify-test')
        }
      })

      await test.step('APP-AUTOMATION-RETRY-005: notification only after all retries exhausted', async () => {
        // With maxAttempts: 1, notification should come after the single retry
        // Verify the notification email was sent (same email as step 003)
        const msgs = await mailpit.searchMessages(
          `to:${adminUser.email} subject:failure-notify-test`
        )
        expect(msgs.length).toBeGreaterThan(0)
      })

      // ── Story 2: APP-AUTOMATION-RETRY-PLATFORM-FAILURE-NOTIFICATIONS-REGRESSION-2
      {
        const { ops, addresses } =
          await test.step('APP-AUTOMATION-RETRY-PLATFORM-FAILURE-NOTIFICATIONS-REGRESSION-2: an operator is told about a failure in a mail they can act on, and only the people who should be are told', async () => {
            const ops = mailpit.email('ops')
            const addresses = {
              admin: mailpit.email('admin'),
              quiet: mailpit.email('quiet-admin'),
              operator: mailpit.email('operator'),
              member: mailpit.email('member'),
            }
            return { ops, addresses }
          })

        await test.step('Setup: a versioned auth app behind a public BASE_URL, with SOVRIUM_NOTIFY_TO', async () => {
          await mockServer.seedResponse('subscribers', UPSTREAM_CONSTRAINT_ERROR, 500)
          await startServerWithSchema(
            {
              name: 'acme-ops',
              version: '2.3.1',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                failingWebhookAutomation('nightly-sync', mockServer),
                webhookCalling('subscriber-sync', mockServer.getApiUrl('subscribers')),
                {
                  name: 'html-error',
                  trigger: { type: 'webhook', method: 'POST' },
                  retry: { maxAttempts: 1 },
                  actions: [
                    {
                      name: 'throw_markup',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: 'async function execute() { throw new Error("<script>alert(1)</script>") }',
                      },
                    },
                  ],
                },
                {
                  name: 'quote-export',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'push_quote',
                      type: 'http',
                      operator: 'request',
                      props: {
                        url: mockServer.getApiStatusUrl(500, 'quote-export'),
                        method: 'GET',
                      },
                    },
                  ],
                },
                {
                  name: 'invoice-export',
                  trigger: { type: 'webhook', method: 'POST' },
                  retry: { maxAttempts: 2 },
                  actions: [
                    {
                      name: 'push_invoice',
                      type: 'http',
                      operator: 'request',
                      props: {
                        url: mockServer.getApiStatusUrl(500, 'invoice-export'),
                        method: 'GET',
                      },
                    },
                  ],
                },
                {
                  name: 'slow-export',
                  trigger: { type: 'webhook', method: 'POST' },
                  timeout: 1000,
                  actions: [
                    {
                      name: 'wait_upstream',
                      type: 'delay',
                      operator: 'wait',
                      props: { duration: '3s' },
                    },
                  ],
                },
              ],
            },
            {
              freshDatabase: true,
              env: {
                BASE_URL: 'https://ops.example.test',
                SOVRIUM_ALLOW_INSECURE: '1',
                SOVRIUM_NOTIFY_TO: ops,
              },
            }
          )
          const operator = await signUp({
            email: addresses.operator,
            password: PASSWORD,
            name: 'Olga Operator',
          })
          const member = await signUp({
            email: addresses.member,
            password: PASSWORD,
            name: 'Max Member',
          })
          await createAuthenticatedAdmin({
            email: addresses.quiet,
            password: PASSWORD,
            name: 'Quiet Admin',
          })
          await request.post('/api/auth/update-user', { data: { notifyAutomationAlerts: false } })
          await createAuthenticatedAdmin({
            email: addresses.admin,
            password: PASSWORD,
            name: 'Ada Admin',
          })
          await request.post('/api/auth/admin/set-role', {
            data: { userId: operator.user.id, role: 'operator' },
          })
          await request.post('/api/auth/admin/set-role', {
            data: { userId: member.user.id, role: 'member' },
          })
          await request.post('/api/automations/nightly-sync/webhook', { data: {} })
        })

        await test.step('APP-AUTOMATION-RETRY-021: the subject names the app; versions in the footer', async () => {
          const email = await waitForAlert(mailpit, addresses.admin, 'nightly-sync')
          expect(email.Subject).toMatch(/^\[acme-ops\] Automation failed: nightly-sync$/)
          expect(email.Text).toMatch(/acme-ops v2\.3\.1 \(Sovrium v\d+\.\d+\.\d+[^)]*\)/)
        })

        await test.step('APP-AUTOMATION-RETRY-004: the link is absolute, built from BASE_URL', async () => {
          const email = await waitForAlert(mailpit, addresses.admin, 'nightly-sync')
          expect(email.Text).toContain('https://ops.example.test/_admin/runs')
        })

        await test.step('APP-AUTOMATION-RETRY-023: an operator is told, a member is not', async () => {
          await waitForAlert(mailpit, addresses.operator, 'nightly-sync')
          expect(await alertCount(mailpit, addresses.member, 'nightly-sync')).toBe(0)
        })

        await test.step('APP-AUTOMATION-RETRY-024: the admin who switched alerts off is not told', async () => {
          expect(await alertCount(mailpit, addresses.quiet, 'nightly-sync')).toBe(0)
        })

        await test.step('APP-AUTOMATION-RETRY-025: the SOVRIUM_NOTIFY_TO address is told', async () => {
          await waitForAlert(mailpit, ops, 'nightly-sync')
        })

        await test.step('APP-AUTOMATION-RETRY-027: error markup arrives escaped', async () => {
          await request.post('/api/automations/html-error/webhook', { data: {} })
          const email = await waitForAlert(mailpit, addresses.admin, 'html-error')
          expect(email.HTML).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
          expect(email.HTML).not.toContain('<script>alert(1)')
        })

        await test.step('APP-AUTOMATION-RETRY-022: a timed-out run is reported as timed out', async () => {
          await request.post('/api/automations/slow-export/webhook', { data: {} })
          const email = await waitForAlert(mailpit, addresses.admin, 'slow-export')
          expect(email.Text).toMatch(/timed out/i)
        })

        await test.step('APP-AUTOMATION-RETRY-039: a constraint payload arrives as `Key (email)=(…)`', async () => {
          await request.post('/api/automations/subscriber-sync/webhook', { data: {} })
          const email = await waitForAlert(mailpit, addresses.admin, 'subscriber-sync')
          expect(email.Text).toContain('unique constraint')
          for (const body of [email.Text, email.HTML]) expect(body).not.toContain(COLLIDING_EMAIL)
          expect(email.Text).toContain('Key (email)=(…)')
        })

        await test.step('APP-AUTOMATION-RETRY-045: the alert mentions used-up retries only for a run that had retries', async () => {
          await request.post('/api/automations/quote-export/webhook', { data: {} })
          await request.post('/api/automations/invoice-export/webhook', { data: {} })
          const noRetry = await waitForAlert(mailpit, addresses.admin, 'quote-export')
          expect(noRetry.Text).toContain('The automation "quote-export" failed')
          expect(noRetry.Text).not.toContain('after using all of its retries')
          const retried = await waitForAlert(mailpit, addresses.admin, 'invoice-export')
          expect(retried.Text).toContain(
            'The automation "invoice-export" failed after using all of its retries'
          )
        })

        // A poll allowed three failures in a row before it alerts, and a control
        // automation with no threshold; both call an upstream answering 502. One
        // boot, restarted once on the same database, serves the three steps below.
        const streakApp = {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          automations: [
            {
              ...pollingAutomation('pull-state', mockServer.getApiUrl('pull-state-regression')),
              notify: { afterConsecutiveFailures: 3 },
            },
            failingWebhookAutomation('control-sync', mockServer),
          ],
        }
        const streakAdmin = mailpit.email('streak-admin')

        await test.step('APP-AUTOMATION-RETRY-059: below the failure-email threshold, and after a completed run, nothing is emailed or held back', async () => {
          await mockServer.seedResponse('pull-state-regression', { error: 'bad gateway' }, 502)
          await startServerWithSchema(streakApp)
          await createAuthenticatedAdmin({
            email: streakAdmin,
            password: PASSWORD,
            name: 'Admin User',
          })
          await runManually(request, 'pull-state')
          await runManually(request, 'pull-state')
          await mockServer.seedResponse('pull-state-regression', { state: 'ok' }, 200)
          await runManually(request, 'pull-state')
          await mockServer.seedResponse('pull-state-regression', { error: 'bad gateway' }, 502)
          await runManually(request, 'pull-state')
          await runManually(request, 'pull-state')
          await request.post('/api/automations/control-sync/webhook', { data: {} })
          await waitForAlert(mailpit, streakAdmin, 'control-sync')
          expect(await alertCount(mailpit, streakAdmin, 'pull-state')).toBe(0)
          const rollup = await request.post('/api/internal/notifications/automation-rollup', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          expect(rollup.status()).toBe(200)
          const { automations } = (await rollup.json()) as {
            readonly automations: ReadonlyArray<{ readonly name: string }>
          }
          expect(automations.map((entry) => entry.name)).not.toContain('pull-state')
        })

        await test.step('APP-AUTOMATION-RETRY-061: the count of failures in a row survives a restart', async () => {
          // Two failures in a row so far; the server restarts on the same database
          await startServerWithSchema(streakApp, { stopPreviousFirst: true })
          await runManually(request, 'pull-state')
          const alert = await waitForAlert(mailpit, streakAdmin, 'pull-state')
          expect(alert.Text).toMatch(/\b3\b[^\n]*\bin a row\b/i)
        })

        await test.step('APP-AUTOMATION-RETRY-060: the third failure in a row is emailed once with the last error, and a fourth is held back', async () => {
          const alert = await waitForAlert(mailpit, streakAdmin, 'pull-state')
          expect(alert.Text).toContain('502')
          await runManually(request, 'pull-state')
          await new Promise((resolve) => setTimeout(resolve, 3000))
          expect(await alertCount(mailpit, streakAdmin, 'pull-state')).toBe(1)
        })

        await test.step('APP-AUTOMATION-RETRY-026: SOVRIUM_NOTIFY_AUTOMATIONS=off silences the instance', async () => {
          await startServerWithSchema(
            { name: 'test-app', automations: [failingWebhookAutomation('stock-sync', mockServer)] },
            { env: { SOVRIUM_NOTIFY_AUTOMATIONS: 'off', SOVRIUM_NOTIFY_TO: ops } }
          )
          await request.post('/api/automations/stock-sync/webhook', { data: {} })
          await new Promise((resolve) => setTimeout(resolve, 3000))
          expect(await alertCount(mailpit, ops, 'stock-sync')).toBe(0)
        })

        await test.step('APP-AUTOMATION-RETRY-062: a failure-email threshold of 0 or 2.5 is refused at boot, naming the option', async () => {
          for (const afterConsecutiveFailures of [0, 2.5]) {
            await expect(
              startServerWithSchema({
                name: 'test-app',
                automations: [
                  {
                    ...pollingAutomation('pull-state', 'https://example.org/state'),
                    notify: { afterConsecutiveFailures },
                  },
                ],
              })
            ).rejects.toThrow(/afterConsecutiveFailures/)
          }
        })
      }
    }
  )
})
