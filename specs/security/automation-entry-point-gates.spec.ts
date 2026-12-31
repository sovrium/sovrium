/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { test, expect, countRunsByName, findRunSteps } from '@/specs/fixtures'
import { activeDialect } from '@/specs/fixtures/default-database'
import { userAccessInsert } from '@/specs/fixtures/user-access-seed'
import type { ServerFixtures } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the roads that start, re-run or stop an automation.
 *
 * User Story: US-SECURITY-AUTOMATION-ENTRY-POINT-GATES
 *
 * Source: src/presentation/api/automations/routes.ts (`handleFormAction`),
 *         src/presentation/api/automations/runs-handlers.ts (`gateReadableRun`,
 *           `handleReplayRunById`, `handleCancelRun`)
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * `POST /api/automations/:name/form-action` is the road a page button, an
 * alert-dialog confirm and a data-form `action: { type: automation }` post to.
 *
 * The rule these specs hold: that road admits a `manual` automation that some
 * page component names, under that page's `access` rule and the trigger's
 * declared `requiredRole` — and answers everything else exactly as it answers
 * a name nobody declared. -006 holds the use the road exists for.
 *
 * -007 and -008 hold the second rule: reading a run and acting on it are two
 * gates. A named approver reads a run; she does not replay or cancel it. A
 * starter whose role was lowered still reads her run; she may not replay it. -009 to -012 hold what
 * a press runs and records: only what is operationally on, with the signed-in presser as the run's
 * hand-starter, and no starter for a press with no session. -013 and -014 hold that a node the page
 * does not show the caller is no binding for that caller.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN
 * ──────────────────────────────────────────────────────────────────────────
 * - A refusal is compared, status AND body, with the answer the same road gives
 *   a name (or run id) that does not exist. A 403, or a 404 with a different
 *   message, fails: either one tells a caller the automation exists.
 * - "Runs nothing" is counted twice — the run table (`countRunsByName`) and the
 *   ledger row each automation writes — and every refusal is followed by a
 *   CONTROL that moves the same counters through the automation's own road (a
 *   correctly signed webhook, a record created through the records API, an
 *   admin's press). A zero therefore means "refused", never "this automation
 *   writes nothing".
 */

const PASSWORD = 'TestPassword123!'
const PAYOUT_SECRET = 'maison-perrin-payout-signing-secret'

/** The status and body one call answered. */
async function answerOf(response: {
  status: () => number
  json: () => Promise<unknown>
}): Promise<{ status: number; body: unknown }> {
  return { status: response.status(), body: await response.json() }
}

/** Press a page action: what the client runtime posts for `action.type: automation`. */
const pressPageAction = (
  request: APIRequestContext,
  automation: string,
  inputData: Readonly<Record<string, unknown>>
) => request.post(`/api/automations/${automation}/form-action`, { data: { inputData } })

/** What the page action road answers for a name the app never declared. */
const unknownAutomationAnswer = async (request: APIRequestContext) =>
  answerOf(await pressPageAction(request, 'no-such-automation', {}))

/** How many ledger rows an automation wrote — each automation tags its own. */
async function ledgerRowsFrom(executeQuery: ExecuteQueryFn, source: string): Promise<number> {
  const result = await executeQuery(
    `SELECT CAST(COUNT(*) AS INTEGER) AS count FROM ledger WHERE source = '${source}'`
  )
  return Number(result.rows[0]?.count ?? 0)
}

/** What the steps of a run made, as its history keeps it. */
const stepOutputsOf = async (executeQuery: ExecuteQueryFn, runId: string): Promise<string> =>
  JSON.stringify((await findRunSteps(executeQuery, runId)).map((step) => step.output))

/** One ledger write, tagged with the automation that made it. */
const writeLedger = (source: string, note: string) => [
  {
    name: 'writeLedger',
    type: 'record' as const,
    operator: 'create' as const,
    props: { table: 'ledger', data: { source, note } },
  },
]

/** A page button that fires an automation through the page action road. */
const automationButton = (label: string, automation: string) => ({
  type: 'button' as const,
  content: label,
  action: { type: 'automation' as const, name: automation, inputData: { origin: 'page' } },
})

/**
 * A bakery's back office. Six automations, one per road a declaration can
 * state, and three pages:
 *
 * - `/` is public and carries a newsletter button (the legitimate use), plus
 *   two buttons a careless author pointed at automations whose triggers are
 *   NOT manual — so -001 and -003 prove the trigger type is checked even when a
 *   page names the automation.
 * - `/support` requires a session and carries the call-back button.
 * - `/back-office` requires a session and carries the refund button, whose
 *   manual trigger declares `requiredRole: admin`.
 */
const bakeryApp = {
  name: 'maison-perrin',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'customer', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'ledger',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        { id: 2, name: 'note', type: 'single-line-text' as const },
      ],
      // A visitor's press writes as a guest (DEC-653), so the ledger opens
      // `create` to everyone, as a public form's table would.
      permissions: { create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'stripe-payout',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        auth: {
          type: 'hmac' as const,
          scheme: 'base64' as const,
          secret: PAYOUT_SECRET,
          header: 'X-Payout-Signature',
        },
      },
      actions: writeLedger('stripe-payout', '{{trigger.data.body.amount}}'),
    },
    {
      name: 'nightly-ledger-close',
      trigger: { type: 'cron' as const, expression: '0 3 1 1 *', timezone: 'UTC' },
      actions: writeLedger('nightly-ledger-close', 'closed'),
    },
    {
      name: 'order-received',
      trigger: { type: 'record' as const, table: 'orders', events: ['create' as const] },
      actions: writeLedger('order-received', 'new order'),
    },
    {
      name: 'issue-refund',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      actions: writeLedger('issue-refund', 'refund issued'),
    },
    {
      name: 'request-callback',
      trigger: { type: 'manual' as const },
      actions: writeLedger('request-callback', 'call back requested'),
    },
    {
      name: 'join-newsletter',
      trigger: { type: 'manual' as const },
      actions: writeLedger('join-newsletter', 'subscribed'),
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        automationButton('Join our newsletter', 'join-newsletter'),
        automationButton('Record a payout', 'stripe-payout'),
        automationButton('Log an order', 'order-received'),
      ],
    },
    {
      name: 'support',
      path: '/support',
      access: 'authenticated' as const,
      components: [automationButton('Call me back', 'request-callback')],
    },
    {
      name: 'back-office',
      path: '/back-office',
      access: 'authenticated' as const,
      components: [automationButton('Refund order', 'issue-refund')],
    },
  ],
}

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: the page action road', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-001: the page action endpoint refuses a webhook automation with the answer an unknown name gets, even when a page button names it, and runs nothing',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a signed payout webhook that a public-page button also names
      await startServerWithSchema(bakeryApp)
      const unknown = await unknownAutomationAnswer(request)
      expect(unknown.status).toBe(404)

      // WHEN: a visitor with no session posts a forged payout to the page action road
      const forged = await answerOf(
        await pressPageAction(request, 'stripe-payout', { amount: '9500.00' })
      )

      // THEN: the answer cannot be told from an unknown name, and nothing ran
      expect(forged).toEqual(unknown)
      expect(await countRunsByName(executeQuery, 'stripe-payout')).toBe(0)
      expect(await ledgerRowsFrom(executeQuery, 'stripe-payout')).toBe(0)

      // WHEN: the payment provider posts a payout signed with the shared secret (control)
      const payout = JSON.stringify({ amount: '412.30' })
      const signed = await request.post('/api/automations/stripe-payout/webhook', {
        data: Buffer.from(payout),
        headers: {
          'Content-Type': 'application/json',
          'X-Payout-Signature': createHmac('sha256', PAYOUT_SECRET).update(payout).digest('base64'),
        },
      })

      // THEN: the webhook's own road runs it once — the counters can move
      expect(signed.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'stripe-payout')).toBe(1)
      expect(await ledgerRowsFrom(executeQuery, 'stripe-payout')).toBe(1)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-002: the page action endpoint refuses a cron automation with the answer an unknown name gets and runs nothing',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a yearly ledger close on a schedule, which no page names
      await startServerWithSchema(bakeryApp)
      const anonymousUnknown = await unknownAutomationAnswer(request)

      // WHEN: a visitor with no session asks the page action road to run it now
      const anonymous = await answerOf(await pressPageAction(request, 'nightly-ledger-close', {}))

      // THEN: the answer cannot be told from an unknown name
      expect(anonymousUnknown.status).toBe(404)
      expect(anonymous).toEqual(anonymousUnknown)

      // WHEN: an admin tries the same road — a schedule is not a page action for anyone
      await createAuthenticatedAdmin({ email: 'ines@maison-perrin.test', password: PASSWORD })
      const adminUnknown = await unknownAutomationAnswer(request)
      const admin = await answerOf(await pressPageAction(request, 'nightly-ledger-close', {}))

      // THEN: she is answered as for an unknown name too, and the close never ran
      expect(admin).toEqual(adminUnknown)
      expect(await countRunsByName(executeQuery, 'nightly-ledger-close')).toBe(0)
      expect(await ledgerRowsFrom(executeQuery, 'nightly-ledger-close')).toBe(0)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-003: the page action endpoint refuses a record-event automation with the answer an unknown name gets and runs nothing',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation that runs when an order is created, which a public button also names
      await startServerWithSchema(bakeryApp)
      const unknown = await unknownAutomationAnswer(request)

      // WHEN: a visitor with no session fires it with an order nobody placed
      const forged = await answerOf(
        await pressPageAction(request, 'order-received', { customer: 'Nobody' })
      )

      // THEN: the answer cannot be told from an unknown name, and nothing ran
      expect(unknown.status).toBe(404)
      expect(forged).toEqual(unknown)
      expect(await countRunsByName(executeQuery, 'order-received')).toBe(0)
      expect(await ledgerRowsFrom(executeQuery, 'order-received')).toBe(0)

      // WHEN: an admin records a real order through the records API (control)
      await createAuthenticatedAdmin({ email: 'ines@maison-perrin.test', password: PASSWORD })
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Camille Roux' } },
      })
      expect(created.status()).toBe(201)

      // THEN: the record event runs it once — the counters can move
      await expect.poll(() => countRunsByName(executeQuery, 'order-received')).toBe(1)
      await expect.poll(() => ledgerRowsFrom(executeQuery, 'order-received')).toBe(1)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-004: a member pressing a page button whose manual automation requires the admin role is refused with the unknown-name answer; an admin runs it',
    { tag: ['@spec', '@domain:security'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: the refund button on /back-office, whose trigger requires the admin role,
      // and a member who may open that page
      await startServerWithSchema(bakeryApp)
      await createAuthenticatedAdmin({ email: 'ines@maison-perrin.test', password: PASSWORD })
      await createAuthenticatedMember({ email: 'leo@maison-perrin.test', password: PASSWORD })
      const unknown = await unknownAutomationAnswer(request)
      expect(unknown.status).toBe(404)

      // WHEN: Léo, a member, presses the refund button
      const member = await answerOf(
        await pressPageAction(request, 'issue-refund', { order: 'CMD-2026-0412' })
      )

      // THEN: he is answered as for an unknown name, and no refund was issued
      expect(member).toEqual(unknown)
      expect(await countRunsByName(executeQuery, 'issue-refund')).toBe(0)
      expect(await ledgerRowsFrom(executeQuery, 'issue-refund')).toBe(0)

      // WHEN: Inès, an admin, presses the same button (control)
      await signIn({ email: 'ines@maison-perrin.test', password: PASSWORD })
      const admin = await pressPageAction(request, 'issue-refund', { order: 'CMD-2026-0412' })

      // THEN: the refund runs once
      expect(admin.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'issue-refund')).toBe(1)
      expect(await ledgerRowsFrom(executeQuery, 'issue-refund')).toBe(1)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-005: a button on a page that requires a session is refused to a visitor with no session and runs once for a signed-in member',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the call-back button, which only /support carries, and /support requires a session
      await startServerWithSchema(bakeryApp)
      const unknown = await unknownAutomationAnswer(request)
      expect(unknown.status).toBe(404)

      // WHEN: a visitor with no session presses it
      const anonymous = await answerOf(
        await pressPageAction(request, 'request-callback', { phone: '+33 6 39 98 56 78' })
      )

      // THEN: she is answered as for an unknown name, and nothing ran
      expect(anonymous).toEqual(unknown)
      expect(await countRunsByName(executeQuery, 'request-callback')).toBe(0)
      expect(await ledgerRowsFrom(executeQuery, 'request-callback')).toBe(0)

      // WHEN: a signed-in member presses it
      await createAuthenticatedMember({ email: 'leo@maison-perrin.test', password: PASSWORD })
      const member = await pressPageAction(request, 'request-callback', {
        phone: '+33 6 39 98 56 78',
      })

      // THEN: it runs once
      expect(member.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'request-callback')).toBe(1)
      expect(await ledgerRowsFrom(executeQuery, 'request-callback')).toBe(1)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-006: a button on a public page still runs its manual automation for a visitor with no session',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsletter button on the public home page. Its manual trigger
      // declares no role: the page's own rule (open to all) is the grant.
      await startServerWithSchema(bakeryApp)

      // WHEN: a visitor with no session presses it
      const visitor = await pressPageAction(request, 'join-newsletter', {
        email: 'camille.roux@example.org',
      })

      // THEN: it runs once — the use the page action road exists for
      expect(visitor.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'join-newsletter')).toBe(1)
      expect(await ledgerRowsFrom(executeQuery, 'join-newsletter')).toBe(1)
    }
  )
})

