/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect, eachDialect, findAutomationRunsByName } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { BusinessRule } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for Transition Rules (`tables[].rules[]` with `kind: transition`)
 *
 * Source: docs/user-stories/as-developer/tables/business-rules/transition-rules.md
 * User Story: US-TABLES-BUSINESS-RULES-TRANSITION-RULES
 *
 * A transition lists the moves a single-select or status field may make, from
 * the value it holds to the value a write sends. A move no entry lists is
 * refused with `400 VALIDATION_ERROR`, the rule's name and its message; a write
 * that leaves the field out or keeps its value passes. `*` is any value, an
 * empty field included, and is never a destination. With `initial`, a create
 * must start on one of its values. An invoice also takes its number at the
 * move that makes it final (053 to 055): the flow, a lock, a CHECK and an
 * automation run one at a time, joined.
 *
 * The file stays on the spawned server: its regression runs on both database
 * engines (`eachDialect`), and an in-process worker binds one engine for life.
 */

const FLOW_MESSAGE = 'An invoice moves draft → validated → paid.'

const statusFlow = {
  name: 'invoice-status-flow',
  kind: 'transition',
  field: 'status',
  initial: ['draft'],
  allow: [
    { from: 'draft', to: ['validated'] },
    { from: 'validated', to: ['paid', 'draft'] },
    { from: '*', to: ['cancelled'] },
  ],
  message: FLOW_MESSAGE,
} as const satisfies BusinessRule

/** A design studio's invoices, whose status follows the flow above. */
const flowApp = (rule: BusinessRule = statusFlow) =>
  ({
    name: 'atelier-billing',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text', required: true },
          { id: 2, name: 'customer', type: 'single-line-text' },
          {
            id: 3,
            name: 'status',
            type: 'single-select',
            options: ['draft', 'validated', 'paid', 'cancelled'],
            default: 'draft',
          },
        ],
        permissions: {
          read: 'authenticated',
          create: 'authenticated',
          update: 'authenticated',
          delete: 'authenticated',
        },
        rules: [rule],
      },
    ],
  }) as const

/** A draft, a validated, a paid and an imported invoice with no status yet. */
const SEED_INVOICES = `INSERT INTO invoices (id, number, customer, status) VALUES
  (101, 'F-2026-0101', 'Maison Vidal', 'draft'),
  (102, 'F-2026-0102', 'Atelier Durand', 'validated'),
  (103, 'F-2026-0103', 'Boulangerie Petit', 'paid'),
  (104, 'F-2026-0104', 'Café Lumière', NULL)`

const storedStatus = async (executeQuery: ExecuteQueryFn, id: number) =>
  (
    (await executeQuery(`SELECT status FROM invoices WHERE id = ${id}`)).rows[0] as {
      readonly status: string | null
    }
  ).status

const moveTo = (
  request: { readonly patch: (url: string, options: object) => Promise<APIResponse> },
  id: number,
  status: string
) => request.patch(`/api/tables/invoices/records/${id}`, { data: { fields: { status } } })

/** The refusal of the flow: 400, VALIDATION_ERROR, its message, the rule and the field named. */
const expectFlowRefusal = async (response: APIResponse) => {
  expect(response.status(), await response.text()).toBe(400)
  const body = await response.json()
  expect(body.success).toBe(false)
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.message).toBe(FLOW_MESSAGE)
  expect(body.rule).toBe('invoice-status-flow')
  expect(body.field).toBe('status')
  expect(body.errors).toEqual([
    expect.objectContaining({
      rule: 'invoice-status-flow',
      field: 'status',
      message: FLOW_MESSAGE,
    }),
  ])
}

/** `sovrium validate` on an app: its exit code and everything it printed. */
const validateApp = async (app: object) => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const expectValidateRefusal = async (app: object, reason: RegExp) => {
  const { exitCode, output } = await validateApp(app)
  expect(exitCode, output).not.toBe(0)
  expect(output).toMatch(reason)
}

/**
 * The studio's invoices, numbered when they are made final (053, 054). A press
 * on "Make final" moves the draft to `finalising` and says when; the app's own
 * automation, one run at a time, then writes the number, the date and the
 * final state in ONE write. The number is the last final one plus one, or the
 * first number the studio chose. The day's exchange rate is read between the
 * two, so a run can fail once its number is worked out.
 *
 * Who may write the number: the field permission keeps it from members, and
 * the CHECK keeps it out of a draft for everyone, the owner included.
 */
