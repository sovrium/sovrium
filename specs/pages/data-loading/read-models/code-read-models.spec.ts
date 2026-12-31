/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for code read models: a read the declaration cannot say, written
 * as code that can only read.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/read-models/code-read-models.md
 *   → US-PAGES-DATA-LOADING-READ-MODELS-CODE-READ-MODELS
 * Schema: src/domain/models/app/read-models/read-model-code.ts (kind `code`)
 * Wire contract: src/domain/models/api/tables/read-models.ts
 *
 * Every refusal has its positive control: a write or an outside call the
 * SAME app makes from an ordinary automation succeeds, so a refusal cannot
 * pass because the action was impossible anyway; a run the history should
 * not keep is paired with one it does keep.
 *
 * Boots: the support desk (001 to 009, 013, 015, 016), and a desk whose code
 * does not type-check, spawned because the boot refusal is the subject (010).
 * The rest of 010, and 014, run `sovrium validate` and boot nothing. The
 * village board (011, 012) is spawned: the ceiling on code runs at once is an
 * operator's environment variable, read at boot.
 */

// ─── The support desk ───────────────────────────────────────────────────────

/** Code for `account-health`: open tickets of one account, and a verdict. */
const ACCOUNT_HEALTH_CODE = `async function execute(context) {
  const tickets = await context.actions.record.list({
    table: 'tickets',
    filter: { conditions: [{ field: 'account', operator: 'equals', value: context.params.account }] },
  })
  const open = tickets.records.filter((ticket) => ticket.status !== 'closed').length
  return { account: context.params.account, open_tickets: open, health: open > 1 ? 'at risk' : 'healthy' }
}`

/** Code for `ticket-notes`: each ticket the reader may read, with its internal note. */
const TICKET_NOTES_CODE = `async function execute(context) {
  const tickets = await context.actions.record.list({ table: 'tickets', sort: [{ field: 'subject' }] })
  return tickets.records.map((ticket) => ({ subject: ticket.subject, internal_note: ticket.internal_note }))
}`

const SUPPORT_APP = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'accounts',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'tickets',
      fields: [
        { name: 'subject', type: 'single-line-text' },
        {
          name: 'account',
          type: 'relationship',
          relatedTable: 'accounts',
          relationType: 'many-to-one',
        },
        { name: 'status', type: 'single-line-text' },
        { name: 'assignee', type: 'user' },
        { name: 'internal_note', type: 'single-line-text' },
        {
          name: 'account_name',
          type: 'lookup',
          relationshipField: 'account',
          relatedField: 'name',
        },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'internal_note', read: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.id' } },
      },
    },
    {
      name: 'payroll',
      fields: [{ name: 'salary', type: 'integer' }],
      permissions: { read: ['admin'] },
    },
  ],
  readModels: [
    {
      name: 'account-health',
      kind: 'code',
      params: [{ name: 'account', type: 'id', required: true }],
      reads: ['tickets'],
      code: ACCOUNT_HEALTH_CODE,
    },
    {
      name: 'ticket-notes',
      kind: 'code',
      reads: ['tickets'],
      code: TICKET_NOTES_CODE,
    },
    {
      name: 'accounts-list',
      kind: 'code',
      reads: ['accounts'],
      code: `async function execute(context) {
  const accounts = await context.actions.record.list({ table: 'accounts', sort: [{ field: 'name' }] })
  return accounts.records.map((account) => ({ name: account.name }))
}`,
    },
    {
      name: 'create-on-read',
      kind: 'code',
      reads: ['accounts'],
      code: `async function execute(context) {
  // Past the type check on purpose: the run-time wall is the subject
  const actions = context.actions as any
  await actions.record.create({ table: 'accounts', data: { name: 'Planted by a read' } })
  return []
}`,
    },
    {
      name: 'call-partner',
      kind: 'code',
      params: [{ name: 'url', type: 'text', required: true }],
      reads: ['accounts'],
      code: `async function execute(context) {
  const actions = context.actions as any
  await actions.http.get({ url: context.params.url, timeout: 5000 })
  return []
}`,
    },
    {
      name: 'ask-ai',
      kind: 'code',
      reads: ['accounts'],
      code: `async function execute(context) {
  const actions = context.actions as any
  await actions.ai.generate({ prompt: 'Summarise the accounts' })
  return []
}`,
    },
    {
      name: 'sneaky-reads',
      kind: 'code',
      reads: ['accounts'],
      code: `async function execute(context) {
  const tickets = await context.actions.record.list({ table: 'tickets' })
  return [{ tickets: tickets.records.length }]
}`,
    },
    {
      name: 'payroll-total',
      kind: 'code',
      reads: ['payroll'],
      code: `async function execute(context) {
  throw new Error('payroll-total ran for a reader who may not read payroll')
}`,
    },
    {
      name: 'ticket-accounts',
      kind: 'code',
      reads: ['tickets'],
      code: `async function execute(context) {
  const tickets = await context.actions.record.list({ table: 'tickets', sort: [{ field: 'subject' }] })
  return tickets.records.map((ticket) => ({ subject: ticket.subject, account_name: ticket.account_name }))
}`,
    },
    {
      name: 'reads-everything',
      kind: 'code',
      reads: ['accounts'],
      code: `async function execute(context) {
  for (let read = 0; read < 101; read += 1) {
    await context.actions.record.list({ table: 'accounts' })
  }
  return []
}`,
    },
    {
      name: 'broken-scoring',
      kind: 'code',
      reads: ['accounts'],
      code: `async function execute(context) {
  throw new Error('The scoring rule divides by the number of open tickets')
}`,
    },
    {
      name: 'tickets-since',
      kind: 'code',
      params: [{ name: 'since', type: 'date', required: true }],
      reads: ['tickets'],
      code: `async function execute(context) {
  throw new Error('tickets-since ran with an unchecked param')
}`,
    },
  ],
  automations: [
    {
      name: 'ping-partner',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'ping',
          type: 'code',
          operator: 'runTypescript',
          props: {
            inputData: { url: '{{trigger.data.body.url}}' },
            code: `async function execute(context) {
  await context.actions.http.get({ url: context.inputData.url, timeout: 5000 })
  return { pinged: true }
}`,
          },
        },
      ],
    },
  ],
} as const satisfies AppEncoded