// ============================================================================
// Reading a run and acting on it are two gates (-007, -008)
// ============================================================================

const ALICE = 'alice@expenses.test'
const BOB = 'bob@expenses.test'
const NADIA = 'nadia@expenses.test'
const INES = 'ines@expenses.test'

/**
 * An expense desk. Bob, a member, files a claim by hand; it waits on Alice,
 * whom the approval request names. Nadia, a member, exports her timesheet by
 * hand. Both manual triggers require the member role.
 */
const expenseDeskApp = {
  name: 'expense-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'expense-claim',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'askManager',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: [ALICE],
            message: 'Approve the team lunch claim of 184.50 EUR?',
            timeout: '72h',
            onTimeout: 'reject' as const,
          },
        },
        {
          name: 'recordClaim',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'claims', data: { title: 'Team lunch in Lyon' } },
        },
      ],
    },
    {
      name: 'export-timesheet',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'export',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { exported: true } }' },
        },
      ],
    },
  ],
}

/** The three roads that replay or cancel one run. */
const runControlRoads = (runId: string, automation: string): readonly string[] => [
  `/api/automations/runs/${runId}/replay`,
  `/api/automations/runs/${runId}/cancel`,
  `/api/automations/${automation}/runs/${runId}/replay`,
]

/** Start a manual automation by hand and return its run id. */
async function startByHand(request: APIRequestContext, automation: string): Promise<string> {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data: {} })
  expect(response.status(), `${automation} started by hand`).toBe(200)
  const body = (await response.json()) as { id?: string; runId?: string }
  const runId = body.id ?? body.runId
  expect(runId).toBeTruthy()
  return runId as string
}

/** The status a run reports to a caller who may read it. */
async function runStatus(request: APIRequestContext, runId: string): Promise<string> {
  const response = await request.get(`/api/automations/runs/${runId}`)
  return ((await response.json()) as { status: string }).status
}

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: acting on a run', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-007: an approver named on a run, who did not start it, may read it but may neither replay nor cancel it; its starter may cancel it',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn }) => {
      // GIVEN: Bob filed a claim by hand, and the run waits on Alice
      await startServerWithSchema(expenseDeskApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin', password: PASSWORD })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy', password: PASSWORD })
      const runId = await startByHand(request, 'expense-claim')
      await expect.poll(() => runStatus(request, runId)).toBe('waiting-approval')

      // WHEN: Alice reads the run
      await signIn({ email: ALICE, password: PASSWORD })
      const read = await request.get(`/api/automations/runs/${runId}`)

      // THEN: she reads it — she is named to decide on it
      expect(read.status()).toBe(200)

      // WHEN: Alice replays and cancels it on every road
      // THEN: each answers what the same road answers for a run that does not exist
      const ghost = crypto.randomUUID()
      const roads = runControlRoads(runId, 'expense-claim')
      const unknownRoads = runControlRoads(ghost, 'expense-claim')
      for (const [index, url] of roads.entries()) {
        const unknown = await answerOf(await request.post(unknownRoads[index]!, { data: {} }))
        expect(unknown.status, `unknown ${unknownRoads[index]}`).toBe(404)
        expect(await answerOf(await request.post(url, { data: {} })), `Alice ${url}`).toEqual(
          unknown
        )
      }

      // AND: the run still waits on her
      expect(await runStatus(request, runId)).toBe('waiting-approval')

      // WHEN: Bob, who started it, cancels it (control)
      await signIn({ email: BOB, password: PASSWORD })
      const cancelled = await request.post(`/api/automations/runs/${runId}/cancel`, { data: {} })

      // THEN: the starter's cancel is honoured
      expect(cancelled.status()).toBe(200)
      expect(await runStatus(request, runId)).toBe('cancelled')
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-008: a starter whose role was lowered below the trigger required role still reads her run but can no longer replay it',
    { tag: ['@spec', '@domain:security'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Nadia, a member, exported her timesheet by hand and may replay it
      await startServerWithSchema(expenseDeskApp)
      await createAuthenticatedAdmin({ email: INES, name: 'Inès Garnier', password: PASSWORD })
      const nadia = await createAuthenticatedMember({
        email: NADIA,
        name: 'Nadia Benali',
        password: PASSWORD,
      })
      const runId = await startByHand(request, 'export-timesheet')
      await expect.poll(() => runStatus(request, runId)).toBe('completed')
      const before = await request.post(`/api/automations/runs/${runId}/replay`, { data: {} })
      expect(before.status()).toBe(200)

      // WHEN: Inès, an admin, lowers Nadia to viewer
      await signIn({ email: INES, password: PASSWORD })
      const demoted = await request.post('/api/auth/admin/set-role', {
        data: { userId: nadia.user.id, role: 'viewer' },
      })
      expect(demoted.status()).toBe(200)

      // THEN: a fresh start by hand is now refused to her (the server sees the new role)
      await signIn({ email: NADIA, password: PASSWORD })
      const freshStart = await request.post('/api/automations/export-timesheet/trigger', {
        data: {},
      })
      expect(freshStart.status()).toBe(404)

      // AND: she still reads her run
      const read = await request.get(`/api/automations/runs/${runId}`)
      expect(read.status()).toBe(200)

      // WHEN: she replays it on both replay roads
      // THEN: each answers what the same road answers for a run that does not exist
      const ghost = crypto.randomUUID()
      for (const [url, unknownUrl] of [
        [`/api/automations/runs/${runId}/replay`, `/api/automations/runs/${ghost}/replay`],
        [
          `/api/automations/export-timesheet/runs/${runId}/replay`,
          `/api/automations/export-timesheet/runs/${ghost}/replay`,
        ],
      ] as const) {
        const unknown = await answerOf(await request.post(unknownUrl, { data: {} }))
        expect(unknown.status, `unknown ${unknownUrl}`).toBe(404)
        expect(await answerOf(await request.post(url, { data: {} })), `Nadia ${url}`).toEqual(
          unknown
        )
      }
    }
  )
})

// ============================================================================
// A page press runs only what is operationally on, and records who pressed
// (-009 to -012)
// ============================================================================

const LEO = 'leo@salon-camelia.test'
const MAYA = 'maya@salon-camelia.test'
const CLAIRE = 'claire@salon-camelia.test'

/**
 * A tea room's site. The public home page carries four buttons; the members'
 * page, which requires a session, carries two whose manual triggers require
 * the member role.
 *
 * - `reserve-table` is the automation -009 pauses through the operator API.
 * - `order-gift-card` is switched off in config (`enabled: false`) but its
 *   button is still on the page — the author forgot to remove it.
 * - `join-loyalty` is the live sibling on the same page: it proves the page
 *   road was live on this boot whenever a refusal counts zero runs.
 * - `leave-review` is a public button a visitor presses with no session (-012).
 * - `book-tasting` completes at once, so its run can be replayed (-011).
 * - `request-private-event` waits on Claire's approval, so its run can be
 *   cancelled (-011).
 */