const INCOMPLETE_MESSAGE = 'Name the customer before making this invoice final.'
const FINAL_MESSAGE = 'A final invoice can no longer be changed or deleted.'

const numberedBilling = {
  name: 'atelier-billing',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'billing_settings',
      fields: [
        { id: 1, name: 'first_number', type: 'integer', required: true },
        { id: 2, name: 'rates_url', type: 'url' },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'integer' },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'issued_at', type: 'datetime' },
        {
          id: 4,
          name: 'status',
          type: 'single-select',
          options: ['draft', 'finalising', 'final'],
          default: 'draft',
        },
        { id: 5, name: 'requested_at', type: 'datetime' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        delete: 'authenticated',
        fields: [
          { field: 'number', read: 'authenticated', write: ['admin'] },
          { field: 'issued_at', read: 'authenticated', write: ['admin'] },
        ],
      },
      unique: [{ fields: ['number'], name: 'uq_invoices_number' }],
      constraints: [
        { name: 'chk_only_final_is_numbered', check: "(status = 'final') OR (number IS NULL)" },
        { name: 'chk_final_is_numbered', check: "(status != 'final') OR (number IS NOT NULL)" },
      ],
      rules: [
        {
          name: 'invoice-made-final',
          kind: 'transition',
          field: 'status',
          initial: ['draft'],
          allow: [
            { from: 'draft', to: ['finalising'] },
            { from: 'finalising', to: ['final', 'draft'] },
          ],
          message: 'An invoice is made final from its draft.',
        },
        {
          name: 'final-needs-customer',
          kind: 'validate',
          if: { field: 'status', operator: 'in', value: ['finalising', 'final'] },
          require: { field: 'customer', operator: 'neq', value: '' },
          message: INCOMPLETE_MESSAGE,
        },
        {
          name: 'final-invoice-kept',
          kind: 'lock',
          when: { field: 'status', operator: 'eq', value: 'final' },
          blocks: ['update', 'delete'],
          message: FINAL_MESSAGE,
        },
      ],
    },
  ],
  automations: [
    {
      name: 'number-invoice',
      concurrency: { limit: 1 },
      trigger: {
        type: 'record',
        table: 'invoices',
        events: ['update'],
        watchFields: ['requested_at'],
        condition: {
          conditions: [
            { field: '{{trigger.data.record.status}}', operator: 'equals', value: 'finalising' },
          ],
        },
      },
      actions: [
        {
          name: 'settings',
          type: 'record',
          operator: 'list',
          props: { table: 'billing_settings', limit: 1 },
        },
        {
          name: 'last',
          type: 'record',
          operator: 'list',
          props: {
            table: 'invoices',
            filter: {
              logic: 'and',
              conditions: [{ field: 'status', operator: 'equals', value: 'final' }],
            },
            sort: [{ field: 'number', direction: 'desc' }],
            limit: 1,
          },
        },
        {
          name: 'rate',
          type: 'http',
          operator: 'get',
          props: { url: '{{settings.record.rates_url}}' },
        },
        {
          name: 'makeFinal',
          type: 'record',
          operator: 'update',
          props: {
            table: 'invoices',
            filter: {
              logic: 'and',
              conditions: [
                { field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' },
                { field: 'status', operator: 'equals', value: 'finalising' },
              ],
            },
            data: {
              number: '{{max settings.record.first_number (add (default last.record.number 0) 1)}}',
              issued_at: '{{now}}',
              status: 'final',
            },
          },
        },
      ],
    },
  ],
} as const

/** The account the numbering runs as in 055, and the one role that makes an invoice final there. */
const NUMBERING_ACCOUNT = 'numbering@example.com'
const ONLY_THE_APP_MESSAGE = 'Only the app makes an invoice final.'

/**
 * The same studio, its numbering running as an account of its own (055): one
 * more rule keeps everyone but that account's role from making an invoice
 * final, the owner included.
 */