const ADA = { email: 'ada@desk.example', password: 'DeskAdmin123!', name: 'Ada Brandt' }
const MAX = { email: 'max@desk.example', password: 'DeskMember123!', name: 'Max Okafor' }

interface AuthResult {
  readonly user: { readonly id: string }
}

interface DeskFixtures {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (app: typeof SUPPORT_APP) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: typeof ADA) => Promise<AuthResult>
  readonly createAuthenticatedMember: (data: typeof MAX) => Promise<AuthResult>
}

/** Store rows as the signed-in admin and expect them stored. */
const createAll = async (
  request: APIRequestContext,
  table: string,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<void> => {
  const response = await request.post(`/api/tables/${table}/records/batch`, {
    data: { records: rows.map((fields) => ({ fields })) },
  })
  expect(response.status(), await response.text()).toBe(201)
}

/**
 * Boot the desk, create Max (member) then Ada (admin), and store the desk as
 * Ada, who stays signed in. Northwind (1) has two open tickets, one Max's;
 * Umbra (2) one closed ticket, Max's.
 */
const bootDesk = async (fixtures: DeskFixtures): Promise<void> => {
  await fixtures.startServerWithSchema(SUPPORT_APP)
  const max = await fixtures.createAuthenticatedMember(MAX)
  const ada = await fixtures.createAuthenticatedAdmin(ADA)
  const { request } = fixtures
  await createAll(request, 'accounts', [{ name: 'Northwind' }, { name: 'Umbra' }])
  await createAll(request, 'tickets', [
    {
      subject: 'Invoice PDF is blank',
      account: 1,
      status: 'open',
      assignee: max.user.id,
      internal_note: 'Customer is on the legacy plan',
    },
    {
      subject: 'Login loops on Safari',
      account: 1,
      status: 'open',
      assignee: ada.user.id,
      internal_note: 'Escalated to engineering',
    },
    {
      subject: 'Export times out',
      account: 2,
      status: 'closed',
      assignee: max.user.id,
      internal_note: 'Fixed by the March release',
    },
  ])
  await createAll(request, 'payroll', [{ salary: 98_000 }])
}

// ─── Helpers ────────────────────────────────────────────────────────────────

type SignIn = (data: { readonly email: string; readonly password: string }) => Promise<unknown>

const readModel = (
  request: APIRequestContext,
  name: string,
  query: Readonly<Record<string, string>> = {}
): Promise<APIResponse> => {
  const search = new URLSearchParams(query).toString()
  return request.get(`/api/read-models/${name}${search ? `?${search}` : ''}`)
}

const rowsOf = async (response: APIResponse): Promise<ReadonlyArray<Record<string, unknown>>> => {
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { rows: ReadonlyArray<Record<string, unknown>> }).rows
}

