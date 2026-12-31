/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for read-only webhook runs: counted, not kept
 *
 * User Story: US-AUTOMATIONS-READ-ONLY-RUNS
 * Source: docs/user-stories/as-developer/automations/read-only-runs.md
 * Contract: src/domain/models/api/admin/automations/pause.ts (`unkeptRuns24h`)
 *
 * Each criterion asserting an ABSENCE (a run not listed) pairs it with a
 * positive control in the same test (a writing run IS listed), so none of
 * them passes on a server that keeps nothing at all.
 *
 * Every caller here is an administrator, who reads every run: what is not
 * listed was not kept, not hidden from her.
 */

test.use({ serverMode: 'inprocess' })

/** A record list of the open invoices, the read every read model below makes. */
const listInvoices = {
  name: 'listInvoices',
  type: 'record' as const,
  operator: 'list' as const,
  props: { table: 'invoices', fields: ['client', 'amount'] },
}

/** A webhook answer with this status. */
const answer = (status: number) => ({
  name: 'answer',
  type: 'webhook' as const,
  operator: 'response' as const,
  props: { status, body: { client: '{{steps.listInvoices.records.0.fields.client}}' } },
})

/** A signed-in GET webhook, with the history level the trigger declares, if any. */
const readTrigger = (history?: 'full' | 'none') => ({
  type: 'webhook' as const,
  method: 'GET' as const,
  auth: { type: 'session' as const },
  ...(history === undefined ? {} : { history }),
})

const LEDGER_APP = {
  name: 'ledger-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'visits',
      fields: [{ id: 1, name: 'page', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: 'authenticated' as const },
    },
  ],
  automations: [
    // Read-only, answering 200: counted, not kept
    { name: 'open-invoices', trigger: readTrigger(), actions: [listInvoices, answer(200)] },
    // Read-only, answering 404 by choice: counted as a client error, not kept
    { name: 'invoice-lookup', trigger: readTrigger(), actions: [listInvoices, answer(404)] },
    // Writes a record: kept
    {
      name: 'log-visit',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        auth: { type: 'session' as const },
      },
      actions: [
        {
          name: 'recordVisit',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'visits', data: { page: '/invoices' } },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 200, body: { logged: true } },
        },
      ],
    },
    // Read-only, its code step throws: a failure, kept
    {
      name: 'invoices-broken',
      trigger: readTrigger(),
      actions: [
        listInvoices,
        {
          name: 'summarise',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute() { throw new Error('The ledger is offline') }",
          },
        },
        answer(200),
      ],
    },
    // Read-only, answering 503: a failure, kept
    { name: 'invoices-unavailable', trigger: readTrigger(), actions: [listInvoices, answer(503)] },
    // Read-only, but its trigger declares history: full: kept
    {
      name: 'invoices-audited',
      trigger: readTrigger('full'),
      actions: [listInvoices, answer(200)],
    },
    // Read-only, its trigger declares history: none: counted
    { name: 'invoices-quiet', trigger: readTrigger('none'), actions: [listInvoices, answer(200)] },
    // Computes and answers, reads no record: kept
    {
      name: 'invoice-total-preview',
      trigger: readTrigger(),
      actions: [
        {
          name: 'preview',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { total: 1250 + 980 } }' },
        },
        answer(200),
      ],
    },
    // Reads records but has no answer step, so its default answer names the run: kept
    { name: 'open-invoices-unanswered', trigger: readTrigger(), actions: [listInvoices] },
  ],
}

const ROSA = {
  name: 'Rosa Lemaire',
  email: 'rosa.lemaire@ledger-desk.example',
  password: 'Ledger-Desk-2026!',
} as const

/** One kept run, as the runs API lists it. */
interface ListedRun {
  readonly id: string
  readonly automationName: string
  readonly status: string
}

/** The runs the history keeps for one automation, newest first. */
const keptRuns = async (
  request: APIRequestContext,
  automationName: string
): Promise<readonly ListedRun[]> => {
  const response = await request.get(
    `/api/automations/runs?${new URLSearchParams({ automationName }).toString()}`
  )
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly runs: readonly ListedRun[] }).runs
}