const teaRoomApp = {
  name: 'salon-camelia',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'ledger',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        { id: 2, name: 'note', type: 'single-line-text' as const },
      ],
      permissions: { create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'reserve-table',
      trigger: { type: 'manual' as const },
      actions: writeLedger('reserve-table', 'table for two reserved'),
    },
    {
      name: 'order-gift-card',
      enabled: false,
      trigger: { type: 'manual' as const },
      actions: writeLedger('order-gift-card', 'gift card ordered'),
    },
    {
      name: 'join-loyalty',
      trigger: { type: 'manual' as const },
      actions: writeLedger('join-loyalty', 'loyalty card issued'),
    },
    {
      name: 'leave-review',
      trigger: { type: 'manual' as const },
      actions: writeLedger('leave-review', 'review received'),
    },
    {
      name: 'book-tasting',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: writeLedger('book-tasting', 'tasting booked'),
    },
    {
      name: 'request-private-event',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'askManager',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: [CLAIRE],
            message: 'Privatise the salon for 24 guests on Saturday evening?',
            timeout: '72h',
            onTimeout: 'reject' as const,
          },
        },
        ...writeLedger('request-private-event', 'private event confirmed'),
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        automationButton('Reserve a table', 'reserve-table'),
        automationButton('Order a gift card', 'order-gift-card'),
        automationButton('Join the loyalty club', 'join-loyalty'),
        automationButton('Leave a review', 'leave-review'),
      ],
    },
    {
      name: 'members',
      path: '/members',
      access: 'authenticated' as const,
      components: [
        automationButton('Book a tea tasting', 'book-tasting'),
        automationButton('Request a private event', 'request-private-event'),
      ],
    },
  ],
}

/** The run id a page press answered with. */
async function pressedRunId(response: {
  status: () => number
  json: () => Promise<unknown>
}): Promise<string> {
  expect(response.status(), 'the page press ran').toBe(200)
  const body = (await response.json()) as { id?: string }
  expect(body.id).toBeTruthy()
  return body.id as string
}

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: operational state and the starter of a page press', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-009: a page press of a paused manual automation answers what an unknown name gets and creates no run',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the reserve-table button on the public home page runs once before the incident
      await startServerWithSchema(teaRoomApp)
      await createAuthenticatedAdmin({ email: 'ines@salon-camelia.test', password: PASSWORD })
      const before = await pressPageAction(request, 'reserve-table', { guests: 2 })
      expect(before.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'reserve-table')).toBe(1)

      // WHEN: the operator pauses it, then the button is pressed again
      const paused = await request.post('/api/admin/automations/reserve-table/pause')
      expect(paused.status()).toBe(200)
      const unknown = await unknownAutomationAnswer(request)
      const pressed = await answerOf(await pressPageAction(request, 'reserve-table', { guests: 2 }))

      // THEN: the answer cannot be told from an unknown name, and no second run exists
      expect(unknown.status).toBe(404)
      expect(pressed).toEqual(unknown)
      expect(await countRunsByName(executeQuery, 'reserve-table')).toBe(1)
      expect(await ledgerRowsFrom(executeQuery, 'reserve-table')).toBe(1)

      // AND: the sibling button on the same page still runs (control: the road is live)
      const sibling = await pressPageAction(request, 'join-loyalty', { email: 'ana@example.org' })
      expect(sibling.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'join-loyalty')).toBe(1)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-010: a page press of a manual automation switched off in config answers what an unknown name gets and creates no run',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the gift-card automation is `enabled: false`, but its button is still on the public page
      await startServerWithSchema(teaRoomApp)
      const unknown = await unknownAutomationAnswer(request)
      expect(unknown.status).toBe(404)

      // WHEN: a visitor with no session presses it
      const pressed = await answerOf(
        await pressPageAction(request, 'order-gift-card', { amount: '50.00' })
      )

      // THEN: the answer cannot be told from an unknown name, and nothing ran
      expect(pressed).toEqual(unknown)
      expect(await countRunsByName(executeQuery, 'order-gift-card')).toBe(0)
      expect(await ledgerRowsFrom(executeQuery, 'order-gift-card')).toBe(0)

      // WHEN: the same visitor presses the live sibling on the same page (control)
      const sibling = await pressPageAction(request, 'join-loyalty', { email: 'ana@example.org' })

      // THEN: it runs once — the counters can move on this road
      expect(sibling.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'join-loyalty')).toBe(1)
      expect(await ledgerRowsFrom(executeQuery, 'join-loyalty')).toBe(1)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-011: a signed-in page press records the presser as the starter, so she may replay and cancel her run and another member may not',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn }) => {
      // GIVEN: Léo, a member, presses both buttons on the members' page
      await startServerWithSchema(teaRoomApp)
      await createAuthenticatedMember({ email: CLAIRE, name: 'Claire Dubois', password: PASSWORD })
      await createAuthenticatedMember({ email: MAYA, name: 'Maya Laurent', password: PASSWORD })
      await createAuthenticatedMember({ email: LEO, name: 'Léo Marchand', password: PASSWORD })
      const tastingRun = await pressedRunId(
        await pressPageAction(request, 'book-tasting', { date: '2026-11-14' })
      )
      const eventRun = await pressedRunId(
        await pressPageAction(request, 'request-private-event', { guests: 24 })
      )

      // WHEN: Maya, another member who pressed nothing, replays and cancels his runs
      await signIn({ email: MAYA, password: PASSWORD })
      const ghost = crypto.randomUUID()
      // THEN: every road answers what it answers for a run that does not exist
      for (const [url, unknownUrl] of [
        [`/api/automations/runs/${tastingRun}/replay`, `/api/automations/runs/${ghost}/replay`],
        [`/api/automations/runs/${eventRun}/cancel`, `/api/automations/runs/${ghost}/cancel`],
      ] as const) {
        const unknown = await answerOf(await request.post(unknownUrl, { data: {} }))
        expect(unknown.status, `unknown ${unknownUrl}`).toBe(404)
        expect(await answerOf(await request.post(url, { data: {} })), `Maya ${url}`).toEqual(
          unknown
        )
      }

      // WHEN: Léo reads, replays and cancels his own runs
      await signIn({ email: LEO, password: PASSWORD })
      await expect.poll(() => runStatus(request, eventRun)).toBe('waiting-approval')
      const replayed = await request.post(`/api/automations/runs/${tastingRun}/replay`, {
        data: {},
      })
      const cancelled = await request.post(`/api/automations/runs/${eventRun}/cancel`, {
        data: {},
      })

      // THEN: the person who pressed the button acts on the runs she started
      expect(replayed.status()).toBe(200)
      expect(cancelled.status()).toBe(200)
      expect(await runStatus(request, eventRun)).toBe('cancelled')
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-012: a page press with no session records no starter, so a member cannot replay that run and an admin can',
    { tag: ['@spec', '@domain:security'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a visitor with no session presses the review button on the public page
      await startServerWithSchema(teaRoomApp)
      await createAuthenticatedAdmin({ email: 'ines@salon-camelia.test', password: PASSWORD })
      await createAuthenticatedMember({ email: MAYA, name: 'Maya Laurent', password: PASSWORD })
      await signOut()
      const reviewRun = await pressedRunId(
        await pressPageAction(request, 'leave-review', { stars: 5 })
      )

      // WHEN: Maya, a member, signs in and replays that run
      await signIn({ email: MAYA, password: PASSWORD })
      const unknown = await answerOf(
        await request.post(`/api/automations/runs/${crypto.randomUUID()}/replay`, { data: {} })
      )
      const member = await answerOf(
        await request.post(`/api/automations/runs/${reviewRun}/replay`, { data: {} })
      )

      // THEN: nobody started it by hand, so she is answered as for a run that does not exist
      expect(unknown.status).toBe(404)
      expect(member).toEqual(unknown)

      // WHEN: Inès, an admin, replays it (control)
      await signIn({ email: 'ines@salon-camelia.test', password: PASSWORD })
      const admin = await request.post(`/api/automations/runs/${reviewRun}/replay`, { data: {} })

      // THEN: an admin acts on every run
      expect(admin.status()).toBe(200)
    }
  )
})

// ============================================================================
// A button the caller cannot see is no binding for that caller (-013, -014)
// ============================================================================

const SOLENE = 'solene@atelier-lilas.test'
const THEO = 'theo@atelier-lilas.test'
const OWNER = 'margaux@atelier-lilas.test'

/** A page button with a visibility gate — the button is left out of the page it does not admit. */
const gatedButton = (
  label: string,
  automation: string,
  visibility: Readonly<Record<string, unknown>>
) => ({ ...automationButton(label, automation), visibility })

/**
 * A florist's public home page. Every automation is `manual` and declares no
 * `requiredRole`, so on the page road the only thing between a visitor and
 * each run is whether the page shows the visitor its button.
 *
 * - `join-newsletter` sits on the page ungated — the live sibling every
 *   refusal is compared against.
 * - `restock-cold-room` is a button only admins see (`visibility.roles`).
 * - `close-till` is an ungated button inside a section only admins see: the
 *   section's gate hides its whole subtree.
 * - `track-order` is a button only signed-in readers see (`visibility.when`).
 * - `log-delivery` is a button only members see.
 */