const numberedByTheAppAlone = {
  ...numberedBilling,
  auth: {
    ...numberedBilling.auth,
    roles: [{ name: 'numbering', description: 'Gives the invoices their numbers', level: 85 }],
  },
  tables: [
    {
      ...numberedBilling.tables[0],
      permissions: { ...numberedBilling.tables[0].permissions, read: ['admin', 'numbering'] },
    },
    {
      ...numberedBilling.tables[1],
      permissions: {
        ...numberedBilling.tables[1].permissions,
        fields: [
          { field: 'number', read: 'authenticated', write: ['numbering'] },
          { field: 'issued_at', read: 'authenticated', write: ['numbering'] },
        ],
      },
      rules: [
        ...numberedBilling.tables[1].rules,
        {
          name: 'only-the-app-makes-final',
          kind: 'transition',
          field: 'status',
          allow: [{ from: '*', to: ['draft', 'finalising'] }],
          exemptRoles: ['numbering'],
          message: ONLY_THE_APP_MESSAGE,
        },
      ],
    },
  ],
  automations: [{ ...numberedBilling.automations[0], runAs: NUMBERING_ACCOUNT }],
} as const

type StoredInvoice = {
  readonly id: number
  readonly customer: string | null
  readonly status: string
  readonly number: number | null
  readonly issued_at: string | Date | null
}

const storedInvoices = async (executeQuery: ExecuteQueryFn) =>
  (await executeQuery('SELECT id, customer, status, number, issued_at FROM invoices ORDER BY id'))
    .rows as readonly StoredInvoice[]

const invoiceFor = async (executeQuery: ExecuteQueryFn, customer: string) =>
  (await storedInvoices(executeQuery)).find((invoice) => invoice.customer === customer)

/** The session the fixture just signed in, kept apart so two people act at once. */
const sessionOf = async (signedIn: APIRequestContext): Promise<APIRequestContext> => {
  const serverUrl = (test.info() as unknown as { _serverUrl?: string })._serverUrl
  if (serverUrl === undefined) throw new Error('no server URL: start the server first')
  return playwrightRequest.newContext({
    baseURL: new URL(serverUrl).origin,
    storageState: await signedIn.storageState(),
  })
}

/** A new draft, as the app's own form writes it: no status, no number. */
const draftFor = async (person: APIRequestContext, customer?: string): Promise<string> => {
  const response = await person.post('/api/tables/invoices/records', {
    data: { fields: customer === undefined ? {} : { customer } },
  })
  expect(response.status(), await response.text()).toBe(201)
  return String((await response.json()).id)
}

/** What the "Make final" button writes. */
const pressMakeFinal = (person: APIRequestContext, id: string) =>
  person.patch(`/api/tables/invoices/records/${id}`, {
    data: { fields: { status: 'finalising', requested_at: new Date().toISOString() } },
  })

/** The numbering runs that ended. */
const endedRuns = async (executeQuery: ExecuteQueryFn, dialect: DatabaseDialect) =>
  (await findAutomationRunsByName(executeQuery, 'number-invoice', dialect)).filter(
    (run) => !['queued', 'running'].includes(run.status)
  )

const expectEndedRuns = (executeQuery: ExecuteQueryFn, dialect: DatabaseDialect, count: number) =>
  expect
    .poll(async () => (await endedRuns(executeQuery, dialect)).length, {
      timeout: 60_000,
      message: `${String(count)} numbering runs should have ended`,
    })
    .toBe(count)

/** The final invoices, by number: every number from `first`, none twice, dates never going back. */
const expectNumbersFollow = async (
  executeQuery: ExecuteQueryFn,
  first: number,
  count: number
): Promise<void> => {
  const invoices = await storedInvoices(executeQuery)
  const final = invoices
    .filter((invoice) => invoice.status === 'final')
    .toSorted((a, b) => Number(a.number) - Number(b.number))
  expect(final.map((invoice) => Number(invoice.number))).toEqual(
    Array.from({ length: count }, (_, index) => first + index)
  )
  const dates = final.map((invoice) => new Date(invoice.issued_at ?? Number.NaN).getTime())
  expect(dates.every(Number.isFinite), 'a final invoice has no date').toBe(true)
  expect(dates, 'a later number carries an earlier date').toEqual(dates.toSorted((a, b) => a - b))
  // Whatever is not final carries neither a number nor a date
  const unfinished = invoices.filter((invoice) => invoice.status !== 'final')
  expect(unfinished.filter((invoice) => invoice.number !== null)).toEqual([])
  expect(unfinished.filter((invoice) => invoice.issued_at !== null)).toEqual([])
}