/** The counted-not-kept tally the admin catalog reports for one automation. */
interface UnkeptRuns {
  readonly count: number
  readonly clientErrors: number
  readonly averageMs: number
  readonly slowestMs: number
}

const unkeptRunsOf = async (
  request: APIRequestContext,
  name: string
): Promise<UnkeptRuns | undefined> => {
  const response = await request.get('/api/admin/automations')
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as {
    readonly items: readonly { readonly name: string; readonly unkeptRuns24h?: UnkeptRuns }[]
  }
  const item = items.find((entry) => entry.name === name)
  expect(item, `the catalog lists ${name}`).toBeDefined()
  return item!.unkeptRuns24h
}

/** Call a read model and return its status. */
const callReadModel = async (request: APIRequestContext, name: string): Promise<number> =>
  (await request.get(`/api/automations/${name}/webhook`)).status()

/** Boot the ledger with one invoice and sign Rosa, an administrator, in. */
const openLedger = async (
  startServerWithSchema: (app: typeof LEDGER_APP) => Promise<unknown>,
  executeQuery: (sql: string) => Promise<unknown>,
  createAuthenticatedAdmin: (data: typeof ROSA) => Promise<unknown>
): Promise<void> => {
  await startServerWithSchema(LEDGER_APP)
  await executeQuery(`INSERT INTO invoices (client, amount) VALUES ('Atelier Morel', 1250.00)`)
  await createAuthenticatedAdmin(ROSA)
}

/**
 * API-AUTOMATION-READ-RUNS-006: a run that reads no record, and a run with no
 * answer step, are kept; the second's answer names a run the history opens.
 */
const expectComputingAndUnansweredRunsKept = async (request: APIRequestContext): Promise<void> => {
  // WHEN: a page asks for a computed total, and for the open invoices from an
  // automation that answers nothing of its own
  expect(await callReadModel(request, 'invoice-total-preview')).toBe(200)
  const unanswered = await request.get('/api/automations/open-invoices-unanswered/webhook')
  expect(unanswered.status()).toBe(200)
  const { id } = (await unanswered.json()) as { readonly id?: string }

  // THEN: the run that read no record is in the history
  await expect.poll(async () => (await keptRuns(request, 'invoice-total-preview')).length).toBe(1)

  // AND: so is the unanswered run, under the id its answer named, and it opens
  await expect
    .poll(async () => (await keptRuns(request, 'open-invoices-unanswered')).map((run) => run.id))
    .toEqual([id])
  expect((await request.get(`/api/automations/runs/${String(id)}`)).status()).toBe(200)

  // AND (control): the read model beside them is still counted, not kept
  expect(await callReadModel(request, 'open-invoices')).toBe(200)
  expect(await keptRuns(request, 'open-invoices')).toEqual([])
}

