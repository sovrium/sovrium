/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import { latestRunIdOf } from '@/specs/fixtures/automations'
import { purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import {
  expectAccepted,
  expectRefused,
  fileTwins,
  readText,
} from '@/specs/helpers/two-organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for the operator's own jobs
 *
 * Source: docs/user-stories/as-developer/automations/instance-automations.md
 *
 * An energy supplier runs one app for several customer organisations. Its own
 * jobs (late invoices, payment notices, withdrawals) declare
 * `organizations: all`: they read every organisation's records and name the
 * organisation on each write. What a customer starts stays inside hers.
 *
 * The criteria run on both databases, each on a server of its own.
 */

type Automation = NonNullable<AppEncoded['automations']>[number]

const PROVIDER_SECRET = 'provider-notice-secret-2026'
const PROVIDER = { Authorization: `Bearer ${PROVIDER_SECRET}` }

/** A call the operator's own services send, each carrying the secret. */
const BY_THE_PROVIDER = {
  type: 'webhook',
  method: 'POST',
  auth: { type: 'bearer', token: PROVIDER_SECRET },
} as const

const BY_A_CUSTOMER = { type: 'webhook', method: 'POST', auth: { type: 'session' } } as const

const answering = (body: Readonly<Record<string, string>>) =>
  ({
    name: 'answer',
    type: 'webhook',
    operator: 'response',
    props: { status: 200, body },
  }) as const

const where = (field: string, value: string) => ({
  conditions: [{ field, operator: 'equals', value }],
})

const recordStep = (name: string, operator: string, props: Readonly<Record<string, unknown>>) => ({
  name,
  type: 'record',
  operator,
  props,
})

const each = (items: string, action: object) => ({
  name: 'each',
  type: 'loop',
  operator: 'each',
  props: { items, actions: [action] },
})

const MEMBERS = {
  read: ['admin', 'member'],
  create: ['admin', 'member'],
  update: ['admin', 'member'],
  delete: ['admin'],
} as const

const STAFF = { read: ['admin'], update: ['admin'], delete: ['admin'] } as const

/** Lists the invoices of everyone, then marks one paid for the organisation it was given. */
const SETTLE_BY_CODE = `async function execute(context: CodeContext) {
  const { invoice, organization } = context.inputData as { invoice: string; organization: string }
  const { records } = await context.actions.record.list({ table: 'invoices' })
  await context.actions.record.update({
    table: 'invoices',
    ...(organization === '' ? {} : { organization }),
    filter: { conditions: [{ field: 'id', operator: 'equals', value: invoice }] },
    data: { status: 'paid' },
  })
  return { listed: JSON.stringify(records) }
}`

const AUTOMATIONS = [
  {
    name: 'mark-late-invoices',
    organizations: 'all',
    trigger: { type: 'cron', expression: '0 6 * * *' },
    actions: [
      recordStep('unpaid', 'list', { table: 'invoices', filter: where('status', 'unpaid') }),
      each(
        '{{steps.unpaid.records}}',
        recordStep('mark_late', 'update', {
          table: 'invoices',
          organization: '{{loop.item.organization}}',
          filter: where('id', '{{loop.item.id}}'),
          data: { status: 'late' },
        })
      ),
    ],
  },
  {
    name: 'list-invoices-of',
    organizations: 'all',
    trigger: BY_THE_PROVIDER,
    actions: [
      recordStep('found', 'list', {
        table: 'invoices',
        organization: '{{trigger.data.organization}}',
      }),
      answering({ found: '{{steps.found.records}}' }),
    ],
  },
  {
    name: 'correct-invoice',
    organizations: 'all',
    trigger: BY_THE_PROVIDER,
    actions: [
      recordStep('correct', 'update', {
        table: 'invoices',
        organization: '{{trigger.data.organization}}',
        filter: where('id', '{{trigger.data.invoice}}'),
        data: { status: 'paid' },
      }),
      answering({ corrected: '{{steps.correct}}' }),
    ],
  },
  {
    name: 'answer-request',
    organizations: 'all',
    trigger: { type: 'record', table: 'requests', events: ['create'] },
    actions: [
      recordStep('reply', 'create', {
        table: 'replies',
        organization: '{{trigger.organization}}',
        data: { body: 'Received: {{trigger.data.record.subject}}' },
      }),
    ],
  },
  {
    name: 'payment-received',
    organizations: 'all',
    trigger: BY_THE_PROVIDER,
    actions: [
      recordStep('settle', 'update', {
        table: 'invoices',
        organization: '{{trigger.data.customer}}',
        filter: where('number', '{{trigger.data.invoice_number}}'),
        data: { status: 'paid' },
      }),
    ],
  },
  {
    name: 'mark-withdrawn',
    organizations: 'all',
    trigger: { type: 'record', table: 'withdrawals', events: ['create'] },
    actions: [
      recordStep('contract', 'list', {
        table: 'contracts',
        filter: where('contract_number', '{{trigger.data.record.contract_number}}'),
      }),
      each(
        '{{steps.contract.records}}',
        recordStep('mark', 'update', {
          table: 'contracts',
          organization: '{{loop.item.organization}}',
          filter: where('id', '{{loop.item.id}}'),
          data: { state: 'withdrawn' },
        })
      ),
    ],
  },
  {
    name: 'settle-by-code',
    organizations: 'all',
    trigger: BY_THE_PROVIDER,
    actions: [
      {
        name: 'settle',
        type: 'code',
        operator: 'runTypescript',
        props: {
          inputData: {
            invoice: '{{trigger.data.invoice}}',
            organization: '{{trigger.data.organization}}',
          },
          code: SETTLE_BY_CODE,
        },
      },
      answering({ listed: '{{steps.settle.listed}}' }),
    ],
  },
  {
    name: 'dispute-invoice',
    trigger: BY_A_CUSTOMER,
    actions: [
      recordStep('mine', 'list', { table: 'invoices' }),
      recordStep('dispute', 'update', {
        table: 'invoices',
        filter: where('id', '{{trigger.data.invoice}}'),
        data: { status: 'disputed' },
      }),
      recordStep('tell_staff', 'create', {
        table: 'support_notes',
        data: { note: 'Dispute: {{trigger.data.reason}}' },
      }),
      answering({ mine: '{{steps.mine.records}}' }),
    ],
  },
  {
    name: 'who-calls',
    trigger: BY_A_CUSTOMER,
    actions: [
      answering({
        id: '{{trigger.key.id}}',
        name: '{{trigger.key.name}}',
        scope: '{{trigger.key.scope}}',
      }),
    ],
  },
] as unknown as readonly Automation[]

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' as const })

/** The supplier's app: three customer tables, and two that only its staff read. */
const billingApp = (
  automations: readonly Automation[] = AUTOMATIONS,
  change: Partial<AppEncoded> = {}
): AppEncoded => ({
  name: 'energy-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
    organizations: { sharedTables: ['withdrawals', 'support_notes'] },
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [text(1, 'number'), text(2, 'status')],
      permissions: MEMBERS,
    },
    { id: 2, name: 'requests', fields: [text(1, 'subject')], permissions: MEMBERS },
    { id: 3, name: 'replies', fields: [text(1, 'body')], permissions: MEMBERS },
    {
      id: 4,
      name: 'contracts',
      fields: [text(1, 'contract_number'), text(2, 'state')],
      permissions: MEMBERS,
    },
    {
      id: 5,
      name: 'withdrawals',
      fields: [text(1, 'contract_number')],
      permissions: { ...STAFF, create: 'all' },
    },
    {
      id: 6,
      name: 'support_notes',
      fields: [text(1, 'note')],
      permissions: { ...STAFF, create: ['admin', 'member'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'withdraw',
      title: 'Withdraw from a contract',
      submitTo: { table: 'withdrawals' },
      fields: [{ kind: 'table-field', column: 'contract_number', required: true }],
    },
  ],
  automations: [...automations],
  ...change,
})

// ─── What the criteria share ───────────────────────────────────────────────

/** Send what one of the operator's services sends, the secret included. */
const notify = (scene: TenantScene, automation: string, data: Record<string, unknown>) =>
  scene.visitor.post(`/api/automations/${automation}/webhook`, { data, headers: PROVIDER })

/** Start an automation as a signed-in person, or with her key. */
const start = (
  { request }: Pick<ScenePerson, 'request'>,
  automation: string,
  data: Record<string, unknown> = {}
) => request.post(`/api/automations/${automation}/webhook`, { data })

const storedField = async (scene: TenantScene, table: string, id: string, field: string) =>
  (await scene.rows(table, { id: Number(id) }))[0]?.[field]

/** Wait until one stored field holds a value. */
const expectStored = (
  scene: TenantScene,
  { table, id, field }: { readonly table: string; readonly id: string; readonly field: string },
  value: string
): Promise<void> =>
  expect
    .poll(() => storedField(scene, table, id, field), {
      message: `${table} ${id}, ${field}`,
      timeout: 15_000,
    })
    .toBe(value)

const invoice = (id: string) => ({ table: 'invoices', id, field: 'status' })

// ─── One helper per criterion ──────────────────────────────────────────────

/** 001 */
const expectDailyJobServesBoth = async (scene: TenantScene): Promise<void> => {
  const { admin } = scene.people
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Daily', { status: 'unpaid' })
  const paid = await fileTwins(scene, 'invoices.number', 'Settled', { status: 'paid' })
  const run = await admin.request.post('/api/automations/mark-late-invoices/trigger', { data: {} })
  expect(run.status(), await run.text()).toBeLessThan(300)
  for (const [key, { id }] of [
    ['a', a],
    ['b', b],
  ] as const) {
    await expectStored(scene, invoice(id), 'late')
    expect(await storedField(scene, 'invoices', id, 'organization_id'), key).toBe(
      scene.organizations[key].id
    )
  }
  expect(await storedField(scene, 'invoices', paid.a.id, 'status')).toBe('paid')

  // Each record said whose it was: the run kept what its list step found.
  const runId = await latestRunIdOf(admin.request, 'mark-late-invoices')
  const seen = await readText(admin.request, `/api/automations/runs/${runId}`)
  expect(seen).toContain(`"organization":"${scene.organizations.a.id}"`)
  expect(seen).toContain(`"organization":"${scene.organizations.b.id}"`)
}

/** 002 */
const expectListOfOneOrganization = async (scene: TenantScene): Promise<void> => {
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Listed')
  for (const [key, own, other] of [
    ['a', a, b],
    ['b', b, a],
  ] as const) {
    const answer = await notify(scene, 'list-invoices-of', {
      organization: scene.organizations[key].id,
    })
    expect(answer.status(), await answer.text()).toBe(200)
    expect(await answer.text(), key).toContain(own.word)
    expect(await answer.text(), key).not.toContain(other.word)
  }
}

/** 003 */
const expectWriteWithoutOrganizationFails = async (scene: TenantScene): Promise<void> => {
  const { a } = await fileTwins(scene, 'invoices.number', 'Unnamed', { status: 'unpaid' })
  for (const [label, organization] of [
    ['nothing', ''],
    ['one that does not exist', '00000000-0000-4000-8000-000000000000'],
  ] as const) {
    const answer = await notify(scene, 'correct-invoice', { invoice: a.id, organization })
    expect(answer.ok(), `${label}: ${await answer.text()}`).toBe(false)
    expect(await storedField(scene, 'invoices', a.id, 'status'), label).toBe('unpaid')

    // The run names the step, and what it lacked.
    const { request } = scene.people.admin
    const runId = await latestRunIdOf(request, 'correct-invoice')
    const run = await readText(request, `/api/automations/runs/${runId}`)
    expect(run, label).toContain('"status":"failed"')
    expect(run, label).toMatch(/correct[^}]*organi[sz]ation/i)
  }
  const named = await notify(scene, 'correct-invoice', {
    invoice: a.id,
    organization: scene.organizations.a.id,
  })
  expect(named.status(), await named.text()).toBe(200)
  await expectStored(scene, invoice(a.id), 'paid')
}