const seedSettings = (executeQuery: ExecuteQueryFn, ratesUrl: string) =>
  executeQuery(
    `INSERT INTO billing_settings (id, first_number, rates_url) VALUES (1, 41, '${ratesUrl}')`
  )

const pointRatesAt = (executeQuery: ExecuteQueryFn, ratesUrl: string) =>
  executeQuery(`UPDATE billing_settings SET rates_url = '${ratesUrl}' WHERE id = 1`)

const changeInvoice = (person: APIRequestContext, id: string, fields: object) =>
  person.patch(`/api/tables/invoices/records/${id}`, { data: { fields } })

/**
 * Every hand that tries to number a draft, or to touch a final invoice, is
 * refused (054): `member` may not write the number at all (404, as any field
 * she may not write), `owner` may, and the table still refuses hers.
 */
const expectNumberOutOfReach = async (people: {
  readonly member: APIRequestContext
  readonly owner: APIRequestContext
  readonly draft: string
  readonly final: string
}): Promise<void> => {
  const { member, owner, draft, final } = people
  const statusOf = async (response: Promise<APIResponse>) => (await response).status()
  const numbered = { data: { fields: { customer: 'Atelier Durand', number: 99 } } }

  // A draft takes no number, on a change or as it is created
  expect(await statusOf(changeInvoice(member, draft, { number: 99 }))).toBe(404)
  expect(await statusOf(member.post('/api/tables/invoices/records', numbered))).toBe(404)
  expect(await statusOf(changeInvoice(owner, draft, { number: 99 }))).toBe(400)
  expect(await statusOf(owner.post('/api/tables/invoices/records', numbered))).toBe(400)
  // A draft is not made final past the press, and none is born final
  expect(await statusOf(changeInvoice(member, draft, { status: 'final' }))).toBe(400)
  expect(await statusOf(changeInvoice(owner, draft, { status: 'final', number: 99 }))).toBe(400)
  expect(
    await statusOf(
      owner.post('/api/tables/invoices/records', {
        data: { fields: { customer: 'Atelier Durand', status: 'final', number: 99 } },
      })
    )
  ).toBe(400)

  // A final invoice keeps its number, its state and its place
  for (const change of [{ number: 99 }, { status: 'draft' }, { customer: 'Someone else' }]) {
    const refused = await changeInvoice(owner, final, change)
    expect(refused.status(), await refused.text()).toBe(400)
  }
  const deleted = await owner.delete(`/api/tables/invoices/records/${final}`)
  expect(deleted.status(), await deleted.text()).toBe(400)
  expect((await deleted.json()).message).toBe(FINAL_MESSAGE)
}