const floristApp = {
  name: 'atelier-lilas',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'ledger',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        { id: 2, name: 'note', type: 'single-line-text' as const },
      ],
      permissions: { create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'join-newsletter',
      trigger: { type: 'manual' as const },
      actions: writeLedger('join-newsletter', 'subscribed'),
    },
    {
      name: 'restock-cold-room',
      trigger: { type: 'manual' as const },
      actions: writeLedger('restock-cold-room', 'order 40 bunches of peonies'),
    },
    {
      name: 'close-till',
      trigger: { type: 'manual' as const },
      actions: writeLedger('close-till', 'till closed'),
    },
    {
      name: 'track-order',
      trigger: { type: 'manual' as const },
      actions: writeLedger('track-order', 'tracking sent'),
    },
    {
      name: 'log-delivery',
      trigger: { type: 'manual' as const },
      actions: writeLedger('log-delivery', 'wedding bouquets delivered'),
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        automationButton('Join our newsletter', 'join-newsletter'),
        gatedButton('Restock the cold room', 'restock-cold-room', { roles: ['admin'] }),
        {
          type: 'container' as const,
          element: 'section' as const,
          visibility: { roles: ['admin'] },
          children: [automationButton('Close the till', 'close-till')],
        },
        gatedButton('Track my order', 'track-order', { when: 'authenticated' }),
        gatedButton('Log a delivery', 'log-delivery', { roles: ['member'] }),
      ],
    },
  ],
}

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: a button the caller cannot see', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-013: a visitor pressing a public-page button that only admins or signed-in readers see is answered as for an unknown name, and nothing runs',
    { tag: ['@spec', '@domain:security'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: the florist's public page, its owner's account, and a visitor with no session
      await startServerWithSchema(floristApp)
      await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
      await signOut()
      const unknown = await unknownAutomationAnswer(request)
      expect(unknown.status).toBe(404)

      // WHEN: the visitor posts the presses of three buttons the page does not show her
      const restock = await answerOf(await pressPageAction(request, 'restock-cold-room', {}))
      const till = await answerOf(await pressPageAction(request, 'close-till', {}))
      const tracking = await answerOf(
        await pressPageAction(request, 'track-order', { order: 'LIL-2026-0917' })
      )

      // THEN: each is answered exactly as a name nobody declared, and none ran
      expect(restock).toEqual(unknown)
      expect(till).toEqual(unknown)
      expect(tracking).toEqual(unknown)
      for (const source of ['restock-cold-room', 'close-till', 'track-order']) {
        expect(await countRunsByName(executeQuery, source), source).toBe(0)
        expect(await ledgerRowsFrom(executeQuery, source), source).toBe(0)
      }

      // AND: the button she does see runs (control: the road is live for her)
      const newsletter = await pressPageAction(request, 'join-newsletter', {
        email: 'ana@example.org',
      })
      expect(newsletter.status()).toBe(200)
      expect(await ledgerRowsFrom(executeQuery, 'join-newsletter')).toBe(1)

      // WHEN: the owner, who sees all three, presses them
      await signIn({ email: OWNER, password: PASSWORD })
      for (const automation of ['restock-cold-room', 'close-till', 'track-order']) {
        // THEN: each runs once — the refusals above are about who pressed
        expect((await pressPageAction(request, automation, {})).status(), automation).toBe(200)
        expect(await ledgerRowsFrom(executeQuery, automation), automation).toBe(1)
      }
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-014: a button only members see runs for a member and is answered to a viewer as for an unknown name',
    { tag: ['@spec', '@domain:security'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      // GIVEN: the florist's page, and Solène, a member of the shop
      await startServerWithSchema(floristApp)
      await createAuthenticatedMember({ email: SOLENE, name: 'Solène Marchal', password: PASSWORD })

      // WHEN: she presses the delivery button the page shows her
      const member = await pressPageAction(request, 'log-delivery', { order: 'LIL-2026-0917' })

      // THEN: it runs once
      expect(member.status()).toBe(200)
      expect(await ledgerRowsFrom(executeQuery, 'log-delivery')).toBe(1)

      // WHEN: Théo, a viewer the page does not show the button to, posts the same press
      await createAuthenticatedViewer({ email: THEO, name: 'Théo Brun', password: PASSWORD })
      const unknown = await unknownAutomationAnswer(request)
      const viewer = await answerOf(
        await pressPageAction(request, 'log-delivery', { order: 'LIL-2026-0917' })
      )

      // THEN: he is answered as for a name nobody declared, and no second run exists
      expect(unknown.status).toBe(404)
      expect(viewer).toEqual(unknown)
      expect(await countRunsByName(executeQuery, 'log-delivery')).toBe(1)
      expect(await ledgerRowsFrom(executeQuery, 'log-delivery')).toBe(1)
    }
  )
})

// ============================================================================
// A press reads the page as its reader is served it (-016 to -022)
// ============================================================================

const MARGOT = { email: 'margot@cadres-moreau.example', password: PASSWORD }
const NORA = { email: 'nora@cadres-moreau.example', name: 'Nora Petit', password: PASSWORD }
const FAIR_PASSWORD = 'quiet-harbour-31'

const title = (content: string) => ({
  type: 'text' as const,
  element: 'h1' as const,
  content,
})

const textField = (id: number, name: string) => ({
  id,
  name,
  type: 'single-line-text' as const,
})

/** A row action that starts `automation`, greyed out on the rows `disabledWhen` names. */
const orderActions = (label: string, automation: string, disabledOn: string) => ({
  type: 'table' as const,
  dataSource: { table: 'orders' },
  columns: [
    { field: 'title' },
    { field: 'size' },
    {
      type: 'actions' as const,
      label: 'Do',
      actions: [
        {
          label,
          action: { type: 'automation' as const, name: automation },
          disabledWhen: { field: 'size', eq: disabledOn },
        },
      ],
    },
  ],
})

/** Every automation of the frame shop, each writing its own name in the ledger. */
const FRAME_SHOP_AUTOMATIONS = [
  'invite-lead',
  'announce-lead',
  'thank-lead',
  'seal-the-year',
  'post-the-job',
  'book-a-stand',
  'close-project',
  'cut-frame',
  'refer-gallery',
  'welcome-back',
]

/**
 * A frame shop. Every page is open to the whole team and every automation is
 * `manual` with no declared role, so what a member may start is what her page
 * draws: `leads` are the manager's to read and add to, and Nora leads one
 * project through a grant.
 */
