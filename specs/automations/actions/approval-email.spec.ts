/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for approving from the approval email
 *
 * Source: src/domain/models/app/automations/actions/approval/request.ts
 * User Story: US-AUTOMATIONS-ACTIONS-APPROVAL-EMAIL
 *
 * A refund desk asks the order's manager, or every admin, to approve a refund.
 * Each test reads the approval email from Mailpit (a test-scoped address per
 * account), takes its Approve and Reject links, and answers them signed out:
 * the link is the approver's only proof. Every refusal is checked against the
 * request row and the refunds table, which say whether anything was decided.
 */

test.use({ serverMode: 'inprocess' })

const REFUND_MESSAGE = 'Refund {{trigger.data.body.amount}} EUR on {{trigger.data.body.order}}?'

/** A refund automation whose approval takes `props`, then records the decision. */
const refundAutomation = (name: string, props: Record<string, unknown>) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'askManager',
      type: 'approval' as const,
      operator: 'request' as const,
      props: { message: REFUND_MESSAGE, ...props },
    },
    {
      name: 'recordDecision',
      type: 'record' as const,
      operator: 'create' as const,
      props: {
        table: 'refunds',
        data: {
          order_ref: '{{trigger.data.body.order}}',
          decision: '{{askManager.result.decision}}',
        },
      },
    },
  ],
})

const NAMED_MANAGER = { approvers: ['{{trigger.data.body.manager}}'] }