/** 004 */
const expectWriteReachesTheOneNamed = async (scene: TenantScene): Promise<void> => {
  const { b } = await fileTwins(scene, 'invoices.number', 'Crossed', { status: 'unpaid' })
  const { a: first, b: second } = scene.organizations
  await notify(scene, 'correct-invoice', { invoice: b.id, organization: first.id })
  expect(await storedField(scene, 'invoices', b.id, 'status'), 'naming the other').toBe('unpaid')
  const right = await notify(scene, 'correct-invoice', { invoice: b.id, organization: second.id })
  expect(right.status(), await right.text()).toBe(200)
  await expectStored(scene, invoice(b.id), 'paid')
}

/** 005 */
const expectRequestAnsweredToHerAlone = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const filed = await memberA.request.post('/api/tables/requests/records', {
    data: { fields: { subject: 'QuartziteMeter moved' } },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  const replies = '/api/tables/replies/records?limit=100'
  await expect
    .poll(() => readText(memberA.request, replies), { timeout: 15_000 })
    .toContain('Received: QuartziteMeter moved')
  expect(await readText(memberB.request, replies)).not.toContain('QuartziteMeter')
  expect(await scene.rows('replies', { body: 'Received: QuartziteMeter moved' })).toMatchObject([
    { organization_id: scene.organizations.a.id },
  ])
}

/** 006. Two customers number their invoices alike; the notice says whose it is. */
const expectPaymentNoticeSettlesOne = async (scene: TenantScene): Promise<void> => {
  const { a: first, b: second } = scene.organizations
  const number = 'F-2026-0042'
  const file = async (organization: TenantScene['organizations']['a']) =>
    String(await scene.seedRecord('invoices', { number, status: 'unpaid' }, organization))
  const [hers, theirs] = [await file(first), await file(second)]

  const path = '/api/automations/payment-received/webhook'
  const data = { invoice_number: number, customer: second.id }
  const unsigned = await scene.visitor.post(path, { data })
  expect(unsigned.status(), 'without the secret').toBe(401)
  const wrong = await scene.visitor.post(path, {
    data,
    headers: { Authorization: 'Bearer another-secret' },
  })
  expect(wrong.status(), 'with another secret').toBe(401)
  expect(await storedField(scene, 'invoices', theirs, 'status')).toBe('unpaid')

  const notice = await notify(scene, 'payment-received', data)
  expect(notice.status(), await notice.text()).toBeLessThan(300)
  await expectStored(scene, invoice(theirs), 'paid')
  expect(await storedField(scene, 'invoices', hers, 'status'), "the other's").toBe('unpaid')
}

/** 007 */
const expectWithdrawalMarksHerContract = async (scene: TenantScene): Promise<void> => {
  const { a, b } = await fileTwins(scene, 'contracts.contract_number', 'Contract', {
    state: 'running',
  })
  const sent = await scene.visitor.post('/api/forms/withdraw/submissions', {
    data: { contract_number: a.word },
  })
  expect(sent.status(), await sent.text()).toBe(201)
  await expectStored(scene, { table: 'contracts', id: a.id, field: 'state' }, 'withdrawn')
  expect(await storedField(scene, 'contracts', b.id, 'state')).toBe('running')

  // The run found the contract by its number, and read there whose it is.
  const { request } = scene.people.admin
  const runId = await latestRunIdOf(request, 'mark-withdrawn')
  const seen = await readText(request, `/api/automations/runs/${runId}`)
  expect(seen).toContain(`"organization":"${scene.organizations.a.id}"`)
}

/** 013 */
const expectCustomerRunStaysInHers = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA } = scene.people
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Disputed', { status: 'unpaid' })
  const dispute = (id: string) =>
    start(ownerA, 'dispute-invoice', { invoice: id, reason: 'QuartziteReading is wrong' })
  await dispute(b.id)
  expect(await storedField(scene, 'invoices', b.id, 'status'), "the other's").toBe('unpaid')

  const hers = await dispute(a.id)
  expect(hers.status(), await hers.text()).toBe(200)
  expect(await hers.text()).toContain(a.word)
  expect(await hers.text()).not.toContain(b.word)
  await expectStored(scene, invoice(a.id), 'disputed')

  // The note reached the shared table of the staff, whom alone it is for.
  const notes = '/api/tables/support_notes/records'
  expect(await readText(scene.people.admin.request, notes)).toContain('QuartziteReading')
  expect((await memberA.request.get(notes)).status()).toBe(404)
}

/** 014 */
const expectCodeNamesTheOrganization = async (scene: TenantScene): Promise<void> => {
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Coded', { status: 'unpaid' })
  const unnamed = await notify(scene, 'settle-by-code', { invoice: b.id, organization: '' })
  expect(unnamed.ok(), `naming none: ${await unnamed.text()}`).toBe(false)
  expect(await storedField(scene, 'invoices', b.id, 'status')).toBe('unpaid')

  const { id: organization } = scene.organizations.b
  const named = await notify(scene, 'settle-by-code', { invoice: b.id, organization })
  expect(named.status(), await named.text()).toBe(200)
  const { listed } = (await named.json()) as { readonly listed: string }
  expect(listed).toContain(a.word)
  expect(listed).toContain(b.word)
  expect(listed).toContain(scene.organizations.a.id)
  await expectStored(scene, invoice(b.id), 'paid')
  expect(await storedField(scene, 'invoices', a.id, 'status')).toBe('unpaid')
}