const frameShopApp = {
  name: 'cadres-moreau',
  env: [{ key: 'FAIR_PASSWORD', description: 'Password of the fair page', required: true }],
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'project-lead' }],
    scopeTables: ['orders'],
  },
  components: [
    {
      name: 'lead-line',
      type: 'container' as const,
      children: [
        { type: 'text' as const, content: '$record.title' },
        automationButton('Invite them', 'invite-lead'),
      ],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'ledger',
      fields: [textField(1, 'source'), textField(2, 'note')],
      permissions: { create: 'all' as const },
    },
    {
      id: 2,
      name: 'leads',
      fields: [textField(1, 'title')],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
    },
    {
      id: 3,
      name: 'orders',
      fields: [textField(1, 'title'), textField(2, 'size')],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
    },
    {
      id: 4,
      name: 'referrals',
      fields: [textField(1, 'title')],
      permissions: { read: ['admin'], create: 'authenticated' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'lead-form',
      path: '/lead-form',
      title: 'New lead',
      fields: [{ kind: 'table-field' as const, column: 'title', label: 'Title' }],
      submitTo: { table: 'leads' },
    },
    {
      id: 2,
      name: 'staff-form',
      path: '/staff-form',
      title: 'Post a job',
      access: { require: ['admin'] },
      fields: [{ kind: 'table-field' as const, column: 'title', label: 'Title' }],
      submitTo: { table: 'leads' },
    },
  ],
  automations: FRAME_SHOP_AUTOMATIONS.map((name) => ({
    name,
    trigger: { type: 'manual' as const },
    actions: writeLedger(name, 'pressed'),
  })),
  pages: [
    {
      name: 'leads',
      path: '/leads',
      access: 'authenticated' as const,
      components: [
        title('Leads'),
        {
          type: 'container' as const,
          dataSource: { table: 'leads' },
          children: [{ component: 'lead-line' }],
        },
        {
          type: 'form' as const,
          dataSource: { table: 'referrals' },
          props: { label: 'Refer a gallery' },
          action: { type: 'automation' as const, name: 'refer-gallery', await: true },
          fields: [{ field: 'title', label: 'Gallery' }],
        },
      ],
    },
    {
      name: 'intake',
      path: '/intake',
      access: 'authenticated' as const,
      components: [
        title('Intake'),
        {
          type: 'button' as const,
          content: 'Add a lead',
          action: { action: 'openSheet' as const, component: 'new-lead' },
        },
        {
          type: 'sheet' as const,
          props: { id: 'new-lead' },
          title: 'New lead',
          dataSource: { table: 'leads' },
          footer: [automationButton('Announce it', 'announce-lead')],
        },
        {
          type: 'button' as const,
          content: 'Take a call',
          action: { action: 'openDialog' as const, component: 'call' },
        },
        {
          type: 'dialog' as const,
          props: { id: 'call' },
          title: 'Call',
          formRef: 'lead-form',
          footer: [automationButton('Thank the caller', 'thank-lead')],
        },
      ],
    },
    {
      name: 'closing',
      path: '/closing',
      access: 'authenticated' as const,
      components: [
        title('Closing'),
        {
          type: 'button' as const,
          content: 'Close the month',
          visibility: { roles: ['admin'] },
          action: { action: 'openDialog' as const, component: 'month' },
        },
        {
          type: 'dialog' as const,
          props: { id: 'month' },
          title: 'Close the month',
          children: [
            {
              type: 'button' as const,
              content: 'Close the year too',
              action: { action: 'openDialog' as const, component: 'year' },
            },
          ],
        },
        {
          type: 'dialog' as const,
          props: { id: 'year' },
          title: 'Close the year',
          children: [automationButton('Seal the year', 'seal-the-year')],
        },
      ],
    },
    {
      name: 'hiring',
      path: '/hiring',
      access: 'authenticated' as const,
      components: [
        title('Hiring'),
        { type: 'form' as const, formRef: 'staff-form' },
        automationButton('Post the job', 'post-the-job'),
      ],
    },
    {
      name: 'fair',
      path: '/fair',
      access: { require: 'all' as const, password: '$env.FAIR_PASSWORD' },
      components: [title('The fair'), automationButton('Book a stand', 'book-a-stand')],
    },
    {
      name: 'project',
      path: '/project',
      access: ['project-lead'],
      components: [title('My project'), automationButton('Close the project', 'close-project')],
    },
    {
      name: 'team',
      path: '/team',
      access: 'authenticated' as const,
      components: [
        title('Team'),
        {
          type: 'table' as const,
          props: { 'aria-label': 'Members' },
          dataSource: { auth: 'members' as const },
          columns: [
            { field: 'name', label: 'Name' },
            {
              type: 'actions' as const,
              label: 'Do',
              actions: [
                {
                  label: 'Welcome back',
                  action: { type: 'automation' as const, name: 'welcome-back' },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'orders',
      path: '/orders',
      access: 'authenticated' as const,
      components: [title('Orders'), orderActions('Cut the frame', 'cut-frame', 'large')],
    },
    {
      name: 'back-office',
      path: '/back-office',
      access: ['admin'],
      components: [title('Back office'), orderActions('Cut it anyway', 'cut-frame', 'none')],
    },
  ],
}

type FrameShop = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'signOut'
  | 'executeQuery'
> & { readonly page: Page }

/** Open the frame shop with two orders, its manager and one member, nobody signed in. */
const openFrameShop = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signOut,
  executeQuery,
}: FrameShop): Promise<void> => {
  await startServerWithSchema(frameShopApp, { freshDatabase: true, env: { FAIR_PASSWORD } })
  await executeQuery([
    "INSERT INTO orders (title, size) VALUES ('Wedding portrait', 'small')",
    "INSERT INTO orders (title, size) VALUES ('Town hall mural', 'large')",
    "INSERT INTO leads (title) VALUES ('Galerie Perrin')",
  ])
  await createAuthenticatedAdmin(MARGOT)
  await createAuthenticatedMember(NORA)
  await signOut()
}

/** The reader of `page` starts `automation` with the press her page sends for a button. */
const expectRuns = async ({ page, executeQuery }: FrameShop, automation: string): Promise<void> => {
  const before = await ledgerRowsFrom(executeQuery, automation)
  const answer = await pressPageAction(page.request, automation, { origin: 'page' })
  expect(answer.status(), `${automation}: ${await answer.text()}`).toBe(200)
  expect(await ledgerRowsFrom(executeQuery, automation), automation).toBe(before + 1)
}

/** The same press is answered to the reader of `page` as a name nobody declared, and nothing runs. */
const expectUnknown = async (
  { page, executeQuery }: FrameShop,
  automation: string
): Promise<void> => {
  const before = await ledgerRowsFrom(executeQuery, automation)
  const unknown = await unknownAutomationAnswer(page.request)
  expect(unknown.status).toBe(404)
  expect(
    await answerOf(await pressPageAction(page.request, automation, { origin: 'page' })),
    automation
  ).toEqual(unknown)
  expect(await ledgerRowsFrom(executeQuery, automation), automation).toBe(before)
}

/** The page at `path` draws its reader `heading`, and none of `absent`. */
const expectServedWithout = async (
  page: Page,
  path: string,
  heading: string,
  absent: readonly string[]
): Promise<void> => {
  await page.goto(path)
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
  const carried = await page.content()
  for (const word of absent) expect(carried, `${path}: ${word}`).not.toContain(word)
}

/** -016: what a list draws for each record of a table she may not read. */
const expectNoPressOnATableSheMayNotRead = async (shop: FrameShop): Promise<void> => {
  const { page, signIn, executeQuery } = shop
  await signIn(MARGOT)
  await page.goto('/leads')
  await expect(page.getByText('Galerie Perrin')).toBeVisible()
  const answering = page.waitForResponse('**/api/automations/invite-lead/form-action')
  await page.getByRole('button', { name: 'Invite them' }).click()
  expect((await answering).status()).toBe(200)
  expect(await ledgerRowsFrom(executeQuery, 'invite-lead')).toBe(1)

  await signIn(NORA)
  await expectServedWithout(page, '/leads', 'Leads', ['Invite them', 'invite-lead'])
  await expectUnknown(shop, 'invite-lead')

  // The form beside it adds to a table she may add to and not read: it is hers to send
  const sending = page.waitForResponse('**/api/automations/refer-gallery/form-action')
  await page.getByLabel('Gallery').fill('Galerie du Port')
  await page.getByRole('button', { name: 'Refer a gallery' }).click()
  expect((await sending).status()).toBe(200)
  expect(await ledgerRowsFrom(executeQuery, 'refer-gallery')).toBe(1)
}

/** -017: the sheet and the dialog that add a record, for whoever may not add one. */
const expectNoPressInAnAddItsReaderMayNotMake = async (shop: FrameShop): Promise<void> => {
  const { page, signIn } = shop
  await signIn(MARGOT)
  await expectRuns(shop, 'announce-lead')
  await expectRuns(shop, 'thank-lead')

  await signIn(NORA)
  await expectServedWithout(page, '/intake', 'Intake', ['announce-lead', 'thank-lead'])
  await expectUnknown(shop, 'announce-lead')
  await expectUnknown(shop, 'thank-lead')
}

/** -018: a dialog opened from a dialog that is not on her page is not on it either. */
const expectNoPressBehindAnAbsentDialog = async (shop: FrameShop): Promise<void> => {
  const { page, signIn } = shop
  await signIn(MARGOT)
  await page.goto('/closing')
  await page.getByRole('button', { name: 'Close the month' }).click()
  await page.getByRole('button', { name: 'Close the year too' }).click()
  await expect(page.getByRole('button', { name: 'Seal the year' })).toBeVisible()
  await expectRuns(shop, 'seal-the-year')

  await signIn(NORA)
  await expectServedWithout(page, '/closing', 'Closing', ['Seal the year', 'seal-the-year'])
  await expectUnknown(shop, 'seal-the-year')
}

/** -019: a page that is not found for her, for the form it holds. */
const expectNoPressOnAPageNotFound = async (shop: FrameShop): Promise<void> => {
  const { page, signIn } = shop
  await signIn(MARGOT)
  expect((await page.goto('/hiring'))?.status()).toBe(200)
  await expectRuns(shop, 'post-the-job')

  await signIn(NORA)
  expect((await page.goto('/hiring'))?.status()).toBe(404)
  await expectUnknown(shop, 'post-the-job')
}

/** -020: a page behind a password, before and after its visitor types it. */
const expectNoPressBeforeThePassword = async (shop: FrameShop): Promise<void> => {
  const { page, signOut } = shop
  await signOut()
  await page.goto('/fair')
  await expect(page.getByLabel('Password')).toBeVisible()
  await expectUnknown(shop, 'book-a-stand')

  await page.getByLabel('Password').fill(FAIR_PASSWORD)
  await page.getByLabel('Password').press('Enter')
  await expect(page.getByRole('heading', { name: 'The fair' })).toBeVisible()
  await expectRuns(shop, 'book-a-stand')
}

/** -021: a role held through a grant opens the page, and starts what the page draws. */
const expectAGrantedRoleToPress = async (shop: FrameShop): Promise<void> => {
  const { page, signIn, executeQuery } = shop
  await signIn(NORA)
  expect((await page.goto('/project'))?.status()).toBe(404)
  await expectUnknown(shop, 'close-project')

  const accounts = activeDialect() === 'sqlite' ? 'auth_user' : 'auth."user"'
  const { rows } = await executeQuery(`SELECT id FROM ${accounts} WHERE email = '${NORA.email}'`)
  await executeQuery(
    userAccessInsert(activeDialect(), {
      userId: String(rows[0]?.['id']),
      tableSlug: 'orders',
      recordIds: ['1'],
      role: 'project-lead',
    })
  )
  expect((await page.goto('/project'))?.status()).toBe(200)
  await expect(page.getByRole('button', { name: 'Close the project' })).toBeVisible()
  await expectRuns(shop, 'close-project')
}

/** -022: her press is judged on the action her page draws, whatever action it names. */
const expectNoPressThroughAnotherPagesAction = async (shop: FrameShop): Promise<void> => {
  const { page, signIn, executeQuery } = shop
  const cut = async (path: string, order: string, label: string) => {
    await page.goto(path)
    const answering = page.waitForResponse('**/api/automations/cut-frame/form-action')
    await page
      .getByRole('row', { name: new RegExp(order) })
      .getByRole('button', { name: label })
      .click()
    const answer = await answering
    expect(answer.status(), label).toBe(200)
    return answer.request().postDataJSON() as Record<string, unknown>
  }

  // The manager cuts the large one from the back office
  await signIn(MARGOT)
  const fromTheBackOffice = await cut('/back-office', 'Town hall mural', 'Cut it anyway')

  // Nora cuts the small one from her page, where the large one is greyed out
  await signIn(NORA)
  await cut('/orders', 'Wedding portrait', 'Cut the frame')
  await expect(
    page
      .getByRole('row', { name: /Town hall mural/ })
      .getByRole('button', { name: 'Cut the frame' })
  ).toBeDisabled()
  expect(await ledgerRowsFrom(executeQuery, 'cut-frame')).toBe(2)

  // The back office's action is not on a page of hers
  const unknown = await unknownAutomationAnswer(page.request)
  const answer = await page.request.post('/api/automations/cut-frame/form-action', {
    data: fromTheBackOffice,
  })
  expect(await answerOf(answer)).toEqual(unknown)
  expect(await ledgerRowsFrom(executeQuery, 'cut-frame')).toBe(2)
}

/** -023: the action of a list of accounts, which is on an administrator's page alone. */
const expectNoPressOnAnAccountListNotHers = async (shop: FrameShop): Promise<void> => {
  const { page, signIn } = shop
  await signIn(MARGOT)
  await page.goto('/team')
  await expect(page.getByRole('table', { name: 'Members' })).toContainText('Nora Petit')
  await expectRuns(shop, 'welcome-back')

  await signIn(NORA)
  await expectServedWithout(page, '/team', 'Team', ['Welcome back', 'welcome-back'])
  await expectUnknown(shop, 'welcome-back')
}

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: a press reads the page as it is served', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-016: a button a list draws for each record runs for a reader of that table, and is answered to a member who may not read it as an unknown name, whose own form there still runs',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a list of leads only the manager reads, with a button on each, and a form everybody may send
      await openFrameShop(shop)

      // WHEN: the manager presses the button of a lead, then a member opens the page
      // THEN: the button runs for the manager alone and the form for the member, as expectNoPressOnATableSheMayNotRead asserts
      await expectNoPressOnATableSheMayNotRead(shop)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-017: a button in a sheet or a dialog that adds a record runs for whoever may add one, and is answered to anyone else as an unknown name',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a sheet and a dialog that add a lead, each with a button in its footer
      await openFrameShop(shop)

      // WHEN: the manager presses them, then a member who may add no lead
      // THEN: they run for the manager alone, as expectNoPressInAnAddItsReaderMayNotMake asserts
      await expectNoPressInAnAddItsReaderMayNotMake(shop)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-018: a button in a dialog opened from another dialog is answered as an unknown name to a reader whose page does not have the first',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a dialog opened from a dialog only the manager can open
      await openFrameShop(shop)

      // WHEN: the manager walks through both, and a member opens the page
      // THEN: the second is on the manager's page alone and its button runs for her alone, as expectNoPressBehindAnAbsentDialog asserts
      await expectNoPressBehindAnAbsentDialog(shop)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-019: a button on a page that is not found for a reader, for the form it holds, is answered to her as an unknown name',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page holding a form only the manager may open, and a button
      await openFrameShop(shop)

      // WHEN: the manager opens it and presses, then a member
      // THEN: the page is not found for the member and neither is the automation, as expectNoPressOnAPageNotFound asserts
      await expectNoPressOnAPageNotFound(shop)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-020: a button on a page behind a password is answered as an unknown name until its visitor has typed the password',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page anyone may open once they type its password
      await openFrameShop(shop)

      // WHEN: a visitor presses its button before and after typing it
      // THEN: only the second press runs, as expectNoPressBeforeThePassword asserts
      await expectNoPressBeforeThePassword(shop)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-021: a button on a page a member opens through a granted role runs for her',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page for project leads, and a member who becomes one through a grant
      await openFrameShop(shop)

      // WHEN: she presses its button before and after the grant
      // THEN: the page and its button are hers from then on, as expectAGrantedRoleToPress asserts
      await expectAGrantedRoleToPress(shop)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-022: a press naming the row action of a page its sender cannot open is answered as an unknown name',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: two pages whose row actions start one automation, each greyed out on other rows, one page for the manager alone
      await openFrameShop(shop)

      // WHEN: a member sends the press the manager's page sent for a row her own page greys out
      // THEN: nothing runs, as expectNoPressThroughAnotherPagesAction asserts
      await expectNoPressThroughAnotherPagesAction(shop)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-023: a row action of a list of accounts runs for an administrator, and is answered to a member, whose page has no such list, as an unknown name',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to the team, with the list of its accounts and an action on each
      await openFrameShop(shop)

      // WHEN: the manager presses it, then a member opens the page
      // THEN: it runs for the manager alone, as expectNoPressOnAnAccountListNotHers asserts
      await expectNoPressOnAnAccountListNotHers(shop)
    }
  )
})