interface ListedRun {
  readonly id: string | number
  readonly status: string
  readonly occurrences?: number
}

/** The runs the history keeps under one name, newest first. */
const keptRuns = async (
  request: APIRequestContext,
  name: string
): Promise<readonly ListedRun[]> => {
  const response = await request.get(
    `/api/automations/runs?${new URLSearchParams({ automationName: name }).toString()}`
  )
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly runs: readonly ListedRun[] }).runs
}

/** The one failed run kept under `name`, and its detail as text. */
const failedRunDetail = async (request: APIRequestContext, name: string): Promise<string> => {
  await expect.poll(async () => (await keptRuns(request, name)).length).toBe(1)
  const [run] = await keptRuns(request, name)
  expect(run!.status).toBe('failed')
  const detail = await request.get(`/api/automations/runs/${String(run!.id)}`)
  expect(detail.status()).toBe(200)
  return detail.text()
}

/** The accounts as the records API answers them, by name. */
const accountNames = async (request: APIRequestContext): Promise<readonly string[]> => {
  const response = await request.get('/api/tables/accounts/records')
  expect(response.status()).toBe(200)
  return (
    (await response.json()) as { readonly records: ReadonlyArray<{ fields: { name: string } }> }
  ).records
    .map((record) => record.fields.name)
    .toSorted()
}

// ─── Criteria on the desk (Ada, an admin, is signed in) ─────────────────────

/** API-READ-MODELS-CODE-001 */
const expectCodeRowsAnswered = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads Northwind's health, and the list of accounts
  const health = await rowsOf(await readModel(request, 'account-health', { account: '1' }))
  const accounts = await rowsOf(await readModel(request, 'accounts-list'))

  // THEN: the single object is one row, the list is the rows
  expect(health).toEqual([{ account: 1, open_tickets: 2, health: 'at risk' }])
  expect(accounts).toEqual([{ name: 'Northwind' }, { name: 'Umbra' }])
}

/** API-READ-MODELS-CODE-002 */
const expectCodeReadsAsTheReader = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Max, a member assigned one of Northwind's tickets, reads the same
  await signIn(MAX)
  const health = await rowsOf(await readModel(request, 'account-health', { account: '1' }))
  const notes = await rowsOf(await readModel(request, 'ticket-notes'))

  // THEN: the code saw only his tickets, and never their internal note
  expect(health).toEqual([{ account: 1, open_tickets: 1, health: 'healthy' }])
  expect(notes.map((row) => row['subject'])).toEqual(['Export times out', 'Invoice PDF is blank'])
  for (const row of notes) expect(Object.keys(row)).not.toContain('internal_note')
  expect(JSON.stringify(notes)).not.toContain('legacy plan')

  // AND: Ada's answer, the control, carries every ticket and its note
  await signIn(ADA)
  const adaNotes = await rowsOf(await readModel(request, 'ticket-notes'))
  expect(adaNotes).toHaveLength(3)
  expect(JSON.stringify(adaNotes)).toContain('legacy plan')
}

/** API-READ-MODELS-CODE-003 */
const expectWriteRefused = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads the read model whose code creates an account
  const response = await readModel(request, 'create-on-read')

  // THEN: it answers the sanitised 500, and no account was planted
  expect(response.status()).toBe(500)
  expect(await accountNames(request)).toEqual(['Northwind', 'Umbra'])

  // AND: the kept run names the refused action
  const detail = await failedRunDetail(request, 'create-on-read')
  expect(detail).toContain('record.create')
  expect(detail).toContain('read model')

  // AND: Ada can create an account herself (the action was possible, the read model refused it)
  const created = await request.post('/api/tables/accounts/records', {
    data: { fields: { name: 'Kestrel' } },
  })
  expect(created.status(), await created.text()).toBe(201)
}