/** 015 */
const expectRunsListedToTheirOwn = async (scene: TenantScene): Promise<void> => {
  const { ownerA, ownerB, admin } = scene.people
  const daily = await admin.request.post('/api/automations/mark-late-invoices/trigger', {
    data: {},
  })
  expect(daily.status(), await daily.text()).toBeLessThan(300)
  for (const owner of [ownerA, ownerB]) {
    const filed = await owner.request.post('/api/tables/invoices/records', {
      data: { fields: { number: 'F-2026-0107', status: 'unpaid' } },
    })
    expect(filed.status(), await filed.text()).toBe(201)
    const { id } = (await filed.json()) as { readonly id: string }
    const started = await start(owner, 'dispute-invoice', { invoice: id, reason: 'Traced' })
    expect(started.status(), await started.text()).toBe(200)
  }

  interface RunList {
    readonly runs: readonly { readonly id: string; readonly automationName: string }[]
  }
  const runsOf = async ({ request }: ScenePerson) =>
    (JSON.parse(await readText(request, '/api/automations/runs?limit=100')) as RunList).runs
  const all = await runsOf(admin)
  const [hers, theirs] = [await runsOf(ownerA), await runsOf(ownerB)]
  expect(all.map((run) => run.automationName)).toContain('mark-late-invoices')
  for (const list of [hers, theirs]) {
    expect(list.length).toBeGreaterThan(0)
    expect(new Set(list.map((run) => run.automationName))).toEqual(new Set(['dispute-invoice']))
  }
  const idsOf = (list: RunList['runs']) => list.map(({ id }) => id)
  expect(idsOf(hers).filter((id) => idsOf(theirs).includes(id))).toEqual([])
  expect(idsOf(all)).toEqual(expect.arrayContaining([...idsOf(hers), ...idsOf(theirs)]))

  // A run she did not start is a run nobody has.
  const other = await ownerA.request.get(`/api/automations/runs/${idsOf(theirs)[0]}`)
  expect(other.status(), "the other's run").toBe(404)
  const job = all.find((run) => run.automationName === 'mark-late-invoices')
  expect((await ownerA.request.get(`/api/automations/runs/${job!.id}`)).status()).toBe(404)
  expect((await admin.request.get(`/api/automations/runs/${job!.id}`)).status()).toBe(200)
}

/** 016 */
const expectEndpointReadsTheKey = async (scene: TenantScene): Promise<void> => {
  const { ownerA } = scene.people
  const { a } = await fileTwins(scene, 'contracts.contract_number', 'Keyed')
  const plain = await scene.underTest.mintKey(ownerA)
  const answer = await start(plain, 'who-calls')
  expect(answer.status(), await answer.text()).toBe(200)
  expect(await answer.json()).toMatchObject({ id: plain.id, name: 'Scene key' })

  const limits = { records: { table: 'contracts', ids: [a.id] }, automations: ['who-calls'] }
  const limited = await scene.underTest.mintKey(ownerA, limits)
  const limitedAnswer = await start(limited, 'who-calls')
  expect(limitedAnswer.status(), await limitedAnswer.text()).toBe(200)
  const said = await limitedAnswer.text()
  expect(said).toContain(limited.id)
  expect(said.replaceAll('\\', '')).toMatch(new RegExp(`"ids":\\["${a.id}"\\]`))
  expect(said).toContain('who-calls')
}

// ─── What `sovrium validate` says before anything runs ─────────────────────

const job = (change: object, name = 'nightly'): Automation =>
  ({
    name,
    organizations: 'all',
    trigger: { type: 'cron', expression: '0 2 * * *' },
    actions: [recordStep('all_of_them', 'list', { table: 'invoices' })],
    ...change,
  }) as unknown as Automation

const ordinary = (change: object, name = 'nightly'): Automation =>
  job({ organizations: undefined, trigger: BY_A_CUSTOMER, ...change }, name)

const UPDATE = {
  table: 'invoices',
  filter: where('status', 'unpaid'),
  data: { status: 'late' },
}

/** 008 */
const expectNoCustomerStartsAJob = async (): Promise<void> => {
  const refused = ['nightly', 'a customer may not start it directly']
  const starts: Readonly<Record<string, object>> = {
    'a button': { trigger: { type: 'manual' } },
    'a session webhook': { trigger: BY_A_CUSTOMER },
    'a webhook checking no secret': { trigger: { type: 'webhook', method: 'POST' } },
    'a form': { trigger: { type: 'form', form: 'withdraw' } },
  }
  for (const [label, start_] of Object.entries(starts)) {
    await expectRefused(billingApp([job(start_)]), refused, label)
  }
  await expectRefused(
    billingApp([job({ permissions: { trigger: ['member'] } })]),
    ['nightly', 'permissions.trigger may name only an admin role'],
    'permissions.trigger'
  )
  await expectAccepted(
    billingApp([
      job({ trigger: { type: 'manual', requiredRole: 'admin' } }),
      job({ permissions: { trigger: ['admin'] } }, 'nightly-by-staff'),
    ]),
    'reserved to an administrator'
  )
}

/** 009 */
const expectScheduleSaysItServesAll = async (): Promise<void> => {
  const trigger = { type: 'cron', expression: '0 2 * * *' }
  await expectRefused(
    billingApp([ordinary({ trigger })]),
    ['nightly', 'a schedule, which belongs to no organisation', '"invoices"'],
    'reaching a customer table'
  )
  await expectAccepted(
    billingApp([
      ordinary({ trigger, actions: [recordStep('notes', 'list', { table: 'support_notes' })] }),
    ]),
    'reaching a shared table'
  )
}

/** 010 */
const expectWritesNameAnOrganization = async (): Promise<void> => {
  await expectRefused(
    billingApp([job({ actions: [recordStep('mark', 'update', UPDATE)] })]),
    ['nightly', '"mark"', '"invoices"', 'without saying for which organisation'],
    'a write naming none'
  )
  const named = { ...UPDATE, organization: '{{trigger.data.organization}}' }
  await expectRefused(
    billingApp([ordinary({ actions: [recordStep('mark', 'update', named)] })]),
    ['nightly', '"mark"', 'the run already has the one it started in'],
    'an ordinary run naming one'
  )
  await expectRefused(
    billingApp([
      ordinary({
        actions: [
          recordStep('mine', 'list', { table: 'invoices', organization: '{{trigger.data.of}}' }),
        ],
      }),
    ]),
    ['nightly', '"mine"', 'the run already has the one it started in'],
    'an ordinary read naming one'
  )
  await expectAccepted(
    billingApp([
      job({ actions: [recordStep('mark', 'update', named)] }),
      ordinary({ actions: [recordStep('mark', 'update', UPDATE)] }, 'mark-mine'),
    ]),
    'each on its side'
  )
}

/** The steps of an automation that hands over to another. */
const call = (name: string) => [
  { name: 'hand_over', type: 'automation', operator: 'call', props: { name, mode: 'sync' } },
]

/** 011 */
const expectJobsStayOnTheirSide = async (): Promise<void> => {
  await expectRefused(
    billingApp([job({ runAs: 'billing@energy-desk.example' })]),
    ['nightly', 'acts as the system for all of them', 'Remove runAs'],
    'runAs'
  )
  const called = { trigger: { type: 'automation-call' } }
  const words = ['only one of the two declares organizations: all']
  await expectRefused(
    billingApp([job({ actions: call('after') }), ordinary(called, 'after')]),
    ['"nightly" calls "after"', ...words],
    'a job calling an ordinary automation'
  )
  await expectRefused(
    billingApp([ordinary({ actions: call('after') }), job(called, 'after')]),
    ['"nightly" calls "after"', ...words],
    'an ordinary automation calling a job'
  )
  await expectAccepted(
    billingApp([job({ actions: call('after') }), job(called, 'after')]),
    'two jobs'
  )
}

/** 012 */
const expectOrganizationsDeclaredFirst = async (): Promise<void> => {
  const { tables } = billingApp()
  const alone = (automation: Automation) =>
    billingApp([automation], { auth: { strategies: [{ type: 'emailAndPassword' }] }, tables })
  await expectRefused(
    alone(job({})),
    ['nightly', 'the app declares no auth.organizations'],
    'organizations: all'
  )
  const named = { table: 'invoices', organization: '{{trigger.data.of}}' }
  await expectRefused(
    alone(ordinary({ actions: [recordStep('mine', 'list', named)] })),
    ['nightly', '"mine"', 'names an organisation'],
    'props.organization'
  )
  await expectAccepted(alone(ordinary({})), 'neither')

  // Listing, closing and erasing organisations need organisations too.
  for (const [operator, props] of [
    ['listOrganizations', {}],
    ['closeOrganization', { organization: '{{trigger.data.of}}' }],
    ['eraseOrganization', { organization: '{{trigger.data.of}}' }],
  ] as const) {
    const step = { name: 'act', type: 'auth', operator, props }
    await expectRefused(
      alone(ordinary({ actions: [step] })),
      ['nightly', `auth/${operator} acts on whole organisations`],
      operator
    )
  }
}

/** The half of 013 judged before anything runs. */
const expectNoCustomerRunChangesShared = async (): Promise<void> => {
  const note = { table: 'support_notes', filter: where('note', 'old'), data: { note: 'new' } }
  await expectRefused(
    billingApp([ordinary({ actions: [recordStep('rewrite', 'update', note)] })]),
    ['nightly', '"rewrite"', 'changes "support_notes", shared by every organisation'],
    'changing a shared table'
  )
}

const commentStep = (operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: 'note',
  type: 'comment',
  operator,
  props: { table: 'invoices', recordId: '{{trigger.data.invoice}}', ...props },
})