/** The whole month of 053, on one engine: what follows is what the criterion promises. */
const expectGaplessMonth = async (fixtures: {
  readonly margaux: APIRequestContext
  readonly hugo: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly mockServer: MockServer
  readonly dialect: DatabaseDialect
}): Promise<void> => {
  const { margaux, hugo, executeQuery, mockServer, dialect } = fixtures

  // GIVEN: three complete drafts each, created in turn; none has a number
  const customers = ['Vidal', 'Durand', 'Petit', 'Lumière', 'Roux', 'Garnier']
  const drafts: string[] = []
  for (const [index, customer] of customers.entries()) {
    drafts.push(await draftFor(index % 2 === 0 ? margaux : hugo, customer))
  }
  await expectNumbersFollow(executeQuery, 41, 0)

  // WHEN: the two of them press "Make final" on all six at the same moment
  const presses = await Promise.all(
    drafts.map((id, index) => pressMakeFinal(index % 2 === 0 ? margaux : hugo, id))
  )
  expect(presses.map((response) => response.status())).toEqual([200, 200, 200, 200, 200, 200])

  // THEN: the six take 41 to 46, none twice, dates in order
  await expectEndedRuns(executeQuery, dialect, 6)
  await expectNumbersFollow(executeQuery, 41, 6)

  // WHEN: a draft without a customer is pressed
  const incomplete = await draftFor(margaux)
  const refused = await pressMakeFinal(margaux, incomplete)
  // THEN: the press is refused in the author's words
  expect(refused.status(), await refused.text()).toBe(400)
  expect((await refused.json()).message).toBe(INCOMPLETE_MESSAGE)

  // WHEN: another draft is thrown away
  const thrownAway = await draftFor(hugo, 'Abandoned quote')
  expect((await hugo.delete(`/api/tables/invoices/records/${thrownAway}`)).ok()).toBe(true)

  // WHEN: the rates service is down as an invoice is made final
  await pointRatesAt(executeQuery, mockServer.getApiStatusUrl(503, 'rates'))
  const failing = await draftFor(margaux, 'Horlogerie Favre')
  expect((await pressMakeFinal(margaux, failing)).status()).toBe(200)
  // THEN: its run fails midway, and the invoice has no number
  await expectEndedRuns(executeQuery, dialect, 7)
  expect(
    (await endedRuns(executeQuery, dialect)).filter((run) => run.status !== 'completed')
  ).toHaveLength(1)
  expect(await invoiceFor(executeQuery, 'Horlogerie Favre')).toMatchObject({
    status: 'finalising',
    number: null,
  })

  // WHEN: the service is back, a colleague makes another invoice final first
  await pointRatesAt(executeQuery, mockServer.getApiUrl('rates'))
  const next = await draftFor(hugo, 'Fromagerie Roux')
  expect((await pressMakeFinal(hugo, next)).status()).toBe(200)
  await expectEndedRuns(executeQuery, dialect, 8)
  // THEN: it takes the number the failed run had worked out
  expect(Number((await invoiceFor(executeQuery, 'Fromagerie Roux'))?.number)).toBe(47)

  // WHEN: the failed invoice is pressed again, by both of them at once
  const again = await Promise.all([pressMakeFinal(margaux, failing), pressMakeFinal(hugo, failing)])
  expect(again.map((response) => response.status())).toContain(200)
  // THEN: it takes the next number, once
  await expect
    .poll(async () => (await invoiceFor(executeQuery, 'Horlogerie Favre'))?.status, {
      timeout: 60_000,
    })
    .toBe('final')
  await expect
    .poll(async () => {
      const runs = await findAutomationRunsByName(executeQuery, 'number-invoice', dialect)
      return runs.filter((run) => ['queued', 'running'].includes(run.status)).length
    })
    .toBe(0)
  expect(Number((await invoiceFor(executeQuery, 'Horlogerie Favre'))?.number)).toBe(48)

  // THEN: over the month, 41 to 48 with no hole and no double
  await expectNumbersFollow(executeQuery, 41, 8)
}

/** Give the account the numbering runs as its role, as an admin would. */
const asNumberingAccount = (executeQuery: ExecuteQueryFn, dialect: DatabaseDialect, id: string) =>
  executeQuery(
    `UPDATE ${dialect === 'postgres' ? 'auth.user' : 'auth_user'} SET role = 'numbering', email_verified = true WHERE id = '${id}'`
  )

/**
 * The owner writing a number herself is refused; the same invoice made final by
 * the app takes the number that follows (055). The billing holds no final invoice yet.
 */
const expectOnlyTheAppNumbers = async (input: {
  readonly owner: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly dialect: DatabaseDialect
}) => {
  const { owner, executeQuery, dialect } = input
  // WHEN: the owner moves a draft towards final, then writes 99 herself
  const byHand = await draftFor(owner, 'Atelier Durand')
  expect((await changeInvoice(owner, byHand, { status: 'finalising' })).status()).toBe(200)
  const written = await changeInvoice(owner, byHand, { status: 'final', number: 99 })
  // THEN: nothing is written
  expect([400, 404], await written.text()).toContain(written.status())
  await expectNumbersFollow(executeQuery, 41, 0)

  // WHEN: she presses "Make final" instead
  const pressed = await draftFor(owner, 'Maison Vidal')
  expect((await pressMakeFinal(owner, pressed)).status()).toBe(200)
  await expectEndedRuns(executeQuery, dialect, 1)

  // THEN: the app gives the invoice its number
  const [run] = await endedRuns(executeQuery, dialect)
  expect(run?.status, String(run?.error)).toBe('completed')
  await expectNumbersFollow(executeQuery, 41, 1)
}