/** API-READ-MODELS-CODE-004 */
const expectOutsideAndAiCallsRefused = async (
  request: APIRequestContext,
  partnerUrl: string,
  partnerRequests: () => Promise<ReadonlyArray<{ readonly path: string }>>
): Promise<void> => {
  // WHEN: Ada reads the read model calling a partner, and the one asking an AI
  const http = await readModel(request, 'call-partner', { url: partnerUrl })
  const ai = await readModel(request, 'ask-ai')

  // THEN: both fail, naming the refused action
  expect(http.status()).toBe(500)
  expect(ai.status()).toBe(500)
  expect(await failedRunDetail(request, 'call-partner')).toContain('http.get')
  expect(await failedRunDetail(request, 'ask-ai')).toContain('ai.generate')

  // AND: the partner was never reached by the read model …
  const path = new URL(partnerUrl).pathname
  expect((await partnerRequests()).filter((r) => r.path.endsWith(path))).toHaveLength(0)

  // … while an ordinary automation of the same app reaches it (the control)
  const pinged = await request.post('/api/automations/ping-partner/webhook', {
    data: { url: partnerUrl },
  })
  expect(pinged.status(), await pinged.text()).toBeLessThan(300)
  await expect
    .poll(async () => (await partnerRequests()).filter((r) => r.path.endsWith(path)).length)
    .toBe(1)
}

/** API-READ-MODELS-CODE-005 */
const expectUndeclaredReadFails = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads the read model declaring the accounts but reading the tickets
  const response = await readModel(request, 'sneaky-reads')

  // THEN: the run fails, naming the table it did not declare
  expect(response.status()).toBe(500)
  expect(await response.text()).not.toContain('Invoice PDF')
  expect(await failedRunDetail(request, 'sneaky-reads')).toContain('tickets')
}

/** API-READ-MODELS-CODE-006 */
const expectNoReadableTableIs404WithoutRunning = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Max reads the read model over payroll, which he may not read
  await signIn(MAX)
  const response = await readModel(request, 'payroll-total')
  const unknown = await readModel(request, 'no-such-read-model')

  // THEN: it is the 404 of an unknown name …
  expect(response.status()).toBe(404)
  expect(await response.json()).toEqual(await unknown.json())

  // … and its code never ran: no failed run was kept
  await signIn(ADA)
  expect(await keptRuns(request, 'payroll-total')).toEqual([])
}

/** API-READ-MODELS-CODE-007 */
const expectParamCheckedBeforeRunning = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads the tickets since « yesterday »
  const response = await readModel(request, 'tickets-since', { since: 'yesterday' })

  // THEN: refused 400 naming the param, and the code (which would throw) never ran
  expect(response.status()).toBe(400)
  expect(((await response.json()) as { param: string }).param).toBe('since')
  expect(await keptRuns(request, 'tickets-since')).toEqual([])
}

/** API-READ-MODELS-CODE-008 */
const expectSuccessCountedFailureKept = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads a healthy read model three times, and a failing one once
  for (let read = 0; read < 3; read += 1) {
    await rowsOf(await readModel(request, 'accounts-list'))
  }
  expect((await readModel(request, 'sneaky-reads')).status()).toBe(500)

  // THEN: the failure is listed under the read model's name with its error …
  await expect.poll(async () => (await keptRuns(request, 'sneaky-reads')).length).toBeGreaterThan(0)

  // … and not one of the successful runs is
  expect(await keptRuns(request, 'accounts-list')).toEqual([])
}

/** API-READ-MODELS-CODE-009 */
const expectChangeReadNextTime = async (request: APIRequestContext): Promise<void> => {
  // GIVEN: Northwind's health as it stands
  expect(await rowsOf(await readModel(request, 'account-health', { account: '1' }))).toEqual([
    { account: 1, open_tickets: 2, health: 'at risk' },
  ])

  // WHEN: Ada closes Northwind's Safari ticket
  const closed = await request.patch('/api/tables/tickets/records/2', {
    data: { fields: { status: 'closed' } },
  })
  expect(closed.status(), await closed.text()).toBe(200)

  // THEN: the next read answers the change
  expect(await rowsOf(await readModel(request, 'account-health', { account: '1' }))).toEqual([
    { account: 1, open_tickets: 1, health: 'healthy' },
  ])
}

/** API-READ-MODELS-CODE-013 */
const expectRepeatedFailureKeptOnce = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads the read model whose code throws, three times in the hour
  for (let read = 0; read < 3; read += 1) {
    expect((await readModel(request, 'broken-scoring')).status()).toBe(500)
  }

  // THEN: the history keeps one run of that failure, saying it happened three times
  await expect
    .poll(async () => (await keptRuns(request, 'broken-scoring')).map((run) => run.occurrences))
    .toEqual([3])

  // AND: a failure of another read model is kept on its own (the control)
  expect((await readModel(request, 'sneaky-reads')).status()).toBe(500)
  await expect
    .poll(async () => (await keptRuns(request, 'sneaky-reads')).map((run) => run.occurrences))
    .toEqual([1])
}