/** The supplier's app, whose job keeps a note on an invoice and whose customers file each note. */
const appWithNotes = (): AppEncoded => {
  const noting = [
    {
      name: 'write-note',
      organizations: 'all',
      trigger: BY_THE_PROVIDER,
      actions: [
        commentStep('create', { content: '{{trigger.data.text}}' }),
        answering({ id: '{{steps.note.id}}' }),
      ],
    },
    {
      name: 'change-note',
      organizations: 'all',
      trigger: BY_THE_PROVIDER,
      actions: [
        commentStep('update', {
          commentId: '{{trigger.data.note}}',
          content: '{{trigger.data.text}}',
        }),
      ],
    },
    {
      name: 'remove-note',
      organizations: 'all',
      trigger: BY_THE_PROVIDER,
      actions: [commentStep('delete', { commentId: '{{trigger.data.note}}' })],
    },
    {
      name: 'file-the-note',
      trigger: { type: 'comment', table: 'invoices' },
      actions: [
        recordStep('file', 'create', {
          table: 'replies',
          data: { body: 'Filed: {{trigger.comment.body}}' },
        }),
      ],
    },
  ] as unknown as readonly Automation[]
  const app = billingApp(noting)
  const tables = (app.tables ?? []).map((table) =>
    table.name === 'invoices'
      ? { ...table, permissions: { ...MEMBERS, comment: ['admin', 'member'] } }
      : table
  )
  return { ...app, tables } as AppEncoded
}

const threadOf = (id: string) => `/api/tables/invoices/records/${id}/comments`

/** 017 */
const expectNotesReadWhereTheRecordIs = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Noted')
  const send = async (automation: string, data: Record<string, unknown>) => {
    const answer = await notify(scene, automation, data)
    expect(answer.status(), `${automation}: ${await answer.text()}`).toBeLessThan(300)
    return answer
  }
  const expectThread = async (person: ScenePerson, id: string, told: string): Promise<void> => {
    await expect
      .poll(() => readText(person.request, threadOf(id)), { timeout: 15_000 })
      .toContain(told)
  }

  const written = await send('write-note', { invoice: a.id, text: 'QuartziteMeter was read' })
  const { id: note } = (await written.json()) as { readonly id: string }
  await send('write-note', { invoice: b.id, text: 'FeldsparMeter was read' })
  await expectThread(memberA, a.id, 'QuartziteMeter was read')
  await expectThread(memberB, b.id, 'FeldsparMeter was read')
  expect(await readText(memberB.request, threadOf(b.id))).not.toContain('QuartziteMeter')
  expect((await memberB.request.get(threadOf(a.id))).status(), "the other's thread").toBe(404)

  // What a note starts files its reply where the invoice is.
  for (const [key, person, own, other] of [
    ['a', memberA, 'QuartziteMeter', 'FeldsparMeter'],
    ['b', memberB, 'FeldsparMeter', 'QuartziteMeter'],
  ] as const) {
    const replies = () => readText(person.request, '/api/tables/replies/records?limit=100')
    await expect.poll(replies, { timeout: 15_000 }).toContain(`Filed: ${own} was read`)
    expect(await replies()).not.toContain(other)
    expect(await scene.rows('replies', { body: `Filed: ${own} was read` })).toMatchObject([
      { organization_id: scene.organizations[key].id },
    ])
  }

  await send('change-note', { invoice: a.id, note, text: 'QuartziteMeter was read again' })
  await expectThread(memberA, a.id, 'QuartziteMeter was read again')
  await send('remove-note', { invoice: a.id, note })
  await expect
    .poll(() => readText(memberA.request, threadOf(a.id)), { timeout: 15_000 })
    .not.toContain('QuartziteMeter')
  expect(await readText(memberB.request, threadOf(b.id)), "the other's note").toContain(
    'FeldsparMeter was read'
  )
}

const approval = (message: string) => ({
  name: 'ask',
  type: 'approval',
  operator: 'request',
  props: { approvers: ['admin', 'member'], message },
})

/** The supplier's app, where a job and a word to the support team each wait for an approval. */
const appWithApprovals = (...others: readonly Automation[]): AppEncoded =>
  billingApp([
    ...others,
    {
      name: 'announce-tariff',
      organizations: 'all',
      trigger: BY_THE_PROVIDER,
      actions: [
        approval('Announce {{trigger.data.text}}'),
        recordStep('announce', 'create', {
          table: 'replies',
          organization: '{{trigger.data.organization}}',
          data: { body: '{{trigger.data.text}}' },
        }),
      ],
    },
    {
      name: 'tell-support',
      trigger: BY_A_CUSTOMER,
      actions: [
        approval('Tell support {{trigger.data.text}}'),
        recordStep('tell', 'create', {
          table: 'support_notes',
          data: { note: '{{trigger.data.text}}' },
        }),
      ],
    },
  ] as unknown as readonly Automation[])

interface WaitingRequest {
  readonly runId: string
  readonly approvalId: string
  readonly automationName: string
}

const approve = ({ request }: ScenePerson, { runId, approvalId }: WaitingRequest) =>
  request.post(`/api/automations/runs/${runId}/approvals/${approvalId}/approve`, { data: {} })

/** 018 */
const expectRunsOfNoOrganizationKeptToStaff = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, memberB, admin } = scene.people
  const waitingFor = async ({ request }: ScenePerson): Promise<readonly WaitingRequest[]> =>
    (
      JSON.parse(await readText(request, '/api/automations/approvals?status=pending')) as {
        readonly approvals: readonly WaitingRequest[]
      }
    ).approvals
  const runIdsOf = async ({ request }: ScenePerson): Promise<readonly string[]> =>
    (
      JSON.parse(await readText(request, '/api/automations/runs?limit=100')) as {
        readonly runs: readonly { readonly id: string }[]
      }
    ).runs.map(({ id }) => id)

  // A job for the first organisation, a word of staff working in none, and one of its owner.
  const announced = await notify(scene, 'announce-tariff', {
    organization: scene.organizations.a.id,
    text: 'QuartziteTariff from January',
  })
  expect(announced.status(), await announced.text()).toBeLessThan(300)
  await expect.poll(async () => (await waitingFor(admin)).length, { timeout: 15_000 }).toBe(1)
  const byStaff = await start(admin, 'tell-support', { text: 'OfficeWord' })
  expect(byStaff.status(), await byStaff.text()).toBeLessThan(300)
  await expect.poll(async () => (await waitingFor(admin)).length, { timeout: 15_000 }).toBe(2)
  const ofNone = await waitingFor(admin)
  expect(ofNone.map(({ automationName }) => automationName).sort()).toEqual([
    'announce-tariff',
    'tell-support',
  ])
  const byOwner = await start(ownerA, 'tell-support', { text: 'OwnerWord' })
  expect(byOwner.status(), await byOwner.text()).toBeLessThan(300)
  await expect.poll(async () => (await waitingFor(admin)).length, { timeout: 15_000 }).toBe(3)

  // She is listed her own run and its request, and neither run of no organisation.
  const hers = await waitingFor(ownerA)
  expect(hers.map(({ automationName }) => automationName)).toEqual(['tell-support'])
  expect(await runIdsOf(ownerA)).toEqual(hers.map(({ runId }) => runId))
  expect(await runIdsOf(admin)).toEqual(expect.arrayContaining(ofNone.map(({ runId }) => runId)))
  for (const waiting of ofNone) {
    const { automationName, runId } = waiting
    const read = await ownerA.request.get(`/api/automations/runs/${runId}`)
    expect(read.status(), `${automationName}, read`).toBe(404)
    expect((await approve(ownerA, waiting)).status(), `${automationName}, answered`).toBe(404)
  }
  expect(await scene.rows('replies'), 'before staff answer').toEqual([])
  expect((await approve(ownerA, hers[0]!)).status(), 'her own').toBe(200)

  for (const waiting of ofNone) {
    const answered = await approve(admin, waiting)
    expect(answered.status(), `${waiting.automationName}: ${await answered.text()}`).toBe(200)
  }
  const replies = '/api/tables/replies/records?limit=100'
  await expect
    .poll(() => readText(memberA.request, replies), { timeout: 15_000 })
    .toContain('QuartziteTariff from January')
  expect(await readText(memberB.request, replies)).not.toContain('QuartziteTariff')
  await expect
    .poll(async () => (await scene.rows('support_notes')).map(({ note }) => String(note)).sort(), {
      timeout: 15_000,
    })
    .toEqual(['OfficeWord', 'OwnerWord'])
}

const AGREE_TOGETHER = {
  name: 'agree-reading',
  trigger: BY_A_CUSTOMER,
  actions: [
    {
      name: 'ask',
      type: 'approval',
      operator: 'request',
      props: { approvers: ['member'], require: 'all', message: 'Agree to the meter reading' },
    },
    recordStep('agreed', 'create', { table: 'replies', data: { body: 'Agreed by all of us' } }),
  ],
} as unknown as Automation