// ============================================================================
// A visitor's press acts as a guest (-015)
// ============================================================================

/**
 * A guesthouse. Its public home page lets a visitor look up and cancel a
 * booking by number, and read the opening hours. Bookings are readable and
 * changeable only by signed-in staff; the opening hours are open to everyone.
 */
const guesthouseApp = {
  name: 'les-tilleuls',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'bookings',
      fields: [
        { id: 1, name: 'guest', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'opening_hours',
      fields: [{ id: 1, name: 'summary', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'show-booking',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'read',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'bookings', id: '{{trigger.input.booking}}' },
        },
      ],
    },
    {
      name: 'cancel-booking',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'cancel',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'bookings',
            filter: {
              conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.input.booking}}' }],
            },
            data: { status: 'cancelled' },
          },
        },
      ],
    },
    {
      name: 'show-hours',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'read',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'opening_hours', id: '1' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        automationButton('Show my booking', 'show-booking'),
        automationButton('Cancel my booking', 'cancel-booking'),
        automationButton('Opening hours', 'show-hours'),
      ],
    },
  ],
}

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: a visitor presses as a guest', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-015: a visitor pressing a public-page button reads and changes only what a visitor may through the records API, and a booking she may not read answers as one that does not exist',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the guesthouse, with Camille's booking and the opening hours, and
      // a visitor with no session
      await startServerWithSchema(guesthouseApp)
      await executeQuery([
        "INSERT INTO bookings (id, guest, email, status) VALUES (7, 'Camille Roux', 'camille.roux@example.org', 'confirmed')",
        "INSERT INTO opening_hours (id, summary) VALUES (1, 'Reception open 8:00–20:00, every day')",
      ])
      const press = async (automation: string, inputData: Record<string, unknown>) => {
        const response = await pressPageAction(request, automation, inputData)
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          id: string
          status: string
          error?: string
          output?: unknown
        }
        return body
      }

      // WHEN: she asks to be shown booking 7, then booking 999, which does not exist
      const shown = await press('show-booking', { booking: 7 })
      const nothing = await press('show-booking', { booking: 999 })

      // THEN: both runs fail with Resource not found, word for word alike, and
      // nothing of Camille's booking reaches her
      expect({ status: shown.status, error: shown.error, output: shown.output }).toEqual({
        status: 'failed',
        error: 'Resource not found',
        output: undefined,
      })
      expect({ status: nothing.status, error: nothing.error, output: nothing.output }).toEqual({
        status: shown.status,
        error: shown.error,
        output: shown.output,
      })
      expect(JSON.stringify(shown)).not.toContain('camille.roux')

      // WHEN: she cancels booking 7
      const cancelled = await press('cancel-booking', { booking: 7 })

      // THEN: the run fails with Resource not found, and the booking stands
      expect({ status: cancelled.status, error: cancelled.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      const booking = await executeQuery('SELECT status FROM bookings WHERE id = 7')
      expect(booking.rows[0]?.['status']).toBe('confirmed')

      // WHEN (control): she asks for the opening hours, which a visitor may read
      const hours = await press('show-hours', {})

      // THEN (control): the run reads them
      expect(hours.status).toBe('completed')
      expect(await stepOutputsOf(executeQuery, hours.id)).toContain('Reception open 8:00–20:00')
    }
  )
})

// ============================================================================
// What a press answers (-024 to -026)
// ============================================================================

/** The administrator and the member of the clock workshop. */
const COLINE = {
  email: 'coline@horlogerie-vidal.test',
  password: PASSWORD,
  name: 'Coline Vidal',
}
const BASILE = { email: 'basile@horlogerie-vidal.test', password: PASSWORD, name: 'Basile Roy' }

/** What each step of an estimate hands to the next. */
const ESTIMATE_STEPS = {
  lookUp: { partsCost: '412 EUR', supplierNote: 'Ask Marchetti for the 8 % rebate' },
  price: { estimate: { reference: 'E-2041', margin: '38 %' }, slot: 'Tuesday 14:30' },
}

/** A manual automation whose steps look the parts up, then price the repair. */
const estimating = (name: string) => ({
  name,
  trigger: { type: 'manual' as const },
  actions: Object.entries(ESTIMATE_STEPS).map(([step, output]) => ({
    name: step,
    type: 'code' as const,
    operator: 'runTypescript' as const,
    props: { code: `async function execute() { return ${JSON.stringify(output)} }` },
  })),
})

/** The action of a control that waits for its estimate, then does what `onSuccess` says. */
const estimateAction = (name: string, onSuccess: object) => ({
  type: 'automation' as const,
  name,
  await: true,
  onSuccess,
})

/** The controls of the bench page, each starting an estimate of its own. */
const BENCH_CONTROLS = {
  menuItem: 'estimate-from-the-menu',
  confirm: 'estimate-from-the-dialog',
  rowAction: 'estimate-from-the-row',
  sheetFooter: 'estimate-from-the-sheet',
} as const

/**
 * A clock workshop. Its public home page asks for an estimate and moves on to
 * its reference, asks to be called back, and carries two buttons for one
 * comparison: the visitor's says it is done, the administrator's opens the
 * margin. The bench page, public too, starts an estimate from a menu item, a
 * confirmation, a row and a record's sheet.
 */
const clockWorkshopApp = {
  name: 'horlogerie-vidal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clocks',
      fields: [textField(1, 'title')],
      permissions: { read: 'all' as const },
    },
  ],
  automations: [
    'prepare-estimate',
    'request-callback',
    'compare-prices',
    ...Object.values(BENCH_CONTROLS),
  ].map(estimating),
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-GB', title: 'Repairs', description: 'Clock repairs' },
      components: [
        title('Repairs'),
        {
          type: 'button' as const,
          content: 'Get an estimate',
          action: estimateAction('prepare-estimate', {
            navigate: '/estimate?reference=$response.output.estimate.reference',
          }),
        },
        {
          type: 'button' as const,
          content: 'Call me back',
          action: estimateAction('request-callback', { toast: { message: 'We will call you' } }),
        },
        {
          type: 'button' as const,
          content: 'Compare the prices',
          action: estimateAction('compare-prices', { toast: { message: 'Prices compared' } }),
        },
        {
          type: 'button' as const,
          content: 'Open the margin',
          visibility: { roles: ['admin'] },
          action: estimateAction('compare-prices', {
            navigate: '/estimate?margin=$response.output.estimate.margin',
          }),
        },
      ],
    },
    {
      name: 'estimate',
      path: '/estimate',
      meta: { lang: 'en-GB', title: 'Your estimate', description: 'Your estimate' },
      components: [title('Your estimate')],
    },
    {
      name: 'bench',
      path: '/bench',
      meta: { lang: 'en-GB', title: 'Bench', description: 'The clocks on the bench' },
      components: [
        title('Bench'),
        {
          type: 'dropdown-menu' as const,
          triggerLabel: 'More',
          props: { id: 'more' },
          menuItems: [
            {
              label: 'Estimate the lot',
              action: estimateAction(BENCH_CONTROLS.menuItem, {
                toast: { message: 'Lot estimated' },
              }),
            },
          ],
        },
        {
          type: 'button' as const,
          content: 'Estimate the shelf',
          props: { interactions: { click: { modal: 'shelf' } } },
        },
        {
          type: 'alert-dialog' as const,
          props: { id: 'shelf', title: 'Estimate the shelf?' },
          confirmLabel: 'Estimate it',
          cancelLabel: 'Not today',
          action: estimateAction(BENCH_CONTROLS.confirm, { toast: { message: 'Shelf estimated' } }),
        },
        {
          type: 'table' as const,
          dataSource: { table: 'clocks' },
          columns: [
            { field: 'title' },
            {
              type: 'actions' as const,
              label: 'Do',
              actions: [
                {
                  label: 'Estimate',
                  action: estimateAction(BENCH_CONTROLS.rowAction, {
                    toast: { message: 'Clock estimated' },
                  }),
                },
              ],
            },
          ],
        },
        {
          type: 'sheet' as const,
          id: 'clock',
          role: 'region' as const,
          props: { title: 'Clock' },
          dataSource: { table: 'clocks' },
          recordFields: [{ name: 'title', type: 'single-line-text' as const, label: 'Clock' }],
          actions: [
            {
              label: 'Book a slot',
              action: estimateAction(BENCH_CONTROLS.sheetFooter, {
                toast: { message: 'Slot held: $response.output.slot' },
              }),
            },
          ],
        },
      ],
    },
  ],
}

/** What a completed press answers when no control of the page names a value of its run. */
const RUN_ONLY = { success: true, id: expect.any(String), status: 'completed' }