test.describe('US-AUTOMATIONS-READ-ONLY-RUNS: a webhook run that only reads is counted, not kept', () => {
  test(
    'API-AUTOMATION-READ-RUNS-001: a webhook run that only reads and answers 200 leaves no row in the run history, while a webhook run that writes a record is listed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, one invoice, and Rosa, an administrator, signed in
      await openLedger(startServerWithSchema, executeQuery, createAuthenticatedAdmin)

      // WHEN: a page reads the open invoices twice, and a visit is logged once
      expect(await callReadModel(request, 'open-invoices')).toBe(200)
      expect(await callReadModel(request, 'open-invoices')).toBe(200)
      expect(
        (await request.post('/api/automations/log-visit/webhook', { data: {} })).status()
      ).toBe(200)

      // THEN (control): the writing run is in the history
      await expect.poll(async () => (await keptRuns(request, 'log-visit')).length).toBe(1)

      // AND: neither read-only run is
      expect(await keptRuns(request, 'open-invoices')).toEqual([])
    }
  )

  test(
    'API-AUTOMATION-READ-RUNS-002: after three read-only runs, two answering 200 and one 404, the admin catalog counts 3 runs, one client error, and an average no slower than the slowest',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, one invoice, and Rosa signed in
      await openLedger(startServerWithSchema, executeQuery, createAuthenticatedAdmin)

      // WHEN: the open invoices are read twice and an unknown invoice is looked up once
      expect(await callReadModel(request, 'open-invoices')).toBe(200)
      expect(await callReadModel(request, 'open-invoices')).toBe(200)
      expect(await callReadModel(request, 'invoice-lookup')).toBe(404)

      // THEN: the catalog reports the two read models' counted runs
      await expect.poll(async () => (await unkeptRunsOf(request, 'open-invoices'))?.count).toBe(2)
      const openInvoices = await unkeptRunsOf(request, 'open-invoices')
      expect(openInvoices?.clientErrors).toBe(0)
      expect(openInvoices!.averageMs).toBeGreaterThan(0)
      expect(openInvoices!.averageMs).toBeLessThanOrEqual(openInvoices!.slowestMs)
      const lookup = await unkeptRunsOf(request, 'invoice-lookup')
      expect(lookup).toMatchObject({ count: 1, clientErrors: 1 })

      // AND: an automation that ran nothing carries no tally
      expect(await unkeptRunsOf(request, 'invoices-audited')).toBeUndefined()
    }
  )

  test(
    'API-AUTOMATION-READ-RUNS-003: a read-only webhook run whose code step throws is kept with its steps and error, and one answering 500 is kept too',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, one invoice, and Rosa signed in
      await openLedger(startServerWithSchema, executeQuery, createAuthenticatedAdmin)

      // WHEN: the read model whose code throws runs, and the one answering 503 runs
      await callReadModel(request, 'invoices-broken')
      expect(await callReadModel(request, 'invoices-unavailable')).toBe(503)

      // AND (control): a read-only run that succeeds is not kept
      expect(await callReadModel(request, 'open-invoices')).toBe(200)

      // THEN: the failed run is kept, with its steps and its error
      await expect.poll(async () => (await keptRuns(request, 'invoices-broken')).length).toBe(1)
      const [broken] = await keptRuns(request, 'invoices-broken')
      expect(broken!.status).toBe('failed')
      const detail = await request.get(`/api/automations/runs/${broken!.id}`)
      expect(detail.status()).toBe(200)
      const body = await detail.text()
      expect(body).toContain('The ledger is offline')
      expect(body).toContain('summarise')

      // AND: the run answering 503 is kept too
      await expect
        .poll(async () => (await keptRuns(request, 'invoices-unavailable')).length)
        .toBe(1)

      // AND: the successful read-only run is not
      expect(await keptRuns(request, 'open-invoices')).toEqual([])
    }
  )

  test(
    'API-AUTOMATION-READ-RUNS-004: a webhook trigger that declares history full keeps each of its read-only runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, one invoice, and Rosa signed in
      await openLedger(startServerWithSchema, executeQuery, createAuthenticatedAdmin)

      // WHEN: the audited read model and the undeclared one each run twice
      for (const name of [
        'invoices-audited',
        'invoices-audited',
        'open-invoices',
        'open-invoices',
      ]) {
        expect(await callReadModel(request, name)).toBe(200)
      }

      // THEN: the audited read model keeps both runs, completed
      await expect.poll(async () => (await keptRuns(request, 'invoices-audited')).length).toBe(2)
      for (const run of await keptRuns(request, 'invoices-audited')) {
        expect(run.status).toBe('completed')
      }

      // AND (control): the read model declaring nothing keeps none
      expect(await keptRuns(request, 'open-invoices')).toEqual([])
    }
  )

  test(
    'API-AUTOMATION-READ-RUNS-005: the successful runs of a trigger declaring history none are counted, and the overview counts every counted run among its routine runs of the last 24 hours',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, one invoice, and Rosa signed in
      await openLedger(startServerWithSchema, executeQuery, createAuthenticatedAdmin)

      // WHEN: the quiet read model runs three times and the undeclared one twice
      for (const name of [
        'invoices-quiet',
        'invoices-quiet',
        'invoices-quiet',
        'open-invoices',
        'open-invoices',
      ]) {
        expect(await callReadModel(request, name)).toBe(200)
      }

      // THEN: the quiet read model's runs are counted, though none is kept
      await expect.poll(async () => (await unkeptRunsOf(request, 'invoices-quiet'))?.count).toBe(3)
      expect(await keptRuns(request, 'invoices-quiet')).toEqual([])

      // AND: the overview counts the five counted runs among its routine runs
      const overview = await request.get('/api/admin/automations/overview?period=24h')
      expect(overview.status()).toBe(200)
      const { totals } = (await overview.json()) as {
        readonly totals: { readonly routine_runs_24h: number }
      }
      expect(totals.routine_runs_24h).toBeGreaterThanOrEqual(5)
    }
  )

  test(
    'API-AUTOMATION-READ-RUNS-006: a webhook run whose code step only computes and reads no record is kept, and so is a run that reads records but has no answer step, whose answer names a run the run history opens',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, one invoice, and Rosa signed in
      await openLedger(startServerWithSchema, executeQuery, createAuthenticatedAdmin)

      // WHEN: the computing and the unanswered automations each run once
      // THEN: both runs are kept, and the unanswered run's id opens it
      await expectComputingAndUnansweredRunsKept(request)
    }
  )

  test(
    'API-AUTOMATION-READ-RUNS-REGRESSION: a page read model is counted, its failures kept, and an explicit history level obeyed',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await openLedger(startServerWithSchema, executeQuery, createAuthenticatedAdmin)
      for (const name of [
        'open-invoices',
        'open-invoices',
        'invoice-lookup',
        'invoices-broken',
        'invoices-unavailable',
        'invoices-audited',
        'invoices-quiet',
      ]) {
        await callReadModel(request, name)
      }
      expect(
        (await request.post('/api/automations/log-visit/webhook', { data: {} })).status()
      ).toBe(200)
      await expect.poll(async () => (await keptRuns(request, 'log-visit')).length).toBe(1)

      await test.step('API-AUTOMATION-READ-RUNS-001: a read-only run is not kept, a writing run is', async () => {
        expect(await keptRuns(request, 'open-invoices')).toEqual([])
      })

      await test.step('API-AUTOMATION-READ-RUNS-002: the catalog counts the runs and the 4xx answers', async () => {
        await expect.poll(async () => (await unkeptRunsOf(request, 'open-invoices'))?.count).toBe(2)
        expect(await unkeptRunsOf(request, 'invoice-lookup')).toMatchObject({
          count: 1,
          clientErrors: 1,
        })
      })

      await test.step('API-AUTOMATION-READ-RUNS-003: failures are kept in full', async () => {
        await expect.poll(async () => (await keptRuns(request, 'invoices-broken')).length).toBe(1)
        await expect
          .poll(async () => (await keptRuns(request, 'invoices-unavailable')).length)
          .toBe(1)
      })

      await test.step('API-AUTOMATION-READ-RUNS-004: history full keeps the read-only run', async () => {
        await expect.poll(async () => (await keptRuns(request, 'invoices-audited')).length).toBe(1)
      })

      await test.step('API-AUTOMATION-READ-RUNS-005: history none is counted, and the overview counts it', async () => {
        await expect
          .poll(async () => (await unkeptRunsOf(request, 'invoices-quiet'))?.count)
          .toBe(1)
        const overview = await request.get('/api/admin/automations/overview?period=24h')
        const { totals } = (await overview.json()) as {
          readonly totals: { readonly routine_runs_24h: number }
        }
        expect(totals.routine_runs_24h).toBeGreaterThanOrEqual(4)
      })

      await test.step('API-AUTOMATION-READ-RUNS-006: a run that reads nothing, or answers nothing of its own, is kept', async () => {
        await expectComputingAndUnansweredRunsKept(request)
      })
    }
  )
})