/** 021 */
const expectAllOfHersAreEnough = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, memberB } = scene.people
  const waiting = async (person: ScenePerson): Promise<readonly WaitingRequest[]> =>
    (
      JSON.parse(await readText(person.request, '/api/automations/approvals?status=pending')) as {
        readonly approvals: readonly WaitingRequest[]
      }
    ).approvals
  const agreed = async () => (await scene.rows('replies', { body: 'Agreed by all of us' })).length
  const started = await start(ownerA, 'agree-reading')
  expect(started.status(), await started.text()).toBeLessThan(300)
  await expect.poll(async () => (await waiting(ownerA)).length, { timeout: 15_000 }).toBe(1)
  const [request] = await waiting(ownerA)
  if (request === undefined) throw new Error('no request waits for her')

  // Nobody of the other organisation is asked, and one of the two is not enough.
  expect((await approve(memberB, request)).status(), "the other's member").toBe(404)
  const first = await approve(ownerA, request)
  expect(first.status(), await first.text()).toBe(200)
  expect(await agreed(), 'after the first answer').toBe(0)

  const second = await approve(memberA, request)
  expect(second.status(), await second.text()).toBe(200)
  await expect
    .poll(agreed, { message: 'once the two of hers have agreed', timeout: 15_000 })
    .toBe(1)
}

/** Staff call its address with their session, or start it by hand. */
const LIST_FOR_THE_OFFICE = {
  name: 'list-for-the-office',
  triggers: [
    { ...BY_A_CUSTOMER, name: 'called' },
    { type: 'manual', name: 'by-hand', requiredRole: 'admin' },
  ],
  actions: [
    recordStep('all', 'list', { table: 'invoices' }),
    answering({ found: '{{steps.all.records}}' }),
  ],
} as unknown as Automation

/** A run of the office stops on an internal error, by its environment alone. */
const LISTING_STOPS = { SOVRIUM_FAULT_INJECTION: 'action:list-for-the-office' }

/** Staff start a run again from the console; answers the new one, by id. */
const retryAsStaff = async (scene: TenantScene, runId: string): Promise<string> => {
  const answer = await scene.people.admin.request.post(
    `/api/admin/automations/runs/${runId}/retry`,
    {
      data: {},
    }
  )
  expect(answer.status(), await answer.text()).toBe(202)
  return ((await answer.json()) as { readonly runId: string }).runId
}

/** The run ends completed, having read each of these. */
const expectCompletedReading = async (
  { people: { admin } }: TenantScene,
  runId: string,
  words: readonly string[]
): Promise<void> => {
  const run = () => readText(admin.request, `/api/automations/runs/${runId}`)
  await expect.poll(run, { timeout: 15_000 }).toContain('"status":"completed"')
  for (const word of words) expect(await run(), 'started again').toContain(word)
}

/** 023 */
const expectSecondRetryReadsIt = async (scene: TenantScene): Promise<void> => {
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Bureau')
  const { request } = scene.people.admin
  await start(scene.people.admin, 'list-for-the-office')
  // The first retry stops as the run did.
  const retry = await retryAsStaff(scene, await latestRunIdOf(request, 'list-for-the-office'))
  const stopped = await readText(request, `/api/automations/runs/${retry}`)
  expect(stopped, 'the first retry').toContain('"status":"failed"')

  await scene.restart({ env: { SOVRIUM_FAULT_INJECTION: '' } })
  await expectCompletedReading(scene, await retryAsStaff(scene, retry), [a.word, b.word])
}

/** 024 */
const expectNoRunNamesTheErased = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin } = scene.people
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Archive')
  const nadia = await scene.addPerson('nadia', { appRole: 'admin' })

  // She starts it by hand and by its address; a colleague retries each, and each stops again.
  const runs = '/api/automations/runs?automationName=list-for-the-office&limit=100'
  const countRuns = async () =>
    (JSON.parse(await readText(admin.request, runs)) as { readonly runs: readonly unknown[] }).runs
      .length
  const before = await countRuns()
  await nadia.request.post('/api/automations/list-for-the-office/trigger', { data: {} })
  await expect.poll(countRuns, { message: 'started by hand', timeout: 15_000 }).toBe(before + 1)
  const byHand = await retryAsStaff(
    scene,
    await latestRunIdOf(admin.request, 'list-for-the-office')
  )
  await start(nadia, 'list-for-the-office')
  await expect.poll(countRuns, { message: 'called', timeout: 15_000 }).toBe(before + 3)
  const called = await retryAsStaff(
    scene,
    await latestRunIdOf(admin.request, 'list-for-the-office')
  )

  /** What the trigger handed a kept run, as it is stored. */
  const keptBy = async (runId: string) => {
    const [run] = await scene.rows('system.automation_runs', { id: runId })
    const kept = run?.['trigger_data'] ?? {}
    return (typeof kept === 'string' ? JSON.parse(kept) : kept) as {
      readonly firstStartedBy?: string
    }
  }
  // Started by hand, the retry keeps her id alone; called with her session, it keeps who she is.
  expect((await keptBy(byHand)).firstStartedBy, 'while she has an account').toBe(nadia.userId)
  for (const word of [nadia.email, nadia.name]) {
    expect(JSON.stringify(await keptBy(byHand)), 'started by hand').not.toContain(word)
    expect(JSON.stringify(await keptBy(called)), 'called with her session').toContain(word)
  }

  const { auth, pastErasure } = sqlFor(scene.dialect)
  const asked = await nadia.request.post('/api/account/delete', { data: { confirm: true } })
  expect(asked.status(), await asked.text()).toBe(202)
  await executeQuery(
    `UPDATE ${auth('user')} SET "scheduledErasureAt" = ${pastErasure} WHERE id = '${nadia.userId}'`
  )
  const purged = await scene.visitor.post('/api/account/purge-due', {
    headers: purgeTriggerHeaders,
  })
  expect(purged.status(), await purged.text()).toBe(200)
  expect(await scene.rows('auth.user', { id: nadia.userId }), 'her account').toEqual([])
  for (const runId of [byHand, called]) {
    const left = JSON.stringify(await scene.rows('system.automation_runs', { id: runId }))
    expect(left, 'the retry is still there').toContain(runId)
    for (const word of [nadia.userId, nadia.email, nadia.name]) {
      expect(left, 'once her account is erased').not.toContain(word)
    }
  }

  // The fault is gone: her colleague reads both, and the retry of what she started by hand reads none.
  await scene.restart({ env: { SOVRIUM_FAULT_INJECTION: '' } })
  const direct = await start(scene.people.admin, 'list-for-the-office')
  for (const { word } of [a, b]) expect(await direct.text(), 'started now').toContain(word)
  const last = await retryAsStaff(scene, byHand)
  await expectCompletedReading(scene, last, [])
  const read = await readText(scene.people.admin.request, `/api/automations/runs/${last}`)
  for (const { word } of [a, b]) expect(read, 'started again').not.toContain(word)

  // The one that kept who she is was emptied with her account: nothing is left to start again.
  const refused = await scene.people.admin.request.post(
    `/api/admin/automations/runs/${called}/retry`,
    { data: {} }
  )
  expect(refused.status(), await refused.text()).toBe(409)
}

/** 022 */
const expectRetryReadsWhatTheRunDid = async (scene: TenantScene): Promise<void> => {
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Office')
  await start(scene.people.admin, 'list-for-the-office')
  const { request } = scene.people.admin
  const stopped = await latestRunIdOf(request, 'list-for-the-office')

  // The fault is gone: a run she starts now reads the invoices of both.
  await scene.restart({ env: { SOVRIUM_FAULT_INJECTION: '' } })
  const { admin } = scene.people
  const direct = await start(admin, 'list-for-the-office')
  expect(direct.status(), await direct.text()).toBe(200)
  for (const { word } of [a, b]) expect(await direct.text(), 'started now').toContain(word)

  await expectCompletedReading(scene, await retryAsStaff(scene, stopped), [a.word, b.word])
}

// ─── The operator's jobs at work ───────────────────────────────────────────