/** The body `page` receives for the press `press` makes. */
const pressedOn = async (
  page: Page,
  automation: string,
  press: () => Promise<void>
): Promise<unknown> => {
  const answering = page.waitForResponse(`**/api/automations/${automation}/form-action`)
  await press()
  const answer = await answering
  expect(answer.status(), automation).toBe(200)
  return answer.json()
}

/** What the three automations of the home page answer whoever `request` signs in as. */
const homePageAnswers = async (request: APIRequestContext) => {
  const answered = async (automation: string) =>
    (await pressPageAction(request, automation, {})).json() as Promise<unknown>
  return {
    estimate: await answered('prepare-estimate'),
    callback: await answered('request-callback'),
    prices: await answered('compare-prices'),
  }
}

/** -024: a visitor on the home page, with a button that names no value and one that names one. */
const expectAVisitorAnsweredWhatHerButtonNames = async (page: Page): Promise<void> => {
  await page.goto('/')

  // WHEN: she asks to be called back, with a button that names no value of the run
  const callback = await pressedOn(page, 'request-callback', () =>
    page.getByRole('button', { name: 'Call me back' }).click()
  )

  // THEN: the page says so, and the answer is the run's id and status
  await expect(page.locator('[data-toast]', { hasText: 'We will call you' })).toBeVisible()
  expect(callback).toEqual(RUN_ONLY)

  // WHEN: she compares the prices, which another button opens for administrators
  const prices = await pressedOn(page, 'compare-prices', () =>
    page.getByRole('button', { name: 'Compare the prices' }).click()
  )

  // THEN: the button she is not shown gives her nothing
  await expect(page.getByRole('button', { name: 'Open the margin' })).toHaveCount(0)
  expect(prices).toEqual(RUN_ONLY)

  // WHEN: she asks for an estimate, with the button that goes to its reference
  const estimate = await pressPageAction(page.request, 'prepare-estimate', {})
  await page.getByRole('button', { name: 'Get an estimate' }).click()

  // THEN: she lands on it, and the answer holds that reference alone
  await expect(page).toHaveURL('/estimate?reference=E-2041')
  expect(await estimate.json()).toEqual({
    ...RUN_ONLY,
    output: { estimate: { reference: 'E-2041' } },
  })
}

/** -025: Basile, a member, and Coline, the administrator, press the same three buttons. */
const expectAMemberAnsweredLikeAVisitor = async (
  page: Page,
  signIn: ServerFixtures['signIn']
): Promise<void> => {
  // WHEN: Basile presses the three buttons of the home page
  await signIn(BASILE)
  const member = await homePageAnswers(page.request)

  // WHEN (control): Coline presses them
  await signIn(COLINE)
  const administrator = await homePageAnswers(page.request)

  // THEN (control): each of her answers holds what every step made
  const whole = { ...RUN_ONLY, output: { ...ESTIMATE_STEPS.lookUp, ...ESTIMATE_STEPS.price } }
  expect(administrator).toEqual({ estimate: whole, callback: whole, prices: whole })

  // THEN: his hold the id, the status and the reference his page goes to
  expect(member).toEqual({
    estimate: { ...RUN_ONLY, output: { estimate: { reference: 'E-2041' } } },
    callback: RUN_ONLY,
    prices: RUN_ONLY,
  })
}

/** -026: the menu item, the confirmation, the row action and the sheet footer of the bench page. */
const expectEveryBenchControlAnsweredAlike = async (
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: one clock on the bench
  await executeQuery("INSERT INTO clocks (title) VALUES ('Comtoise, 1860')")
  await page.goto('/bench')
  const clock = page.getByRole('row', { name: /Comtoise, 1860/ })
  await expect(clock).toBeVisible()

  // WHEN: she chooses the menu item
  await page.getByRole('button', { name: 'More' }).click()
  const menuItem = await pressedOn(page, BENCH_CONTROLS.menuItem, () =>
    page.getByRole('menuitem', { name: 'Estimate the lot' }).click()
  )

  // THEN: she is told, and answered the run's id and status
  await expect(page.locator('[data-toast]', { hasText: 'Lot estimated' })).toBeVisible()
  expect.soft(menuItem, 'menu item').toEqual(RUN_ONLY)

  // WHEN: she confirms the dialog
  await page.getByRole('button', { name: 'Estimate the shelf' }).click()
  const confirm = await pressedOn(page, BENCH_CONTROLS.confirm, () =>
    page.getByRole('button', { name: 'Estimate it' }).click()
  )

  // THEN: the same
  await expect(page.locator('[data-toast]', { hasText: 'Shelf estimated' })).toBeVisible()
  expect.soft(confirm, 'confirmation').toEqual(RUN_ONLY)

  // WHEN: she presses the action of the clock's row
  const rowAction = await pressedOn(page, BENCH_CONTROLS.rowAction, () =>
    clock.getByRole('button', { name: 'Estimate' }).click()
  )

  // THEN: the same
  await expect(page.locator('[data-toast]', { hasText: 'Clock estimated' })).toBeVisible()
  expect.soft(rowAction, 'row action').toEqual(RUN_ONLY)

  // WHEN: she opens the clock and books a slot from the footer of its sheet
  await page.goto('/bench?record=1')
  const sheetFooter = await pressedOn(page, BENCH_CONTROLS.sheetFooter, () =>
    page.getByRole('button', { name: 'Book a slot' }).click()
  )

  // THEN: the message says the slot it names, and the answer holds that slot alone
  await expect(page.locator('[data-toast]', { hasText: 'Slot held: Tuesday 14:30' })).toBeVisible()
  expect
    .soft(sheetFooter, 'sheet footer')
    .toEqual({ ...RUN_ONLY, output: { slot: 'Tuesday 14:30' } })
}

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: what a press answers', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-024: a visitor pressing a public-page button is answered the id and the status of the run, and of what its steps made, only the value the button names in the address it goes to',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the clock workshop's public home page, and a visitor with no session
      await startServerWithSchema(clockWorkshopApp)

      // WHEN: she presses the three buttons in turn
      // THEN: each answer holds the run's id and status, and the value her button names
      await expectAVisitorAnsweredWhatHerButtonNames(page)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-025: a signed-in member is answered what a visitor is, and an administrator the output of every step',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the clock workshop, its administrator Coline and Basile, a member
      await startServerWithSchema(clockWorkshopApp)
      await createAuthenticatedAdmin(COLINE)
      await createAuthenticatedMember(BASILE)

      // WHEN: each of them presses the three buttons
      // THEN: he is answered what a visitor is, and she the output of every step
      await expectAMemberAnsweredLikeAVisitor(page, signIn)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-ENTRY-026: a menu item, a confirmation, a row action and the footer of a record sheet are answered like a button, and a sheet still says the value its message names',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the clock workshop's bench page, and a visitor with no session
      await startServerWithSchema(clockWorkshopApp)

      // WHEN: she uses the menu item, the confirmation, the row action and the sheet's footer
      // THEN: each is answered the run's id and status, and the sheet the slot it names
      await expectEveryBenchControlAnsweredAlike(page, executeQuery)
    }
  )
})

// ============================================================================
// @regression
// ============================================================================