const refundDeskApp = {
  name: 'refund-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'refunds',
      fields: [
        { id: 1, name: 'order_ref', type: 'single-line-text' as const },
        { id: 2, name: 'decision', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    refundAutomation('approve-refund', {
      ...NAMED_MANAGER,
      decideByEmail: true,
      onReject: 'continue',
    }),
    refundAutomation('approve-refund-plain', NAMED_MANAGER),
    refundAutomation('approve-large', {
      approvers: 'all-admins',
      decideByEmail: true,
      onReject: 'continue',
    }),
    refundAutomation('approve-refund-timed', {
      ...NAMED_MANAGER,
      decideByEmail: true,
      timeout: '48h',
      onTimeout: 'reject',
      onReject: 'continue',
    }),
    // Names the order's manager first, then every admin by role (-009)
    refundAutomation('approve-escalated', {
      approvers: ['{{trigger.data.body.manager}}', 'admin'],
      onReject: 'continue',
    }),
  ],
}

/** The refund desk with its approval notifying by `notifyVia`, links on (-007). */
const refundDeskNotifyingBy = (notifyVia: 'email' | 'webhook') => ({
  ...refundDeskApp,
  automations: [
    refundAutomation('approve-refund', { ...NAMED_MANAGER, decideByEmail: true, notifyVia }),
  ],
})

/**
 * Open 52 admin accounts a minute apart, then a manager, a member whose account
 * is the newest of all (-009). Their ids run the other way, so an order by id
 * would pick the newest admins. Answers the admins oldest first, and the manager.
 */
async function openEscalationAccounts(
  executeQuery: ExecuteQueryFn,
  emailOf: (name: string) => string
): Promise<{ readonly admins: readonly string[]; readonly manager: string }> {
  const admins = Array.from({ length: 52 }, (_, i) =>
    emailOf(`escalation-admin-${String(i + 1).padStart(2, '0')}`)
  )
  const manager = emailOf('escalation-manager')
  const accounts = [
    ...admins.map((email, i) => ({ email, name: `Admin ${i + 1}`, role: 'admin', minute: i })),
    { email: manager, name: 'Maya Laurent', role: 'member', minute: 600 },
  ]
  for (const [i, account] of accounts.entries()) {
    await executeQuery(
      `INSERT INTO auth.user (id, name, email, role, created_at, updated_at)
       VALUES ($1, $2, $3, $4, TIMESTAMP '2026-01-05 08:00:00' + make_interval(mins => $5::int), now())`,
      [
        `escalation-account-${String(accounts.length - i).padStart(2, '0')}`,
        account.name,
        account.email,
        account.role,
        account.minute,
      ]
    )
  }
  return { admins, manager }
}

/** -009: the listed manager and the 49 oldest admins are emailed; the three newest are not. */
async function expectFirstFiftyEmailed(
  mailpit: {
    waitForEmail: (
      predicate: (message: { To: ReadonlyArray<{ Address: string }> }) => boolean
    ) => Promise<unknown>
    searchMessages: (query: string) => Promise<readonly unknown[]>
  },
  accounts: { readonly admins: readonly string[]; readonly manager: string }
): Promise<void> {
  for (const address of [accounts.manager, ...accounts.admins.slice(0, 49)]) {
    await mailpit.waitForEmail((message) => message.To[0]?.Address === address)
  }
  for (const address of accounts.admins.slice(49)) {
    expect(await mailpit.searchMessages(`to:${address}`), address).toEqual([])
  }
}

/**
 * The refund desk under the account rules an operator turns on later (-010,
 * -011): an escalated refund names the order's manager and every admin, both with decision links,
 * and the enrolment page compulsory two-factor needs. `access` is merged into `auth`; omitted,
 * the desk has no such rule.
 */
const refundDeskUnderRules = (access: Record<string, unknown> = {}) => ({
  ...refundDeskApp,
  auth: { ...refundDeskApp.auth, ...access },
  automations: [
    refundAutomation('approve-escalated-by-email', {
      approvers: ['{{trigger.data.body.manager}}', 'admin'],
      decideByEmail: true,
      onReject: 'continue',
    }),
  ],
  pages: [
    {
      name: 'security',
      path: '/security',
      meta: { lang: 'en-GB', title: 'Security', description: 'Turn on two-step verification' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Security' }],
    },
  ],
})

/** Compulsory two-factor for members, the order's manager among them (-010). */
const MEMBERS_MUST_ENROL = {
  twoFactor: { issuer: 'Refund Desk', required: { enrolPage: '/security', roles: ['member'] } },
}

/**
 * Members may use the app only from the office network, which the test is
 * outside (it connects from loopback); admins from loopback (-011).
 */
const MEMBERS_FROM_THE_OFFICE = {
  networkAccess: [
    { roles: ['member'], allow: ['203.0.113.0/24'] },
    { roles: ['admin'], allow: ['127.0.0.0/8', '::1'] },
  ],
}

/** The session cookie a request context holds, as a `cookie` header value. */
async function sessionCookieOf(request: APIRequestContext): Promise<string> {
  const { cookies } = await request.storageState()
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')
}

/**
 * Open an Approve link and confirm it from a browser holding `cookie` (or none),
 * on a cookie-less context so only that header speaks: the page's status, then
 * the confirmation's.
 */
async function answerLinkFrom(
  request: APIRequestContext,
  link: string,
  cookie: string | undefined
): Promise<readonly [number, number]> {
  const origin = new URL((await request.get('/api/health')).url()).origin
  const browser = await playwrightRequest.newContext({ baseURL: origin })
  try {
    const headers: Record<string, string> = cookie === undefined ? {} : { cookie }
    const url = new URL(link)
    const opened = await browser.get(url.pathname + url.search, { headers })
    const confirmed = await browser.post('/api/automations/approvals/email', {
      form: { token: tokenOf(link) },
      headers,
    })
    return [opened.status(), confirmed.status()]
  } finally {
    await browser.dispose()
  }
}

/**
 * Open the manager's and an admin's accounts, file an escalated refund naming
 * the manager, and read each one's Approve link (-010, -011). Answers both
 * links, each account's session cookie, the admin's id and the pending request.
 * `prefix` names the two accounts apart from any the same test opened before.
 */
async function escalateRefund(
  fixtures: {
    request: APIRequestContext
    executeQuery: ExecuteQueryFn
    createAuthenticatedMember: (data?: { email?: string; name?: string }) => Promise<unknown>
    createAuthenticatedAdmin: (data?: {
      email?: string
      name?: string
    }) => Promise<{ user: { id: string } }>
    mailpit: {
      email: (name: string) => string
      waitForEmail: (
        predicate: (message: { To: ReadonlyArray<{ Address: string }> }) => boolean
      ) => Promise<{ HTML: string }>
    }
  },
  order: string,
  prefix = ''
) {
  const { request, executeQuery, mailpit } = fixtures
  const manager = mailpit.email(`${prefix}manager`)
  const ines = mailpit.email(`${prefix}ines`)
  await fixtures.createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
  const managerCookie = await sessionCookieOf(request)
  const { user: inesUser } = await fixtures.createAuthenticatedAdmin({
    email: ines,
    name: 'Ines Moreau',
  })
  const inesCookie = await sessionCookieOf(request)
  const pending = await fileRefund({ request, executeQuery }, 'approve-escalated-by-email', {
    manager,
    amount: 640,
    order,
  })
  const linkTo = async (address: string) =>
    decisionLinks(
      (await mailpit.waitForEmail((message) => message.To[0]?.Address === address)).HTML
    ).approve!
  return {
    managerLink: await linkTo(manager),
    inesLink: await linkTo(ines),
    managerCookie,
    inesCookie,
    inesId: inesUser.id,
    pending,
  }
}

/**
 * Enrol an authenticator from the session `cookie` names, the way the
 * enrolment page does: turn two-step on with the password, then confirm the
 * first code (-012). Named `expect*`: it asserts both answers.
 */
async function expectEnrolledFrom(
  request: APIRequestContext,
  cookie: string,
  password: string
): Promise<void> {
  const origin = new URL((await request.get('/api/health')).url()).origin
  const browser = await playwrightRequest.newContext({ baseURL: origin })
  try {
    const enabled = await browser.post('/api/auth/two-factor/enable', {
      data: { password },
      headers: { cookie },
    })
    expect(enabled.status()).toBe(200)
    const secret = ((await enabled.json()).totpURI as string).match(/secret=([A-Z2-7]+)/)?.[1]
    expect(secret).toBeDefined()
    const confirmed = await browser.post('/api/auth/two-factor/verify-totp', {
      data: { code: generateSync({ secret: secret! }) },
      headers: { cookie },
    })
    expect(confirmed.status()).toBe(200)
  } finally {
    await browser.dispose()
  }
}

/** The id of the account holding `email`. */
async function accountIdOf(executeQuery: ExecuteQueryFn, email: string): Promise<string> {
  const result = await executeQuery(`SELECT id FROM auth.user WHERE email = $1`, [email])
  return (result.rows[0] as { id: string }).id
}

/** A host that lets one automation send three approval emails an hour (-008). */
const THREE_EMAILS_AN_HOUR = { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '3' }

/** Validate a JSON config; answers the exit code and everything printed. */
async function validateConfig(config: unknown) {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, out: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** The Approve and Reject links of an approval email, by their label. */
function decisionLinks(html: string): { readonly approve?: string; readonly reject?: string } {
  const links: Record<string, string> = {}
  for (const match of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>\s*(Approve|Reject)\s*<\/a>/g)) {
    links[match[2]!.toLowerCase()] = match[1]!.replaceAll('&amp;', '&')
  }
  return links
}

/** The token a link carries. */
const tokenOf = (link: string): string => new URL(link).searchParams.get('token') ?? ''

/** Confirm a link the way its page's button does: a form POST of its token, signed out. */
const confirm = (request: APIRequestContext, token: string) =>
  request.post('/api/automations/approvals/email', { form: { token } })

/** File a refund on a webhook; answer its pending request row. */
async function fileRefund(
  { request, executeQuery }: { request: APIRequestContext; executeQuery: ExecuteQueryFn },
  automation: string,
  body: Record<string, unknown>
) {
  await request.post(`/api/automations/${automation}/webhook`, { data: body })
  let row: { id: string; runId: string } | undefined
  await expect
    .poll(async () => {
      const result = await executeQuery(
        `SELECT a.id, a.run_id AS "runId" FROM system.automation_approval_requests a
           JOIN system.automation_runs r ON r.id = a.run_id
           JOIN system.automation_definitions d ON d.id = r.automation_id
          WHERE d.name = $1 AND a.status = 'pending'
          ORDER BY a.created_at DESC`,
        [automation]
      )
      row = result.rows[0] as typeof row
      return row !== undefined
    })
    .toBe(true)
  return row!
}

/** The stored status of a request, and who approved it. */
async function requestRow(executeQuery: ExecuteQueryFn, id: string) {
  const result = await executeQuery(
    `SELECT status, approved_by_id AS "approvedById" FROM system.automation_approval_requests WHERE id = $1`,
    [id]
  )
  return result.rows[0] as { readonly status: string; readonly approvedById: string | null }
}

/** The decisions recorded for an order. */
async function decisionsFor(executeQuery: ExecuteQueryFn, order: string) {
  const result = await executeQuery(
    `SELECT decision FROM refunds WHERE order_ref = $1 ORDER BY id`,
    [order]
  )
  return result.rows.map((row: { decision: string }) => row.decision)
}

/** The refund desk with reminders (-013 … -018): plain, timed, and escalated to every admin. */
const remindingDeskApp = {
  ...refundDeskApp,
  automations: [
    refundAutomation('approve-refund-reminded', {
      ...NAMED_MANAGER,
      decideByEmail: true,
      onReject: 'continue',
      reminders: { every: '24h', max: 2 },
    }),
    refundAutomation('approve-refund-reminded-timed', {
      ...NAMED_MANAGER,
      timeout: '48h',
      onTimeout: 'reject',
      onReject: 'continue',
      reminders: { every: '24h' },
    }),
    refundAutomation('approve-escalated-reminded', {
      approvers: ['{{trigger.data.body.manager}}', 'admin'],
      onReject: 'continue',
      reminders: { every: '24h' },
    }),
  ],
}

/**
 * A refund desk of its own for the ceiling specs (-017, -019, -020): the hourly
 * count is keyed by automation, so these automations are emailed by no other spec.
 */
const heldBackDeskApp = {
  ...refundDeskApp,
  automations: [
    refundAutomation('approve-refund-held-back', {
      ...NAMED_MANAGER,
      onReject: 'continue',
      reminders: { every: '24h' },
    }),
    refundAutomation('approve-refund-counted-per-boot', {
      ...NAMED_MANAGER,
      onReject: 'continue',
    }),
  ],
}

/** The reminding desk beside an approval that never reminds, for a backlog of its requests (-021). */
const backlogDeskApp = {
  ...remindingDeskApp,
  automations: [
    ...remindingDeskApp.automations,
    refundAutomation('approve-refund-unreminded', { ...NAMED_MANAGER, onReject: 'continue' }),
  ],
}

/** The refund desk whose one approval takes `props` beside the named manager (-016). */
const reminderDesk = (props: Record<string, unknown>) => ({
  ...refundDeskApp,
  automations: [refundAutomation('approve-refund', { ...NAMED_MANAGER, ...props })],
})

/** A reminder, by its subject. */
const isReminder = (message: { readonly Subject: string }): boolean =>
  message.Subject.startsWith('Reminder:')

/**
 * Move a request back in time by `interval`: when it was raised, and when it
 * was last reminded, so the next reminder is due.
 */
async function ageRequest(executeQuery: ExecuteQueryFn, id: string, interval: string) {
  // Time passing moves every instant the request records, its next reminder's included.
  await executeQuery(
    `UPDATE system.automation_approval_requests
        SET created_at = created_at - $2::interval,
            last_reminded_at = last_reminded_at - $2::interval,
            next_reminder_at = next_reminder_at - $2::interval
      WHERE id = $1`,
    [id, interval]
  )
}

/** Run the reminder sweep the scheduler runs every minute. */
async function sweepReminders(request: APIRequestContext) {
  const swept = await request.post('/api/internal/automations/remind-approvals', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(swept.status(), await swept.text()).toBe(200)
}

/** How many reminders reached `address`, about `order` when given. */
async function remindersTo(
  mailpit: {
    searchMessages: (query: string) => Promise<readonly { ID: string; Subject: string }[]>
    getEmailById: (id: string) => Promise<{ HTML: string }>
  },
  address: string,
  order?: string
): Promise<number> {
  // A search answers summaries without their body: read each reminder whole to find its order.
  const reminders = (await mailpit.searchMessages(`to:${address}`)).filter(isReminder)
  if (order === undefined) return reminders.length
  const bodies = await Promise.all(reminders.map((m) => mailpit.getEmailById(m.ID)))
  return bodies.filter((message) => message.HTML.includes(order)).length
}

/** The orders the approval emails `address` received name, first emails only (-019). */
async function emailedOrders(
  mailpit: {
    searchMessages: (query: string) => Promise<readonly { ID: string; Subject: string }[]>
    getEmailById: (id: string) => Promise<{ HTML: string }>
  },
  address: string,
  orders: readonly string[]
): Promise<readonly string[]> {
  const firsts = (await mailpit.searchMessages(`to:${address}`)).filter((m) => !isReminder(m))
  const bodies = await Promise.all(firsts.map((m) => mailpit.getEmailById(m.ID)))
  return orders.filter((order) => bodies.some((message) => message.HTML.includes(order)))
}

/** The reminder count and last reminder a request row records (-020). */
async function reminderState(executeQuery: ExecuteQueryFn, id: string) {
  const result = await executeQuery(
    `SELECT reminders_sent AS "sent", last_reminded_at IS NOT NULL AS "stamped"
       FROM system.automation_approval_requests WHERE id = $1`,
    [id]
  )
  return result.rows[0] as { readonly sent: number; readonly stamped: boolean }
}

/** Run the reminder sweep and answer the ids it reports as reminded. */
async function sweptIds(request: APIRequestContext): Promise<readonly string[]> {
  const swept = await request.post('/api/internal/automations/remind-approvals', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(swept.status(), await swept.text()).toBe(200)
  return ((await swept.json()) as { reminded: readonly string[] }).reminded
}

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL-EMAIL: Approvers Decide From the Email', () => {
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-001: creating a request emails each account it names its message, escaped as text, and nobody else; without decideByEmail the email carries no decision link',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a manager and a colleague who are members, and two admins
      await startServerWithSchema(refundDeskApp)
      const manager = mailpit.email('manager')
      const colleague = mailpit.email('colleague')
      const ines = mailpit.email('ines')
      const bruno = mailpit.email('bruno')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      await createAuthenticatedMember({ email: colleague, name: 'Chloe Bernard' })
      await createAuthenticatedAdmin({ email: bruno, name: 'Bruno Petit' })
      await createAuthenticatedAdmin({ email: ines, name: 'Ines Moreau' })

      // WHEN: a refund names the manager, its order reference holding markup
      // typed by the customer, on an approval without decision links
      await fileRefund({ request, executeQuery }, 'approve-refund-plain', {
        manager,
        amount: 250,
        order: '<a href="https://evil.example/pay">ORD-4401</a>',
      })

      // THEN: the manager receives the request, its message escaped as text,
      // and the email carries no link that decides
      const email = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === manager
      )
      expect(email.HTML).toContain('Refund 250 EUR on')
      expect(email.HTML).toContain('&lt;a href=')
      expect(email.HTML).not.toContain('href="https://evil.example/pay"')
      expect(email.HTML).not.toContain('/api/automations/approvals/email')

      // AND: nobody else was emailed for it
      for (const other of [colleague, ines, bruno]) {
        expect(await mailpit.searchMessages(`to:${other}`), other).toEqual([])
      }

      // WHEN: a large refund asks every admin
      await fileRefund({ request, executeQuery }, 'approve-large', {
        amount: 4800,
        order: 'ORD-4402',
      })

      // THEN: both admins receive it, and the members do not
      for (const admin of [ines, bruno]) {
        await mailpit.waitForEmail(
          (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === admin
        )
      }
      expect(await mailpit.searchMessages(`to:${colleague}`)).toEqual([])
      expect(await mailpit.searchMessages(`to:${manager}`)).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-002: with decideByEmail, opening the Approve link decides nothing, and confirming it approves the request without a session: the run resumes and records the recipient as the resolver',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      signOut,
      mailpit,
    }) => {
      // GIVEN: a refund waiting on the manager, whose email carries the two links
      await startServerWithSchema(refundDeskApp)
      const manager = mailpit.email('manager')
      const { user } = await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund', {
        manager,
        amount: 250,
        order: 'ORD-4401',
      })
      const email = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === manager
      )
      const links = decisionLinks(email.HTML)
      expect(links.approve, email.HTML).toBeDefined()
      expect(links.reject, email.HTML).toBeDefined()
      await signOut()

      // WHEN: the Approve link is opened, as a mail scanner or the manager would
      const page = await request.get(
        new URL(links.approve!).pathname + new URL(links.approve!).search
      )

      // THEN: it shows the request with a button, and nothing is decided yet
      expect(page.status()).toBe(200)
      expect(await page.text()).toContain('Refund 250 EUR on ORD-4401?')
      expect((await requestRow(executeQuery, pending.id)).status).toBe('pending')
      expect(await decisionsFor(executeQuery, 'ORD-4401')).toEqual([])

      // WHEN: the manager confirms, signed out
      const confirmed = await confirm(request, tokenOf(links.approve!))

      // THEN: the request is approved by her account and the run resumed to record it
      expect(confirmed.status()).toBe(200)
      expect(await requestRow(executeQuery, pending.id)).toEqual({
        status: 'approved',
        approvedById: user.id,
      })
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4401')).toEqual(['approved'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-003: the Reject link rejects the request, and a link whose token was altered is answered 404 while the request stays pending',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      signOut,
      mailpit,
    }) => {
      // GIVEN: a refund waiting on the manager, with its two links
      await startServerWithSchema(refundDeskApp)
      const manager = mailpit.email('manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund', {
        manager,
        amount: 90,
        order: 'ORD-4403',
      })
      const email = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === manager
      )
      const links = decisionLinks(email.HTML)
      await signOut()

      // WHEN: someone confirms a link whose token was altered (its last
      // character changed, or its first half taken from the Approve link), or
      // a string that was never a token
      const token = tokenOf(links.reject!)
      const altered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`
      const approveToken = tokenOf(links.approve!)
      const half = Math.floor(token.length / 2)
      const spliced = `${approveToken.slice(0, half)}${token.slice(half)}`
      for (const forged of [altered, spliced, 'not-a-token']) {
        const answer = await confirm(request, forged)

        // THEN: each is answered as a request that does not exist, and nothing is decided
        expect(answer.status(), forged).toBe(404)
      }
      expect((await requestRow(executeQuery, pending.id)).status).toBe('pending')

      // WHEN: the manager confirms the genuine Reject link
      const rejected = await confirm(request, token)

      // THEN: the request is rejected and the run recorded the rejection
      expect(rejected.status()).toBe(200)
      expect((await requestRow(executeQuery, pending.id)).status).toBe('rejected')
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4403')).toEqual(['rejected'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-004: once a request is decided, the same link again, the other link, and an answer in the app are each answered 409 with its status, and the run resumed once',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      signOut,
      mailpit,
    }) => {
      // GIVEN: a refund the manager approved from the email
      await startServerWithSchema(refundDeskApp)
      const manager = mailpit.email('manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund', {
        manager,
        amount: 250,
        order: 'ORD-4404',
      })
      const email = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === manager
      )
      const links = decisionLinks(email.HTML)
      await signOut()
      expect((await confirm(request, tokenOf(links.approve!))).status()).toBe(200)
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4404')).toEqual(['approved'])

      // WHEN: the same link is confirmed again, as a forwarded email would be,
      // and the Reject link after it
      for (const link of [links.approve!, links.reject!]) {
        const again = await confirm(request, tokenOf(link))

        // THEN: each is answered 409 with the status the request has
        expect(again.status(), link).toBe(409)
        expect(await again.text(), link).toContain('approved')
      }

      // AND: an admin answering in the app is refused the same way
      await createAuthenticatedAdmin({ email: mailpit.email('ines') })
      const inApp = await request.post(
        `/api/automations/runs/${pending.runId}/approvals/${pending.id}/reject`
      )
      expect(inApp.status()).toBe(409)

      // AND: the run resumed once: one decision recorded, the approval
      expect(await decisionsFor(executeQuery, 'ORD-4404')).toEqual(['approved'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-005: a link confirmed after the request deadline is answered 409 with the status the deadline decided, and decides nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      signOut,
      mailpit,
    }) => {
      // GIVEN: a refund the manager must answer within 48 hours, rejected if not
      await startServerWithSchema(refundDeskApp)
      const manager = mailpit.email('manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund-timed', {
        manager,
        amount: 250,
        order: 'ORD-4405',
      })
      const email = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === manager
      )
      const links = decisionLinks(email.HTML)
      await signOut()

      // AND: its deadline has passed
      await executeQuery(
        `UPDATE system.automation_approval_requests
            SET expires_at = now() - interval '1 minute' WHERE id = $1`,
        [pending.id]
      )

      // WHEN: the manager confirms the Approve link late
      const late = await confirm(request, tokenOf(links.approve!))

      // THEN: it is refused with the status the deadline decided
      expect(late.status()).toBe(409)
      expect(await late.text()).toContain('rejected')

      // AND: the deadline's outcome stands once the engine applies it: rejected, never approved
      const swept = await request.post('/api/internal/automations/expire-approvals', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(swept.status()).toBe(200)
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4405')).toEqual(['rejected'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-006: a recipient who is no longer an approver when confirming, an admin demoted since the email, is answered 404 and the request stays pending, while another approver link still decides it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      signOut,
      mailpit,
    }) => {
      // GIVEN: a large refund every admin was asked to approve, Bruno and Ines
      await startServerWithSchema(refundDeskApp)
      const bruno = mailpit.email('bruno')
      const ines = mailpit.email('ines')
      const { user: brunoUser } = await createAuthenticatedAdmin({
        email: bruno,
        name: 'Bruno Petit',
      })
      await createAuthenticatedAdmin({ email: ines, name: 'Ines Moreau' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-large', {
        amount: 4800,
        order: 'ORD-4406',
      })
      const toBruno = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === bruno
      )
      const toInes = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === ines
      )
      await signOut()

      // AND: Bruno is no longer an admin
      await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [brunoUser.id])

      // WHEN: Bruno confirms his Approve link
      const demoted = await confirm(request, tokenOf(decisionLinks(toBruno.HTML).approve!))

      // THEN: he is answered as if the request did not exist, and it stays pending
      expect(demoted.status()).toBe(404)
      expect((await requestRow(executeQuery, pending.id)).status).toBe('pending')
      expect(await decisionsFor(executeQuery, 'ORD-4406')).toEqual([])

      // WHEN: Ines, still an admin, confirms her Reject link
      const decided = await confirm(request, tokenOf(decisionLinks(toInes.HTML).reject!))

      // THEN: her answer decides it
      expect(decided.status()).toBe(200)
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4406')).toEqual(['rejected'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-007: an approval declaring decideByEmail with notifyVia webhook is refused when the config is validated, naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the refund desk's approval sending its links by email, and the
      // same approval set to notify by webhook only
      // WHEN: each is validated
      const byEmail = await validateConfig(refundDeskNotifyingBy('email'))
      const byWebhook = await validateConfig(refundDeskNotifyingBy('webhook'))

      // THEN: the email one validates, and the webhook one is refused, naming the step and the key
      expect(byEmail.exitCode, byEmail.out).toBe(0)
      expect(byWebhook.exitCode, byWebhook.out).toBe(1)
      expect(byWebhook.out).toContain("'askManager'")
      expect(byWebhook.out).toContain('decideByEmail')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-008: past SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR emails in an hour, an automation creates its requests unemailed, answerable in the app, and logs a warning naming the automation and the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
      serverOutput,
    }) => {
      // GIVEN: a refund desk on a host that lets one automation send three
      // approval emails an hour, and the manager every refund names
      await startServerWithSchema(refundDeskApp, { mode: 'spawn', env: THREE_EMAILS_AN_HOUR })
      const manager = mailpit.email('manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })

      // WHEN: five refunds arrive for her within the hour
      const requests = []
      for (const order of ['ORD-5001', 'ORD-5002', 'ORD-5003', 'ORD-5004', 'ORD-5005']) {
        requests.push(
          await fileRefund({ request, executeQuery }, 'approve-refund-plain', {
            manager,
            amount: 120,
            order,
          })
        )
      }

      // THEN: the first three were emailed to her, and the last two were not
      await expect.poll(async () => (await mailpit.searchMessages(`to:${manager}`)).length).toBe(3)
      const subjects = JSON.stringify(await mailpit.searchMessages(`to:${manager}`))
      for (const order of ['ORD-5004', 'ORD-5005']) expect(subjects).not.toContain(order)

      // AND: a warning names the automation and the variable that held them back
      await expect
        .poll(() => serverOutput())
        .toContain('SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR')
      expect(serverOutput()).toContain('approve-refund-plain')

      // AND: every request was created and waits: the two unemailed ones are
      // answered in the app as any other
      for (const pending of requests) {
        expect((await requestRow(executeQuery, pending.id)).status).toBe('pending')
      }
      const last = requests.at(-1)!
      const approved = await request.post(
        `/api/automations/runs/${last.runId}/approvals/${last.id}/approve`
      )
      expect(approved.status()).toBe(200)
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-5005')).toEqual(['approved'])

      // AND: no email was sent for them later either
      expect(await mailpit.searchMessages(`to:${manager}`)).toHaveLength(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-009: a request naming more than 50 accounts emails the first 50 in a fixed order: listed addresses as written, then role holders oldest account first',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a desk whose escalated refunds name the order's manager, then every admin
      await startServerWithSchema(refundDeskApp)

      // AND: 52 admins whose accounts were opened a minute apart, then the
      // manager, whose account is the newest of all
      const accounts = await openEscalationAccounts(executeQuery, (name) => mailpit.email(name))

      // WHEN: an escalated refund names her
      await fileRefund({ request, executeQuery }, 'approve-escalated', {
        manager: accounts.manager,
        amount: 9800,
        order: 'ORD-5100',
      })

      // THEN: she is emailed, though her account is the newest, because she is
      // listed; the 49 oldest admins complete the 50, and the three newest
      // admins are not emailed, though they may answer in the app
      await expectFirstFiftyEmailed(mailpit, accounts)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-010: under compulsory two-factor, an approver who must still enrol is answered 404 by the Approve link, opened or confirmed, with her own session or none, and nothing is decided, while an approver outside the requirement decides from the same browser',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: an escalated refund emailed to the order's manager, a member,
      // and to Ines, an admin, each with an Approve link
      await startServerWithSchema(refundDeskUnderRules())
      const refund = await escalateRefund(
        { request, executeQuery, createAuthenticatedMember, createAuthenticatedAdmin, mailpit },
        'ORD-4410'
      )

      // AND: the operator then requires members to enrol in two-step
      // verification, which the manager has not done
      await startServerWithSchema(refundDeskUnderRules(MEMBERS_MUST_ENROL))

      // WHEN: the manager opens and confirms her link from her own signed-in
      // browser, then from a browser holding no session
      const fromHerSession = await answerLinkFrom(request, refund.managerLink, refund.managerCookie)
      const fromNoSession = await answerLinkFrom(request, refund.managerLink, undefined)

      // THEN: both are answered 404, page and confirmation alike: the account
      // she must enrol cannot decide by its mailbox either, and the cookie changes nothing
      expect(fromHerSession).toEqual([404, 404])
      expect(fromNoSession).toEqual([404, 404])

      // AND: the request still waits, and nothing was recorded
      expect((await requestRow(executeQuery, refund.pending.id)).status).toBe('pending')
      expect(await decisionsFor(executeQuery, 'ORD-4410')).toEqual([])

      // WHEN: Ines, whom the requirement does not cover, confirms her link from
      // the manager's browser, which still holds the manager's session
      const inesAnswer = await answerLinkFrom(request, refund.inesLink, refund.managerCookie)

      // THEN: her link decides, as her own: the session beside it is not hers and changes nothing
      expect(inesAnswer).toEqual([200, 200])
      expect(await requestRow(executeQuery, refund.pending.id)).toEqual({
        status: 'approved',
        approvedById: refund.inesId,
      })
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4410')).toEqual(['approved'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-011: under network rules, an approver whose role may not use the app from the request address is answered 404 by the Approve link, opened or confirmed, with her own session or none, and nothing is decided, while an approver whose rules allow the address decides',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: an escalated refund emailed to the order's manager, a member,
      // and to Ines, an admin, each with an Approve link
      await startServerWithSchema(refundDeskUnderRules())
      const refund = await escalateRefund(
        { request, executeQuery, createAuthenticatedMember, createAuthenticatedAdmin, mailpit },
        'ORD-4411'
      )

      // AND: the operator then limits members to the office network, which this
      // address is outside, and admins to this one
      await startServerWithSchema(refundDeskUnderRules(MEMBERS_FROM_THE_OFFICE))

      // WHEN: the manager opens and confirms her link from outside the office,
      // from her own signed-in browser, then from a browser holding no session
      const fromHerSession = await answerLinkFrom(request, refund.managerLink, refund.managerCookie)
      const fromNoSession = await answerLinkFrom(request, refund.managerLink, undefined)

      // THEN: both are answered 404, page and confirmation alike: her mailbox
      // does not carry her past the network her role is held to
      expect(fromHerSession).toEqual([404, 404])
      expect(fromNoSession).toEqual([404, 404])

      // AND: the request still waits, and nothing was recorded
      expect((await requestRow(executeQuery, refund.pending.id)).status).toBe('pending')
      expect(await decisionsFor(executeQuery, 'ORD-4411')).toEqual([])

      // WHEN: Ines, whose rules allow this address, confirms her link with no session
      const inesAnswer = await answerLinkFrom(request, refund.inesLink, undefined)

      // THEN: her link decides
      expect(inesAnswer).toEqual([200, 200])
      expect(await requestRow(executeQuery, refund.pending.id)).toEqual({
        status: 'approved',
        approvedById: refund.inesId,
      })
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4411')).toEqual(['approved'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-013: A request with `reminders: { every: 24h }` still pending 25 hours later is reminded on the sweep, one email per approver titled Reminder with working decision links, and a second sweep at once reminds no one',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
      signOut,
    }) => {
      // GIVEN: a manager asked to approve a refund, reminded every 24 hours
      await startServerWithSchema(remindingDeskApp)
      const manager = mailpit.email('manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
        manager,
        amount: 180,
        order: 'ORD-5501',
      })
      await mailpit.waitForEmail((m) => m.To[0]?.Address === manager && !isReminder(m))
      await signOut()

      // WHEN: the request has waited 25 hours and the sweep runs
      await ageRequest(executeQuery, pending.id, '25 hours')
      await sweepReminders(request)

      // THEN: the manager receives one reminder, carrying decision links
      const reminder = await mailpit.waitForEmail(
        (m) => m.To[0]?.Address === manager && isReminder(m)
      )
      expect(reminder.Subject).toBe('Reminder: approval requested: approve-refund-reminded')
      expect(reminder.HTML).toContain('Refund 180 EUR on ORD-5501?')
      const links = decisionLinks(reminder.HTML)

      // AND: a second sweep at once reminds no one
      await sweepReminders(request)
      expect(await remindersTo(mailpit, manager)).toBe(1)

      // AND: the reminder's Approve link decides the request
      const confirmed = await confirm(request, tokenOf(links.approve!))
      expect(confirmed.status()).toBe(200)
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-5501')).toEqual(['approved'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-014: Reminders stop at `max`, once the request is decided, and at its deadline: a sweep past each of them emails no one',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a manager, and three refunds waiting on her
      await startServerWithSchema(remindingDeskApp)
      const manager = mailpit.email('manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const capped = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
        manager,
        amount: 90,
        order: 'ORD-5502',
      })

      // WHEN: the capped request (max 2) is swept three times, each a day after the last reminder
      for (let day = 0; day < 3; day++) {
        await ageRequest(executeQuery, capped.id, '25 hours')
        await sweepReminders(request)
      }

      // THEN: it sent exactly two reminders
      await expect.poll(() => remindersTo(mailpit, manager, 'ORD-5502')).toBe(2)

      // GIVEN: a second refund the manager approves in the app before it is due a reminder
      const decided = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
        manager,
        amount: 95,
        order: 'ORD-5503',
      })
      const approved = await request.post(
        `/api/automations/runs/${decided.runId}/approvals/${decided.id}/approve`
      )
      expect(approved.status()).toBe(200)

      // GIVEN: a third, timed refund whose deadline has passed and not yet been applied
      const late = await fileRefund({ request, executeQuery }, 'approve-refund-reminded-timed', {
        manager,
        amount: 99,
        order: 'ORD-5504',
      })
      await executeQuery(
        `UPDATE system.automation_approval_requests
            SET created_at = now() - interval '49 hours', expires_at = now() - interval '1 minute'
          WHERE id = $1`,
        [late.id]
      )

      // WHEN: both are swept as if a day had passed for each
      await ageRequest(executeQuery, decided.id, '25 hours')
      await sweepReminders(request)

      // THEN: neither the decided nor the past-deadline request reminded anyone
      expect(await remindersTo(mailpit, manager, 'ORD-5503')).toBe(0)
      expect(await remindersTo(mailpit, manager, 'ORD-5504')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-015: A request with a timeout states its deadline in the instance timezone, Answer by, in its first email and in each reminder',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: an instance on Paris time, and a refund that must be answered within 48 hours
      await startServerWithSchema(remindingDeskApp, { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } })
      const manager = mailpit.email('manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund-reminded-timed', {
        manager,
        amount: 320,
        order: 'ORD-5505',
      })

      // THEN: the first email states the deadline to the minute, in Paris time
      const deadline = async () =>
        String(
          (
            await executeQuery(
              `SELECT to_char(expires_at AT TIME ZONE 'Europe/Paris', 'YYYY-MM-DD HH24:MI') AS d
                 FROM system.automation_approval_requests WHERE id = $1`,
              [pending.id]
            )
          ).rows[0]?.d
        )
      const first = await mailpit.waitForEmail(
        (m) => m.To[0]?.Address === manager && !isReminder(m)
      )
      expect(first.HTML).toContain(`Answer by ${await deadline()} (Europe/Paris)`)

      // WHEN: a day has passed and the sweep runs
      await executeQuery(
        `UPDATE system.automation_approval_requests
            SET created_at = created_at - interval '25 hours', expires_at = expires_at - interval '25 hours',
                next_reminder_at = next_reminder_at - interval '25 hours'
          WHERE id = $1`,
        [pending.id]
      )
      await sweepReminders(request)

      // THEN: the reminder states the same deadline
      const reminder = await mailpit.waitForEmail(
        (m) => m.To[0]?.Address === manager && isReminder(m)
      )
      expect(reminder.HTML).toContain(`Answer by ${await deadline()} (Europe/Paris)`)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-016: Validate refuses reminders every less than an hour, a `max` outside 1 to 10, and reminders on an approval notifying by webhook only, naming the rule',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the refund desk's approval, its reminder settings varied one at a time
      // WHEN: each unsound reminder setting is validated
      // THEN: each is refused, naming what is wrong
      for (const [props, named] of [
        [{ reminders: { every: '30m' } }, 'every'],
        [{ reminders: { every: '24h', max: 11 } }, 'max'],
        [{ reminders: { every: '24h' }, notifyVia: 'webhook' }, 'reminders'],
      ] as const) {
        const refused = await validateConfig(reminderDesk(props))
        expect(refused.exitCode, named).not.toBe(0)
        expect(refused.out, named).toContain(named)
      }

      // AND: daily reminders by email are accepted (control)
      expect(
        (await validateConfig(reminderDesk({ reminders: { every: '24h', max: 3 } }))).exitCode
      ).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-017: Under an approval email ceiling the first email spent, a due reminder is held back with the warning, and the request is still approved in the app',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
      serverOutput,
    }) => {
      // GIVEN: a host letting one automation send one approval email an hour, on a server
      // and an automation of their own, so no earlier spec has spent this ceiling
      await startServerWithSchema(heldBackDeskApp, {
        mode: 'spawn',
        env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '1' },
      })
      const manager = mailpit.email('held-manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund-held-back', {
        manager,
        amount: 75,
        order: 'ORD-5506',
      })
      await mailpit.waitForEmail((m) => m.To[0]?.Address === manager && !isReminder(m))

      // WHEN: the reminder falls due within the same hour
      await executeQuery(
        `UPDATE system.automation_approval_requests SET created_at = created_at - interval '25 hours', next_reminder_at = next_reminder_at - interval '25 hours' WHERE id = $1`,
        [pending.id]
      )
      await sweepReminders(request)

      // THEN: the warning names the automation and the variable that held it back
      await expect
        .poll(() => serverOutput())
        .toContain('SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR')
      expect(serverOutput()).toContain('approve-refund-held-back')

      // AND: no reminder reached the manager
      expect(await remindersTo(mailpit, manager)).toBe(0)

      // AND: the manager still approves in the app
      const approved = await request.post(
        `/api/automations/runs/${pending.runId}/approvals/${pending.id}/approve`
      )
      expect(approved.status()).toBe(200)
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-5506')).toEqual(['approved'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-018: An approver demoted since the first email is not reminded, while the approver still holding the role is',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: two admins asked to approve an escalated refund, reminded daily
      await startServerWithSchema(remindingDeskApp)
      const ines = mailpit.email('ines')
      const bruno = mailpit.email('bruno')
      await createAuthenticatedAdmin({ email: ines, name: 'Ines Moreau' })
      const { user: brunoUser } = await createAuthenticatedAdmin({
        email: bruno,
        name: 'Bruno Petit',
      })
      const pending = await fileRefund({ request, executeQuery }, 'approve-escalated-reminded', {
        manager: mailpit.email('nobody'),
        amount: 900,
        order: 'ORD-5507',
      })
      await mailpit.waitForEmail((m) => m.To[0]?.Address === bruno && !isReminder(m))

      // AND: Bruno is demoted to member before the reminder is due
      await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [brunoUser.id])

      // WHEN: a day has passed and the sweep runs
      await ageRequest(executeQuery, pending.id, '25 hours')
      await sweepReminders(request)

      // THEN: Ines is reminded, Bruno is not
      await mailpit.waitForEmail((m) => m.To[0]?.Address === ines && isReminder(m))
      expect(await remindersTo(mailpit, bruno)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-012: under compulsory two-factor, an approver held when her request was emailed who then enrols decides from that same Approve link with no session and no code, and the request is stored approved by her',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: an escalated refund emailed to the order's manager, a member,
      // and to Ines, an admin, under a desk with no rule yet
      await startServerWithSchema(refundDeskUnderRules())
      const refund = await escalateRefund(
        { request, executeQuery, createAuthenticatedMember, createAuthenticatedAdmin, mailpit },
        'ORD-4412'
      )

      // AND: the operator then requires members to enrol, so the manager's
      // link is held while she has not
      await startServerWithSchema(refundDeskUnderRules(MEMBERS_MUST_ENROL))
      expect(await answerLinkFrom(request, refund.managerLink, undefined)).toEqual([404, 404])

      // WHEN: she enrols an authenticator from her own session, then opens and
      // confirms the link the email carried, from a browser holding no session
      await expectEnrolledFrom(request, refund.managerCookie, 'TestPassword123!')
      const answer = await answerLinkFrom(request, refund.managerLink, undefined)

      // THEN: the page opens and the confirmation decides, without a code
      expect(answer).toEqual([200, 200])

      // AND: the request is stored approved by her, and the refund records it
      expect(await requestRow(executeQuery, refund.pending.id)).toEqual({
        status: 'approved',
        approvedById: await accountIdOf(executeQuery, mailpit.email('manager')),
      })
      await expect.poll(() => decisionsFor(executeQuery, 'ORD-4412')).toEqual(['approved'])
    }
  )

  test(
    "APP-AUTOMATION-ACTION-APPROVAL-EMAIL-019: The hourly approval email ceiling counts from the server's start: past it a request goes unemailed, and once the server is started again the next request is emailed",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a host letting one automation send one approval email an hour, and its manager
      const ceiling = { env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '1' } }
      await startServerWithSchema(heldBackDeskApp, ceiling)
      const manager = mailpit.email('per-boot-manager')
      await createAuthenticatedMember({ email: manager, name: 'Noor Haddad' })
      const orders = ['ORD-5601', 'ORD-5602', 'ORD-5603']

      // WHEN: two refunds arrive within the hour
      for (const order of orders.slice(0, 2)) {
        await fileRefund({ request, executeQuery }, 'approve-refund-counted-per-boot', {
          manager,
          amount: 60,
          order,
        })
      }

      // THEN: the first is emailed, the second is not
      await expect.poll(() => emailedOrders(mailpit, manager, orders)).toEqual(['ORD-5601'])

      // WHEN: the server is started again on the same database, and a third refund arrives
      await startServerWithSchema(heldBackDeskApp, ceiling)
      await fileRefund({ request, executeQuery }, 'approve-refund-counted-per-boot', {
        manager,
        amount: 60,
        order: 'ORD-5603',
      })

      // THEN: the new server counts afresh, and the third is emailed
      await expect
        .poll(() => emailedOrders(mailpit, manager, orders))
        .toEqual(['ORD-5601', 'ORD-5603'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-020: A reminder the email ceiling holds back is not counted: the request records no reminder, the sweep does not report it, and the first sweep the ceiling allows sends it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a host letting one automation send one approval email an hour, and a refund
      // whose first email spends it
      const ceiling = { env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '1' } }
      await startServerWithSchema(heldBackDeskApp, ceiling)
      const manager = mailpit.email('uncounted-manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund-held-back', {
        manager,
        amount: 85,
        order: 'ORD-5610',
      })
      await mailpit.waitForEmail((m) => m.To[0]?.Address === manager && !isReminder(m))

      // WHEN: its reminder falls due within the same hour and the sweep runs
      await executeQuery(
        `UPDATE system.automation_approval_requests SET created_at = created_at - interval '25 hours', next_reminder_at = next_reminder_at - interval '25 hours' WHERE id = $1`,
        [pending.id]
      )
      const held = await sweptIds(request)

      // THEN: the sweep does not report it, and the request records no reminder
      expect(held).not.toContain(pending.id)
      expect(await reminderState(executeQuery, pending.id)).toEqual({ sent: 0, stamped: false })

      // WHEN: the server is started again, its count fresh, and the next sweep runs
      await startServerWithSchema(heldBackDeskApp, ceiling)
      const sent = await sweptIds(request)

      // THEN: the reminder is sent and counted once
      expect(sent).toContain(pending.id)
      await mailpit.waitForEmail((m) => m.To[0]?.Address === manager && isReminder(m))
      expect(await reminderState(executeQuery, pending.id)).toEqual({ sent: 1, stamped: true })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-021: A request due a reminder is reminded however many older requests without reminders wait, and a request whose automation left the config is logged once and reminded no more',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
      serverOutput,
    }) => {
      // GIVEN: the reminding desk beside a refund approval that never reminds, and a manager
      await startServerWithSchema(backlogDeskApp, { mode: 'spawn' })
      const manager = mailpit.email('backlog-manager')
      await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })

      // AND: a backlog of 2000 older requests still pending on the approval without reminders
      const plain = await fileRefund({ request, executeQuery }, 'approve-refund-unreminded', {
        manager,
        amount: 20,
        order: 'ORD-5619',
      })
      await executeQuery(
        `INSERT INTO system.automation_approval_requests (run_id, step_index, status, message, approvers, created_at)
         SELECT run_id, step_index, 'pending', message, approvers, now() - interval '30 days' - make_interval(secs => g)
           FROM system.automation_approval_requests, generate_series(1, 2000) AS g
          WHERE id = $1`,
        [plain.id]
      )

      // AND: a refund reminded daily, raised after them
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
        manager,
        amount: 140,
        order: 'ORD-5620',
      })

      // WHEN: the refund's reminder is due and the sweep runs
      await ageRequest(executeQuery, pending.id, '25 hours')
      await sweepReminders(request)

      // THEN: the manager is reminded, the backlog notwithstanding
      await expect.poll(() => remindersTo(mailpit, manager, 'ORD-5620')).toBe(1)

      // GIVEN: the server started again with the refund's automation gone from the config
      await startServerWithSchema(
        {
          ...backlogDeskApp,
          automations: backlogDeskApp.automations.filter(
            (automation) => automation.name !== 'approve-refund-reminded'
          ),
        },
        { mode: 'spawn' }
      )
      // The sweep's own log lines: one per request it could not remind.
      const mentions = () => serverOutput().split('[approval-reminders]').length - 1
      const before = mentions()

      // WHEN: its next reminder falls due and two sweeps run
      await ageRequest(executeQuery, pending.id, '25 hours')
      await sweepReminders(request)
      await sweepReminders(request)

      // THEN: the request is logged once, not once per sweep, and nobody is reminded again
      await expect.poll(() => mentions() - before).toBe(1)
      expect(await remindersTo(mailpit, manager, 'ORD-5620')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-EMAIL-REGRESSION: a manager decides refunds from the approval email, once each',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      signOut,
      mailpit,
      serverOutput,
    }) => {
      await startServerWithSchema(refundDeskApp)
      const manager = mailpit.email('manager')
      const { user } = await createAuthenticatedMember({ email: manager, name: 'Maya Laurent' })
      const pending = await fileRefund({ request, executeQuery }, 'approve-refund', {
        manager,
        amount: 250,
        order: 'ORD-4407',
      })
      const email = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === manager
      )
      const links = decisionLinks(email.HTML)
      await signOut()
      let enrolDesk: { readonly managerCookie: string } | undefined

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-001: the manager is emailed the request', async () => {
        expect(email.HTML).toContain('Refund 250 EUR on ORD-4407?')
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-003: an altered link is answered 404', async () => {
        const token = tokenOf(links.approve!)
        const altered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`
        expect((await confirm(request, altered)).status()).toBe(404)
        expect((await requestRow(executeQuery, pending.id)).status).toBe('pending')
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-002: opening decides nothing, confirming approves', async () => {
        const page = await request.get(
          new URL(links.approve!).pathname + new URL(links.approve!).search
        )
        expect(page.status()).toBe(200)
        expect((await requestRow(executeQuery, pending.id)).status).toBe('pending')
        expect((await confirm(request, tokenOf(links.approve!))).status()).toBe(200)
        expect(await requestRow(executeQuery, pending.id)).toEqual({
          status: 'approved',
          approvedById: user.id,
        })
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-4407')).toEqual(['approved'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-004: a replayed link is answered 409', async () => {
        expect((await confirm(request, tokenOf(links.approve!))).status()).toBe(409)
        expect((await confirm(request, tokenOf(links.reject!))).status()).toBe(409)
        expect(await decisionsFor(executeQuery, 'ORD-4407')).toEqual(['approved'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-005: a link confirmed after the deadline is answered 409 with the deadline outcome', async () => {
        const timed = await fileRefund({ request, executeQuery }, 'approve-refund-timed', {
          manager,
          amount: 250,
          order: 'ORD-4408',
        })
        const timedEmail = await mailpit.waitForEmail(
          (message: { To: ReadonlyArray<{ Address: string }>; Subject: string }) =>
            message.To[0]?.Address === manager && message.Subject.includes('approve-refund-timed')
        )
        await executeQuery(
          `UPDATE system.automation_approval_requests
              SET expires_at = now() - interval '1 minute' WHERE id = $1`,
          [timed.id]
        )
        const late = await confirm(request, tokenOf(decisionLinks(timedEmail.HTML).approve!))
        expect(late.status()).toBe(409)
        expect(await late.text()).toContain('rejected')
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-4408')).toEqual(['rejected'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-006: a recipient demoted since the email is answered 404', async () => {
        const bruno = mailpit.email('bruno')
        const ines = mailpit.email('ines')
        const { user: brunoUser } = await createAuthenticatedAdmin({
          email: bruno,
          name: 'Bruno Petit',
        })
        await createAuthenticatedAdmin({ email: ines, name: 'Ines Moreau' })
        const large = await fileRefund({ request, executeQuery }, 'approve-large', {
          amount: 4800,
          order: 'ORD-4409',
        })
        const toBruno = await mailpit.waitForEmail(
          (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === bruno
        )
        const toInes = await mailpit.waitForEmail(
          (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === ines
        )
        await signOut()
        await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [brunoUser.id])
        expect(
          (await confirm(request, tokenOf(decisionLinks(toBruno.HTML).approve!))).status()
        ).toBe(404)
        expect((await requestRow(executeQuery, large.id)).status).toBe('pending')
        expect((await confirm(request, tokenOf(decisionLinks(toInes.HTML).reject!))).status()).toBe(
          200
        )
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-4409')).toEqual(['rejected'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-007: decideByEmail with notifyVia webhook is refused at validation', async () => {
        const byWebhook = await validateConfig(refundDeskNotifyingBy('webhook'))
        expect(byWebhook.exitCode, byWebhook.out).toBe(1)
        expect(byWebhook.out).toContain("'askManager'")
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-016: unsound reminder settings are refused at validation, naming the rule', async () => {
        for (const [props, named] of [
          [{ reminders: { every: '30m' } }, 'every'],
          [{ reminders: { every: '24h', max: 11 } }, 'max'],
          [{ reminders: { every: '24h' }, notifyVia: 'webhook' }, 'reminders'],
        ] as const) {
          const refused = await validateConfig(reminderDesk(props))
          expect(refused.exitCode, named).not.toBe(0)
          expect(refused.out, named).toContain(named)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-009: the 50 recipients are the listed manager, then the oldest admins', async () => {
        const accounts = await openEscalationAccounts(executeQuery, (name) => mailpit.email(name))
        await fileRefund({ request, executeQuery }, 'approve-escalated', {
          manager: accounts.manager,
          amount: 9800,
          order: 'ORD-5110',
        })
        await expectFirstFiftyEmailed(mailpit, accounts)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-010: an approver who must still enrol is answered 404 by her link, whatever the session; another decides from her browser', async () => {
        await startServerWithSchema(refundDeskUnderRules(), { freshDatabase: true })
        const refund = await escalateRefund(
          { request, executeQuery, createAuthenticatedMember, createAuthenticatedAdmin, mailpit },
          'ORD-4420',
          'enrol-'
        )
        await startServerWithSchema(refundDeskUnderRules(MEMBERS_MUST_ENROL))
        expect(await answerLinkFrom(request, refund.managerLink, refund.managerCookie)).toEqual([
          404, 404,
        ])
        expect(await answerLinkFrom(request, refund.managerLink, undefined)).toEqual([404, 404])
        expect((await requestRow(executeQuery, refund.pending.id)).status).toBe('pending')
        expect(await answerLinkFrom(request, refund.inesLink, refund.managerCookie)).toEqual([
          200, 200,
        ])
        expect(await requestRow(executeQuery, refund.pending.id)).toEqual({
          status: 'approved',
          approvedById: refund.inesId,
        })
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-4420')).toEqual(['approved'])
        enrolDesk = refund
      })

      // Same boot as -010: the requirement is on and the manager is still held
      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-012: an approver held when emailed who then enrols decides from the same link, with no session and no code', async () => {
        const manager = mailpit.email('enrol-manager')
        const held = await fileRefund({ request, executeQuery }, 'approve-escalated-by-email', {
          manager,
          amount: 640,
          order: 'ORD-4422',
        })
        // Her second email; the list has no body, so wait for it to arrive, then take the newest
        await expect
          .poll(async () => (await mailpit.searchMessages(`to:${manager}`)).length)
          .toBe(2)
        const toManager = await mailpit.waitForEmail(
          (message: { To: ReadonlyArray<{ Address: string }> }) =>
            message.To[0]?.Address === manager
        )
        expect(toManager.HTML).toContain('ORD-4422')
        const link = decisionLinks(toManager.HTML).approve!
        expect(await answerLinkFrom(request, link, undefined)).toEqual([404, 404])
        await expectEnrolledFrom(request, enrolDesk!.managerCookie, 'TestPassword123!')
        expect(await answerLinkFrom(request, link, undefined)).toEqual([200, 200])
        expect(await requestRow(executeQuery, held.id)).toEqual({
          status: 'approved',
          approvedById: await accountIdOf(executeQuery, manager),
        })
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-4422')).toEqual(['approved'])
      })

      await test.step("APP-AUTOMATION-ACTION-APPROVAL-EMAIL-011: an approver outside her role's networks is answered 404 by her link; one whose rules allow the address decides", async () => {
        await startServerWithSchema(refundDeskUnderRules(), { freshDatabase: true })
        const refund = await escalateRefund(
          { request, executeQuery, createAuthenticatedMember, createAuthenticatedAdmin, mailpit },
          'ORD-4421',
          'network-'
        )
        await startServerWithSchema(refundDeskUnderRules(MEMBERS_FROM_THE_OFFICE))
        expect(await answerLinkFrom(request, refund.managerLink, refund.managerCookie)).toEqual([
          404, 404,
        ])
        expect(await answerLinkFrom(request, refund.managerLink, undefined)).toEqual([404, 404])
        expect((await requestRow(executeQuery, refund.pending.id)).status).toBe('pending')
        expect(await answerLinkFrom(request, refund.inesLink, undefined)).toEqual([200, 200])
        expect(await requestRow(executeQuery, refund.pending.id)).toEqual({
          status: 'approved',
          approvedById: refund.inesId,
        })
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-4421')).toEqual(['approved'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-008: past the hourly ceiling, requests are created unemailed and a warning names the variable', async () => {
        await startServerWithSchema(refundDeskApp, {
          mode: 'spawn',
          env: THREE_EMAILS_AN_HOUR,
          freshDatabase: true,
        })
        const deskManager = mailpit.email('desk-manager')
        await createAuthenticatedMember({ email: deskManager, name: 'Noor Haddad' })
        for (const order of ['ORD-5201', 'ORD-5202', 'ORD-5203', 'ORD-5204']) {
          await fileRefund({ request, executeQuery }, 'approve-refund-plain', {
            manager: deskManager,
            amount: 120,
            order,
          })
        }
        await expect
          .poll(async () => (await mailpit.searchMessages(`to:${deskManager}`)).length)
          .toBe(3)
        await expect
          .poll(() => serverOutput())
          .toContain('SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR')
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-017: under a spent ceiling a due reminder is held back, and the request is still approved in the app', async () => {
        // A server and an automation of their own: no earlier step has spent this ceiling,
        // and the spawned server's output carries the warning.
        await startServerWithSchema(heldBackDeskApp, {
          mode: 'spawn',
          env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '1' },
          freshDatabase: true,
        })
        const held = mailpit.email('held-manager')
        await createAuthenticatedMember({ email: held, name: 'Maya Laurent' })
        const pending = await fileRefund({ request, executeQuery }, 'approve-refund-held-back', {
          manager: held,
          amount: 75,
          order: 'ORD-5506',
        })
        await mailpit.waitForEmail((m) => m.To[0]?.Address === held && !isReminder(m))
        await executeQuery(
          `UPDATE system.automation_approval_requests SET created_at = created_at - interval '25 hours', next_reminder_at = next_reminder_at - interval '25 hours' WHERE id = $1`,
          [pending.id]
        )
        await sweepReminders(request)
        await expect.poll(() => serverOutput()).toContain('approve-refund-held-back')
        expect(await remindersTo(mailpit, held)).toBe(0)
        const approved = await request.post(
          `/api/automations/runs/${pending.runId}/approvals/${pending.id}/approve`
        )
        expect(approved.status()).toBe(200)
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-5506')).toEqual(['approved'])
      })

      await test.step("APP-AUTOMATION-ACTION-APPROVAL-EMAIL-019: the hourly ceiling counts from the server's start, so a server started again emails the next request", async () => {
        // The -017 server, its ceiling of one email an hour, on an automation of its own.
        const perBoot = mailpit.email('per-boot-manager')
        await createAuthenticatedMember({ email: perBoot, name: 'Noor Haddad' })
        const orders = ['ORD-5601', 'ORD-5602', 'ORD-5603']
        for (const order of orders.slice(0, 2)) {
          await fileRefund({ request, executeQuery }, 'approve-refund-counted-per-boot', {
            manager: perBoot,
            amount: 60,
            order,
          })
        }
        await expect.poll(() => emailedOrders(mailpit, perBoot, orders)).toEqual(['ORD-5601'])
        await startServerWithSchema(heldBackDeskApp, {
          mode: 'spawn',
          env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '1' },
        })
        await fileRefund({ request, executeQuery }, 'approve-refund-counted-per-boot', {
          manager: perBoot,
          amount: 60,
          order: 'ORD-5603',
        })
        await expect
          .poll(() => emailedOrders(mailpit, perBoot, orders))
          .toEqual(['ORD-5601', 'ORD-5603'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-020: a reminder the ceiling holds back is not counted, and the first sweep the ceiling allows sends it', async () => {
        // The -019 server, started afresh: the held-back automation's one email an hour is whole.
        const uncounted = mailpit.email('uncounted-manager')
        await createAuthenticatedMember({ email: uncounted, name: 'Maya Laurent' })
        const pending = await fileRefund({ request, executeQuery }, 'approve-refund-held-back', {
          manager: uncounted,
          amount: 85,
          order: 'ORD-5610',
        })
        await mailpit.waitForEmail((m) => m.To[0]?.Address === uncounted && !isReminder(m))
        await ageRequest(executeQuery, pending.id, '25 hours')
        expect(await sweptIds(request)).not.toContain(pending.id)
        expect(await reminderState(executeQuery, pending.id)).toEqual({ sent: 0, stamped: false })
        await startServerWithSchema(heldBackDeskApp, {
          mode: 'spawn',
          env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '1' },
        })
        expect(await sweptIds(request)).toContain(pending.id)
        await mailpit.waitForEmail((m) => m.To[0]?.Address === uncounted && isReminder(m))
        expect(await reminderState(executeQuery, pending.id)).toEqual({ sent: 1, stamped: true })
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-021: a due reminder goes out past a backlog without reminders, and a request whose automation left is logged once', async () => {
        await startServerWithSchema(backlogDeskApp, {
          mode: 'spawn',
          env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '' },
          freshDatabase: true,
        })
        const backlog = mailpit.email('backlog-manager')
        await createAuthenticatedMember({ email: backlog, name: 'Maya Laurent' })
        const plain = await fileRefund({ request, executeQuery }, 'approve-refund-unreminded', {
          manager: backlog,
          amount: 20,
          order: 'ORD-5619',
        })
        await executeQuery(
          `INSERT INTO system.automation_approval_requests (run_id, step_index, status, message, approvers, created_at)
           SELECT run_id, step_index, 'pending', message, approvers, now() - interval '30 days' - make_interval(secs => g)
             FROM system.automation_approval_requests, generate_series(1, 2000) AS g
            WHERE id = $1`,
          [plain.id]
        )
        const due = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
          manager: backlog,
          amount: 140,
          order: 'ORD-5620',
        })
        await ageRequest(executeQuery, due.id, '25 hours')
        await sweepReminders(request)
        await expect.poll(() => remindersTo(mailpit, backlog, 'ORD-5620')).toBe(1)
        await startServerWithSchema(
          {
            ...backlogDeskApp,
            automations: backlogDeskApp.automations.filter(
              (automation) => automation.name !== 'approve-refund-reminded'
            ),
          },
          { mode: 'spawn', env: { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '' } }
        )
        // The sweep's own log lines: one per request it could not remind.
        const before = serverOutput().split('[approval-reminders]').length
        await ageRequest(executeQuery, due.id, '25 hours')
        await sweepReminders(request)
        await sweepReminders(request)
        await expect
          .poll(() => serverOutput().split('[approval-reminders]').length - before)
          .toBe(1)
        expect(await remindersTo(mailpit, backlog, 'ORD-5620')).toBe(1)
      })

      // One boot on Paris time serves the reminders -013, -015, -014 and -018.
      const reminded = mailpit.email('reminded-manager')

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-013: a request pending past every is reminded once per sweep, with working links', async () => {
        await startServerWithSchema(remindingDeskApp, {
          env: {
            SOVRIUM_TIMEZONE: 'Europe/Paris',
            SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR: '',
          },
          freshDatabase: true,
        })
        await createAuthenticatedMember({ email: reminded, name: 'Maya Laurent' })
        const due = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
          manager: reminded,
          amount: 180,
          order: 'ORD-5501',
        })
        await mailpit.waitForEmail((m) => m.To[0]?.Address === reminded && !isReminder(m))
        await signOut()
        await ageRequest(executeQuery, due.id, '25 hours')
        await sweepReminders(request)
        const reminder = await mailpit.waitForEmail(
          (m) => m.To[0]?.Address === reminded && isReminder(m)
        )
        expect(reminder.Subject).toBe('Reminder: approval requested: approve-refund-reminded')
        await sweepReminders(request)
        expect(await remindersTo(mailpit, reminded)).toBe(1)
        const links = decisionLinks(reminder.HTML)
        expect((await confirm(request, tokenOf(links.approve!))).status()).toBe(200)
        await expect.poll(() => decisionsFor(executeQuery, 'ORD-5501')).toEqual(['approved'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-015: a timed request states its deadline in the instance timezone, first email and reminder', async () => {
        const timed = mailpit.email('timed-manager')
        await createAuthenticatedMember({ email: timed, name: 'Maya Laurent' })
        const pending = await fileRefund(
          { request, executeQuery },
          'approve-refund-reminded-timed',
          {
            manager: timed,
            amount: 320,
            order: 'ORD-5505',
          }
        )
        const deadline = async () =>
          String(
            (
              await executeQuery(
                `SELECT to_char(expires_at AT TIME ZONE 'Europe/Paris', 'YYYY-MM-DD HH24:MI') AS d
                   FROM system.automation_approval_requests WHERE id = $1`,
                [pending.id]
              )
            ).rows[0]?.d
          )
        const first = await mailpit.waitForEmail(
          (m) => m.To[0]?.Address === timed && !isReminder(m)
        )
        expect(first.HTML).toContain(`Answer by ${await deadline()} (Europe/Paris)`)
        await executeQuery(
          `UPDATE system.automation_approval_requests
              SET created_at = created_at - interval '25 hours', expires_at = expires_at - interval '25 hours',
                next_reminder_at = next_reminder_at - interval '25 hours'
            WHERE id = $1`,
          [pending.id]
        )
        await sweepReminders(request)
        const reminder = await mailpit.waitForEmail(
          (m) => m.To[0]?.Address === timed && isReminder(m)
        )
        expect(reminder.HTML).toContain(`Answer by ${await deadline()} (Europe/Paris)`)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-014: reminders stop at max, once decided, and at the deadline', async () => {
        const capping = mailpit.email('capped-manager')
        await createAuthenticatedMember({ email: capping, name: 'Maya Laurent' })
        const capped = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
          manager: capping,
          amount: 90,
          order: 'ORD-5502',
        })
        for (let day = 0; day < 3; day++) {
          await ageRequest(executeQuery, capped.id, '25 hours')
          await sweepReminders(request)
        }
        await expect.poll(() => remindersTo(mailpit, capping, 'ORD-5502')).toBe(2)
        const decided = await fileRefund({ request, executeQuery }, 'approve-refund-reminded', {
          manager: capping,
          amount: 95,
          order: 'ORD-5503',
        })
        const approved = await request.post(
          `/api/automations/runs/${decided.runId}/approvals/${decided.id}/approve`
        )
        expect(approved.status()).toBe(200)
        const late = await fileRefund({ request, executeQuery }, 'approve-refund-reminded-timed', {
          manager: capping,
          amount: 99,
          order: 'ORD-5504',
        })
        await executeQuery(
          `UPDATE system.automation_approval_requests
              SET created_at = now() - interval '49 hours', expires_at = now() - interval '1 minute'
            WHERE id = $1`,
          [late.id]
        )
        await ageRequest(executeQuery, decided.id, '25 hours')
        await sweepReminders(request)
        expect(await remindersTo(mailpit, capping, 'ORD-5503')).toBe(0)
        expect(await remindersTo(mailpit, capping, 'ORD-5504')).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-EMAIL-018: an approver demoted since the first email is not reminded', async () => {
        const ines = mailpit.email('reminded-ines')
        const bruno = mailpit.email('reminded-bruno')
        await createAuthenticatedAdmin({ email: ines, name: 'Ines Moreau' })
        const { user: brunoUser } = await createAuthenticatedAdmin({
          email: bruno,
          name: 'Bruno Petit',
        })
        const pending = await fileRefund({ request, executeQuery }, 'approve-escalated-reminded', {
          manager: mailpit.email('reminded-nobody'),
          amount: 900,
          order: 'ORD-5507',
        })
        await mailpit.waitForEmail((m) => m.To[0]?.Address === bruno && !isReminder(m))
        await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [brunoUser.id])
        await ageRequest(executeQuery, pending.id, '25 hours')
        await sweepReminders(request)
        await mailpit.waitForEmail((m) => m.To[0]?.Address === ines && isReminder(m))
        expect(await remindersTo(mailpit, bruno)).toBe(0)
      })
    }
  )
})