eachDialect('US-AUTOMATIONS-INSTANCE-AUTOMATIONS: Runs', (dialect) => {
  test(
    'APP-AUTOMATIONS-INSTANCE-001: a daily job lists the records of every organisation and changes each in its own',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an unpaid invoice in each organisation, and a daily job marking them late
      const scene = await startTenantApp(billingApp(), {
        databaseEngine: dialect,
        people: ['admin'],
      })
      // WHEN: the job runs
      // THEN: it saw whose each invoice was, and each is late in its organisation; a paid one is untouched
      await expectDailyJobServesBoth(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-002: a list naming one organisation returns its records only',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an invoice in each organisation
      const scene = await startTenantApp(billingApp(), { databaseEngine: dialect, people: [] })
      // WHEN: a job lists the invoices of one, then of the other
      // THEN: each answer holds that one's invoice only
      await expectListOfOneOrganization(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-003: a write naming no organisation, or none that exists, fails its step and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an unpaid invoice, and a job correcting the one it is told for the organisation it is told
      const scene = await startTenantApp(billingApp(), {
        databaseEngine: dialect,
        people: ['admin'],
      })
      // WHEN: it is told no organisation, then one that does not exist
      // THEN: nothing is written, the run says which step lacked it, and naming hers corrects it
      await expectWriteWithoutOrganizationFails(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-004: a write naming one organisation never reaches a record of the other',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an unpaid invoice of the second organisation
      const scene = await startTenantApp(billingApp(), { databaseEngine: dialect, people: [] })
      // WHEN: a job corrects it naming the first, then naming the second
      // THEN: the first changes nothing, the second does
      await expectWriteReachesTheOneNamed(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-005: a record a customer adds starts the job, whose answer only her organisation reads',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job answering each request a customer files
      const scene = await startTenantApp(billingApp(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member of the first organisation files one
      // THEN: its members read the answer, and the second's do not
      await expectRequestAnsweredToHerAlone(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-006: a payment notice sent with its secret settles the invoice it names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an unpaid invoice in each organisation, both under one number
      const scene = await startTenantApp(billingApp(), { databaseEngine: dialect, people: [] })
      // WHEN: the provider sends its notice without the secret, with another, then with the right one
      // THEN: the two first are refused and change nothing; the last settles that invoice alone
      await expectPaymentNoticeSettlesOne(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-007: a withdrawal filed by a visitor marks the contract it names and no other',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a running contract in each organisation, and a form anyone may send
      const scene = await startTenantApp(billingApp(), {
        databaseEngine: dialect,
        people: ['admin'],
      })
      // WHEN: a visitor withdraws from the first by its number
      // THEN: that contract is withdrawn and the other still runs
      await expectWithdrawalMarksHerContract(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-013: a run an owner starts stays in her organisation, and leaves a note staff alone read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an unpaid invoice in each organisation
      const scene = await startTenantApp(billingApp(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'admin'],
      })
      // WHEN: an owner disputes the other's invoice, then hers
      // THEN: hers alone changes, the note reaches staff, and a run changing a shared table is refused before anything runs
      await expectCustomerRunStaysInHers(scene)
      await expectNoCustomerRunChangesShared()
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-014: the code of a job lists every organisation and names one on each write',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an unpaid invoice in each organisation, and a job settling one from its code
      const scene = await startTenantApp(billingApp(), { databaseEngine: dialect, people: [] })
      // WHEN: the code writes without an organisation, then with it
      // THEN: the first fails and writes nothing; the second lists both and settles the one
      await expectCodeNamesTheOrganization(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-015: the runs of a job are listed to staff, and an owner is listed hers alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a daily job run once, and a dispute started by the owner of each organisation
      const scene = await startTenantApp(billingApp(), {
        databaseEngine: dialect,
        people: ['ownerA', 'ownerB', 'admin'],
      })
      // WHEN: each owner and staff list the runs
      // THEN: each owner sees her own, the job and the other's are missing to her, and staff see all
      await expectRunsListedToTheirOwn(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-016: an endpoint a key starts reads the id, the name and the limits of the key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an owner's key, then one limited to a contract and to this endpoint
      const scene = await startTenantApp(billingApp(), {
        databaseEngine: dialect,
        people: ['ownerA'],
      })
      // WHEN: each calls the endpoint
      // THEN: it answers with that key's id, name and limits
      await expectEndpointReadsTheKey(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-017: a note a job writes on a record is read by the people of its organisation alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an invoice in each organisation, a job noting on them, and an automation filing each note
      const scene = await startTenantApp(appWithNotes(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: the job notes on each, then changes and removes the first note
      // THEN: each organisation reads its own note and the reply it started, and nothing of the other
      await expectNotesReadWhereTheRecordIs(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-018: a run that belongs to no organisation is listed to staff, who alone answer its approval',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job and a word to the support team, each waiting for an approval
      const scene = await startTenantApp(appWithApprovals(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB', 'admin'],
      })
      // WHEN: the provider starts the job, and staff working in none and an owner the other
      // THEN: the owner reads and answers hers alone, staff answer the rest, and the job's record reaches its organisation
      await expectRunsOfNoOrganizationKeptToStaff(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-021: an approval asking everybody of a role waits for the people of its organisation alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: two people in each organisation, and an automation asking every member to agree
      const scene = await startTenantApp(billingApp([AGREE_TOGETHER]), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB'],
      })
      // WHEN: the two of the organisation it runs in agree
      // THEN: it goes on, with no word of the other organisation's
      await expectAllOfHersAreEnough(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-022: a run staff started and start again from the console reads what it read the first time',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an invoice in each organisation, and a run of staff listing them, stopped by a fault
      const scene = await startTenantApp(billingApp([LIST_FOR_THE_OFFICE]), {
        databaseEngine: dialect,
        mode: 'spawn',
        people: ['admin'],
        env: LISTING_STOPS,
      })
      // WHEN: she starts it again from the console, the fault gone
      // THEN: it lists the invoices of both
      await expectRetryReadsWhatTheRunDid(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-023: a run staff started, retried from the console and stopped again, reads on its next retry what the first run read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an invoice in each organisation, and a run of staff listing them, stopped by a fault
      const scene = await startTenantApp(billingApp([LIST_FOR_THE_OFFICE]), {
        databaseEngine: dialect,
        mode: 'spawn',
        people: ['admin'],
        env: LISTING_STOPS,
      })
      // WHEN: she retries it, the retry stops too, and she retries that one, the fault gone
      // THEN: it lists the invoices of both
      await expectSecondRetryReadsIt(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-024: a retry of a run staff started by hand no longer says who started it once her account is erased, and the next retry reads no record; one called with her session is emptied, and not started again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an invoice in each organisation, and two runs of staff listing them, one started by
      // hand and one called with her session, stopped by a fault and retried by a colleague
      const scene = await startTenantApp(billingApp([LIST_FOR_THE_OFFICE]), {
        databaseEngine: dialect,
        mode: 'spawn',
        people: ['admin'],
        env: LISTING_STOPS,
      })
      // WHEN: the account of who started them is erased, and the colleague retries each once more
      // THEN: neither retry says anything of her; the first is started again and reads nothing,
      // the second was emptied and is refused
      await expectNoRunNamesTheErased(scene, executeQuery)
    }
  )
})

// ─── The files a job makes ─────────────────────────────────────────────────

const storeIn = (bucket: string) => ({
  name: 'stored',
  type: 'file',
  operator: 'upload',
  props: {
    source: '{{trigger.data.content}}',
    path: '{{trigger.data.path}}',
    bucket,
    contentType: 'text/plain',
  },
})

/** A bill as a job makes it, for a customer or for nobody yet. */
const MAKE_BILL = storeIn('bills')

const BILLING_JOBS = [
  {
    name: 'bill-customer',
    organizations: 'all',
    trigger: BY_THE_PROVIDER,
    actions: [
      MAKE_BILL,
      recordStep('file', 'create', {
        table: 'invoices',
        organization: '{{trigger.data.organization}}',
        data: { number: '{{trigger.data.number}}', bill: '{{steps.stored.key}}' },
      }),
      answering({ key: '{{steps.stored.key}}' }),
    ],
  },
  {
    name: 'prepare-summary',
    organizations: 'all',
    trigger: BY_THE_PROVIDER,
    actions: [MAKE_BILL, answering({ key: '{{steps.stored.key}}' })],
  },
  {
    name: 'write-letter',
    trigger: BY_A_CUSTOMER,
    actions: [storeIn('letters'), answering({ key: '{{steps.stored.key}}' })],
  },
  {
    name: 'open-letter',
    trigger: BY_A_CUSTOMER,
    actions: [
      {
        name: 'open',
        type: 'file',
        operator: 'download',
        props: { key: '{{trigger.data.key}}' },
      },
      answering({ size: '{{steps.open.size}}', error: '{{steps.open.error}}' }),
    ],
  },
] as unknown as readonly Automation[]

/** The supplier's app, with a file on each invoice and the jobs that make them. */
const billingWithFiles = (jobs: readonly Automation[] = BILLING_JOBS): AppEncoded => {
  const app = billingApp(jobs)
  return {
    ...app,
    // The bills are the attachments of the invoices; no table names the letters.
    buckets: ['bills', 'letters'].map((name) => ({
      name,
      permissions: {
        upload: 'authenticated' as const,
        download: 'authenticated' as const,
        // A bucket lists its files once it says which of them a person may read.
        fileRules: {
          download: {
            when: { field: 'mimeType' as const, operator: 'in' as const, value: ['text/plain'] },
          },
        },
      },
    })),
    tables: app.tables!.map((table) =>
      table.name === 'invoices'
        ? {
            ...table,
            fields: [
              ...table.fields,
              { id: 3, name: 'bill', type: 'single-attachment' as const, bucket: 'bills' },
              { id: 4, name: 'changed_at', type: 'updated-at' as const },
            ],
          }
        : table
    ),
  }
}

const BILLS = '/api/buckets/bills/files'
const LETTERS = '/api/buckets/letters/files'
const fileIn = (files: string, key: string) => `${files}/${encodeURIComponent(key)}`
const billAt = (key: string) => fileIn(BILLS, key)
const asDataUri = (words: string) =>
  `data:text/plain;base64,${Buffer.from(words).toString('base64')}`

/** Have a job of the operator make a file; answers the key it was stored under. */
const makeFile = async (
  scene: TenantScene,
  automation: string,
  data: Readonly<Record<string, string>>
): Promise<string> => {
  const made = await notify(scene, automation, data)
  expect(made.status(), await made.text()).toBe(200)
  const { key } = (await made.json()) as { readonly key?: string }
  expect(key, `${automation} stored a file`).toBeTruthy()
  return String(key)
}

/** A person is told of a file as of one no key holds, and finds it in no list. */
const expectFileUnknownTo = async (
  { name, request }: ScenePerson,
  key: string,
  files = BILLS
): Promise<void> => {
  const missing = await request.get(fileIn(files, '2026-01/no-such-file.txt'))
  const answer = await request.get(fileIn(files, key))
  expect({ status: answer.status(), body: await answer.text() }, name).toEqual({
    status: 404,
    body: await missing.text(),
  })
  expect(await readText(request, files), `the list of ${name}`).not.toContain(key)
}

/** 019 */
const expectJobFileBelongsToItsRecord = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB, admin } = scene.people
  const { a, b } = scene.organizations
  const bill = (organization: string, number: string, words: string) =>
    makeFile(scene, 'bill-customer', {
      organization,
      number,
      path: `2026-11/${number}.txt`,
      content: asDataUri(words),
    })
  const hers = await bill(a.id, 'B-2026-11-041', 'November, 812.40 euros')
  const theirs = await bill(b.id, 'B-2026-11-042', 'November, 96.10 euros')

  for (const [person, own, other, words] of [
    [memberA, hers, theirs, 'November, 812.40 euros'],
    [memberB, theirs, hers, 'November, 96.10 euros'],
  ] as const) {
    expect(await readText(person.request, billAt(own)), person.name).toBe(words)
    expect(await readText(person.request, BILLS), `the list of ${person.name}`).toContain(own)
    await expectFileUnknownTo(person, other)
  }

  await scene.underTest.close(ownerA, a)
  await scene.underTest.erase(a)
  expect(await scene.rows('system.file_storage_metadata', { key: hers })).toEqual([])
  expect((await admin.request.get(billAt(hers))).status(), 'hers, to staff').toBe(404)
  expect((await admin.request.get(billAt(theirs))).status(), 'the other, to staff').toBe(200)
}

/** 020 */
const expectLooseJobFileKeptByStaff = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  const words = 'All customers, November: 908.50 euros'
  const key = await makeFile(scene, 'prepare-summary', {
    path: '2026-11/summary.txt',
    content: asDataUri(words),
  })
  expect(await readText(admin.request, billAt(key)), 'to staff').toBe(words)
  expect(await readText(admin.request, BILLS), 'the list of staff').toContain(key)
  for (const person of [memberA, memberB]) await expectFileUnknownTo(person, key)

  const name = (bill: string) =>
    memberA.request.post('/api/tables/invoices/records', {
      data: { fields: { number: 'B-2026-11-043', bill } },
    })
  const unknown = await name('2026-01/no-such-bill.txt')
  expect(unknown.status(), await unknown.text()).toBe(400)
  const refused = await name(key)
  expect({ status: refused.status(), body: await refused.text() }).toEqual({
    status: 400,
    body: await unknown.text(),
  })
  expect(await scene.rows('invoices', { number: 'B-2026-11-043' })).toEqual([])
}

/** 026 */
const expectRunFileKeptWhereItRan = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB, none, admin } = scene.people
  const write = async (person: ScenePerson, name: string, words: string): Promise<string> => {
    const written = await start(person, 'write-letter', {
      path: `letters/${name}.txt`,
      content: asDataUri(words),
    })
    expect(written.status(), await written.text()).toBe(200)
    return String(((await written.json()) as { readonly key: string }).key)
  }
  const letterAt = (key: string) => fileIn(LETTERS, key)
  const words = 'The meter of the Quartzite workshop is read on Tuesday.'
  const hers = await write(memberA, 'quartzite', words)
  const theirs = await write(memberB, 'feldspar', 'The Feldspar depot moves in March.')

  expect(await readText(ownerA.request, letterAt(hers)), 'to a colleague').toBe(words)
  expect(await readText(ownerA.request, LETTERS), 'the list of a colleague').toContain(hers)
  await expectFileUnknownTo(memberB, hers, LETTERS)
  await expectFileUnknownTo(memberA, theirs, LETTERS)

  // A step opens what its run may read, and is told of the rest as of a file no key holds.
  const opened = async (person: ScenePerson, key: string) => {
    const answer = await start(person, 'open-letter', { key })
    expect(answer.status(), await answer.text()).toBe(200)
    return answer.text()
  }
  expect(await opened(ownerA, hers), 'opened by a run of hers').toContain(String(words.length))
  const missing = 'letters/no-such-letter.txt'
  expect((await opened(memberB, hers)).replace(hers, missing), 'by a run of the other').toBe(
    await opened(memberB, missing)
  )

  // A person working in none: what her run writes is for staff.
  const loose = await write(none, 'nobody', 'A letter of no customer.')
  for (const person of [memberA, memberB, none]) await expectFileUnknownTo(person, loose, LETTERS)
  expect(await readText(admin.request, letterAt(loose)), 'to staff').toBe(
    'A letter of no customer.'
  )
}

// ─── What a failed run leaves ───────────────────────────────────────────────

/** Two automations keeping nothing of a run that fails: one of a customer, one of the operator. */
const settlingWith = (cardService: string): readonly Automation[] => {
  const charge = {
    name: 'charge',
    type: 'http',
    operator: 'request',
    props: { url: `${cardService}-{{trigger.data.card}}`, method: 'POST' },
  }
  const mark = (name: string, status: string) =>
    recordStep(name, 'update', {
      table: 'invoices',
      filter: where('id', '{{trigger.data.invoice}}'),
      data: { status },
    })
  return [
    {
      name: 'settle-invoice',
      onFailure: 'rollback',
      trigger: BY_A_CUSTOMER,
      actions: [
        // Twice the same record: the second change is undone, then the first.
        mark('begin', 'charging'),
        mark('settle', 'settled'),
        recordStep('fee', 'create', {
          table: 'invoices',
          data: { number: 'Fee {{trigger.data.reference}}', status: 'settled' },
        }),
        recordStep('tell_staff', 'create', {
          table: 'support_notes',
          data: { note: 'Settled {{trigger.data.reference}}' },
        }),
        charge,
      ],
    },
    {
      name: 'settle-everyone',
      organizations: 'all',
      onFailure: 'rollback',
      trigger: BY_THE_PROVIDER,
      actions: [
        recordStep('waiting', 'list', { table: 'invoices', filter: where('status', 'waiting') }),
        each(
          '{{steps.waiting.records}}',
          recordStep('settle', 'update', {
            table: 'invoices',
            organization: '{{loop.item.organization}}',
            filter: where('id', '{{loop.item.id}}'),
            data: { status: 'collected' },
          })
        ),
        charge,
      ],
    },
  ] as unknown as readonly Automation[]
}

const CARDS = 'cards'

/** The card service takes one card and declines the other. */
const answerCards = async (mockServer: MockServer): Promise<void> => {
  await mockServer.seedResponse(`${CARDS}-accepted`, { charged: true }, 200)
  await mockServer.seedResponse(`${CARDS}-declined`, { error: 'card declined' }, 500)
}

/** 025 */
const expectFailedRunUndoneWhereItWrote = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const { a, b } = await fileTwins(scene, 'invoices.number', 'Charged', { status: 'unpaid' })
  const statusOf = (id: string) => storedField(scene, 'invoices', id, 'status')
  const latestRun = async (reference: string) => {
    const named = async () =>
      (await scene.rows('system.automation_runs')).filter(({ trigger_data: data }) =>
        JSON.stringify(data ?? '').includes(reference)
      )
    await expect
      .poll(async () => (await named()).map(({ status }) => String(status)), { timeout: 30_000 })
      .toEqual([expect.stringMatching(/^(failed|completed)$/)])
    const [run] = await named()
    return run!
  }

  // The same automation in each organisation: one card is taken, the other declined.
  await start(memberB, 'settle-invoice', { invoice: b.id, reference: 'FELDSPAR', card: 'accepted' })
  expect((await latestRun('FELDSPAR'))['status']).toBe('completed')
  await start(memberA, 'settle-invoice', {
    invoice: a.id,
    reference: 'QUARTZITE',
    card: 'declined',
  })
  const failed = await latestRun('QUARTZITE')
  expect(failed['status']).toBe('failed')
  expect(JSON.stringify(failed['error'])).toMatch(/4 record writes undone, 0 left as it was/)

  expect(await statusOf(a.id), 'hers, as it was').toBe('unpaid')
  expect(await scene.rows('invoices', { number: 'Fee QUARTZITE' })).toEqual([])
  expect(await scene.rows('support_notes', { note: 'Settled QUARTZITE' })).toEqual([])
  expect(await statusOf(b.id), "the other's, settled by its own run").toBe('settled')
  expect(await scene.rows('invoices', { number: 'Fee FELDSPAR' })).toHaveLength(1)
  expect(await scene.rows('support_notes', { note: 'Settled FELDSPAR' })).toHaveLength(1)

  // The operator's: what it wrote in each organisation is put back in each.
  const waiting = await fileTwins(scene, 'invoices.number', 'Collected', { status: 'waiting' })
  const collect = (reference: string, card: string) =>
    notify(scene, 'settle-everyone', { reference, card })
  await collect('NOVEMBER-FIRST', 'declined')
  const undone = await latestRun('NOVEMBER-FIRST')
  expect(undone['status']).toBe('failed')
  expect(JSON.stringify(undone['error'])).toMatch(/2 record writes undone, 0 left as it was/)
  expect(await statusOf(waiting.a.id), 'the first').toBe('waiting')
  expect(await statusOf(waiting.b.id), 'the second').toBe('waiting')

  await collect('NOVEMBER-AGAIN', 'accepted')
  expect((await latestRun('NOVEMBER-AGAIN'))['status']).toBe('completed')
  expect(await statusOf(waiting.a.id), 'the first, collected').toBe('collected')
  expect(await statusOf(waiting.b.id), 'the second, collected').toBe('collected')
}

eachDialect('US-AUTOMATIONS-INSTANCE-AUTOMATIONS: Files', (dialect) => {
  test(
    'APP-AUTOMATIONS-INSTANCE-019: a file a job attaches to the record of an organisation belongs to that organisation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job making the monthly bill of a customer and attaching it to her invoice
      const scene = await startTenantApp(billingWithFiles(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'admin'],
      })
      // WHEN: it serves each organisation, then the first is closed and erased
      // THEN: each reads and lists her own bill only, and the first's goes with it
      await expectJobFileBelongsToItsRecord(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-020: a file a job attaches to nothing is read by staff alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a job making one summary of every customer
      const scene = await startTenantApp(billingWithFiles(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin'],
      })
      // WHEN: a member of each organisation reads it, lists the files and names it on an invoice
      // THEN: each is told what an unknown file is told, and staff read it
      await expectLooseJobFileKeptByStaff(scene)
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-026: a file a run writes is read, and opened by a later run, in its organisation only',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an automation writing a letter and one opening the letter it is told, for anyone signed in
      const scene = await startTenantApp(billingWithFiles(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'none', 'admin'],
      })
      // WHEN: a member of each organisation writes one, and a person working in none does
      // THEN: each letter is read and opened where it was written, the last by staff alone
      await expectRunFileKeptWhereItRan(scene)
    }
  )
})

eachDialect('US-AUTOMATIONS-INSTANCE-AUTOMATIONS: A run undone', (dialect) => {
  test(
    'APP-AUTOMATIONS-INSTANCE-025: a failed run that keeps nothing puts back what it wrote, in its organisation or in each one it served',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp, mockServer }) => {
      // GIVEN: an automation of the customers and one of the operator, each undone when a card is declined
      await answerCards(mockServer)
      const scene = await startTenantApp(
        billingWithFiles(settlingWith(mockServer.getApiUrl(CARDS))),
        { databaseEngine: dialect, people: ['memberA', 'memberB'] }
      )
      // WHEN: each organisation runs the first, one card declined, then the operator's fails and succeeds
      // THEN: the declined ones leave every record as it was, and the others what they wrote
      await expectFailedRunUndoneWhereItWrote(scene)
    }
  )
})

test.describe('US-AUTOMATIONS-INSTANCE-AUTOMATIONS: What an app may not declare', () => {
  test(
    'APP-AUTOMATIONS-INSTANCE-008: a customer starts no job directly',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a job serving every organisation
      // WHEN: it starts on a button, a form or a call a customer may make
      // THEN: each is refused, saying to start it on a record; reserved to an administrator it is accepted
      await expectNoCustomerStartsAJob()
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-009: a schedule reaching a customer table says it serves every organisation',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a nightly automation that does not say it serves every organisation
      // WHEN: it lists the invoices, then the notes staff share
      // THEN: the first is refused, naming the table; the second is accepted
      await expectScheduleSaysItServesAll()
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-010: a job names an organisation on each write, and an ordinary automation never does',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a job and an automation a member starts
      // WHEN: the job writes without an organisation, and the other names one on a write, then on a read
      // THEN: each is refused, naming the step; the other way round both are accepted
      await expectWritesNameAnOrganization()
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-011: validate refuses a job a runAs account, and a call between an automation that is a job and one that is not',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a job serving every organisation
      // WHEN: it acts as another, calls an ordinary automation, or is called by one
      // THEN: each is refused, naming both automations; two jobs may call each other
      await expectJobsStayOnTheirSide()
    }
  )

  test(
    'APP-AUTOMATIONS-INSTANCE-012: validate refuses jobs, named organisations and organisation steps in an app without organisations',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an app that declares no organisations
      // WHEN: an automation serves them all, names one, or lists, closes and erases them
      // THEN: each is refused, naming the automation; without them it is accepted
      await expectOrganizationsDeclaredFirst()
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

eachDialect('APP-AUTOMATIONS-INSTANCE-REGRESSION', (dialect) => {
  test(
    'APP-AUTOMATIONS-INSTANCE-REGRESSION: the jobs of the operator serve two organisations, each write landing in one',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startTenantApp, executeQuery, mockServer }) => {
      test.setTimeout(240_000)

      const scene = await test.step('Setup: the app of an energy supplier and two customers', () =>
        startTenantApp(billingApp([...AUTOMATIONS, LIST_FOR_THE_OFFICE]), {
          databaseEngine: dialect,
          mode: 'spawn',
          people: ['ownerA', 'memberA', 'ownerB', 'memberB', 'admin'],
          env: LISTING_STOPS,
        }))

      await test.step('APP-AUTOMATIONS-INSTANCE-001: a daily job', async () => {
        await expectDailyJobServesBoth(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-002: a list naming one organisation', async () => {
        await expectListOfOneOrganization(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-003: a write naming none', async () => {
        await expectWriteWithoutOrganizationFails(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-004: a write naming the wrong one', async () => {
        await expectWriteReachesTheOneNamed(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-005: a request a customer files', async () => {
        await expectRequestAnsweredToHerAlone(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-006: a notice from the payment provider', async () => {
        await expectPaymentNoticeSettlesOne(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-007: a withdrawal filed by a visitor', async () => {
        await expectWithdrawalMarksHerContract(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-013: a run an owner starts', async () => {
        await expectCustomerRunStaysInHers(scene)
        await expectNoCustomerRunChangesShared()
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-014: a job written in code', async () => {
        await expectCodeNamesTheOrganization(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-015: who is listed which runs', async () => {
        await expectRunsListedToTheirOwn(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-016: an endpoint a key starts', async () => {
        await expectEndpointReadsTheKey(scene)
      })

      // The three last on this app: each starts the server again, the fault gone.
      await test.step('APP-AUTOMATIONS-INSTANCE-023: a retry of staff, retried', async () => {
        await expectSecondRetryReadsIt(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-022: a run of staff, retried', async () => {
        await scene.restart({ env: LISTING_STOPS })
        await expectRetryReadsWhatTheRunDid(scene)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-024: the retries of staff erased since', async () => {
        await scene.restart({ env: LISTING_STOPS })
        await expectNoRunNamesTheErased(scene, executeQuery)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-017: notes a job writes', async () => {
        const noted = await startTenantApp(appWithNotes(), {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['memberA', 'memberB'],
        })
        await expectNotesReadWhereTheRecordIs(noted)
      })

      const approving =
        await test.step('Setup: the same app, where some work waits for a word', () =>
          startTenantApp(appWithApprovals(AGREE_TOGETHER), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['ownerA', 'memberA', 'memberB', 'admin'],
          }))

      await test.step('APP-AUTOMATIONS-INSTANCE-018: runs of no organisation', async () => {
        await expectRunsOfNoOrganizationKeptToStaff(approving)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-021: everybody of a role', async () => {
        await expectAllOfHersAreEnough(approving)
      })

      const billing = await test.step('Setup: the app whose jobs make bills', async () => {
        await answerCards(mockServer)
        const jobs = [...BILLING_JOBS, ...settlingWith(mockServer.getApiUrl(CARDS))]
        return startTenantApp(billingWithFiles(jobs), {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['memberA', 'ownerA', 'memberB', 'none', 'admin'],
        })
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-025: a failed run undone', async () => {
        await expectFailedRunUndoneWhereItWrote(billing)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-026: a file a run writes', async () => {
        await expectRunFileKeptWhereItRan(billing)
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-020: a file attached to nothing', async () => {
        await expectLooseJobFileKeptByStaff(billing)
      })

      // Last on this app: it erases the first organisation.
      await test.step('APP-AUTOMATIONS-INSTANCE-019: a file attached to a record', async () => {
        await expectJobFileBelongsToItsRecord(billing)
      })

      // What `sovrium validate` says does not depend on the database: asked once.
      if (dialect === 'postgres') return

      await test.step('APP-AUTOMATIONS-INSTANCE-008: who may start a job', async () => {
        await expectNoCustomerStartsAJob()
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-009: a schedule', async () => {
        await expectScheduleSaysItServesAll()
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-010: what a write names', async () => {
        await expectWritesNameAnOrganization()
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-011: who a job acts as and calls', async () => {
        await expectJobsStayOnTheirSide()
      })

      await test.step('APP-AUTOMATIONS-INSTANCE-012: an app without organisations', async () => {
        await expectOrganizationsDeclaredFirst()
      })
    }
  )
})