test.describe('US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: regression', () => {
  test(
    'API-SECURITY-AUTOMATION-ENTRY-REGRESSION: every automation road re-checks the trigger type and the role its declaration states',
    { tag: ['@regression', '@domain:security'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
      executeQuery,
    }) => {
      await startServerWithSchema(bakeryApp)
      const anonymousUnknown = await unknownAutomationAnswer(request)

      await test.step('API-SECURITY-AUTOMATION-ENTRY-006: a public-page button runs for a visitor', async () => {
        const visitor = await pressPageAction(request, 'join-newsletter', {
          email: 'camille.roux@example.org',
        })
        expect(visitor.status()).toBe(200)
        expect(await ledgerRowsFrom(executeQuery, 'join-newsletter')).toBe(1)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-001: a webhook automation is refused', async () => {
        expect(anonymousUnknown.status).toBe(404)
        const forged = await answerOf(
          await pressPageAction(request, 'stripe-payout', { amount: '9500.00' })
        )
        expect(forged).toEqual(anonymousUnknown)
        expect(await countRunsByName(executeQuery, 'stripe-payout')).toBe(0)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-002: a cron automation is refused', async () => {
        const anonymous = await answerOf(await pressPageAction(request, 'nightly-ledger-close', {}))
        expect(anonymous).toEqual(anonymousUnknown)
        expect(await countRunsByName(executeQuery, 'nightly-ledger-close')).toBe(0)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-003: a record-event automation is refused', async () => {
        const forged = await answerOf(
          await pressPageAction(request, 'order-received', { customer: 'Nobody' })
        )
        expect(forged).toEqual(anonymousUnknown)
        expect(await countRunsByName(executeQuery, 'order-received')).toBe(0)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-005: a session-gated page button is refused to a visitor', async () => {
        const anonymous = await answerOf(
          await pressPageAction(request, 'request-callback', { phone: '+33 6 39 98 56 78' })
        )
        expect(anonymous).toEqual(anonymousUnknown)
        expect(await countRunsByName(executeQuery, 'request-callback')).toBe(0)
      })

      await createAuthenticatedAdmin({ email: 'ines@maison-perrin.test', password: PASSWORD })
      await createAuthenticatedMember({ email: 'leo@maison-perrin.test', password: PASSWORD })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-004: an admin-only page button is refused to a member', async () => {
        const memberUnknown = await unknownAutomationAnswer(request)
        const member = await answerOf(
          await pressPageAction(request, 'issue-refund', { order: 'CMD-2026-0412' })
        )
        expect(member).toEqual(memberUnknown)
        expect(await countRunsByName(executeQuery, 'issue-refund')).toBe(0)
        const callback = await pressPageAction(request, 'request-callback', {
          phone: '+33 6 39 98 56 78',
        })
        expect(callback.status()).toBe(200)
        await signIn({ email: 'ines@maison-perrin.test', password: PASSWORD })
        const admin = await pressPageAction(request, 'issue-refund', { order: 'CMD-2026-0412' })
        expect(admin.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'issue-refund')).toBe(1)
      })

      await signOut()
      await startServerWithSchema(expenseDeskApp, { freshDatabase: true })
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin', password: PASSWORD })
      const bob = await createAuthenticatedMember({
        email: BOB,
        name: 'Bob Leroy',
        password: PASSWORD,
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-007: a named approver reads a run but cannot act on it', async () => {
        const runId = await startByHand(request, 'expense-claim')
        await expect.poll(() => runStatus(request, runId)).toBe('waiting-approval')
        await signIn({ email: ALICE, password: PASSWORD })
        expect((await request.get(`/api/automations/runs/${runId}`)).status()).toBe(200)
        const unknown = await answerOf(
          await request.post(`/api/automations/runs/${crypto.randomUUID()}/cancel`, { data: {} })
        )
        const cancel = await answerOf(
          await request.post(`/api/automations/runs/${runId}/cancel`, { data: {} })
        )
        expect(cancel).toEqual(unknown)
        expect(await runStatus(request, runId)).toBe('waiting-approval')
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-008: a demoted starter cannot replay her run', async () => {
        await signIn({ email: BOB, password: PASSWORD })
        const runId = await startByHand(request, 'export-timesheet')
        await expect.poll(() => runStatus(request, runId)).toBe('completed')
        await createAuthenticatedAdmin({ email: INES, password: PASSWORD })
        const demoted = await request.post('/api/auth/admin/set-role', {
          data: { userId: bob.user.id, role: 'viewer' },
        })
        expect(demoted.status()).toBe(200)
        await signIn({ email: BOB, password: PASSWORD })
        expect((await request.get(`/api/automations/runs/${runId}`)).status()).toBe(200)
        const unknown = await answerOf(
          await request.post(`/api/automations/runs/${crypto.randomUUID()}/replay`, { data: {} })
        )
        const replay = await answerOf(
          await request.post(`/api/automations/runs/${runId}/replay`, { data: {} })
        )
        expect(replay).toEqual(unknown)
      })

      // story 3: API-SECURITY-AUTOMATION-ENTRY-REGRESSION-2
      {
        const teaUnknown =
          await test.step('API-SECURITY-AUTOMATION-ENTRY-REGRESSION-2: a page press runs only an automation that is operationally on, and records who pressed it', async () => {
            await signOut()
            await startServerWithSchema(teaRoomApp, { freshDatabase: true })
            await createAuthenticatedMember({
              email: MAYA,
              name: 'Maya Laurent',
              password: PASSWORD,
            })
            await signOut()
            return unknownAutomationAnswer(request)
          })

        await test.step('API-SECURITY-AUTOMATION-ENTRY-010: a button whose automation is switched off in config runs nothing', async () => {
          const pressed = await answerOf(
            await pressPageAction(request, 'order-gift-card', { amount: '50.00' })
          )
          expect(pressed).toEqual(teaUnknown)
          expect(await countRunsByName(executeQuery, 'order-gift-card')).toBe(0)
          const sibling = await pressPageAction(request, 'join-loyalty', {
            email: 'ana@example.org',
          })
          expect(sibling.status()).toBe(200)
        })

        await test.step('API-SECURITY-AUTOMATION-ENTRY-012: a press with no session leaves a run only an admin acts on', async () => {
          const reviewRun = await pressedRunId(
            await pressPageAction(request, 'leave-review', { stars: 5 })
          )
          await signIn({ email: MAYA, password: PASSWORD })
          const unknown = await answerOf(
            await request.post(`/api/automations/runs/${crypto.randomUUID()}/replay`, { data: {} })
          )
          const member = await answerOf(
            await request.post(`/api/automations/runs/${reviewRun}/replay`, { data: {} })
          )
          expect(member).toEqual(unknown)
          await createAuthenticatedAdmin({ email: 'ines@salon-camelia.test', password: PASSWORD })
          const admin = await request.post(`/api/automations/runs/${reviewRun}/replay`, {
            data: {},
          })
          expect(admin.status()).toBe(200)
        })

        await test.step('API-SECURITY-AUTOMATION-ENTRY-009: a button whose automation is paused runs nothing', async () => {
          const paused = await request.post('/api/admin/automations/reserve-table/pause')
          expect(paused.status()).toBe(200)
          const adminUnknown = await unknownAutomationAnswer(request)
          const pressed = await answerOf(
            await pressPageAction(request, 'reserve-table', { guests: 2 })
          )
          expect(pressed).toEqual(adminUnknown)
          expect(await countRunsByName(executeQuery, 'reserve-table')).toBe(0)
        })

        await test.step('API-SECURITY-AUTOMATION-ENTRY-011: the member who pressed acts on her run, another member does not', async () => {
          await createAuthenticatedMember({ email: LEO, name: 'Léo Marchand', password: PASSWORD })
          const tastingRun = await pressedRunId(
            await pressPageAction(request, 'book-tasting', { date: '2026-11-14' })
          )
          await signIn({ email: MAYA, password: PASSWORD })
          const unknown = await answerOf(
            await request.post(`/api/automations/runs/${crypto.randomUUID()}/replay`, { data: {} })
          )
          const maya = await answerOf(
            await request.post(`/api/automations/runs/${tastingRun}/replay`, { data: {} })
          )
          expect(maya).toEqual(unknown)
          await signIn({ email: LEO, password: PASSWORD })
          const leo = await request.post(`/api/automations/runs/${tastingRun}/replay`, {
            data: {},
          })
          expect(leo.status()).toBe(200)
        })
      }

      // story 4: API-SECURITY-AUTOMATION-ENTRY-REGRESSION-3
      {
        await test.step('API-SECURITY-AUTOMATION-ENTRY-REGRESSION-3: a page press counts only the buttons the page shows the caller', async () => {
          await signOut()
          await startServerWithSchema(floristApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
          await createAuthenticatedMember({
            email: SOLENE,
            name: 'Solène Marchal',
            password: PASSWORD,
          })
          await signOut()
        })

        await test.step('API-SECURITY-AUTOMATION-ENTRY-013: buttons a visitor is not shown are refused to her', async () => {
          const unknown = await unknownAutomationAnswer(request)
          for (const automation of ['restock-cold-room', 'close-till', 'track-order']) {
            expect(
              await answerOf(await pressPageAction(request, automation, {})),
              automation
            ).toEqual(unknown)
            expect(await ledgerRowsFrom(executeQuery, automation), automation).toBe(0)
          }
          expect((await pressPageAction(request, 'join-newsletter', {})).status()).toBe(200)
          await signIn({ email: OWNER, password: PASSWORD })
          expect((await pressPageAction(request, 'restock-cold-room', {})).status()).toBe(200)
          expect(await ledgerRowsFrom(executeQuery, 'restock-cold-room')).toBe(1)
        })

        await test.step('API-SECURITY-AUTOMATION-ENTRY-014: a member-only button runs for a member, not a viewer', async () => {
          await signIn({ email: SOLENE, password: PASSWORD })
          expect((await pressPageAction(request, 'log-delivery', {})).status()).toBe(200)
          await createAuthenticatedViewer({ email: THEO, name: 'Théo Brun', password: PASSWORD })
          const unknown = await unknownAutomationAnswer(request)
          expect(await answerOf(await pressPageAction(request, 'log-delivery', {}))).toEqual(
            unknown
          )
          expect(await ledgerRowsFrom(executeQuery, 'log-delivery')).toBe(1)
        })
      }

      const press = async (automation: string, inputData: Record<string, unknown>) =>
        (await (await pressPageAction(request, automation, inputData)).json()) as {
          id: string
          status: string
          error?: string
          output?: unknown
        }

      await test.step('API-SECURITY-AUTOMATION-ENTRY-015: a visitor reads and changes only what a visitor may', async () => {
        await signOut()
        await startServerWithSchema(guesthouseApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO bookings (id, guest, email, status) VALUES (7, 'Camille Roux', 'camille.roux@example.org', 'confirmed')",
          "INSERT INTO opening_hours (id, summary) VALUES (1, 'Reception open 8:00–20:00, every day')",
        ])
        const shown = await press('show-booking', { booking: 7 })
        const nothing = await press('show-booking', { booking: 999 })
        expect({ status: shown.status, error: shown.error }).toEqual({
          status: 'failed',
          error: 'Resource not found',
        })
        expect({ status: nothing.status, error: nothing.error, output: nothing.output }).toEqual({
          status: shown.status,
          error: shown.error,
          output: shown.output,
        })
        const cancelled = await press('cancel-booking', { booking: 7 })
        expect(cancelled.error).toBe('Resource not found')
        const booking = await executeQuery('SELECT status FROM bookings WHERE id = 7')
        expect(booking.rows[0]?.['status']).toBe('confirmed')
        const hours = await press('show-hours', {})
        expect(await stepOutputsOf(executeQuery, hours.id)).toContain('Reception open 8:00–20:00')
      })

      const shop = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      await test.step('API-SECURITY-AUTOMATION-ENTRY-016: a button on a table she may not read is refused to her', async () => {
        await openFrameShop(shop)
        await expectNoPressOnATableSheMayNotRead(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-017: a button in an add she may not make is refused to her', async () => {
        await expectNoPressInAnAddItsReaderMayNotMake(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-018: a button in a dialog only an absent dialog opens is refused to her', async () => {
        await expectNoPressBehindAnAbsentDialog(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-019: a button of a page not found for a form it holds is refused to her', async () => {
        await expectNoPressOnAPageNotFound(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-022: a row action of a page she may not open is refused to her', async () => {
        await expectNoPressThroughAnotherPagesAction(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-023: a row action of a list of accounts is refused to a member', async () => {
        await expectNoPressOnAnAccountListNotHers(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-020: a button behind a page password runs once it is typed', async () => {
        await expectNoPressBeforeThePassword(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-021: a button runs for a role held through an access grant', async () => {
        await expectAGrantedRoleToPress(shop)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-024: a visitor is answered the run, and the value her button names', async () => {
        await signOut()
        await startServerWithSchema(clockWorkshopApp, { freshDatabase: true })
        await expectAVisitorAnsweredWhatHerButtonNames(page)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-026: a menu item, a confirmation, a row action and a sheet footer are answered like a button', async () => {
        await expectEveryBenchControlAnsweredAlike(page, executeQuery)
      })

      await test.step('API-SECURITY-AUTOMATION-ENTRY-025: a member is answered what a visitor is, an administrator the output of every step', async () => {
        await createAuthenticatedAdmin(COLINE)
        await createAuthenticatedMember(BASILE)
        await expectAMemberAnsweredLikeAVisitor(page, signIn)
      })
    }
  )
})