/** The tables an answer's `X-Sovrium-Read-Set` names, sorted. */
const readSetTables = (response: APIResponse): readonly string[] => {
  const raw = response.headers()['x-sovrium-read-set']
  expect(raw, 'no X-Sovrium-Read-Set on the answer').toBeDefined()
  return (JSON.parse(raw as string) as { tables: ReadonlyArray<{ table: string }> }).tables
    .map((entry) => entry.table)
    .toSorted()
}

/** API-READ-MODELS-CODE-015 */
const expectLookupTargetInReadSet = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads the tickets with their account's name, a lookup into the accounts
  const before = await readModel(request, 'ticket-accounts')
  expect(JSON.stringify(await rowsOf(before))).toContain('"Northwind"')

  // THEN: its read set names the accounts beside the tickets, though the code names only the tickets
  expect(readSetTables(before)).toEqual(['accounts', 'tickets'])

  // WHEN: Ada renames Northwind, a write to the accounts only
  const renamed = await request.patch('/api/tables/accounts/records/1', {
    data: { fields: { name: 'Northwind Traders' } },
  })
  expect(renamed.status(), await renamed.text()).toBe(200)

  // THEN: the next read answers the new name
  expect(JSON.stringify(await rowsOf(await readModel(request, 'ticket-accounts')))).toContain(
    'Northwind Traders'
  )
}

/** API-READ-MODELS-CODE-016 */
const expectLimitAnsweredAsACrashAndNamedToTheOperator = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Ada reads the read model making 101 record reads, and the one whose code throws
  const limit = await readModel(request, 'reads-everything')
  const crash = await readModel(request, 'broken-scoring')

  // THEN: she gets the same sanitised 500 for both, naming neither the limit nor the code
  expect(limit.status()).toBe(500)
  expect(crash.status()).toBe(500)
  const limitBody = (await limit.json()) as Record<string, unknown>
  const crashBody = (await crash.json()) as Record<string, unknown>
  expect(Object.keys(limitBody).toSorted()).toEqual(Object.keys(crashBody).toSorted())
  expect(limitBody['error']).toBe(crashBody['error'])
  expect(JSON.stringify(limitBody)).not.toContain('100')
  expect(JSON.stringify(crashBody)).not.toContain('scoring')

  // AND: the run the operator finds in the history names the read model and the limit it passed
  const detail = await failedRunDetail(request, 'reads-everything')
  expect(detail).toContain("'reads-everything'")
  expect(detail).toContain('100 record reads')
}

// ─── The village board: code runs at once (011, 012) ────────────────────────

/** A read model whose code never returns: only the engine's time ceiling ends it. */
const ENDLESS_CODE = `async function execute(context) {
  while (true) {}
}`

/** A public noticeboard with no sign-in, read by visitors. */
const VILLAGE_BOARD = {
  name: 'village-board',
  tables: [
    {
      name: 'notices',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
  readModels: [
    { name: 'endless-tally', kind: 'code', reads: ['notices'], code: ENDLESS_CODE },
    {
      name: 'notice-titles',
      kind: 'code',
      reads: ['notices'],
      code: `async function execute(context) {
  const notices = await context.actions.record.list({ table: 'notices' })
  return notices.records.map((notice) => ({ title: notice.title }))
}`,
    },
  ],
} as const satisfies AppEncoded

/** Start a read of the endless read model, which answers only at the engine's ceiling. */
const startEndlessRead = (visitor: APIRequestContext): Promise<APIResponse> =>
  visitor.get('/api/read-models/endless-tally', { timeout: 30_000 })

/** Give a started read the time to reach the engine before the next one. */
const letItStart = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1000))