test.describe('US-TABLES-BUSINESS-RULES-TRANSITION-RULES: Allow Only the Moves a Workflow Field May Make', () => {
  test(
    'APP-TABLES-RULES-010: a move an allow entry lists is saved, and a move none lists is refused with 400, the rule name and its message',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the studio's invoices, and a member
      await startServerWithSchema(flowApp())
      await executeQuery(SEED_INVOICES)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she marks the validated invoice paid
      const paid = await moveTo(request, 102, 'paid')

      // THEN: the move the flow lists is saved
      expect(paid.status(), await paid.text()).toBe(200)
      expect(await storedStatus(executeQuery, 102)).toBe('paid')

      // WHEN: she marks the draft invoice paid, skipping validation
      const skipped = await moveTo(request, 101, 'paid')

      // THEN: the move is refused with the flow's message, and the draft stays a draft
      await expectFlowRefusal(skipped)
      expect(await storedStatus(executeQuery, 101)).toBe('draft')
    }
  )

  test(
    'APP-TABLES-RULES-011: a * entry allows its destinations from every value, an empty field included',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: invoices in every state, one imported without a status
      await startServerWithSchema(flowApp())
      await executeQuery(SEED_INVOICES)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): the status-less invoice may not jump to paid, which only
      // `validated` leads to
      await expectFlowRefusal(await moveTo(request, 104, 'paid'))
      expect(await storedStatus(executeQuery, 104)).toBeNull()

      // WHEN: she cancels each of them
      const cancellations = await Promise.all(
        [101, 102, 103, 104].map((id) => moveTo(request, id, 'cancelled'))
      )

      // THEN: `*` lets every one of them, the empty one included, move to cancelled
      expect(cancellations.map((response) => response.status())).toEqual([200, 200, 200, 200])
      const stored = await executeQuery('SELECT status FROM invoices ORDER BY id')
      expect(stored.rows.map((row: { status: string }) => row.status)).toEqual([
        'cancelled',
        'cancelled',
        'cancelled',
        'cancelled',
      ])
    }
  )

  test(
    'APP-TABLES-RULES-012: a write leaving the field out, or sending the value it holds, is saved',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a paid invoice, from which the flow lists no move but cancelled
      await startServerWithSchema(flowApp())
      await executeQuery(SEED_INVOICES)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): moving it back to draft is refused
      await expectFlowRefusal(await moveTo(request, 103, 'draft'))

      // WHEN: she corrects its customer without sending the status
      const withoutStatus = await request.patch('/api/tables/invoices/records/103', {
        data: { fields: { customer: 'Boulangerie Petit & Fils' } },
      })

      // AND: she saves it again from a form that re-posts the status it holds
      const sameStatus = await request.patch('/api/tables/invoices/records/103', {
        data: { fields: { customer: 'Boulangerie Petit et Fils', status: 'paid' } },
      })

      // THEN: neither write moves the status, so both are saved
      expect(withoutStatus.status(), await withoutStatus.text()).toBe(200)
      expect(sameStatus.status(), await sameStatus.text()).toBe(200)
      const stored = await executeQuery('SELECT customer, status FROM invoices WHERE id = 103')
      expect(stored.rows[0]).toEqual({ customer: 'Boulangerie Petit et Fils', status: 'paid' })
    }
  )

  test(
    'APP-TABLES-RULES-013: a create starting on a value initial lists is accepted, and one starting on any other value is refused with 400',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the flow, whose new invoices start as drafts
      await startServerWithSchema(flowApp())
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she creates a draft, then an invoice that starts validated
      const draft = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'F-2026-0201', customer: 'Maison Vidal', status: 'draft' } },
      })
      const validated = await request.post('/api/tables/invoices/records', {
        data: {
          fields: { number: 'F-2026-0202', customer: 'Atelier Durand', status: 'validated' },
        },
      })

      // THEN: the draft is created, the validated one is refused with the flow's message
      expect(draft.status(), await draft.text()).toBe(201)
      await expectFlowRefusal(validated)

      // AND: only the draft was written
      const stored = await executeQuery('SELECT number FROM invoices ORDER BY number')
      expect(stored.rows.map((row: { number: string }) => row.number)).toEqual(['F-2026-0201'])
    }
  )

  test(
    'APP-TABLES-RULES-014: the config is refused when a transition moves a field that is not a single-select or a status, names a value that is not an option, or leaves the field default out of initial',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN (control): the flow as declared validates
      const accepted = await validateApp(flowApp())
      expect(accepted.exitCode, accepted.output).toBe(0)

      // WHEN/THEN: a transition on a text field is refused
      await expectValidateRefusal(
        flowApp({ ...statusFlow, field: 'number', initial: undefined } as BusinessRule),
        /rule "invoice-status-flow" moves "number", which is a single-line-text field: a transition moves a single-select or status field/
      )

      // WHEN/THEN: a destination that is not one of the options is refused
      await expectValidateRefusal(
        flowApp({
          ...statusFlow,
          allow: [...statusFlow.allow, { from: 'paid', to: ['archived'] }],
        }),
        /rule "invoice-status-flow" names "archived" in allow\[\]\.to, which is not one of the options of "status"/
      )

      // WHEN/THEN: an `initial` that leaves out the field's default is refused
      await expectValidateRefusal(
        flowApp({ ...statusFlow, initial: ['validated'] }),
        /"status" defaults to "draft", which initial does not allow/
      )
    }
  )

  // Both engines: the criterion is about two writes at once, which each engine
  // serialises its own way.
  eachDialect('APP-TABLES-RULES-053', (dialect) => {
    test(
      'APP-TABLES-RULES-053: invoices numbered as they are made final follow one another from the chosen first number, with no double and no hole, whether two people press at once, a draft is refused or thrown away, or a run fails midway and is pressed again',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        mockServer,
      }) => {
        test.setTimeout(240_000)
        // GIVEN: a studio whose first number is 41, and two members signed in
        await startServerWithSchema(numberedBilling, { databaseEngine: dialect })
        await seedSettings(executeQuery, mockServer.getApiUrl('rates'))
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
        const margaux = await sessionOf(request)
        await createAuthenticatedMember({ email: 'hugo.bernard@example.com' })
        const hugo = await sessionOf(request)

        // WHEN: they invoice for a month, each accident of the criterion included
        // THEN: the final invoices run 41, 42, 43 … with no double and no hole
        await expectGaplessMonth({ margaux, hugo, executeQuery, mockServer, dialect })
      }
    )
  })

  test(
    'APP-TABLES-RULES-054: a draft is given a number by nobody, the owner included, and a final invoice is neither renumbered, put back to draft nor deleted',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: a member and the owner, a draft, and an invoice made final by a press
      await startServerWithSchema(numberedBilling)
      await seedSettings(executeQuery, mockServer.getApiUrl('rates'))
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const member = await sessionOf(request)
      await createAuthenticatedAdmin({ email: 'claire.vidal@example.com' })
      const owner = await sessionOf(request)
      const final = await draftFor(member, 'Maison Vidal')
      expect((await pressMakeFinal(member, final)).status()).toBe(200)
      await expectEndedRuns(executeQuery, 'postgres', 1)
      const draft = await draftFor(member, 'Boulangerie Petit')

      // WHEN: each of them tries to number the draft, then to change the final invoice
      await expectNumberOutOfReach({ member, owner, draft, final })

      // THEN: the final invoice is still 41, and the draft still has no number
      await expectNumbersFollow(executeQuery, 41, 1)
      expect((await storedInvoices(executeQuery)).map((invoice) => invoice.status)).toEqual([
        'final',
        'draft',
      ])
    }
  )

  test(
    'APP-TABLES-RULES-055: a rule exempting the role of the account an automation runs as lets that automation alone make an invoice final, and refuses the owner writing the number herself',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: the numbering runs as an account of the `numbering` role, the
      // only one the rule on final invoices does not bind
      await startServerWithSchema(numberedByTheAppAlone)
      await seedSettings(executeQuery, mockServer.getApiUrl('rates'))
      const account = await createAuthenticatedMember({ email: NUMBERING_ACCOUNT })
      await asNumberingAccount(executeQuery, 'postgres', account.user.id)
      await createAuthenticatedAdmin({ email: 'claire.vidal@example.com' })

      // WHEN: she writes the number herself, then presses "Make final" instead
      // THEN: the first writes nothing, and the second numbers the invoice
      await expectOnlyTheAppNumbers({ owner: request, executeQuery, dialect: 'postgres' })
    }
  )

  // One regression on both engines.
  eachDialect('APP-TABLES-RULES-TRANSITION-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-RULES-TRANSITION-REGRESSION: an invoice moves draft → validated → paid, can be cancelled from anywhere, and takes its number as it is made final',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        mockServer,
      }) => {
        test.setTimeout(240_000)
        // Boot 1: the status flow serves 010 to 014
        await startServerWithSchema(flowApp(), { databaseEngine: dialect })
        await executeQuery(SEED_INVOICES)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        await test.step('APP-TABLES-RULES-010: a listed move is saved, an unlisted one refused', async () => {
          await expectFlowRefusal(await moveTo(request, 101, 'paid'))
          expect((await moveTo(request, 101, 'validated')).status()).toBe(200)
          expect((await moveTo(request, 101, 'paid')).status()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-012: a write that keeps the status is saved', async () => {
          const response = await request.patch('/api/tables/invoices/records/103', {
            data: { fields: { customer: 'Boulangerie Petit & Fils', status: 'paid' } },
          })
          expect(response.status(), await response.text()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-011: * leads to cancelled from any value, empty included', async () => {
          await expectFlowRefusal(await moveTo(request, 104, 'paid'))
          expect((await moveTo(request, 104, 'cancelled')).status()).toBe(200)
          expect((await moveTo(request, 103, 'cancelled')).status()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-013: a create must start on an initial value', async () => {
          const draft = await request.post('/api/tables/invoices/records', {
            data: { fields: { number: 'F-2026-0201', status: 'draft' } },
          })
          expect(draft.status(), await draft.text()).toBe(201)
          const validated = await request.post('/api/tables/invoices/records', {
            data: { fields: { number: 'F-2026-0202', status: 'validated' } },
          })
          await expectFlowRefusal(validated)
        })

        await test.step('APP-TABLES-RULES-014: sovrium validate refuses a text field, a stray value and a default outside initial', async () => {
          await expectValidateRefusal(
            flowApp({ ...statusFlow, field: 'number', initial: undefined } as BusinessRule),
            /moves "number", which is a single-line-text field/
          )
          await expectValidateRefusal(
            flowApp({
              ...statusFlow,
              allow: [...statusFlow.allow, { from: 'paid', to: ['archived'] }],
            }),
            /names "archived" in allow\[\]\.to/
          )
          await expectValidateRefusal(
            flowApp({ ...statusFlow, initial: ['validated'] }),
            /defaults to "draft", which initial does not allow/
          )
        })

        // Boot 2: the invoices numbered as they are made final serve 053 and 054
        await startServerWithSchema(numberedBilling, {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        await seedSettings(executeQuery, mockServer.getApiUrl('rates'))
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
        const margaux = await sessionOf(request)
        await createAuthenticatedMember({ email: 'hugo.bernard@example.com' })
        const hugo = await sessionOf(request)

        await test.step('APP-TABLES-RULES-053: numbers given as invoices are made final follow one another', async () => {
          await expectGaplessMonth({ margaux, hugo, executeQuery, mockServer, dialect })
        })

        await test.step('APP-TABLES-RULES-054: nobody numbers a draft, and a final invoice stays as it is', async () => {
          await createAuthenticatedAdmin({ email: 'claire.vidal@example.com' })
          const final = await invoiceFor(executeQuery, 'Vidal')
          await expectNumberOutOfReach({
            member: margaux,
            owner: await sessionOf(request),
            draft: await draftFor(margaux, 'Boulangerie Petit'),
            final: String(final?.id),
          })
          await expectNumbersFollow(executeQuery, 41, 8)
        })

        // Boot 3: the numbering runs as the one account the rule on final
        // invoices does not bind
        await startServerWithSchema(numberedByTheAppAlone, {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        await seedSettings(executeQuery, mockServer.getApiUrl('rates'))

        await test.step('APP-TABLES-RULES-055: the automation running as the exempt role alone makes an invoice final', async () => {
          const account = await createAuthenticatedMember({ email: NUMBERING_ACCOUNT })
          await asNumberingAccount(executeQuery, dialect, account.user.id)
          await createAuthenticatedAdmin({ email: 'claire.vidal@example.com' })
          await expectOnlyTheAppNumbers({ owner: request, executeQuery, dialect })
        })
      }
    )
  })
})