/** API-READ-MODELS-CODE-011 (the server runs one code run at once) */
const expectBusyServerAnswers503 = async (visitor: APIRequestContext): Promise<void> => {
  // GIVEN: a visitor's run that never returns holds the one slot
  const endless = startEndlessRead(visitor)
  await letItStart()

  // WHEN: another read of a code read model arrives
  const startedAt = Date.now()
  const busy = await readModel(visitor, 'notice-titles')
  const waited = Date.now() - startedAt

  // THEN: it waited about two seconds, then was told the server is busy, long before the slot freed
  expect(busy.status(), await busy.text()).toBe(503)
  expect(busy.headers()['retry-after']).toBe('2')
  expect(waited).toBeGreaterThanOrEqual(1500)
  expect(waited).toBeLessThan(6000)

  // AND: the endless run ends at the engine's ceiling, and the next read is answered
  expect((await endless).status()).toBe(500)
  expect(await rowsOf(await readModel(visitor, 'notice-titles'))).toEqual([])
}

/** API-READ-MODELS-CODE-012 (the server has room for eight code runs) */
const expectVisitorShareAnswers429 = async (visitor: APIRequestContext): Promise<void> => {
  // GIVEN: a visitor holding two runs that never return
  const endless = [startEndlessRead(visitor), startEndlessRead(visitor)]
  await letItStart()

  // WHEN: the same visitor asks for a third
  const startedAt = Date.now()
  const third = await readModel(visitor, 'notice-titles')
  const waited = Date.now() - startedAt

  // THEN: it is refused at once as her own load, 429 with Retry-After
  expect(third.status(), await third.text()).toBe(429)
  expect(third.headers()['retry-after']).toBe('1')
  expect(waited).toBeLessThan(1000)

  // AND: once her two runs end at the ceiling, her next read is answered
  for (const response of await Promise.all(endless)) expect(response.status()).toBe(500)
  expect(await rowsOf(await readModel(visitor, 'notice-titles'))).toEqual([])
}

// ─── `sovrium validate` and boot (010, 014) ─────────────────────────────────

const validateDesk = async (
  app: Record<string, unknown>
): Promise<{ readonly output: string; readonly exitCode: number | null }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
    return { output: `${stdout}\n${stderr}`, exitCode }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** A desk with one more read model. */
const deskWith = (readModel: Record<string, unknown>): Record<string, unknown> => ({
  ...SUPPORT_APP,
  readModels: [...SUPPORT_APP.readModels, readModel],
})

/** API-READ-MODELS-CODE-010, the validate half */
const expectUnknownReadsAndNameClashRefused = async (): Promise<void> => {
  // GIVEN: the desk validates (the control)
  const control = await validateDesk(SUPPORT_APP)
  expect(control.exitCode, control.output).toBe(0)

  // WHEN / THEN: `reads` naming a table that does not exist is refused, naming both
  const unknown = await validateDesk(
    deskWith({
      name: 'quote-totals',
      kind: 'code',
      reads: ['quotes'],
      code: 'async function execute() { return [] }',
    })
  )
  expect(unknown.exitCode, unknown.output).toBe(1)
  expect(unknown.output).toContain('quote-totals')
  expect(unknown.output).toContain('quotes')

  // WHEN / THEN: a read model named like an automation is refused, naming the name
  const clash = await validateDesk(
    deskWith({
      name: 'ping-partner',
      kind: 'code',
      reads: ['accounts'],
      code: 'async function execute() { return [] }',
    })
  )
  expect(clash.exitCode, clash.output).toBe(1)
  expect(clash.output).toContain('ping-partner')
}

/** API-READ-MODELS-CODE-014 */
const expectAnythingButRecordReadsIsATypeError = async (): Promise<void> => {
  // GIVEN: the desk validates (the control): the read models trying an action reach it through `as any`
  const control = await validateDesk(SUPPORT_APP)
  expect(control.exitCode, control.output).toBe(0)

  // WHEN / THEN: code calling a record write is refused, naming the read model and saying why
  const write = await validateDesk(
    deskWith({
      name: 'close-stale-tickets',
      kind: 'code',
      reads: ['tickets'],
      code: `async function execute(context) {
  await context.actions.record.update({ table: 'tickets', id: 1, data: { status: 'closed' } })
  return []
}`,
    })
  )
  expect(write.exitCode, write.output).toBe(1)
  expect(write.output).toContain(
    "Read model 'close-stale-tickets': its code calls context.actions.record.update, but a read model only reads records"
  )

  // WHEN / THEN: code reading an automation step's input is refused, naming the read model and the member
  const input = await validateDesk(
    deskWith({
      name: 'ticket-digest',
      kind: 'code',
      reads: ['tickets'],
      code: `async function execute(context) {
  return [{ requested_by: context.inputData.user }]
}`,
    })
  )
  expect(input.exitCode, input.output).toBe(1)
  expect(input.output).toContain('ticket-digest')
  expect(input.output).toContain('inputData')
}

/** A desk whose one read model does not type-check. */
const BROKEN_DESK = {
  name: 'broken-desk',
  tables: [{ name: 'accounts', fields: [{ name: 'name', type: 'single-line-text' }] }],
  readModels: [
    {
      name: 'broken-health',
      kind: 'code',
      reads: ['accounts'],
      code: 'async function execute(context) { return context.params.account.nope( }',
    },
  ],
} as const satisfies AppEncoded

// ─── Tests ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-READ-MODELS-CODE-READ-MODELS: a read the declaration cannot say, written as code that can only read', () => {
  test(
    'API-READ-MODELS-CODE-001: should answer the rows the code returns, and one row for a single object',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer the rows the code returns, and one row for a single object
      await expectCodeRowsAnswered(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-002: should read records as the reader, her row rule and field permissions applied',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should read records as the reader, her row rule and field permissions applied
      await expectCodeReadsAsTheReader(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-CODE-003: should fail a run that creates a record, writing nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should fail a run that creates a record, writing nothing
      await expectWriteRefused(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-004: should fail a run that calls http or an AI, reaching nothing outside',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      mockServer,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk and a partner service, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should fail a run that calls http or an AI, reaching nothing outside
      await expectOutsideAndAiCallsRefused(request, mockServer.getApiUrl('partner-status'), () =>
        mockServer.getApiRequests()
      )
    }
  )

  test(
    'API-READ-MODELS-CODE-005: should fail a run that reads a table its reads do not name',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should fail a run that reads a table its reads do not name
      await expectUndeclaredReadFails(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-006: should answer a reader who may read none of its tables the 404 of an unknown name, without running',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer a reader who may read none of its tables the 404 of an unknown name, without running
      await expectNoReadableTableIs404WithoutRunning(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-CODE-007: should refuse a mistyped param with a 400 before the code runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should refuse a mistyped param with a 400 before the code runs
      await expectParamCheckedBeforeRunning(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-008: should keep a failed run in the run history and no successful one',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should keep a failed run in the run history and no successful one
      await expectSuccessCountedFailureKept(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-009: should answer a change to a table it read on the next read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer a change to a table it read on the next read
      await expectChangeReadNextTime(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-010: should refuse unknown reads and a name clash at validate, and code that does not type-check at start',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the validate refusals, beside the desk that validates
      // WHEN: each config is validated
      // THEN: it should refuse unknown reads and a name clash at validate, and code that does not type-check at start
      await expectUnknownReadsAndNameClashRefused()

      // WHEN: a desk whose read model does not type-check is started
      // THEN: the start is refused, naming the read model
      await expect(startServerWithSchema(BROKEN_DESK, { mode: 'spawn' })).rejects.toThrow(
        /broken-health/
      )
    }
  )

  test(
    "API-READ-MODELS-CODE-011: should hold a code run beyond the engine's ceiling at most two seconds, then answer 503 with Retry-After",
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the village board, on a server its operator allows one code run at once
      await startServerWithSchema(VILLAGE_BOARD, {
        mode: 'spawn',
        env: { SOVRIUM_CODE_READ_MODEL_CONCURRENCY: '1' },
      })

      // WHEN: a visitor reads a code read model while the one slot is held
      // THEN: it should hold the run at most two seconds, then answer 503 with Retry-After
      await expectBusyServerAnswers503(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-012: should refuse a caller past her own share of code runs at once with 429 and Retry-After, a visitor holding two',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the village board, on a server with room for eight code runs at once
      await startServerWithSchema(VILLAGE_BOARD, {
        mode: 'spawn',
        env: { SOVRIUM_CODE_READ_MODEL_CONCURRENCY: '8' },
      })

      // WHEN: a visitor holding two runs asks for a third
      // THEN: it should refuse her third at once with 429 and Retry-After
      await expectVisitorShareAnswers429(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-013: should keep one run per read model and kind of failure in the hour, counting how often it happened',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the same failure happens three times
      // THEN: it should keep one run counting how often it happened
      await expectRepeatedFailureKeptOnce(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-014: should refuse at validate code using anything but its params and the three record reads, saying a read model only reads',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the desk, and two read models reaching past the record reads
      // WHEN: each config is validated
      // THEN: it should refuse each, naming the read model and the member it used
      await expectAnythingButRecordReadsIsATypeError()
    }
  )

  test(
    'API-READ-MODELS-CODE-015: should name in its read set a table its code reaches only through a lookup, and answer a write to it on the next read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ada reads the tickets with their account's name, then renames the account
      // THEN: it should name the accounts in its read set and answer the new name next time
      await expectLookupTargetInReadSet(request)
    }
  )

  test(
    'API-READ-MODELS-CODE-016: should answer a run past a limit with the same sanitised 500 as a crash, and name the limit in the kept run',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ada reads a read model past the record-read limit, and one whose code throws
      // THEN: it should answer both alike and name the limit to the operator
      await expectLimitAnsweredAsACrashAndNamedToTheOperator(request)
    }
  )

  // The file's ONE regression: every implemented criterion of the file, one step each.
  test(
    'API-READ-MODELS-CODE-REGRESSION: code reads as the reader, can only read, and fails loudly when it does anything else',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      request,
      signIn,
      mockServer,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // Spawned first, before any in-process boot leaves its environment behind: the
      // ceiling on code runs at once is an operator's variable, read at boot
      await test.step('API-READ-MODELS-CODE-011: a busy server holds a run two seconds, then answers 503', async () => {
        await startServerWithSchema(VILLAGE_BOARD, {
          mode: 'spawn',
          env: { SOVRIUM_CODE_READ_MODEL_CONCURRENCY: '1' },
        })
        await expectBusyServerAnswers503(request)
      })

      await test.step('API-READ-MODELS-CODE-012: a visitor past her share answered 429 at once', async () => {
        await startServerWithSchema(VILLAGE_BOARD, {
          mode: 'spawn',
          env: { SOVRIUM_CODE_READ_MODEL_CONCURRENCY: '8' },
        })
        await expectVisitorShareAnswers429(request)
      })

      await test.step('API-READ-MODELS-CODE-010: unknown reads and a name clash refused at validate', async () => {
        await expectUnknownReadsAndNameClashRefused()
        // The boot refusal is the subject: a spawned start that must fail
        await expect(startServerWithSchema(BROKEN_DESK, { mode: 'spawn' })).rejects.toThrow(
          /broken-health/
        )
      })

      await test.step('API-READ-MODELS-CODE-014: anything but params and the record reads is a type error', async () => {
        await expectAnythingButRecordReadsIsATypeError()
      })

      // One boot of the desk serves 001 to 009, 013 and 016; Ada is signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      await test.step('API-READ-MODELS-CODE-001: the rows the code returns', async () => {
        await expectCodeRowsAnswered(request)
      })

      await test.step('API-READ-MODELS-CODE-002: records read as the reader', async () => {
        await expectCodeReadsAsTheReader(request, signIn)
      })

      await test.step('API-READ-MODELS-CODE-003: a write refused', async () => {
        await expectWriteRefused(request)
      })

      await test.step('API-READ-MODELS-CODE-004: http and AI calls refused', async () => {
        await expectOutsideAndAiCallsRefused(request, mockServer.getApiUrl('partner-status'), () =>
          mockServer.getApiRequests()
        )
      })

      // Before 005 and 008 fail the control read model, which 013 counts once
      await test.step('API-READ-MODELS-CODE-013: a repeated failure kept once, its occurrences counted', async () => {
        await expectRepeatedFailureKeptOnce(request)
      })

      await test.step('API-READ-MODELS-CODE-005: an undeclared read fails the run', async () => {
        await expectUndeclaredReadFails(request)
      })

      await test.step('API-READ-MODELS-CODE-006: no readable table is a 404, the code not run', async () => {
        await expectNoReadableTableIs404WithoutRunning(request, signIn)
      })

      await test.step('API-READ-MODELS-CODE-007: a param checked before the code runs', async () => {
        await expectParamCheckedBeforeRunning(request)
      })

      await test.step('API-READ-MODELS-CODE-008: failures kept, successes not', async () => {
        await expectSuccessCountedFailureKept(request)
      })

      await test.step('API-READ-MODELS-CODE-009: a change answered on the next read', async () => {
        await expectChangeReadNextTime(request)
      })

      await test.step('API-READ-MODELS-CODE-015: a table reached through a lookup named in the read set', async () => {
        await expectLookupTargetInReadSet(request)
      })

      await test.step('API-READ-MODELS-CODE-016: a limit answered as a crash, named to the operator', async () => {
        await expectLimitAnsweredAsACrashAndNamedToTheOperator(request)
      })
    }
  )
})
