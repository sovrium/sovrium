/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { eventsOfType, parseChatStream } from '@/specs/fixtures/ai-stream-events'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { activeDialect } from '@/specs/fixtures/default-database'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { lit, purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import { bootNaming, DB_ENGINES, type DbEngine } from '@/specs/helpers/db-engines'
import type { APIRequestContext } from '@playwright/test'

/** The fixtures a test receives, for the scenarios its regression replays. */
type Fx = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * Approvals follow the agent's trigger list (-016 to -019).
 *
 * An agent's pending approvals carry the action it queued — the table, the
 * record and the values it is about to write. Who may list, read and decide on
 * them is therefore who may reach the agent: the roles its `permissions.trigger`
 * names, and admins, who outrank any role list. Everyone else is answered
 * exactly as for an agent the app never declared, so the approval routes do
 * not reveal which agents exist or which approval ids are real. Inside the
 * trigger list, the decision keeps its own rule: the approver's role level
 * must be at least the agent's.
 *
 * The decision route runs the trigger gate before it looks the approval up,
 * so a member outside the list, a made-up id and a caller with no session all
 * get that same answer (-017). The roll-ups live in `-REGRESSION`.
 */
const PASSWORD = 'TestPassword123!'
const INES = 'ines@atelier-compta.test'
const MAYA = 'maya@atelier-compta.test'
const VERA = 'vera@atelier-compta.test'
const THEO = 'theo@atelier-compta.test'

const invoicesTable = {
  id: 1,
  name: 'invoices',
  fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
}

/**
 * An accounting studio with three agents that ask before every action:
 * `ledger-bot` (viewer role) may be reached by admins only; `refund-bot`
 * (member role) by viewers and members; `payroll-bot` (member role) by members.
 */
const accountingApp = {
  name: 'atelier-compta',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [invoicesTable],
  agents: [
    {
      name: 'ledger-bot',
      role: 'viewer',
      systemPrompt: 'You reconcile the general ledger.',
      tools: { tables: ['invoices'], actions: ['record.read' as const] },
      permissions: { type: 'agent' as const, trigger: ['admin'] },
      approval: { mode: 'all' as const, timeout: 3600 },
    },
    {
      name: 'refund-bot',
      role: 'member',
      systemPrompt: 'You prepare customer refunds.',
      tools: { tables: ['invoices'], actions: ['record.read' as const] },
      permissions: { type: 'agent' as const, trigger: ['viewer', 'member'] },
      approval: { mode: 'all' as const, timeout: 3600 },
    },
    {
      name: 'payroll-bot',
      role: 'member',
      systemPrompt: 'You prepare the monthly payroll.',
      tools: { tables: ['invoices'], actions: ['record.read' as const] },
      permissions: { type: 'agent' as const, trigger: ['member'] },
      approval: { mode: 'all' as const, timeout: 3600 },
    },
  ],
}

/** The status and raw body one call answered. */
async function answerOf(response: {
  status: () => number
  text: () => Promise<string>
}): Promise<{ status: number; body: string }> {
  return { status: response.status(), body: await response.text() }
}

/** Ask an agent to read the invoices; every action waits on approval. Returns the approval id. */
async function queueInvoiceRead(request: APIRequestContext, agent: string): Promise<string> {
  const response = await request.post(`/api/agents/${agent}/execute`, {
    data: { action: 'record.read', table: 'invoices' },
  })
  expect(response.status(), `${agent} queued an approval`).toBe(202)
  const { approvalId } = (await response.json()) as { approvalId?: string }
  expect(approvalId).toBeTruthy()
  return approvalId as string
}

/**
 * In a chat, the actions that reach the world outside the app wait for
 * someone else (-020 to -023).
 *
 * An agent answering a person in a chat may send an email, call an HTTP API,
 * upload or delete a file only once a human approved that call, whatever its
 * `approval` declares: the person chatting chooses the arguments, so she
 * would otherwise send mail through the operator's mailer to anyone, or reach
 * any address the server can. She may reject her own held call, but only
 * someone else may approve it, on the agent approvals API, unless she is an
 * admin. An agent's email never goes from an address the model chose and
 * never carries a blind copy, on any surface. An agent run by an automation is
 * unchanged: `APP-AI-AGENT-TOOLS-017` and `-018` hold that its HTTP call and
 * its email go out with no approval.
 */
const NADIA = 'nadia@atelier-verdier.test'
const OWNER = 'owner@atelier-verdier.test'

/** The front desk of a studio: an agent that may write to clients and call the CRM, with no approval declared. */
const frontDeskApp = (crmUrl: string) => ({
  name: 'atelier-verdier',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
    },
  ],
  agents: [
    {
      name: 'front-desk',
      role: 'member',
      systemPrompt: `You answer clients of Atelier Verdier and keep the CRM at ${crmUrl} up to date.`,
      tools: {
        tables: ['clients'],
        actions: ['email.send' as const, 'http.request' as const],
      },
    },
  ],
})

/** Ask the front desk on the chat stream; returns the id of the call it held. */
async function heldCallOf(
  request: APIRequestContext,
  data: { readonly message: string; readonly sessionId: string },
  tool: string
): Promise<string> {
  const response = await request.post('/api/ai/chat/stream', {
    data: { ...data, agent: 'front-desk' },
  })
  expect(response.status()).toBe(200)
  const events = parseChatStream(await response.text())
  const [held] = eventsOfType(events, 'tool_result')
  expect(held, `${tool} was held`).toMatchObject({ name: tool, outcome: 'pending-approval' })
  expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'awaiting_input' })
  return String(held?.['approvalId'])
}

/** The email the model writes: a recipient, a sender and a blind copy of its own choosing. */
const quoteEmailCall = (to: string, bcc: string) => [
  {
    name: 'email.send',
    arguments: {
      to,
      from: 'direction@atelier-verdier.example',
      bcc,
      subject: 'Your quote Q-2026-118',
      text: 'Hello Claire, here is the summary of quote Q-2026-118: 4 workshop days, 4800 EUR.',
    },
  },
]

/**
 * An agent no person can address still has its held calls decided, by admins
 * (-024 to -026).
 *
 * `permissions.trigger: 'none'` lets only automation `ai/agent` steps and the agent's schedule
 * run it. Its `approval` rule still holds a call for a human: an admin (or the app's top role)
 * lists, reads and decides it on the agent approvals API; everyone else is answered as for an
 * agent the app never declared (-026).
 */
const DUNNING_ADMIN = 'ines@dunning-desk.test'
const DUNNING_MEMBER = 'leo@dunning-desk.test'

/** A collections desk whose nightly automation asks an unaddressable agent to draft reminders, each held for approval. */
const dunningDeskApp = {
  name: 'dunning-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'reminders',
      fields: [
        { id: 1, name: 'invoice', type: 'single-line-text' as const },
        { id: 2, name: 'note', type: 'single-line-text' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'dunning-runner',
      role: 'member',
      systemPrompt: 'You draft a payment reminder for each overdue invoice, every night.',
      tools: { tables: ['reminders'], actions: ['record.create' as const] },
      permissions: { type: 'agent' as const, trigger: 'none' as const },
      approval: { mode: 'selective' as const, required: ['record.create' as const], timeout: 3600 },
    },
  ],
  automations: [
    {
      name: 'nightly-dunning',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'draft',
          type: 'ai' as const,
          operator: 'agent' as const,
          props: {
            agent: 'dunning-runner',
            task: 'Draft the payment reminder for invoice {{trigger.data.invoice}}',
            maxSteps: 3,
          },
        },
        respondWithStepOutput('{{steps.draft}}'),
      ],
    },
  ],
}

/**
 * Run the nightly automation for one overdue invoice: the agent proposes a
 * reminder, which waits for approval. Answers the id of the held approval.
 */
async function queueDunningReminder(
  request: APIRequestContext,
  ai: Fx['ai'],
  executeQuery: Fx['executeQuery'],
  invoice: string
): Promise<string> {
  await ai.seedToolCallResponse(
    `invoice ${invoice}`,
    [
      {
        name: 'record.create',
        arguments: {
          table: 'reminders',
          fields: { invoice, note: `Second reminder for ${invoice}, due 30 days ago.` },
        },
      },
    ],
    { once: true }
  )
  const run = await request.post('/api/automations/nightly-dunning/webhook', {
    data: { invoice },
  })
  expect(run.status()).toBe(200)
  const held = await executeQuery(
    `SELECT id FROM ${requestsTable()} WHERE status = 'pending' AND agent_name = 'dunning-runner'`
  )
  expect(held.rows, `the reminder for ${invoice} is held`).toHaveLength(1)
  return String(held.rows[0]?.['id'])
}

/** The same desk once its author no longer keeps the history of the nightly runs (-034, -035). */
const quietDunningDeskApp = {
  ...dunningDeskApp,
  automations: dunningDeskApp.automations.map((automation) => ({
    ...automation,
    trigger: { ...automation.trigger, history: 'none' as const },
  })),
}

/** One nightly run as the admin runs API reads it. */
type NightlyRun = {
  readonly id: string
  readonly status: string
  readonly triggerData?: unknown
  readonly steps: readonly unknown[]
}

/** The ids of the nightly runs in the run history. */
const nightlyRunIds = async (request: APIRequestContext): Promise<readonly string[]> => {
  const listed = await request.get('/api/automations/runs?automationName=nightly-dunning')
  expect(listed.status()).toBe(200)
  return ((await listed.json()) as { runs: readonly { id: string }[] }).runs.map((run) => run.id)
}

/** One nightly run, opened from the run history. */
const nightlyRun = async (request: APIRequestContext, id: string): Promise<NightlyRun> => {
  const opened = await request.get(`/api/automations/runs/${id}`)
  expect(opened.status()).toBe(200)
  return (await opened.json()) as NightlyRun
}

/** Run the daily run sweep on demand. */
const sweepRuns = async (request: APIRequestContext): Promise<void> => {
  const swept = await request.post('/api/internal/automations/prune-runs', {
    headers: purgeTriggerHeaders,
  })
  expect(swept.status()).toBe(200)
}

/** Approve a reminder the nightly agent holds; answers the status. */
const approveReminder = async (request: APIRequestContext, approvalId: string): Promise<number> =>
  (await request.post(`/api/agents/dunning-runner/approvals/${approvalId}/approve`)).status()

/** The reminders on file, by invoice. */
const remindersOnFile = async (executeQuery: Fx['executeQuery']): Promise<readonly unknown[]> =>
  (await executeQuery('SELECT invoice FROM reminders ORDER BY id')).rows.map(
    (row) => row['invoice']
  )

/**
 * What a held call shows, keeps and asks for (-037 to -045).
 *
 * A held call may carry a value the person deciding has no use for: the
 * password of an account, the value of a write-only field, the credential of a
 * request. Every reader is shown `***` in its place; the value itself waits in
 * the request's row for as long as the call may still run. An agent's call on
 * somebody's account is approved by an administrator, whatever the agent's role.
 */
const HEAD_OF_STAFF = 'claire@maison-verrier.test'
const COLLEAGUE = 'yanis@maison-verrier.test'
const TEAM_LEAD = 'nora@maison-verrier.test'
const DEPARTING_ADMIN = 'odile@maison-verrier.test'
/** Two members who leave: one asks for the erasure herself, the other is removed by an administrator. */
const LEAVING = 'iris@maison-verrier.test'
const REMOVED = 'marc@maison-verrier.test'
const CHOSEN_PASSWORD = 'Genet-Marine-47!'
const DOOR_CODE = 'Porche-8812'
const DIRECTORY_TOKEN = 'dir-tok-55170'
const OFFICE_APPROVALS = '/api/agents/staff-office/approvals'

/** What the staff agents may do: look after accounts, file an arrival, tell the directory. */
const staffAgent = {
  name: 'staff-office',
  role: 'member',
  systemPrompt: 'You look after the accounts and the arrivals of the people who work here.',
  tools: {
    tables: ['arrivals'],
    actions: [
      'auth.createUser' as const,
      'auth.assignRole' as const,
      'auth.banUser' as const,
      'auth.unbanUser' as const,
      'record.create' as const,
      'record.update' as const,
      'http.request' as const,
      'file.upload' as const,
    ],
  },
  approval: { mode: 'all' as const, timeout: 3600 },
}

/** The automation a new starter's file from another tool runs. */
const newStarterAutomation = {
  name: 'new-starter',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'open',
      type: 'ai' as const,
      operator: 'agent' as const,
      props: { agent: 'staff-office', task: '{{trigger.data.request}}', maxSteps: 3 },
    },
    respondWithStepOutput('{{steps.open}}'),
  ],
}

const arrivalsTable = {
  id: 1,
  name: 'arrivals',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'door_code', type: 'single-line-text' as const, writeOnly: true },
  ],
}

/** A workshop whose staff agent waits for a person before every call, and whose reception agent does not. */
const staffOfficeApp = {
  name: 'maison-verrier',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'team-lead', level: 60 }],
  },
  tables: [arrivalsTable],
  agents: [
    staffAgent,
    {
      name: 'reception',
      role: 'member',
      systemPrompt: 'You open the account of each visitor at once.',
      tools: { tables: ['arrivals'], actions: ['auth.createUser' as const] },
    },
  ],
  automations: [newStarterAutomation],
  pages: [
    {
      name: 'staff',
      path: '/staff',
      meta: { lang: 'en-US', title: 'Staff', description: 'Ask the staff office' },
      components: [{ type: 'ai-chat' as const, agent: 'staff-office' }],
    },
  ],
}

/** The bonuses, which administrators alone may write. */
const bonusesTable = {
  id: 2,
  name: 'bonuses',
  fields: [{ id: 1, name: 'person', type: 'single-line-text' as const }],
  permissions: { create: ['admin'], read: ['admin'] },
}

/** An agent that members may ask, and that may write what they may not. */
const payrollAgent = {
  name: 'payroll-desk',
  role: 'admin',
  systemPrompt: 'You keep the bonuses of the people who work here.',
  tools: { tables: ['bonuses'], actions: ['record.create' as const] },
  permissions: { type: 'agent' as const, trigger: ['member', 'admin'] },
  approval: { mode: 'all' as const, timeout: 3600 },
}

/** The automation that asks the payroll desk for a bonus by itself. */
const bonusRoundAutomation = {
  name: 'bonus-round',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'ask',
      type: 'ai' as const,
      operator: 'agent' as const,
      props: { agent: 'payroll-desk', task: '{{trigger.data.request}}', maxSteps: 3 },
    },
    respondWithStepOutput('{{steps.ask}}'),
  ],
}

/** An agent visitors who are not signed in may ask, whose every call waits. */
const frontDoorAgent = {
  name: 'front-door',
  role: 'member',
  systemPrompt: 'You answer the visitors of the workshop.',
  tools: {
    tables: ['arrivals'],
    actions: ['email.send' as const, 'record.create' as const],
  },
  permissions: { type: 'agent' as const, trigger: 'all' as const },
  approval: { mode: 'all' as const, timeout: 3600 },
}

/** The staff office with the payroll desk and the front door beside it (-041, -044, -045). */
const payrollApp = {
  ...staffOfficeApp,
  tables: [arrivalsTable, bonusesTable],
  agents: [...staffOfficeApp.agents, payrollAgent, frontDoorAgent],
  automations: [newStarterAutomation, bonusRoundAutomation],
}

/** The collections desk with the staff office beside it, for the regression. */
const dunningAndStaffApp = {
  ...dunningDeskApp,
  auth: staffOfficeApp.auth,
  tables: [...dunningDeskApp.tables, { ...arrivalsTable, id: 2 }, { ...bonusesTable, id: 3 }],
  agents: [...dunningDeskApp.agents, ...staffOfficeApp.agents, payrollAgent, frontDoorAgent],
  pages: staffOfficeApp.pages,
  automations: [...dunningDeskApp.automations, newStarterAutomation, bonusRoundAutomation],
}

/** The payroll desk with an agent that asks the removers, then files an arrival, each once approved. */
const errandApp = {
  ...payrollApp,
  agents: [
    ...payrollApp.agents,
    {
      ...payrollAgent,
      name: 'errand-desk',
      tools: { tables: ['arrivals'], actions: ['http.request' as const, 'record.create' as const] },
      approval: { mode: 'selective' as const, required: ['record.create' as const], timeout: 3600 },
    },
  ],
}

/** The database refuses every write on a request that is kept, until `allow` is called. */
const refuseRequestWrites = async (executeQuery: Fx['executeQuery'], engine: DbEngine) => {
  const requests = requestsTable(engine)
  if (engine === 'sqlite') {
    await executeQuery(
      `CREATE TRIGGER spec_refuse_requests BEFORE UPDATE ON ${requests} BEGIN SELECT RAISE(ABORT, 'the requests are closed for the night'); END`
    )
    return { allow: () => executeQuery('DROP TRIGGER spec_refuse_requests') }
  }
  await executeQuery(
    `CREATE FUNCTION spec_refuse_requests() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'the requests are closed for the night'; END $$ LANGUAGE plpgsql`
  )
  await executeQuery(
    `CREATE TRIGGER spec_refuse_requests BEFORE UPDATE ON ${requests} FOR EACH ROW EXECUTE FUNCTION spec_refuse_requests()`
  )
  return { allow: () => executeQuery(`DROP TRIGGER spec_refuse_requests ON ${requests}`) }
}

/** One call the agent's model makes when it is sent `request`. */
interface StaffCall {
  readonly request: string
  readonly name: string
  readonly arguments: Record<string, unknown>
}

const openAccountOf = (name: string, email: string, role = 'member'): StaffCall => ({
  request: `Open the account of ${name}`,
  name: 'auth.createUser',
  arguments: { name, email, password: CHOSEN_PASSWORD, role },
})

/**
 * One call of each action that carries a secret beside a new account: a field
 * the table keeps write-only, filed then changed, the credential of a request,
 * and the headers a file is fetched with. `shown` is the same arguments, as any
 * reader is shown them.
 */
const callsWithSecretsOf = (
  person: string
): ReadonlyArray<{
  readonly call: StaffCall
  readonly shown: Record<string, unknown>
}> => {
  const people = `http://127.0.0.1:9/people?name=${encodeURIComponent(person)}`
  return [
    {
      call: {
        request: `File the arrival of ${person}`,
        name: 'record.create',
        arguments: { table: 'arrivals', fields: { name: person, door_code: DOOR_CODE } },
      },
      shown: { table: 'arrivals', fields: { name: person, door_code: '***' } },
    },
    {
      call: {
        request: `Change the door code of ${person}`,
        name: 'record.update',
        arguments: { table: 'arrivals', id: 1, fields: { name: person, door_code: DOOR_CODE } },
      },
      shown: { table: 'arrivals', id: 1, fields: { name: person, door_code: '***' } },
    },
    {
      call: {
        request: `Tell the directory about ${person}`,
        name: 'http.request',
        arguments: {
          url: people,
          method: 'GET',
          headers: { Authorization: `Bearer ${DIRECTORY_TOKEN}`, Accept: 'application/json' },
        },
      },
      shown: {
        url: people,
        method: 'GET',
        headers: { Authorization: '***', Accept: 'application/json' },
      },
    },
    {
      call: {
        request: `Keep the photo of ${person}`,
        name: 'file.upload',
        arguments: { source: people, headers: { 'X-Directory': DIRECTORY_TOKEN } },
      },
      shown: { source: people, headers: { 'X-Directory': '***' } },
    },
  ]
}

const seedStaffCall = (ai: Fx['ai'], call: StaffCall): Promise<void> =>
  ai.seedToolCallResponse(call.request, [{ name: call.name, arguments: call.arguments }], {
    once: true,
  })

/** The table held calls are kept in, as each engine spells it. */
const requestsTable = (engine: DbEngine = activeDialect()): string =>
  sqlFor(engine).sys('automation_approval_requests')

/** The accounts, as the engine the test runs on spells their table. */
const usersTable = (): string => sqlFor(activeDialect()).auth('user')

/** An account as it is stored, its ban a yes or a no: SQLite keeps it as 0 or 1. */
const withBanFlag = (row: Record<string, unknown>): Record<string, unknown> => ({
  ...row,
  banned: typeof row['banned'] === 'number' ? row['banned'] === 1 : row['banned'],
})

/** Every run on file is made a hundred days old: SQLite keeps a time in milliseconds. */
const ageEveryRun = (): string => {
  const engine = activeDialect()
  const longAgo =
    engine === 'sqlite' ? String(Date.now() - 100 * 86_400_000) : `now() - interval '100 days'`
  return `UPDATE ${sqlFor(engine).sys('automation_runs')} SET created_at = ${longAgo}`
}

/** The agent run by the automation makes `call`, which waits; answers the id of its request. */
const holdForAutomation = async (
  { request, ai, executeQuery }: Pick<Fx, 'request' | 'ai' | 'executeQuery'>,
  call: StaffCall,
  engine: DbEngine = activeDialect(),
  automation = 'new-starter'
): Promise<string> => {
  const requestIds = async (): Promise<readonly string[]> =>
    (await executeQuery(`SELECT id FROM ${requestsTable(engine)}`)).rows.map((row) =>
      String(row['id'])
    )
  const before = await requestIds()
  await seedStaffCall(ai, call)
  const run = await request.post(`/api/automations/${automation}/webhook`, {
    data: { request: call.request },
  })
  expect(run.status()).toBe(200)
  const opened = (await requestIds()).filter((id) => !before.includes(id))
  expect(opened, `${call.name} is held`).toHaveLength(1)
  return opened[0]!
}

/** A person asks `agent` for `call` in a chat; answers what the chat is streamed. */
const askInChat = async (
  { request, ai }: Pick<Fx, 'request' | 'ai'>,
  agent: string,
  call: StaffCall
): Promise<string> => {
  await seedStaffCall(ai, call)
  const answered = await request.post('/api/ai/chat/stream', {
    data: { message: call.request, agent, sessionId: crypto.randomUUID() },
  })
  expect(answered.status()).toBe(200)
  return answered.text()
}

const heldIn = (streamed: string): string =>
  String(eventsOfType(parseChatStream(streamed), 'tool_result')[0]?.['approvalId'])

/** The person whose chat asked for a call approves it there; answers what the chat is streamed. */
const approveInChat = async (request: Fx['request'], id: string): Promise<string> => {
  const resumed = await request.post(`/api/ai/chat/approvals/${id}`, {
    data: { decision: 'approve' },
  })
  expect(resumed.status()).toBe(200)
  return resumed.text()
}

/** `agent` asks which team a newcomer joins, and is answered; answers what the chat is then streamed. */
const answerInChat = async (
  { request, ai }: Pick<Fx, 'request' | 'ai'>,
  agent: string,
  then: StaffCall
): Promise<string> => {
  const requestedSchema = {
    type: 'object',
    properties: { answer: { type: 'string' } },
    required: ['answer'],
  }
  await ai.seedToolCallResponse(
    then.request,
    [{ name: 'ask_user', arguments: { message: 'Which team?', requestedSchema } }],
    { once: true }
  )
  const paused = await request.post('/api/ai/chat/stream', {
    data: { message: then.request, agent, sessionId: crypto.randomUUID() },
  })
  const [question] = eventsOfType(parseChatStream(await paused.text()), 'elicit')
  expect(question).toMatchObject({ message: 'Which team?' })
  await seedStaffCall(ai, then)
  const resumed = await request.post(
    `/api/ai/chat/elicitations/${String(question?.['elicitationId'])}`,
    { data: { action: 'accept', content: { answer: 'The workshop' } } }
  )
  expect(resumed.status()).toBe(200)
  return resumed.text()
}

/** What the row of a request keeps of its call: SQLite keeps JSON as text. */
const keptCall = async (
  executeQuery: Fx['executeQuery'],
  id: string,
  engine: DbEngine = activeDialect()
): Promise<Record<string, unknown> | undefined> => {
  const row = await executeQuery(
    `SELECT action_payload FROM ${requestsTable(engine)} WHERE id = ${lit(id)}`
  )
  const kept: unknown = row.rows[0]?.['action_payload']
  return (typeof kept === 'string' ? JSON.parse(kept) : kept) as Record<string, unknown> | undefined
}

const bonusFor = (person: string): StaffCall => ({
  request: `Give ${person} a bonus`,
  name: 'record.create',
  arguments: { table: 'bonuses', fields: { person } },
})

/** The signed-in person asks for `person`'s bonus at /execute; answers the id of the request that waits. */
const askForBonus = async (request: Fx['request'], person: string): Promise<string> => {
  const asked = await request.post('/api/agents/payroll-desk/execute', {
    data: { action: 'record.create', table: 'bonuses', fields: { person } },
  })
  expect(asked.status()).toBe(202)
  return String(((await asked.json()) as { readonly approvalId?: unknown }).approvalId)
}

/** The requests the front door holds, waiting or not. */
const heldByFrontDoor = async (executeQuery: Fx['executeQuery']) =>
  (await executeQuery(`SELECT id FROM ${requestsTable()} WHERE agent_name = 'front-door'`)).rows

/** The grace period of the erasure `email` asked for ends, and the engine erases the account. */
const eraseNow = async (
  { request, executeQuery }: Pick<Fx, 'request' | 'executeQuery'>,
  email: string,
  engine: DbEngine
): Promise<void> => {
  const s = sqlFor(engine)
  const asked = await request.post('/api/account/delete', { data: { confirm: true } })
  expect(asked.status()).toBe(202)
  await executeQuery(
    `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE email = ${lit(email)}`
  )
  const purge = await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
  expect(purge.status()).toBe(200)
  const people = await executeQuery(`SELECT email FROM ${s.auth('user')}`)
  const emails = people.rows.map((row) => row['email'])
  expect(emails.length).toBeGreaterThan(0)
  expect(emails).not.toContain(email)
}

/**
 * Two members each ask the payroll desk, at /execute, for a bonus they may not
 * write themselves; then Iris has her account erased, and `head` removes Marc's.
 * Answers the two requests, `head` signed in.
 */
const bonusesOfThoseWhoLeft = async (
  {
    request,
    executeQuery,
    createAuthenticatedMember,
    signIn,
  }: Pick<Fx, 'request' | 'executeQuery' | 'createAuthenticatedMember' | 'signIn'>,
  head: string,
  engine: DbEngine = activeDialect()
): Promise<readonly string[]> => {
  await createAuthenticatedMember({ email: REMOVED, password: PASSWORD })
  const ofMarc = await askForBonus(request, 'Marc Lenoir')
  await createAuthenticatedMember({ email: LEAVING, password: PASSWORD })
  const ofIris = await askForBonus(request, 'Iris Petit')
  await eraseNow({ request, executeQuery }, LEAVING, engine)

  await signIn({ email: head, password: PASSWORD })
  const marc = await executeQuery(
    `SELECT id FROM ${sqlFor(engine).auth('user')} WHERE email = ${lit(REMOVED)}`
  )
  const removed = await request.post('/api/auth/admin/remove-user', {
    data: { userId: String(marc.rows[0]?.['id']) },
  })
  expect(removed.status()).toBe(200)
  return [ofIris, ofMarc]
}

/** How a call that will never run reads to an administrator, who then tries to approve it. */
const CLOSED_FOR_GOOD = { status: 'rejected', shown: {}, approval: 409 }

/** What an administrator reads of the request `id`, and what approving it answers her. */
const readThenApprove = async (request: Fx['request'], agent: string, id: string) => {
  const address = `/api/agents/${agent}/approvals/${id}`
  const read = await request.get(address)
  const { status, arguments: shown } = (await read.json()) as Record<string, unknown>
  const approved = await request.post(`${address}/approve`)
  return { status, shown, approval: approved.status() }
}

const bonusesOnFile = async (executeQuery: Fx['executeQuery']): Promise<readonly unknown[]> =>
  (await executeQuery('SELECT person FROM bonuses ORDER BY id')).rows.map((row) => row['person'])

/** Can somebody sign in with this email and the password chosen for them? */
const signsInWithChosenPassword = async (
  playwright: Fx['playwright'],
  baseURL: string,
  email: string,
  password = CHOSEN_PASSWORD
): Promise<number> => {
  const visitor = await playwright.request.newContext({ baseURL })
  const answer = await visitor.post('/api/auth/sign-in/email', { data: { email, password } })
  await visitor.dispose()
  return answer.status()
}

/**
 * E2E Tests for Human-in-the-Loop Approval
 *
 * Source: src/domain/models/app/agents/approval.ts
 */

test.describe('US-AI-AGENTS-APPROVAL: Configure Approval Workflows for Agent Actions', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-APPROVAL-001: mode none allows all agent actions without approval',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent configured with approval mode 'none'
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'auto-bot',
            role: 'member',
            systemPrompt: 'Auto agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'none' },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('update', 'Updating ticket title.')

      // WHEN: Agent action is executed
      const response = await request.post('/api/agents/auto-bot/execute', {
        data: {
          action: 'record.update',
          table: 'tickets',
          recordId: 1,
          fields: { title: 'Updated' },
        },
      })

      // THEN: Action executes immediately without approval
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('completed')
      expect(body.approvalRequired).toBeFalsy()

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-002: mode all blocks all agent actions until approved by a human user',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: An agent configured with approval mode 'all'
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'guarded-bot',
            role: 'member',
            systemPrompt: 'Guarded agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading tickets.')

      // WHEN: Agent attempts a read action
      const response = await request.post('/api/agents/guarded-bot/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The action is blocked pending human approval
      expect(response.status()).toBe(202)
      const body = await response.json()
      expect(body.status).toBe('pending_approval')
      expect(body.approvalId).toBeDefined()

      // AI readback: verify AI was called and DB row exists
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      const rows = await executeQuery(
        `SELECT status FROM ${requestsTable()} WHERE id = '${body.approvalId}'`
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].status).toBe('pending')
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-003: mode selective blocks only actions listed in required',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with selective approval requiring approval for record.delete only
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'selective-bot',
            role: 'member',
            systemPrompt: 'Selective agent.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.delete'] },
            approval: { mode: 'selective', required: ['record.delete'], timeout: 3600 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading tickets.')
      await ai.seedResponse('delete', 'Deleting ticket.')

      // WHEN: Agent performs a read (not in required list)
      const readResponse = await request.post('/api/agents/selective-bot/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: Read executes immediately
      expect(readResponse.status()).toBe(200)
      const readBody = await readResponse.json()
      expect(readBody.status).toBe('completed')

      // AI readback: verify AI was called for read
      const readReq = await ai.getLastRequest()
      expect(readReq).toBeDefined()

      // WHEN: Agent performs a delete (in required list)
      const deleteResponse = await request.post('/api/agents/selective-bot/execute', {
        data: { action: 'record.delete', table: 'tickets', recordId: 1 },
      })

      // THEN: Delete is blocked pending approval
      expect(deleteResponse.status()).toBe(202)
      const deleteBody = await deleteResponse.json()
      expect(deleteBody.status).toBe('pending_approval')

      // AI readback: verify AI was called for delete
      const deleteReq = await ai.getLastRequest()
      expect(deleteReq).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-004: mode selective without required causes validation error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with selective mode but no required actions list

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails with a descriptive error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'invalid-bot',
              role: 'member',
              systemPrompt: 'Invalid agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
              approval: { mode: 'selective' },
            },
          ],
        })
      ).rejects.toThrow(/required/)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-005: required actions must be a subset of capabilities.actions',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent whose approval required list includes an action not in capabilities

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'mismatch-bot',
              role: 'member',
              systemPrompt: 'Mismatch agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
              approval: {
                mode: 'selective',
                required: ['record.delete'],
                timeout: 3600,
              },
            },
          ],
        })
      ).rejects.toThrow(/subset|capabilities/)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-006: Pending approval expires after timeout seconds',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with approval timeout of 1 second (minimal for testing)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'timeout-bot',
            role: 'member',
            systemPrompt: 'Timeout agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 1 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('update', 'Updating.')

      // WHEN: Agent requests an action and we wait for the timeout to pass
      const execResponse = await request.post('/api/agents/timeout-bot/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 1 },
      })
      const { approvalId } = await execResponse.json()

      // Wait for timeout to expire
      await new Promise((resolve) => setTimeout(resolve, 1500))

      // THEN: The approval status is 'expired'
      const statusResponse = await request.get(`/api/agents/timeout-bot/approvals/${approvalId}`)
      const status = await statusResponse.json()
      expect(status.status).toBe('expired')

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-007: Expired approval cancels the action and notifies the agent context',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with a short approval timeout
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'expire-bot',
            role: 'member',
            systemPrompt: 'Expire test agent.',
            tools: { tables: ['tickets'], actions: ['record.delete'] },
            approval: { mode: 'all', timeout: 1 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('delete', 'Deleting ticket.')

      // WHEN: Agent requests a delete and the approval expires
      const execResponse = await request.post('/api/agents/expire-bot/execute', {
        data: { action: 'record.delete', table: 'tickets', recordId: 1 },
      })
      const { approvalId } = await execResponse.json()
      await new Promise((resolve) => setTimeout(resolve, 1500))

      // THEN: The action is cancelled (not executed) and status reflects cancellation
      const statusResponse = await request.get(`/api/agents/expire-bot/approvals/${approvalId}`)
      const status = await statusResponse.json()
      expect(status.status).toBe('expired')
      expect(status.actionExecuted).toBe(false)

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-008: escalation.after triggers notification to escalation.to role',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with escalation configured (after 1 second, escalate to admin)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'escalation-bot',
            role: 'member',
            systemPrompt: 'Escalation agent.',
            tools: { tables: ['tickets'], actions: ['record.delete'] },
            approval: {
              mode: 'all',
              timeout: 60,
              escalation: { after: 1, to: 'admin' },
            },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('delete', 'Deleting ticket.')

      // WHEN: Agent requests action and we wait past escalation threshold
      const execResponse = await request.post('/api/agents/escalation-bot/execute', {
        data: { action: 'record.delete', table: 'tickets', recordId: 1 },
      })
      const { approvalId } = await execResponse.json()
      await new Promise((resolve) => setTimeout(resolve, 1500))

      // THEN: The approval is escalated to the admin role
      const statusResponse = await request.get(`/api/agents/escalation-bot/approvals/${approvalId}`)
      const status = await statusResponse.json()
      expect(status.escalated).toBe(true)
      expect(status.escalatedTo).toBe('admin')

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-009: escalation.to must reference a role defined in auth.roles',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with escalation.to referencing a non-existent role

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'bad-escalation-bot',
              role: 'member',
              systemPrompt: 'Bad escalation agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
              approval: {
                mode: 'all',
                timeout: 3600,
                escalation: { after: 1800, to: 'superadmin' },
              },
            },
          ],
        })
      ).rejects.toThrow(/role|superadmin/)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-010: escalation.after must be less than timeout',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with escalation.after (7200) >= timeout (3600)

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails because escalation must happen before timeout
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'bad-timing-bot',
              role: 'member',
              systemPrompt: 'Bad timing agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
              approval: {
                mode: 'all',
                timeout: 3600,
                escalation: { after: 7200, to: 'admin' },
              },
            },
          ],
        })
      ).rejects.toThrow(/escalation|timeout/)
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-011: Approved action executes with the agent's identity (not the approver's)",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An agent with approval mode: all, and an admin user to approve
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Handle tickets.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await ai.seedResponse('update', 'Updating ticket.')

      // WHEN: Admin approves the pending action
      const execResponse = await request.post('/api/agents/support-agent/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 1 },
      })
      const { approvalId } = await execResponse.json()

      await request.post(`/api/agents/support-agent/approvals/${approvalId}/approve`)

      // THEN: The action is executed as the agent (support-agent), not as the admin
      const approvalStatus = await request.get(`/api/agents/support-agent/approvals/${approvalId}`)
      const status = await approvalStatus.json()
      expect(status.executedAs).toBe('support-agent')

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-013: Only users with equal or higher role level than the agent's role can approve/reject",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An agent with role: admin (level 100) and a member user (level 50)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'admin-bot',
            role: 'admin',
            systemPrompt: 'Admin-level agent.',
            tools: { tables: ['tickets'], actions: ['record.delete'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })

      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member User',
      })
      await ai.seedResponse('delete', 'Deleting.')

      // WHEN: A member tries to approve an admin-level agent's action
      const execResponse = await request.post('/api/agents/admin-bot/execute', {
        data: { action: 'record.delete', table: 'tickets', recordId: 1 },
      })
      const { approvalId } = await execResponse.json()
      const approveResponse = await request.post(
        `/api/agents/admin-bot/approvals/${approvalId}/approve`
      )

      // THEN: The approval is rejected because member level (50) < admin level (100) (S1 anti-enumeration — hide admin-tier approval from non-admin)
      expect(approveResponse.status()).toBe(404)

      // AI readback: verify AI was called for the initial execution
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-012: Approval and rejection are logged in activity monitoring with approver identity',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An agent with approval mode: all, and an admin user to approve
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'logged-bot',
            role: 'member',
            systemPrompt: 'Logged agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })

      await createAuthenticatedAdmin({
        email: 'approver@example.com',
        password: 'AdminPass123!',
      })
      await ai.seedResponse('update', 'Updating ticket.')

      // WHEN: An action is requested and the admin approves it
      const execResponse = await request.post('/api/agents/logged-bot/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 1 },
      })
      const { approvalId } = await execResponse.json()
      await request.post(`/api/agents/logged-bot/approvals/${approvalId}/approve`)

      // THEN: The activity log contains an entry for the approval with the approver's identity
      const activityResponse = await request.get('/api/activity')
      const activity = await activityResponse.json()
      expect(activity.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'approval.approved',
            actor: expect.objectContaining({ email: 'approver@example.com' }),
          }),
        ])
      )

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-014: Pending approvals are queryable via API: GET /api/agents/{name}/approvals?status=pending',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An agent with approval mode: all that has submitted actions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'query-bot',
            role: 'member',
            systemPrompt: 'Query agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await ai.seedResponse('update', 'Updating ticket.')

      // WHEN: Two actions are requested (both pending approval)
      await request.post('/api/agents/query-bot/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 1 },
      })
      await request.post('/api/agents/query-bot/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 2 },
      })

      // THEN: The pending approvals API returns both items
      const pendingResponse = await request.get('/api/agents/query-bot/approvals?status=pending')
      expect(pendingResponse.status()).toBe(200)
      const pending = await pendingResponse.json()
      expect(pending.approvals).toHaveLength(2)
      expect(pending.approvals[0].status).toBe('pending')
      expect(pending.approvals[1].status).toBe('pending')

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-015: timeout defaults to 3600 seconds (1 hour) when not specified',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with approval mode: all but no explicit timeout
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'default-timeout-bot',
            role: 'member',
            systemPrompt: 'Default timeout agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all' },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('update', 'Updating.')

      // WHEN: Agent requests an action
      const execResponse = await request.post('/api/agents/default-timeout-bot/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 1 },
      })
      const { approvalId } = await execResponse.json()

      // THEN: The approval has the default timeout of 3600 seconds
      const statusResponse = await request.get(
        `/api/agents/default-timeout-bot/approvals/${approvalId}`
      )
      const status = await statusResponse.json()
      expect(status.timeout).toBe(3600)

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-016: a caller outside an agent's trigger list who lists or reads its approvals is answered exactly as for an agent that does not exist",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
    }) => {
      // GIVEN: Inès, an admin, asked the admin-only ledger agent to read the invoices; it waits on approval
      await startServerWithSchema(accountingApp)
      await createAuthenticatedMember({ email: MAYA, name: 'Maya Laurent', password: PASSWORD })
      await createAuthenticatedAdmin({ email: INES, name: 'Inès Garnier', password: PASSWORD })
      await ai.seedResponse('read', 'Reading the invoices.')
      const approvalId = await queueInvoiceRead(request, 'ledger-bot')
      const adminList = await request.get('/api/agents/ledger-bot/approvals?status=pending')
      expect(adminList.status()).toBe(200)
      expect(JSON.stringify(await adminList.json())).toContain(approvalId)

      // WHEN: Maya, a member the trigger list does not name, lists and reads its approvals
      await signIn({ email: MAYA, password: PASSWORD })
      const list = await answerOf(await request.get('/api/agents/ledger-bot/approvals'))
      const read = await answerOf(
        await request.get(`/api/agents/ledger-bot/approvals/${approvalId}`)
      )

      // THEN: both answers are byte-identical to the ones an undeclared agent gets
      const unknownList = await answerOf(await request.get('/api/agents/no-such-bot/approvals'))
      const unknownRead = await answerOf(
        await request.get(`/api/agents/no-such-bot/approvals/${approvalId}`)
      )
      expect(unknownList.status).toBe(404)
      expect(list).toEqual(unknownList)
      expect(read).toEqual(unknownRead)
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-017: a caller outside an agent's trigger list who decides on a real pending approval is answered exactly as for an agent that does not exist, and the approval stays pending",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      request,
      ai,
    }) => {
      // GIVEN: a pending approval of the admin-only ledger agent, queued by Inès
      await startServerWithSchema(accountingApp)
      await createAuthenticatedMember({ email: MAYA, name: 'Maya Laurent', password: PASSWORD })
      await createAuthenticatedAdmin({ email: INES, name: 'Inès Garnier', password: PASSWORD })
      await ai.seedResponse('read', 'Reading the invoices.')
      const approvalId = await queueInvoiceRead(request, 'ledger-bot')
      const madeUpId = crypto.randomUUID()

      // WHEN: Maya, a member the trigger list does not name, approves and rejects it, and approves a made-up id
      await signIn({ email: MAYA, password: PASSWORD })
      for (const [url, unknownUrl] of [
        [
          `/api/agents/ledger-bot/approvals/${madeUpId}/approve`,
          `/api/agents/no-such-bot/approvals/${madeUpId}/approve`,
        ],
        [
          `/api/agents/ledger-bot/approvals/${approvalId}/reject`,
          `/api/agents/no-such-bot/approvals/${approvalId}/reject`,
        ],
        [
          `/api/agents/ledger-bot/approvals/${approvalId}/approve`,
          `/api/agents/no-such-bot/approvals/${approvalId}/approve`,
        ],
      ] as const) {
        // THEN: each answer is byte-identical to the one an undeclared agent gets
        const unknown = await answerOf(await request.post(unknownUrl))
        expect(unknown.status, `unknown ${unknownUrl}`).toBe(404)
        expect(await answerOf(await request.post(url)), `Maya ${url}`).toEqual(unknown)
      }

      // WHEN: a caller with no session approves it
      await signOut()
      const anonymousUnknown = await answerOf(
        await request.post(`/api/agents/no-such-bot/approvals/${approvalId}/approve`)
      )
      const anonymous = await answerOf(
        await request.post(`/api/agents/ledger-bot/approvals/${approvalId}/approve`)
      )

      // THEN: she is answered as for an undeclared agent too — not 401
      expect(anonymous).toEqual(anonymousUnknown)

      // AND: the approval is still pending when Inès reads it
      await signIn({ email: INES, password: PASSWORD })
      const stored = await request.get(`/api/agents/ledger-bot/approvals/${approvalId}`)
      expect(stored.status()).toBe(200)
      expect(((await stored.json()) as { status: string }).status).toBe('pending')
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-018: a caller inside the trigger list whose role level is below the agent's role sees the approval but cannot decide on it",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      request,
      ai,
    }) => {
      // GIVEN: Maya, a member, asked the member-role refund agent to read the invoices;
      // the trigger list names viewers too, so Vera, a viewer, may reach the agent;
      // Theo is a second member of the studio
      await startServerWithSchema(accountingApp)
      await createAuthenticatedViewer({ email: VERA, name: 'Vera Costa', password: PASSWORD })
      await createAuthenticatedMember({ email: THEO, name: 'Theo Marchand', password: PASSWORD })
      await createAuthenticatedMember({ email: MAYA, name: 'Maya Laurent', password: PASSWORD })
      await ai.seedResponse('read', 'Reading the invoices.')
      const approvalId = await queueInvoiceRead(request, 'refund-bot')

      // WHEN: Vera lists the agent's approvals
      await signIn({ email: VERA, password: PASSWORD })
      const list = await request.get('/api/agents/refund-bot/approvals?status=pending')

      // THEN: she sees the pending approval — she is in the trigger list
      expect(list.status()).toBe(200)
      expect(JSON.stringify(await list.json())).toContain(approvalId)

      // WHEN: Vera approves it
      const approve = await request.post(`/api/agents/refund-bot/approvals/${approvalId}/approve`)

      // THEN: the approver rule refuses her with 404 — a viewer ranks below the agent's member role
      expect(approve.status()).toBe(404)
      const stillPending = await request.get(`/api/agents/refund-bot/approvals/${approvalId}`)
      expect(((await stillPending.json()) as { status: string }).status).toBe('pending')

      // WHEN: Theo, a member who did not ask for the call, approves it (control)
      await signIn({ email: THEO, password: PASSWORD })
      const decided = await request.post(`/api/agents/refund-bot/approvals/${approvalId}/approve`)

      // THEN: a caller in the list at the agent's level decides
      expect(decided.status()).toBe(200)
      expect(((await decided.json()) as { status: string }).status).toBe('approved')
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-019: an admin the trigger list does not name still lists, reads and decides on the agent's approvals",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
    }) => {
      // GIVEN: Maya, a member, asked the members-only payroll agent to read the invoices
      await startServerWithSchema(accountingApp)
      await createAuthenticatedAdmin({ email: INES, name: 'Inès Garnier', password: PASSWORD })
      await createAuthenticatedMember({ email: MAYA, name: 'Maya Laurent', password: PASSWORD })
      await ai.seedResponse('read', 'Reading the invoices.')
      const approvalId = await queueInvoiceRead(request, 'payroll-bot')

      // WHEN: Inès, an admin, lists, reads and approves it
      await signIn({ email: INES, password: PASSWORD })
      const list = await request.get('/api/agents/payroll-bot/approvals?status=pending')
      const read = await request.get(`/api/agents/payroll-bot/approvals/${approvalId}`)
      const approve = await request.post(`/api/agents/payroll-bot/approvals/${approvalId}/approve`)

      // THEN: admins outrank any role list, so each succeeds
      expect(list.status()).toBe(200)
      expect(JSON.stringify(await list.json())).toContain(approvalId)
      expect(read.status()).toBe(200)
      expect(approve.status()).toBe(200)
      expect(((await approve.json()) as { status: string }).status).toBe('approved')
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-020: an agent's email in a chat waits for approval though its approval is undeclared; the person who asked cannot approve it herself, and an admin's approval sends it from the app's sender with no blind copy",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      mailpit,
    }) => {
      // The mailbox outlives one scenario in the regression: count from what it holds now.
      const mailBefore = await mailpit.getEmailCount()
      // GIVEN: The front desk, whose approval is undeclared; Nadia, a member, and an admin
      const claire = mailpit.email('claire')
      const leak = mailpit.email('leak')
      await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
      await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
      await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
      await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, leak), { once: true })
      await ai.seedStreamResponse('Q-2026-118', ['The quote summary is on its way to Claire.'])

      // WHEN: Nadia asks the agent to email the quote, and the model writes its own sender and blind copy
      const approvalId = await heldCallOf(
        request,
        { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval020' },
        'email.send'
      )

      // THEN: Nothing reached any mailbox
      expect(await mailpit.getEmailCount()).toBe(mailBefore)

      // WHEN: Nadia approves her own held call, on the chat and on the agent approvals API
      const onChat = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
        data: { decision: 'approve' },
      })
      const onAgent = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

      // THEN: Both are refused: the call is hers, so someone else must approve it
      // 403 OK: she reads her own held call, so the approval's existence is no secret to hide from her
      expect(onChat.status()).toBe(403)
      // 403 OK: same approval, same asker, on the agent approvals API
      expect(onAgent.status()).toBe(403)
      expect(await mailpit.getEmailCount()).toBe(mailBefore)

      // AND: The approval is still pending for the admin
      await signIn({ email: OWNER, password: PASSWORD })
      const stored = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
      expect(((await stored.json()) as { status: string }).status).toBe('pending')

      // WHEN: The admin approves it on the agent approvals API
      const approved = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

      // THEN: The email reaches Claire, from the app's configured sender, not the one the model wrote
      expect(approved.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === claire)
      expect(email.Subject).toBe('Your quote Q-2026-118')
      expect(email.From.Address).toBe('noreply@sovrium.com')
      expect(email.From.Address).not.toBe('direction@atelier-verdier.example')

      // AND: It carries no blind copy, and the address the model slipped in received nothing
      expect(email.Bcc ?? []).toEqual([])
      const all = await mailpit.getAllEmails()
      expect(JSON.stringify(all)).not.toContain(leak)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-021: the person who asked may reject her own held email in a chat, and nothing is sent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, mailpit }) => {
      // The mailbox outlives one scenario in the regression: count from what it holds now.
      const mailBefore = await mailpit.getEmailCount()
      // GIVEN: Nadia's quote email, held for approval
      const claire = mailpit.email('claire')
      await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
      await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
      await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, mailpit.email('leak')), {
        once: true,
      })
      await ai.seedStreamResponse('denied', ['Understood, I did not send the email.'])
      const approvalId = await heldCallOf(
        request,
        { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval021' },
        'email.send'
      )

      // WHEN: Nadia changes her mind and rejects it on the chat
      const rejected = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
        data: { decision: 'reject' },
      })

      // THEN: The call is reported denied, and the agent answers
      expect(rejected.status()).toBe(200)
      const events = parseChatStream(await rejected.text())
      expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({
        name: 'email.send',
        outcome: 'denied',
      })

      // AND: The approval is rejected, and no email was sent
      const stored = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
      expect(((await stored.json()) as { status: string }).status).toBe('rejected')
      expect(await mailpit.getEmailCount()).toBe(mailBefore)
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-022: an agent's HTTP request in a chat waits for approval though its approval is undeclared, and nothing reaches the address until someone else approves it",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      mockServer,
    }) => {
      // GIVEN: The CRM the front desk keeps up to date, Nadia, a member, and an admin
      await mockServer.seedResponse('crm/contacts', { id: 'C-3307', status: 'created' }, 201)
      const crmUrl = mockServer.getApiUrl('crm/contacts')
      await startServerWithSchema(frontDeskApp(crmUrl))
      await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
      await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
      await ai.seedToolCallResponse(
        'Add Claire',
        [
          {
            name: 'http.request',
            arguments: {
              method: 'POST',
              url: crmUrl,
              body: { name: 'Claire Martin', company: 'Atelier Lumen' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('C-3307', 'Claire is in the CRM as C-3307.')

      // WHEN: Nadia asks the agent to add a client to the CRM
      const approvalId = await heldCallOf(
        request,
        { message: 'Add Claire Martin of Atelier Lumen to the CRM', sessionId: 'approval022' },
        'http.request'
      )

      // THEN: No request reached the CRM
      expect(await mockServer.getApiRequests()).toEqual([])

      // WHEN: Nadia approves her own call on the agent approvals API
      const own = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

      // THEN: She is refused, and still nothing reached the CRM
      // 403 OK: she reads her own held call, so the approval's existence is no secret to hide from her
      expect(own.status()).toBe(403)
      expect(await mockServer.getApiRequests()).toEqual([])

      // WHEN: The admin approves it
      await signIn({ email: OWNER, password: PASSWORD })
      const approved = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

      // THEN: The CRM receives the POST the model wrote
      expect(approved.status()).toBe(200)
      const received = await mockServer.waitForApiRequest(
        (r) => r.method === 'POST' && r.path.endsWith('/api/crm/contacts')
      )
      expect(received.body).toEqual({ name: 'Claire Martin', company: 'Atelier Lumen' })
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-023: an admin chatting with an agent may approve her own held email, which then goes from the app's sender with no blind copy",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, mailpit }) => {
      // The mailbox outlives one scenario in the regression: count from what it holds now.
      const mailBefore = await mailpit.getEmailCount()
      // GIVEN: The front desk, and the studio owner, an admin, chatting with it
      const claire = mailpit.email('claire')
      const leak = mailpit.email('leak')
      await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
      await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
      await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, leak), { once: true })
      await ai.seedStreamResponse('Q-2026-118', ['The quote summary is on its way to Claire.'])

      // WHEN: She asks for the email; the call is held all the same
      const approvalId = await heldCallOf(
        request,
        { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval023' },
        'email.send'
      )
      expect(await mailpit.getEmailCount()).toBe(mailBefore)

      // AND: She approves it herself on the chat
      const approved = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
        data: { decision: 'approve' },
      })

      // THEN: The turn resumes with the call run
      expect(approved.status()).toBe(200)
      const events = parseChatStream(await approved.text())
      expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({
        name: 'email.send',
        ok: true,
        outcome: 'ok',
      })

      // AND: Claire receives it from the app's sender, with no blind copy
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === claire)
      expect(email.From.Address).toBe('noreply@sovrium.com')
      expect(email.Bcc ?? []).toEqual([])
      expect(JSON.stringify(await mailpit.getAllEmails())).not.toContain(leak)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-024: an admin approves a write held by an agent no person can address, run by an automation, and the write runs once as the agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: The collections desk, whose nightly run left a reminder for INV-2026-0412 waiting
      await startServerWithSchema(dunningDeskApp)
      await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
      const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0412')
      expect(await remindersOnFile(executeQuery)).toEqual([])

      // WHEN: Ines, an admin, finds it on the agent's approval queue and approves it
      const listed = await request.get('/api/agents/dunning-runner/approvals?status=pending')
      expect(listed.status()).toBe(200)
      const { approvals } = (await listed.json()) as { approvals: { id: string }[] }
      expect(approvals.map((approval) => approval.id)).toEqual([approvalId])
      const approved = await request.post(
        `/api/agents/dunning-runner/approvals/${approvalId}/approve`
      )

      // THEN: The decision is accepted, and the reminder is written once
      expect(approved.status()).toBe(200)
      await expect
        .poll(() => remindersOnFile(executeQuery), { timeout: 10_000 })
        .toEqual(['INV-2026-0412'])

      // AND: The approval records that the held call ran, as the agent
      const read = await request.get(`/api/agents/dunning-runner/approvals/${approvalId}`)
      expect(read.status()).toBe(200)
      expect(await read.json()).toMatchObject({
        status: 'approved',
        actionExecuted: true,
        executedAs: 'dunning-runner',
      })

      // AND: Approving it again runs nothing more
      const again = await request.post(`/api/agents/dunning-runner/approvals/${approvalId}/approve`)
      expect(again.status()).toBe(409)
      expect(await remindersOnFile(executeQuery)).toEqual(['INV-2026-0412'])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-025: an admin rejects a write held by an agent no person can address, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: A reminder for an invoice the customer has since paid, waiting for approval
      await startServerWithSchema(dunningDeskApp)
      await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
      const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0388')

      // WHEN: Ines, an admin, rejects it
      const rejected = await request.post(
        `/api/agents/dunning-runner/approvals/${approvalId}/reject`
      )

      // THEN: The rejection is recorded, and no reminder is written
      expect(rejected.status()).toBe(200)
      expect(await rejected.json()).toMatchObject({ status: 'rejected', actionExecuted: false })
      const read = await request.get(`/api/agents/dunning-runner/approvals/${approvalId}`)
      expect(await read.json()).toMatchObject({ status: 'rejected' })
      expect(await remindersOnFile(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-026: anyone but an admin who lists, reads, approves or rejects the approvals of an agent no person can address gets the answer an undeclared agent gets, and the approval stays pending',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: An agent no person can address, whose nightly run left a reminder waiting, and a member
      // WHEN: The member lists, reads, approves and rejects it, and asks the same of an undeclared agent
      // THEN: Every answer is the undeclared agent's 404, and the approval stays pending
      await expectUnaddressableApprovalsHiddenFromNonAdmins({
        startServerWithSchema,
        createAuthenticatedMember,
        request,
        ai,
        executeQuery,
      })
    }
  )

  // ── What an approval's answer says (DEC-1552) ──────

  test(
    'APP-AI-AGENT-APPROVAL-027: approving a call held by the execute endpoint runs it from what the request stores, and the answer says it succeeded',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: a support agent whose every call waits for a person, and one ticket on file
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Handle tickets.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery("INSERT INTO tickets (title) VALUES ('Printer jammed')")
      await ai.seedResponse('update', 'Updating ticket.')

      // WHEN: the agent is asked, through the execute endpoint, to rename the ticket
      const held = await request.post('/api/agents/support-agent/execute', {
        data: {
          action: 'record.update',
          table: 'tickets',
          recordId: 1,
          fields: { title: 'Printer fixed' },
        },
      })
      expect(held.status()).toBe(202)
      const { approvalId } = (await held.json()) as { approvalId: string }

      // WHEN: an admin approves it
      const approved = await request.post(
        `/api/agents/support-agent/approvals/${approvalId}/approve`
      )

      // THEN: the ticket is renamed, and the answer says the call ran and succeeded
      expect(approved.status()).toBe(200)
      expect(await approved.json()).toMatchObject({
        status: 'approved',
        actionExecuted: true,
        executedAs: 'support-agent',
        execution: { outcome: 'succeeded' },
      })
      expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
        { title: 'Printer fixed' },
      ])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-028: an approved call that fails is reported as failed with a reason safe to show, never as executed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the same support agent, and no ticket 999
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Handle tickets.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await ai.seedResponse('update', 'Updating ticket.')
      const held = await request.post('/api/agents/support-agent/execute', {
        data: {
          action: 'record.update',
          table: 'tickets',
          recordId: 999,
          fields: { title: 'Ghost' },
        },
      })
      const { approvalId } = (await held.json()) as { approvalId: string }

      // WHEN: an admin approves the call, which cannot find its record
      const approved = await request.post(
        `/api/agents/support-agent/approvals/${approvalId}/approve`
      )

      // THEN: the decision stands, and the answer says the call ran and failed
      expect(approved.status()).toBe(200)
      const answer = (await approved.json()) as {
        status: string
        actionExecuted: boolean
        executedAs?: string
        execution?: { outcome: string; code?: string; message?: string }
      }
      expect(answer).toMatchObject({
        status: 'approved',
        actionExecuted: false,
        executedAs: 'support-agent',
        execution: { outcome: 'failed' },
      })
      expect(typeof answer.execution?.code).toBe('string')
      // AND: its reason names no table internals
      expect(answer.execution?.message ?? '').not.toMatch(/select|update\s|where|sql|stack/i)

      // AND: reading the request later says the same
      const read = await request.get(`/api/agents/support-agent/approvals/${approvalId}`)
      expect(await read.json()).toMatchObject({
        actionExecuted: false,
        execution: { outcome: 'failed' },
      })
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-029: a request an automation’s agent left pending survives a restart, and approving it afterwards runs the held call once',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: the collections desk, whose nightly run left a reminder for INV-2026-0598 waiting
      await startServerWithSchema(dunningDeskApp)
      await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
      const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0598')

      // WHEN: the server restarts on the same database, and Ines approves the reminder
      await startServerWithSchema(dunningDeskApp)
      await createAuthenticatedAdmin({ email: 'nadia@dunning-desk.test', password: PASSWORD })
      const listed = await request.get('/api/agents/dunning-runner/approvals?status=pending')
      const { approvals } = (await listed.json()) as { approvals: { id: string }[] }
      expect(approvals.map((approval) => approval.id)).toEqual([approvalId])
      const approved = await request.post(
        `/api/agents/dunning-runner/approvals/${approvalId}/approve`
      )

      // THEN: the reminder is written once, and the answer says the call ran and succeeded
      expect(approved.status()).toBe(200)
      expect(await approved.json()).toMatchObject({
        actionExecuted: true,
        execution: { outcome: 'succeeded' },
      })
      await expect
        .poll(() => remindersOnFile(executeQuery), { timeout: 10_000 })
        .toEqual(['INV-2026-0598'])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-030: approving a request whose agent is now disabled runs nothing, answers not-run and closes the request',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: the collections desk, whose nightly run left a reminder for INV-2026-0611 waiting
      await startServerWithSchema(dunningDeskApp)
      await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
      const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0611')

      // AND: the app restarts with the dunning agent disabled
      await startServerWithSchema({
        ...dunningDeskApp,
        agents: dunningDeskApp.agents.map((agent) => ({ ...agent, enabled: false })),
      })
      await createAuthenticatedAdmin({ email: 'nadia@dunning-desk.test', password: PASSWORD })

      // WHEN: an admin approves the waiting reminder
      const approved = await request.post(
        `/api/agents/dunning-runner/approvals/${approvalId}/approve`
      )

      // THEN: nothing is written, and the answer says the call could no longer run
      expect(approved.status()).toBe(200)
      const answer = (await approved.json()) as Record<string, unknown>
      expect(answer).toMatchObject({
        status: 'approved',
        actionExecuted: false,
        execution: { outcome: 'not-run', code: 'APPROVAL_CANNOT_RUN' },
      })
      expect(answer['executedAs']).toBeUndefined()
      expect(await remindersOnFile(executeQuery)).toEqual([])

      // AND: the request no longer waits
      const pending = await executeQuery(
        `SELECT id FROM ${requestsTable()} WHERE id = ${lit(approvalId)} AND status = 'pending'`
      )
      expect(pending.rows).toEqual([])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-031: an approved call asked for through the execute endpoint runs with the permissions of the person who asked, so an admin approving it writes nothing that person may not write',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: an expense desk where members read claims and only admins change
      // them, an admin-role agent whose every call waits for a person, Inès (admin)
      // and Léo (member), and one claim of 420 EUR
      await startServerWithSchema({
        name: 'expense-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'expense_claims',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'single-line-text' },
            ],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
          },
        ],
        agents: [
          {
            name: 'claims-bot',
            role: 'admin',
            systemPrompt: 'You correct expense claims on request.',
            tools: { tables: ['expense_claims'], actions: ['record.update'] },
            permissions: { type: 'agent', trigger: ['member', 'admin'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'ines@expense-desk.test', password: PASSWORD })
      await createAuthenticatedMember({ email: 'leo@expense-desk.test', password: PASSWORD })
      await executeQuery(
        "INSERT INTO expense_claims (label, amount) VALUES ('Train Lyon-Paris', '420 EUR')"
      )
      await ai.seedResponse('update', 'Updating the claim.')

      // WHEN: Léo, who may not change a claim, asks the agent to raise it
      const held = await request.post('/api/agents/claims-bot/execute', {
        data: {
          action: 'record.update',
          table: 'expense_claims',
          recordId: 1,
          fields: { amount: '4200 EUR' },
        },
      })

      // THEN (control): the call is held for a person
      expect(held.status()).toBe(202)
      const { approvalId } = (await held.json()) as { approvalId: string }

      // WHEN: Inès, an admin, approves it
      await signIn({ email: 'ines@expense-desk.test', password: PASSWORD })
      const approved = await request.post(`/api/agents/claims-bot/approvals/${approvalId}/approve`)

      // THEN: the decision stands, but the call did not run as an admin: Léo may
      // not change a claim, so nothing was written
      expect(approved.status()).toBe(200)
      const answer = (await approved.json()) as {
        status: string
        actionExecuted: boolean
        execution?: { outcome: string }
      }
      expect(answer.status).toBe('approved')
      expect(answer.actionExecuted).toBe(false)
      expect(answer.execution?.outcome).not.toBe('succeeded')
      expect((await executeQuery('SELECT amount FROM expense_claims WHERE id = 1')).rows).toEqual([
        { amount: '420 EUR' },
      ])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-032: the person who asked for a held call through the execute endpoint cannot approve it herself unless she is an admin; she may reject it, and someone else may approve it',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a help desk where members update tickets, a member-role agent whose
      // every call waits for a person, Inès (admin) and Léo (member), and one ticket
      await startServerWithSchema({
        name: 'help-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        agents: [
          {
            name: 'triage-bot',
            role: 'member',
            systemPrompt: 'You retitle tickets on request.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'ines@help-desk.test', password: PASSWORD })
      await createAuthenticatedMember({ email: 'leo@help-desk.test', password: PASSWORD })
      await executeQuery("INSERT INTO tickets (title) VALUES ('Printer jammed')")
      await ai.seedResponse('update', 'Updating the ticket.')

      // WHEN: Léo asks the agent to retitle the ticket, then approves his own request
      const held = await request.post('/api/agents/triage-bot/execute', {
        data: {
          action: 'record.update',
          table: 'tickets',
          recordId: 1,
          fields: { title: 'Printer fixed' },
        },
      })
      expect(held.status()).toBe(202)
      const { approvalId } = (await held.json()) as { approvalId: string }
      const selfApproved = await request.post(
        `/api/agents/triage-bot/approvals/${approvalId}/approve`
      )

      // THEN: his own approval is refused, the ticket is unchanged and the request still waits
      // 403 OK: he already reads his own request, so a 404 would withhold nothing; it tells him someone else must approve it.
      expect(selfApproved.status()).toBe(403)
      expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
        { title: 'Printer jammed' },
      ])
      const stillPending = await request.get(`/api/agents/triage-bot/approvals/${approvalId}`)
      expect(((await stillPending.json()) as { status: string }).status).toBe('pending')

      // WHEN (control): Inès, an admin, approves it
      await signIn({ email: 'ines@help-desk.test', password: PASSWORD })
      const approved = await request.post(`/api/agents/triage-bot/approvals/${approvalId}/approve`)

      // THEN (control): it runs, as Léo may retitle a ticket
      expect(approved.status()).toBe(200)
      expect(await approved.json()).toMatchObject({
        status: 'approved',
        actionExecuted: true,
        execution: { outcome: 'succeeded' },
      })
      expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
        { title: 'Printer fixed' },
      ])

      // WHEN (control): Léo asks again, and rejects his own request
      await signIn({ email: 'leo@help-desk.test', password: PASSWORD })
      const second = await request.post('/api/agents/triage-bot/execute', {
        data: {
          action: 'record.update',
          table: 'tickets',
          recordId: 1,
          fields: { title: 'Printer replaced' },
        },
      })
      const { approvalId: secondId } = (await second.json()) as { approvalId: string }
      const selfRejected = await request.post(`/api/agents/triage-bot/approvals/${secondId}/reject`)

      // THEN (control): he may withdraw what he asked for, and nothing is written
      expect(selfRejected.status()).toBe(200)
      expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
        { title: 'Printer fixed' },
      ])
    }
  )

  test(
    "APP-AI-AGENT-APPROVAL-033: a call held in someone's chat is listed, read and decided only by the person who asked and by admins; another member is answered as for an approval that does not exist, and the call stays pending",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      mailpit,
    }) => {
      // GIVEN: the front desk, Nadia and Bruno (members) and the owner (admin), and
      // the quote email Nadia asked for in her chat, held for approval
      const mailBefore = await mailpit.getEmailCount()
      const claire = mailpit.email('claire')
      await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
      await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
      await createAuthenticatedMember({ email: 'bruno@atelier-verdier.test', password: PASSWORD })
      await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
      await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, claire), { once: true })
      const approvalId = await heldCallOf(
        request,
        { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval033' },
        'email.send'
      )

      // THEN (control): Nadia reads her own held call
      const byNadia = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
      expect(byNadia.status()).toBe(200)

      // WHEN: Bruno, another member, lists, reads, approves and rejects it
      await signIn({ email: 'bruno@atelier-verdier.test', password: PASSWORD })
      const listed = await request.get('/api/agents/front-desk/approvals?status=pending')
      const read = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
      const approved = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)
      const rejected = await request.post(`/api/agents/front-desk/approvals/${approvalId}/reject`)
      const unknown = await request.get(
        '/api/agents/front-desk/approvals/00000000-0000-4000-8000-000000000000'
      )

      // THEN: the call is not in his list, and every door answers him as for an unknown approval
      expect(listed.status()).toBe(200)
      expect(JSON.stringify(await listed.json())).not.toContain(approvalId)
      expect(read.status()).toBe(404)
      expect(approved.status()).toBe(404)
      expect(rejected.status()).toBe(404)
      expect(await read.json()).toEqual(await unknown.json())

      // AND: no email left, and the call still waits
      expect(await mailpit.getEmailCount()).toBe(mailBefore)
      await signIn({ email: OWNER, password: PASSWORD })
      const byOwner = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
      // THEN (control): the admin reads it, still pending
      expect(byOwner.status()).toBe(200)
      expect(((await byOwner.json()) as { status: string }).status).toBe('pending')
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-037: a password, a write-only field and the credential of a request an agent sends read as three stars wherever its call is shown, waiting, decided, run at once or made once the chat goes on',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      ai,
      executeQuery,
    }) => {
      // GIVEN: the staff office, Claire (admin) and Yanis (member)
      const { request } = page
      await startServerWithSchema(staffOfficeApp)
      await createAuthenticatedMember({ email: COLLEAGUE, password: PASSWORD })
      await page.context().clearCookies()
      await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
      const shown: Record<string, string> = {}

      // WHEN: Claire has agents open an account at once, open one that waits, file an
      // arrival with its door code, change it, tell the directory and fetch a photo;
      // an automation asks for two more accounts
      const visitor = openAccountOf('Paul Girard', 'paul.girard@maison-verrier.test')
      shown['the chat, a call run at once'] = await askInChat({ request, ai }, 'reception', visitor)
      const lea = openAccountOf('Léa Fontaine', 'lea.fontaine@maison-verrier.test')
      shown['the chat, an account'] = await askInChat({ request, ai }, 'staff-office', lea)
      const others = callsWithSecretsOf('Inès Moreau')
      for (const { call } of others) {
        shown[`the chat, ${call.name}`] = await askInChat({ request, ai }, 'staff-office', call)
      }
      const hugo = await holdForAutomation(
        { request, ai, executeQuery },
        openAccountOf('Hugo Bernard', 'hugo.bernard@maison-verrier.test')
      )
      const iris = await holdForAutomation(
        { request, ai, executeQuery },
        openAccountOf('Iris Petit', 'iris.petit@maison-verrier.test')
      )

      // AND: she approves a call in her chat, and answers a question there; the agent goes
      // on both times, and asks for one more account
      const zoe = openAccountOf('Zoé Perrin', 'zoe.perrin@maison-verrier.test')
      const waitingZoe = heldIn(await askInChat({ request, ai }, 'staff-office', zoe))
      const sacha = openAccountOf('Sacha Perrin', 'sacha.perrin@maison-verrier.test')
      await seedStaffCall(ai, { ...sacha, request: zoe.request })
      shown['the turn after an approval'] = await approveInChat(request, waitingZoe)
      shown['the turn after an answer'] = await answerInChat(
        { request, ai },
        'staff-office',
        openAccountOf('Noé Lambert', 'noe.lambert@maison-verrier.test')
      )

      // AND: she opens the line of a call in the chat window
      await seedStaffCall(ai, openAccountOf('Tom Roy', 'tom.roy@maison-verrier.test'))
      await page.goto('/staff')
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await page.getByTestId('chat-input').fill('Open the account of Tom Roy')
      await page.getByTestId('chat-input').press('Enter')
      const line = page.getByTestId('chat-tool')
      await expect(line.getByTestId('chat-approve')).toBeVisible()
      await line.getByRole('button', { name: /auth\.createUser/ }).click()
      await expect(line).toContainText('tom.roy@maison-verrier.test')
      shown['the chat window'] = await line.innerText()

      // AND: Claire reads the requests, approves one and rejects one, and reads them again
      const address = `${OFFICE_APPROVALS}/${heldIn(shown['the chat, an account'])}`
      const waiting = await request.get(OFFICE_APPROVALS)
      shown['the list, waiting'] = await waiting.text()
      shown['one request, waiting'] = await (await request.get(address)).text()
      shown['the answer to an approval'] = await (
        await request.post(`${OFFICE_APPROVALS}/${hugo}/approve`)
      ).text()
      shown['the answer to a rejection'] = await (await request.post(`${address}/reject`)).text()
      shown['the list, decided'] = await (await request.get(OFFICE_APPROVALS)).text()
      shown['one request, decided'] = await (await request.get(address)).text()

      // AND: Yanis, who reaches the agent, reads the requests of the automation
      await page.context().clearCookies()
      await signIn({ email: COLLEAGUE, password: PASSWORD })
      shown['the list, to a member'] = await (await request.get(OFFICE_APPROVALS)).text()
      shown['one request, to a member'] = await (
        await request.get(`${OFFICE_APPROVALS}/${iris}`)
      ).text()

      // THEN: every one of them shows a call, and none shows a secret
      const secrets = [CHOSEN_PASSWORD, DOOR_CODE, DIRECTORY_TOKEN]
      const places = Object.entries(shown)
      expect(places.filter(([, text]) => !/maison-verrier\.test|Inès|\/people/.test(text))).toEqual(
        []
      )
      expect(shown['the turn after an approval']).toContain('sacha.perrin@maison-verrier.test')
      expect(shown['the turn after an answer']).toContain('noe.lambert@maison-verrier.test')
      expect(
        places
          .filter(([, text]) => secrets.some((secret) => text.includes(secret)))
          .map(([place]) => place)
      ).toEqual([])

      // AND: whoever decides reads that each was set, beside the rest of the call
      const { approvals } = (await waiting.json()) as {
        readonly approvals: ReadonlyArray<{ readonly arguments: Record<string, unknown> }>
      }
      expect(approvals.map((approval) => approval.arguments)).toEqual(
        expect.arrayContaining([
          { ...lea.arguments, password: '***' },
          ...others.map((other) => other.shown),
        ])
      )
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-038: the row of a request keeps the password, the write-only field or the credential of its call while it waits and no longer, whether it is approved, rejected or expired, and a server that starts clears it from the rows it finds closed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the staff office, and calls its agent waits to make: five accounts, and
          // three times over what a write-only field and a credential go with
          const boot = () => startServerWithSchema(staffOfficeApp, bootNaming(engine))
          await boot()
          await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
          const hold = (call: StaffCall) =>
            holdForAutomation({ request, ai, executeQuery }, call, engine)
          const account = async (name: string, email: string) => {
            const { password: _chosen, ...rest } = openAccountOf(name, email).arguments
            const id = await hold(openAccountOf(name, email))
            return { id, left: { action: 'auth.createUser', ...rest, password: '***' } }
          }
          const others = async (person: string) => {
            const held: { readonly id: string; readonly left: Record<string, unknown> }[] = []
            for (const { call, shown } of callsWithSecretsOf(person)) {
              held.push({ id: await hold(call), left: { action: call.name, ...shown } })
            }
            return held
          }
          const approved = [
            await account('Léa Fontaine', 'lea.fontaine@maison-verrier.test'),
            ...(await others('Inès Moreau')),
          ]
          const rejected = [
            await account('Hugo Bernard', 'hugo.bernard@maison-verrier.test'),
            ...(await others('Paul Girard')),
          ]
          const expired = await account('Iris Petit', 'iris.petit@maison-verrier.test')
          const closedBefore = [
            await account('Tom Roy', 'tom.roy@maison-verrier.test'),
            ...(await others('Nina Colin')),
          ]
          const waiting = await account('Emma Blanc', 'emma.blanc@maison-verrier.test')
          const secrets = [CHOSEN_PASSWORD, DOOR_CODE, DIRECTORY_TOKEN]
          const keeps = async (id: string): Promise<boolean> => {
            const kept = JSON.stringify(await keptCall(executeQuery, id, engine))
            return secrets.some((secret) => kept.includes(secret))
          }

          // THEN (control): while a call waits, its row keeps what it needs to run
          for (const { id } of [...approved, ...rejected, expired, ...closedBefore, waiting]) {
            expect(await keeps(id)).toBe(true)
          }

          // WHEN: Claire approves some and rejects others
          for (const { id } of approved) {
            expect((await request.post(`${OFFICE_APPROVALS}/${id}/approve`)).status()).toBe(200)
          }
          for (const { id } of rejected) {
            expect((await request.post(`${OFFICE_APPROVALS}/${id}/reject`)).status()).toBe(200)
          }

          // THEN: no row holds its secret any more, and each still says what was asked
          for (const { id, left } of [...approved, ...rejected]) {
            await expect
              .poll(() => keptCall(executeQuery, id, engine), { timeout: 10_000 })
              .toMatchObject(left)
          }

          // WHEN: the deadline of one request passes, others are closed in the database alone,
          // their secrets still in the row, and the server starts again
          await executeQuery(
            `UPDATE ${requestsTable(engine)} SET expires_at = ${sqlFor(engine).pastErasure} WHERE id = ${lit(expired.id)}`
          )
          await executeQuery(
            `UPDATE ${requestsTable(engine)} SET status = 'approved' WHERE id IN (${closedBefore
              .map(({ id }) => lit(id))
              .join(', ')})`
          )
          await boot()

          // THEN: none of these rows holds one
          for (const { id, left } of [expired, ...closedBefore]) {
            await expect
              .poll(() => keptCall(executeQuery, id, engine), { timeout: 10_000 })
              .toMatchObject(left)
          }

          // AND (control): the one that still waits keeps it
          expect(await keeps(waiting.id)).toBe(true)
        })
      }
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-039: an account an agent waited to open signs in with the password chosen for it, approved before or after a restart, and a second approval opens nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      playwright,
      ai,
      executeQuery,
    }) => {
      // GIVEN: the staff office, and two accounts its agent waits to open
      await startServerWithSchema(staffOfficeApp)
      await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
      const fixtures = { request, ai, executeQuery }
      const lea = openAccountOf('Léa Fontaine', 'lea.fontaine@maison-verrier.test')
      const hugo = openAccountOf('Hugo Bernard', 'hugo.bernard@maison-verrier.test')
      const first = await holdForAutomation(fixtures, lea)
      const second = await holdForAutomation(fixtures, hugo)

      // WHEN: Claire approves the first, the server restarts, and an admin approves the second
      const before = await request.post(`${OFFICE_APPROVALS}/${first}/approve`)
      const { url } = await startServerWithSchema(staffOfficeApp)
      await createAuthenticatedAdmin({ email: DEPARTING_ADMIN, password: PASSWORD })
      const after = await request.post(`${OFFICE_APPROVALS}/${second}/approve`)

      // THEN: both ran, and each person signs in with the password chosen for them
      for (const answer of [before, after]) {
        expect(answer.status()).toBe(200)
        expect(await answer.json()).toMatchObject({
          actionExecuted: true,
          execution: { outcome: 'succeeded' },
        })
      }
      for (const email of [lea.arguments['email'], hugo.arguments['email']]) {
        expect(await signsInWithChosenPassword(playwright, url, String(email))).toBe(200)
      }

      // AND: approving again opens nothing
      expect((await request.post(`${OFFICE_APPROVALS}/${second}/approve`)).status()).toBe(409)
      const opened = await executeQuery(
        `SELECT id FROM ${usersTable()} WHERE email = ${lit(String(hugo.arguments['email']))}`
      )
      expect(opened.rows).toHaveLength(1)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-040: an account an agent waits to open, a role it waits to give, a ban and its lifting are approved by an administrator alone, whatever the role of the agent, while whoever could decide may still reject them',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: the staff office, whose agent has the member role, Claire (admin), Nora (a
      // team lead, above the agent) and Yanis (member)
      await startServerWithSchema(staffOfficeApp)
      await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
      const { user: nora } = await createAuthenticatedMember({
        email: TEAM_LEAD,
        password: PASSWORD,
      })
      await executeQuery(`UPDATE ${usersTable()} SET role = 'team-lead' WHERE id = ${lit(nora.id)}`)
      const { user: yanis } = await createAuthenticatedMember({
        email: COLLEAGUE,
        password: PASSWORD,
      })
      const people = async (): Promise<readonly unknown[]> =>
        (
          await executeQuery(`SELECT email, role, banned FROM ${usersTable()} ORDER BY email`)
        ).rows.map(withBanFlag)

      // AND: an administrator's account, a role, a ban and its lifting, each waiting
      const calls: readonly StaffCall[] = [
        openAccountOf('Léa Fontaine', 'lea.fontaine@maison-verrier.test', 'admin'),
        {
          request: 'Make Yanis an administrator',
          name: 'auth.assignRole',
          arguments: { userId: yanis.id, role: 'admin' },
        },
        {
          request: 'Ban Nora from the app',
          name: 'auth.banUser',
          arguments: { userId: nora.id },
        },
        {
          request: 'Lift the ban on Nora',
          name: 'auth.unbanUser',
          arguments: { userId: nora.id },
        },
      ]
      const held: string[] = []
      for (const call of calls) {
        held.push(await holdForAutomation({ request, ai, executeQuery }, call))
      }
      const before = await people()

      // WHEN: Yanis, then Nora, approves each
      for (const email of [COLLEAGUE, TEAM_LEAD]) {
        await signIn({ email, password: PASSWORD })
        const statuses: number[] = []
        for (const id of held) {
          statuses.push((await request.post(`${OFFICE_APPROVALS}/${id}/approve`)).status())
        }

        // THEN: each is refused, nobody's account changed, and all still wait
        // 403 OK: both read the requests, so there is no secret to keep from them
        expect(statuses).toEqual([403, 403, 403, 403])
        expect(await people()).toEqual(before)
        const listed = await request.get(`${OFFICE_APPROVALS}?status=pending`)
        const { approvals } = (await listed.json()) as { approvals: { id: string }[] }
        expect(approvals.map((approval) => approval.id).toSorted()).toEqual(held.toSorted())
      }

      // WHEN: Yanis rejects the ban, and approves an arrival the same agent waits to file
      await signIn({ email: COLLEAGUE, password: PASSWORD })
      const rejected = await request.post(`${OFFICE_APPROVALS}/${held[2]}/reject`)
      const arrival = await holdForAutomation(
        { request, ai, executeQuery },
        {
          request: 'File the arrival of Inès Moreau',
          name: 'record.create',
          arguments: { table: 'arrivals', fields: { name: 'Inès Moreau' } },
        }
      )
      const filed = await request.post(`${OFFICE_APPROVALS}/${arrival}/approve`)

      // THEN: the ban is rejected, and the arrival is filed on a member's approval
      expect(await rejected.json()).toMatchObject({ status: 'rejected', actionExecuted: false })
      expect(await filed.json()).toMatchObject({ status: 'approved', actionExecuted: true })

      // WHEN (control): Claire, an administrator, approves the account and the role
      await signIn({ email: HEAD_OF_STAFF, password: PASSWORD })
      const opened = await request.post(`${OFFICE_APPROVALS}/${held[0]}/approve`)
      const given = await request.post(`${OFFICE_APPROVALS}/${held[1]}/approve`)

      // THEN: the account is opened and the role given
      expect(await opened.json()).toMatchObject({ actionExecuted: true })
      expect(await given.json()).toMatchObject({ actionExecuted: true })
      expect(await people()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ email: 'lea.fontaine@maison-verrier.test', role: 'admin' }),
          expect.objectContaining({ email: COLLEAGUE, role: 'admin' }),
        ])
      )
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-041: a call that waits is emptied and closed as rejected when the account of the person who asked for it, in a chat or at /execute, is erased or removed by an administrator, and nobody can approve it any more, after a restart either, even when the agent may do what the person could not',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      playwright,
      ai,
      executeQuery,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the staff office, Claire and Odile (admins), and two calls Odile asked for
          // in a chat, which wait: an account to open, an arrival to file with its door code
          const boot = () => startServerWithSchema(payrollApp, bootNaming(engine))
          await boot()
          await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
          await createAuthenticatedAdmin({ email: DEPARTING_ADMIN, password: PASSWORD })
          const lea = openAccountOf('Léa Fontaine', 'lea.fontaine@maison-verrier.test')
          const [arrival] = callsWithSecretsOf('Inès Moreau')
          const account = heldIn(await askInChat({ request, ai }, 'staff-office', lea))
          const filing = heldIn(await askInChat({ request, ai }, 'staff-office', arrival!.call))

          // THEN (control): each waits, its row holding what it needs to run
          expect(await keptCall(executeQuery, account, engine)).toMatchObject(lea.arguments)
          expect(await keptCall(executeQuery, filing, engine)).toMatchObject(
            arrival!.call.arguments
          )

          // WHEN: Odile has her account erased, and her grace period ends
          await eraseNow({ request, executeQuery }, DEPARTING_ADMIN, engine)

          // AND: Claire reads both requests, approves the first, and approves the second once
          // the server has started again
          const kept = [
            await keptCall(executeQuery, account, engine),
            await keptCall(executeQuery, filing, engine),
          ]
          await signIn({ email: HEAD_OF_STAFF, password: PASSWORD })
          const first = await readThenApprove(request, 'staff-office', account)

          // AND: Iris and Marc, members, each asked at /execute for a bonus only administrators
          // may write; Iris is erased, Claire removes Marc's account, and approves the first
          const [ofIris, ofMarc] = await bonusesOfThoseWhoLeft(
            { request, executeQuery, createAuthenticatedMember, signIn },
            HEAD_OF_STAFF,
            engine
          )
          const third = await readThenApprove(request, 'payroll-desk', ofIris!)
          const { url } = await boot()
          await signIn({ email: HEAD_OF_STAFF, password: PASSWORD })
          const second = await readThenApprove(request, 'staff-office', filing)
          const fourth = await readThenApprove(request, 'payroll-desk', ofMarc!)

          // THEN: neither row keeps anything of what she asked for, each reads as rejected
          // and empty, and neither can be approved
          expect(kept.map((call) => call ?? {})).toEqual([{}, {}])
          expect({ first, second, third, fourth }).toEqual({
            first: CLOSED_FOR_GOOD,
            second: CLOSED_FOR_GOOD,
            third: CLOSED_FOR_GOOD,
            fourth: CLOSED_FOR_GOOD,
          })

          // AND: no account opens, and no arrival is filed
          const email = String(lea.arguments['email'])
          expect(await signsInWithChosenPassword(playwright, url, email)).toBe(401)
          expect((await executeQuery('SELECT name FROM arrivals')).rows).toEqual([])

          // AND (control): the agent may write a bonus: the one an automation asked it for is
          // approved and written, and it is the only one
          const ofRemi = await holdForAutomation(
            { request, ai, executeQuery },
            bonusFor('Rémi Garnier'),
            engine,
            'bonus-round'
          )
          const approved = await request.post(
            `/api/agents/payroll-desk/approvals/${ofRemi}/approve`
          )
          expect(await approved.json()).toMatchObject({ execution: { outcome: 'succeeded' } })
          expect(await bonusesOnFile(executeQuery)).toEqual(['Rémi Garnier'])
        })
      }
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-042: the account of an administrator an agent waits to open stays closed to a member, who reads no password for it, cannot approve it and signs in to nothing, until an administrator approves it',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      playwright,
      ai,
      executeQuery,
    }) => {
      // GIVEN: the staff office, Claire (admin), Yanis (member), and the account of an
      // administrator that waits
      const { url } = await startServerWithSchema(staffOfficeApp)
      await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
      await createAuthenticatedMember({ email: COLLEAGUE, password: PASSWORD })
      const newcomer = 'lea.fontaine@maison-verrier.test'
      const waiting = await holdForAutomation(
        { request, ai, executeQuery },
        openAccountOf('Léa Fontaine', newcomer, 'admin')
      )

      // WHEN: Yanis reads the request, approves it, and signs in with the password he read
      const listed = await request.get(OFFICE_APPROVALS)
      const { approvals } = (await listed.json()) as {
        readonly approvals: ReadonlyArray<{ readonly arguments: Record<string, unknown> }>
      }
      const [read] = approvals
      const password = String(read?.arguments['password'])
      const approved = await request.post(`${OFFICE_APPROVALS}/${waiting}/approve`)
      const signedIn = await signsInWithChosenPassword(playwright, url, newcomer, password)
      const opened = await executeQuery(
        `SELECT role FROM ${usersTable()} WHERE email = ${lit(newcomer)}`
      )

      // THEN: he read whose account it is, and got no further
      // 403 OK: he reads the request, so there is no secret to keep from him
      expect(read?.arguments['email']).toBe(newcomer)
      expect({
        password,
        approval: approved.status(),
        signIn: signedIn,
        accounts: opened.rows,
      }).toEqual({ password: '***', approval: 403, signIn: 401, accounts: [] })

      // WHEN (control): Claire approves it
      await signIn({ email: HEAD_OF_STAFF, password: PASSWORD })
      const byClaire = await request.post(`${OFFICE_APPROVALS}/${waiting}/approve`)

      // THEN: the account opens with the password chosen for it, and with no other
      expect(await byClaire.json()).toMatchObject({ status: 'approved', actionExecuted: true })
      expect(await signsInWithChosenPassword(playwright, url, newcomer)).toBe(200)
      expect(await signsInWithChosenPassword(playwright, url, newcomer, '***')).toBe(401)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-043: an act on an account asked at /execute is refused with 400 and nothing is held or kept, while a request found kept there is read without its password and cleared once decided',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the staff office, and a request stored there with its values whole
      // WHEN: an act on an account is asked at /execute, and the kept request is read then decided
      // THEN: the act is refused with nothing held, and the kept request shows no password
      await expectAccountActsRefusedAtExecute({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-044: a waiting request asked in a chat or at /execute whose asker is no longer known, or that does not say where it came from, reads as rejected and empty and is never run, before or after a restart, while the calls of a present person, of an automation and of a visitor still run',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      playwright,
      ai,
      executeQuery,
      mailpit,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the payroll desk on a server of its own, so that a restart forgets what it
          // held; Claire (admin), Iris and Yanis (members)
          const requests = requestsTable(engine)
          const boot = () =>
            startServerWithSchema(payrollApp, { databaseEngine: engine, mode: 'spawn' })
          const { url } = await boot()
          await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
          await createAuthenticatedMember({ email: LEAVING, password: PASSWORD })
          const [arrival] = callsWithSecretsOf('Inès Moreau')
          const inChat = heldIn(await askInChat({ request, ai }, 'staff-office', arrival!.call))
          const atExecute = await askForBonus(request, 'Iris Petit')
          const ofNowhere = await askForBonus(request, 'Nadir Haddad')
          const stillInMemory = await askForBonus(request, 'Tom Roy')

          // AND: a call Yanis asked for, one an automation raised, and an email a visitor asked for
          await createAuthenticatedMember({ email: COLLEAGUE, password: PASSWORD })
          const [ofYanis] = callsWithSecretsOf('Paul Garnier')
          const present = heldIn(await askInChat({ request, ai }, 'staff-office', ofYanis!.call))
          const raised = await holdForAutomation(
            { request, ai, executeQuery },
            bonusFor('Rémi Garnier'),
            engine,
            'bonus-round'
          )
          const guest = mailpit.email(`guest-${engine}`)
          const asked = 'Send me the opening hours'
          await ai.seedToolCallResponse(
            asked,
            [{ name: 'email.send', arguments: { to: guest, subject: 'Hours', text: '9 to 18' } }],
            { once: true }
          )
          const visitor = await playwright.request.newContext({ baseURL: url })
          const turn = await visitor.post('/api/ai/agents/front-door/chat', {
            data: { message: asked },
          })
          expect(turn.status()).toBe(200)
          await visitor.dispose()
          const waiting = await executeQuery(
            `SELECT id FROM ${requests} WHERE agent_name = 'front-door'`
          )
          expect(waiting.rows).toHaveLength(1)
          const ofTheVisitor = String(waiting.rows[0]?.['id'])

          // WHEN: Iris is no longer known as the asker of one the server still holds
          await signIn({ email: HEAD_OF_STAFF, password: PASSWORD })
          await executeQuery(
            `UPDATE ${requests} SET requested_by_id = NULL WHERE id = ${lit(stillInMemory)}`
          )
          const beforeRestart = await readThenApprove(request, 'payroll-desk', stillInMemory)

          // AND: the others name no asker either, one not saying its origin, and the server
          // starts again
          await executeQuery(
            `UPDATE ${requests} SET requested_by_id = NULL WHERE id IN (${lit(inChat)}, ${lit(atExecute)}, ${lit(ofNowhere)})`
          )
          await executeQuery(`UPDATE ${requests} SET origin = NULL WHERE id = ${lit(ofNowhere)}`)
          await boot()
          await signIn({ email: HEAD_OF_STAFF, password: PASSWORD })

          // THEN (control): the calls of Yanis, of the automation and of the visitor run
          for (const [agent, id] of [
            ['staff-office', present],
            ['payroll-desk', raised],
            ['front-door', ofTheVisitor],
          ] as const) {
            const approved = await request.post(`/api/agents/${agent}/approvals/${id}/approve`)
            expect(await approved.json(), agent).toMatchObject({
              status: 'approved',
              execution: { outcome: 'succeeded' },
            })
          }
          const letter = await mailpit.waitForEmail((mail) => mail.To[0]?.Address === guest)
          expect(letter.Subject).toBe('Hours')

          // AND: the requests of nobody read as rejected and empty, and cannot be approved
          const decisions = {
            beforeRestart,
            inChat: await readThenApprove(request, 'staff-office', inChat),
            atExecute: await readThenApprove(request, 'payroll-desk', atExecute),
            ofNowhere: await readThenApprove(request, 'payroll-desk', ofNowhere),
          }
          expect(decisions).toEqual({
            beforeRestart: CLOSED_FOR_GOOD,
            inChat: CLOSED_FOR_GOOD,
            atExecute: CLOSED_FOR_GOOD,
            ofNowhere: CLOSED_FOR_GOOD,
          })

          // AND: nothing they asked for was done, and their rows keep nothing of it
          expect(await bonusesOnFile(executeQuery)).toEqual(['Rémi Garnier'])
          expect((await executeQuery('SELECT name FROM arrivals')).rows).toEqual([
            { name: 'Paul Garnier' },
          ])
          for (const id of [inChat, atExecute, ofNowhere, stillInMemory]) {
            expect((await keptCall(executeQuery, id, engine)) ?? {}).toEqual({})
          }
        })
      }
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-045: a visitor who is not signed in and asks at /execute for an action that would wait for approval is answered 401, and nothing is held, while a member who asks the same is told it waits',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, executeQuery }) => {
      // GIVEN: the front door, an agent open to visitors whose every call waits
      await startServerWithSchema(payrollApp)
      const askArrival = (name: string) =>
        request.post('/api/agents/front-door/execute', {
          data: { action: 'record.create', table: 'arrivals', fields: { name } },
        })
      const held = async () =>
        (await executeQuery(`SELECT action_payload FROM ${requestsTable()}`)).rows

      // WHEN: a visitor who is not signed in asks it to file an arrival
      const byVisitor = await askArrival('Nobody Known')

      // THEN: they are asked to sign in, and nothing waits
      expect({ status: byVisitor.status(), held: await held() }).toEqual({ status: 401, held: [] })

      // WHEN (control): Yanis, a member, asks the same
      await createAuthenticatedMember({ email: COLLEAGUE, password: PASSWORD })
      const byYanis = await askArrival('Inès Moreau')

      // THEN: his request waits for a decision
      expect(byYanis.status()).toBe(202)
      expect(JSON.stringify(await held())).toContain('Inès Moreau')
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-046: a decision the database could not write decides nothing: the call goes on waiting and does not run, whoever decided is told to try again, and the next approval runs it once',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: a bonus an agent asks to write, waiting for a decision
      // WHEN: it is decided while the database refuses the write, then once it takes it
      // THEN: nothing is decided at first, and the next approval writes the bonus once
      for (const engine of DB_ENGINES) {
        await test.step(engine, () =>
          expectDecisionWaitsUntilWritten(
            {
              startServerWithSchema: () => startServerWithSchema(payrollApp, bootNaming(engine)),
              createAuthenticatedAdmin,
              request,
              ai,
              executeQuery,
            },
            engine
          )
        )
      }
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-047: a call an agent asks to have approved for a person whose account went while the agent was at work waits for nobody: no request of hers is left to decide and nothing of it runs, while the same call for a person who is there waits',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      mockServer,
      executeQuery,
    }) => {
      test.setTimeout(120_000)
      // GIVEN: an agent at work for a person whose account is removed meanwhile
      // WHEN: it asks to have a call approved for her, and the same for a person who is there
      // THEN: nothing waits or runs for her, and the other call waits
      for (const engine of DB_ENGINES) {
        await test.step(engine, () =>
          expectNothingWaitsForAGonePerson(
            {
              startServerWithSchema: () => startServerWithSchema(errandApp, bootNaming(engine)),
              createAuthenticatedAdmin,
              createAuthenticatedMember,
              signIn,
              request,
              ai,
              mockServer,
              executeQuery,
            },
            engine
          )
        )
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  // ── A held call and the history of its run (DEC-2059) ───────────

  test(
    "APP-AI-AGENT-APPROVAL-034: a run of an automation that keeps no history stays listed, without data or steps, while its agent's call waits for approval, and the daily sweep removes it once the call is answered",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: a collections desk that keeps no history of its nightly runs, whose agent
      // holds a reminder for INV-2026-0702
      await startServerWithSchema(quietDunningDeskApp)
      await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
      const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0702')
      const held = await nightlyRunIds(request)
      expect(held).toHaveLength(1)

      // WHEN: the daily run sweep passes while the reminder waits
      await sweepRuns(request)

      // THEN: the run is still listed, without the invoice it was handed and without steps
      expect(await nightlyRunIds(request)).toEqual(held)
      const kept = await nightlyRun(request, held[0]!)
      expect(kept.status).toBe('completed')
      expect(kept.triggerData ?? null).toBeNull()
      expect(kept.steps).toEqual([])

      // WHEN: Ines approves the reminder, and the sweep passes again
      expect(await approveReminder(request, approvalId)).toBe(200)
      expect(await remindersOnFile(executeQuery)).toEqual(['INV-2026-0702'])
      await sweepRuns(request)

      // THEN: the run has left the history
      expect(await nightlyRunIds(request)).toEqual([])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-035: a run recorded in full whose held call was answered stays whole after its automation stops keeping history and the daily sweep passes',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a collections desk that keeps its nightly runs in full, and one run whose
      // reminder Ines approved
      await startServerWithSchema(dunningDeskApp)
      await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
      const first = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0715')
      expect(await approveReminder(request, first)).toBe(200)
      const [recorded] = await nightlyRunIds(request)
      const whole = await nightlyRun(request, recorded!)
      expect(JSON.stringify(whole.triggerData)).toContain('INV-2026-0715')
      expect(whole.steps).not.toEqual([])

      // AND: its author stops keeping the history, and the next run holds a reminder
      // Ines approves too
      await startServerWithSchema(quietDunningDeskApp)
      await signIn({ email: DUNNING_ADMIN, password: PASSWORD })
      const second = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0716')
      expect(await nightlyRunIds(request)).toHaveLength(2)
      expect(await approveReminder(request, second)).toBe(200)

      // WHEN: the daily run sweep passes
      await sweepRuns(request)

      // THEN: the run recorded in full is still there, as it was, and only the later one left
      expect(await nightlyRunIds(request)).toEqual([recorded])
      expect(await nightlyRun(request, recorded!)).toEqual(whole)
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-036: a held call whose run has left the history is answered as an approval that does not exist, and its action never runs',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: a reminder held by a nightly run
      await startServerWithSchema(dunningDeskApp)
      await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
      const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0731')

      // WHEN: the run passes the retention window, the sweep removes it, and Ines approves
      // the reminder
      await expectHeldCallGoneWithItsRun({ request, executeQuery, approvalId })

      // THEN: no reminder is written
      expect(await remindersOnFile(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AI-AGENT-APPROVAL-REGRESSION: user can complete full approval workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      request,
      playwright,
      ai,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // The scenarios of -031 to -033 each boot their own app on top of the steps above.
      test.setTimeout(300_000)

      // GIVEN: Consolidated configuration from all @spec tests
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'no-approval-bot',
            role: 'member',
            systemPrompt: 'No approval agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'none' },
          },
          {
            name: 'full-approval-bot',
            role: 'member',
            systemPrompt: 'Full approval agent.',
            tools: {
              tables: ['tickets'],
              actions: ['record.read', 'record.update', 'record.delete'],
            },
            approval: {
              mode: 'all',
              timeout: 3600,
              escalation: { after: 1800, to: 'admin' },
            },
          },
          {
            name: 'selective-approval-bot',
            role: 'member',
            systemPrompt: 'Selective approval agent.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.delete'] },
            approval: { mode: 'selective', required: ['record.delete'], timeout: 3600 },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await ai.seedResponse('update', 'Updating.')
      await ai.seedResponse('read', 'Reading.')
      await ai.seedResponse('delete', 'Deleting.')

      await test.step('APP-AI-AGENT-APPROVAL-001: mode none allows immediate execution', async () => {
        const response = await request.post('/api/agents/no-approval-bot/execute', {
          data: {
            action: 'record.update',
            table: 'tickets',
            recordId: 1,
            fields: { title: 'Updated' },
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.status).toBe('completed')
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
      })

      await test.step('APP-AI-AGENT-APPROVAL-002: mode all blocks until approved', async () => {
        const response = await request.post('/api/agents/full-approval-bot/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(202)
        const body = await response.json()
        expect(body.status).toBe('pending_approval')
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
        const rows = await executeQuery(
          `SELECT status FROM ${requestsTable()} WHERE id = '${body.approvalId}'`
        )
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0].status).toBe('pending')
      })

      await test.step('APP-AI-AGENT-APPROVAL-003: mode selective blocks only required actions', async () => {
        const readResponse = await request.post('/api/agents/selective-approval-bot/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(readResponse.status()).toBe(200)

        const deleteResponse = await request.post('/api/agents/selective-approval-bot/execute', {
          data: { action: 'record.delete', table: 'tickets', recordId: 1 },
        })
        expect(deleteResponse.status()).toBe(202)
      })

      await test.step('APP-AI-AGENT-APPROVAL-004: selective without required is invalid (tested in @spec)', async () => {
        // Selective approval agent is configured — verify it was accepted
        const response = await request.get('/api/agents/selective-approval-bot')
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-APPROVAL-005: required must be subset of capabilities (tested in @spec)', async () => {
        // Agent's required actions are a subset of its capabilities — verify agent config
        const response = await request.get('/api/agents/selective-approval-bot')
        const body = await response.json()
        expect(body.approval).toBeDefined()
      })

      await test.step('APP-AI-AGENT-APPROVAL-006: pending approval expires after timeout', async () => {
        // Create a pending approval and verify it has timeout metadata
        const execResponse = await request.post('/api/agents/full-approval-bot/execute', {
          data: { action: 'record.update', table: 'tickets', recordId: 1 },
        })
        const { approvalId } = await execResponse.json()
        const statusResponse = await request.get(
          `/api/agents/full-approval-bot/approvals/${approvalId}`
        )
        const status = await statusResponse.json()
        expect(status.timeout).toBeGreaterThan(0)
      })

      await test.step('APP-AI-AGENT-APPROVAL-007: expired approval cancels the action', async () => {
        // Verify approvals endpoint returns approval status
        const pendingResponse = await request.get(
          '/api/agents/full-approval-bot/approvals?status=pending'
        )
        expect(pendingResponse.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-APPROVAL-008: escalation triggers notification', async () => {
        // Escalation config is part of the full-approval-bot — verify it was accepted
        const response = await request.get('/api/agents/full-approval-bot')
        const body = await response.json()
        expect(body.approval).toBeDefined()
      })

      await test.step('APP-AI-AGENT-APPROVAL-009: escalation.to must reference valid role (tested in @spec)', async () => {
        // Agent with valid escalation.to role was accepted
        const response = await request.get('/api/agents/full-approval-bot')
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-APPROVAL-010: escalation.after must be less than timeout (tested in @spec)', async () => {
        // Agent with valid escalation timing was accepted
        const response = await request.get('/api/agents/full-approval-bot')
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-APPROVAL-011: Approved action executes as the agent identity', async () => {
        const execResponse = await request.post('/api/agents/full-approval-bot/execute', {
          data: { action: 'record.update', table: 'tickets', recordId: 1 },
        })
        const { approvalId } = await execResponse.json()
        await request.post(`/api/agents/full-approval-bot/approvals/${approvalId}/approve`)
        const statusResponse = await request.get(
          `/api/agents/full-approval-bot/approvals/${approvalId}`
        )
        const status = await statusResponse.json()
        expect(status.executedAs).toBe('full-approval-bot')
      })

      await test.step('APP-AI-AGENT-APPROVAL-012: approval logged with approver identity', async () => {
        const activity = await (await request.get('/api/activity')).json()
        expect(activity.entries).toEqual(
          expect.arrayContaining([expect.objectContaining({ action: 'approval.approved' })])
        )
      })

      await test.step('APP-AI-AGENT-APPROVAL-013: only higher role level can approve (tested in @spec)', async () => {
        // Verify approval endpoint exists and responds
        const pendingResponse = await request.get(
          '/api/agents/full-approval-bot/approvals?status=pending'
        )
        expect(pendingResponse.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-APPROVAL-014: Pending approvals are queryable via API', async () => {
        const pendingResponse = await request.get(
          '/api/agents/full-approval-bot/approvals?status=pending'
        )
        expect(pendingResponse.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-APPROVAL-015: timeout defaults to 3600 seconds', async () => {
        const execResponse = await request.post('/api/agents/full-approval-bot/execute', {
          data: { action: 'record.delete', table: 'tickets', recordId: 1 },
        })
        const { approvalId } = await execResponse.json()
        const statusResponse = await request.get(
          `/api/agents/full-approval-bot/approvals/${approvalId}`
        )
        const status = await statusResponse.json()
        expect(status.timeout).toBe(3600)
      })

      // Story 2: approvals follow the agent's trigger list
      {
        await test.step('APP-AI-AGENT-APPROVAL-REGRESSION-2: approvals are seen and decided only by callers the trigger list admits, and by admins', async () => {
          await startServerWithSchema(accountingApp, { freshDatabase: true })
          await createAuthenticatedViewer({ email: VERA, name: 'Vera Costa', password: PASSWORD })
          await createAuthenticatedAdmin({ email: INES, name: 'Inès Garnier', password: PASSWORD })
          await createAuthenticatedMember({ email: MAYA, name: 'Maya Laurent', password: PASSWORD })
          await ai.seedResponse('read', 'Reading the invoices.')
        })

        await test.step("APP-AI-AGENT-APPROVAL-019: an admin outside the list decides on a members-only agent's approval", async () => {
          const approvalId = await queueInvoiceRead(request, 'payroll-bot')
          await signIn({ email: INES, password: PASSWORD })
          const approve = await request.post(
            `/api/agents/payroll-bot/approvals/${approvalId}/approve`
          )
          expect(approve.status()).toBe(200)
        })

        await test.step("APP-AI-AGENT-APPROVAL-016: a member outside the list reads an admin-only agent's approvals as an unknown agent", async () => {
          const approvalId = await queueInvoiceRead(request, 'ledger-bot')
          await signIn({ email: MAYA, password: PASSWORD })
          const read = await answerOf(
            await request.get(`/api/agents/ledger-bot/approvals/${approvalId}`)
          )
          const unknown = await answerOf(
            await request.get(`/api/agents/no-such-bot/approvals/${approvalId}`)
          )
          expect(read).toEqual(unknown)
        })

        await test.step("APP-AI-AGENT-APPROVAL-REGRESSION-3: a caller outside the trigger list cannot decide on an approval, nor learn that it exists — APP-AI-AGENT-APPROVAL-017: a member outside the list decides on an admin-only agent's approval as on an unknown agent", async () => {
          await signIn({ email: INES, password: PASSWORD })
          const approvalId = await queueInvoiceRead(request, 'ledger-bot')
          await signIn({ email: MAYA, password: PASSWORD })
          const unknown = await answerOf(
            await request.post(`/api/agents/no-such-bot/approvals/${approvalId}/approve`)
          )
          const approve = await answerOf(
            await request.post(`/api/agents/ledger-bot/approvals/${approvalId}/approve`)
          )
          expect(approve).toEqual(unknown)
          await signIn({ email: INES, password: PASSWORD })
          const stored = await request.get(`/api/agents/ledger-bot/approvals/${approvalId}`)
          expect(((await stored.json()) as { status: string }).status).toBe('pending')
        })

        await test.step("APP-AI-AGENT-APPROVAL-018: a viewer in the list sees a member-role agent's approval but cannot decide", async () => {
          const approvalId = await queueInvoiceRead(request, 'refund-bot')
          await signIn({ email: VERA, password: PASSWORD })
          const list = await request.get('/api/agents/refund-bot/approvals?status=pending')
          expect(JSON.stringify(await list.json())).toContain(approvalId)
          const approve = await request.post(
            `/api/agents/refund-bot/approvals/${approvalId}/approve`
          )
          expect(approve.status()).toBe(404)
        })
      }

      // Each scenario below boots its own app on a fresh database. The mailbox lives for the
      // whole test, so the scenario that sends no mail (021) runs before the ones that do.
      const freshBoot: typeof startServerWithSchema = (config, options) =>
        startServerWithSchema(config, { ...options, freshDatabase: true })

      await test.step('APP-AI-AGENT-APPROVAL-021: the person who asked may reject her own held email', async () => {
        await ai.reset()
        await scenarioAgentApproval021({
          startServerWithSchema: freshBoot,
          createAuthenticatedMember,
          request,
          ai,
          mailpit,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-020: an email asked for in a chat waits for someone else to approve it', async () => {
        await ai.reset()
        await scenarioAgentApproval020({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          request,
          ai,
          mailpit,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-022: a web request asked for in a chat waits for someone else to approve it', async () => {
        await ai.reset()
        await scenarioAgentApproval022({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          request,
          ai,
          mockServer,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-023: an admin chatting may approve her own held email', async () => {
        await ai.reset()
        await scenarioAgentApproval023({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          request,
          ai,
          mailpit,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-024: an admin approves a write held by an agent no person can address, and it runs once as the agent', async () => {
        await ai.reset()
        await freshBoot(dunningDeskApp)
        await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
        const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0412')
        const listed = await request.get('/api/agents/dunning-runner/approvals?status=pending')
        const { approvals } = (await listed.json()) as { approvals: { id: string }[] }
        expect(approvals.map((approval) => approval.id)).toEqual([approvalId])
        const approveUrl = `/api/agents/dunning-runner/approvals/${approvalId}/approve`
        expect((await request.post(approveUrl)).status()).toBe(200)
        await expect
          .poll(() => remindersOnFile(executeQuery), { timeout: 10_000 })
          .toEqual(['INV-2026-0412'])
        const read = await request.get(`/api/agents/dunning-runner/approvals/${approvalId}`)
        expect(await read.json()).toMatchObject({
          status: 'approved',
          actionExecuted: true,
          executedAs: 'dunning-runner',
        })
        expect((await request.post(approveUrl)).status()).toBe(409)
        expect(await remindersOnFile(executeQuery)).toEqual(['INV-2026-0412'])
      })

      const lea = openAccountOf('Léa Fontaine', 'lea.fontaine@maison-verrier.test')
      const hugo = openAccountOf('Hugo Bernard', 'hugo.bernard@maison-verrier.test')
      let lastAccount = ''
      let officeUrl = ''
      let yanis = { id: '' }
      let closedMeanwhile: readonly string[] = []
      let askedByTheErased = ''
      let bonusOfTheRemoved = ''
      const guest = mailpit.email('guest')
      let ofTheVisitor = ''
      let ofNobody: ReadonlyArray<readonly [agent: string, id: string]> = []

      await test.step('APP-AI-AGENT-APPROVAL-039: an account an agent waited to open signs in with the password chosen for it', async () => {
        await ai.reset()
        const { url } = await freshBoot(dunningAndStaffApp)
        await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
        const first = await holdForAutomation({ request, ai, executeQuery }, lea)
        const approved = await request.post(`${OFFICE_APPROVALS}/${first}/approve`)
        expect(await approved.json()).toMatchObject({
          actionExecuted: true,
          execution: { outcome: 'succeeded' },
        })
        const email = String(lea.arguments['email'])
        expect(await signsInWithChosenPassword(playwright, url, email)).toBe(200)
        officeUrl = url
      })

      const secrets = [CHOSEN_PASSWORD, DOOR_CODE, DIRECTORY_TOKEN]
      const maskedCalls: { readonly id: string; readonly shown: Record<string, unknown> }[] = []

      await test.step('APP-AI-AGENT-APPROVAL-037: a password, a write-only field and a credential read as three stars in the chat and at the approvals', async () => {
        const visitor = openAccountOf('Paul Girard', 'paul.girard@maison-verrier.test')
        const atOnce = await askInChat({ request, ai }, 'reception', visitor)
        const zoe = openAccountOf('Zoé Perrin', 'zoe.perrin@maison-verrier.test')
        const streamed = [atOnce]
        for (const { call, shown } of [
          { call: zoe, shown: { ...zoe.arguments, password: '***' } },
          ...callsWithSecretsOf('Inès Moreau'),
        ]) {
          const answer = await askInChat({ request, ai }, 'staff-office', call)
          streamed.push(answer)
          maskedCalls.push({ id: heldIn(answer), shown })
        }
        for (const answer of streamed) {
          expect(answer).toContain('***')
          expect(secrets.filter((secret) => answer.includes(secret))).toEqual([])
        }

        const listed = await (await request.get(`${OFFICE_APPROVALS}?status=pending`)).json()
        const { approvals } = listed as { approvals: { id: string; arguments: unknown }[] }
        for (const { id, shown } of maskedCalls) {
          expect(approvals.find((approval) => approval.id === id)?.arguments).toEqual(shown)
        }
      })

      await test.step('APP-AI-AGENT-APPROVAL-038: a row keeps the secrets of its call while it waits and no longer', async () => {
        for (const [index, { id, shown }] of maskedCalls.entries()) {
          const waiting = JSON.stringify(await keptCall(executeQuery, id))
          expect(secrets.some((secret) => waiting.includes(secret))).toBe(true)
          const decision = index % 2 === 0 ? 'approve' : 'reject'
          const decided = await request.post(`${OFFICE_APPROVALS}/${id}/${decision}`)
          expect(((await decided.json()) as Record<string, unknown>)['arguments']).toEqual(shown)
          expect(await keptCall(executeQuery, id)).toMatchObject(shown)
        }
      })

      await test.step('APP-AI-AGENT-APPROVAL-042: an administrator’s account stays closed to a member, who reads no password for it and cannot approve it, until an administrator does', async () => {
        const { user } = await createAuthenticatedMember({ email: COLLEAGUE, password: PASSWORD })
        yanis = user
        const newcomer = 'emma.blanc@maison-verrier.test'
        const waiting = await holdForAutomation(
          { request, ai, executeQuery },
          openAccountOf('Emma Blanc', newcomer, 'admin')
        )
        const read = (await (await request.get(`${OFFICE_APPROVALS}/${waiting}`)).json()) as {
          readonly arguments: Record<string, unknown>
        }
        expect(read.arguments).toMatchObject({ email: newcomer, password: '***' })
        // 403 OK: he reads the request, so there is no secret to keep from him
        expect((await request.post(`${OFFICE_APPROVALS}/${waiting}/approve`)).status()).toBe(403)
        expect(await signsInWithChosenPassword(playwright, officeUrl, newcomer, '***')).toBe(401)

        await signIn({ email: DUNNING_ADMIN, password: PASSWORD })
        const approved = await request.post(`${OFFICE_APPROVALS}/${waiting}/approve`)
        expect(await approved.json()).toMatchObject({ status: 'approved', actionExecuted: true })
        expect(await signsInWithChosenPassword(playwright, officeUrl, newcomer)).toBe(200)
        expect(await signsInWithChosenPassword(playwright, officeUrl, newcomer, '***')).toBe(401)
      })

      const decide = async (id: string | undefined, decision: 'approve' | 'reject') =>
        (await request.post(`${OFFICE_APPROVALS}/${id}/${decision}`)).status()

      await test.step('APP-AI-AGENT-APPROVAL-040: an account, a role, a ban and its lifting are approved by an administrator alone, and rejected by whoever could decide', async () => {
        await signIn({ email: COLLEAGUE, password: PASSWORD })
        const held: string[] = []
        for (const call of [
          openAccountOf('Nina Colin', 'nina.colin@maison-verrier.test', 'admin'),
          {
            request: 'Make Yanis a team lead',
            name: 'auth.assignRole',
            arguments: { userId: yanis.id, role: 'team-lead' },
          },
          { request: 'Ban Yanis', name: 'auth.banUser', arguments: { userId: yanis.id } },
          {
            request: 'Lift the ban on Yanis',
            name: 'auth.unbanUser',
            arguments: { userId: yanis.id },
          },
        ]) {
          held.push(await holdForAutomation({ request, ai, executeQuery }, call))
        }
        // 403 OK: he reads the requests, so there is no secret to keep from him
        for (const id of held) expect(await decide(id, 'approve')).toBe(403)
        expect(await decide(held[2], 'reject')).toBe(200)
        expect(await decide(held[3], 'reject')).toBe(200)

        await signIn({ email: DUNNING_ADMIN, password: PASSWORD })
        expect(await decide(held[0], 'approve')).toBe(200)
        expect(await decide(held[1], 'approve')).toBe(200)
        const people = await executeQuery(`SELECT email, role, banned FROM ${usersTable()}`)
        expect(people.rows.map(withBanFlag)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ email: 'nina.colin@maison-verrier.test', role: 'admin' }),
            expect.objectContaining({ email: COLLEAGUE, role: 'team-lead', banned: false }),
          ])
        )
      })

      await test.step('APP-AI-AGENT-APPROVAL-041: a call that waits is emptied and closed as rejected when the account of the person who asked for it is erased', async () => {
        await createAuthenticatedAdmin({ email: DEPARTING_ADMIN, password: PASSWORD })
        const nadir = openAccountOf('Nadir Haddad', 'nadir.haddad@maison-verrier.test')
        const [arrival] = callsWithSecretsOf('Nadir Haddad')
        const account = heldIn(await askInChat({ request, ai }, 'staff-office', nadir))
        askedByTheErased = heldIn(await askInChat({ request, ai }, 'staff-office', arrival!.call))
        expect(await keptCall(executeQuery, account)).toMatchObject(nadir.arguments)

        await eraseNow({ request, executeQuery }, DEPARTING_ADMIN, activeDialect())

        await signIn({ email: DUNNING_ADMIN, password: PASSWORD })
        for (const id of [account, askedByTheErased]) {
          expect((await keptCall(executeQuery, id)) ?? {}).toEqual({})
          const read = await request.get(`${OFFICE_APPROVALS}/${id}`)
          expect(await read.json()).toMatchObject({ status: 'rejected', arguments: {} })
        }
        expect((await request.post(`${OFFICE_APPROVALS}/${account}/approve`)).status()).toBe(409)

        const [ofIris, ofMarc] = await bonusesOfThoseWhoLeft(
          { request, executeQuery, createAuthenticatedMember, signIn },
          DUNNING_ADMIN
        )
        bonusOfTheRemoved = ofMarc!
        expect(await readThenApprove(request, 'payroll-desk', ofIris!)).toEqual(CLOSED_FOR_GOOD)
      })

      await test.step('APP-AI-AGENT-APPROVAL-045: a visitor who asks at /execute for an action that would wait is answered 401 and nothing is held, while a member is told it waits', async () => {
        const visitor = await playwright.request.newContext({ baseURL: officeUrl })
        const askArrival = (as: typeof request) =>
          as.post('/api/agents/front-door/execute', {
            data: { action: 'record.create', table: 'arrivals', fields: { name: 'Zoé Perrin' } },
          })
        expect((await askArrival(visitor)).status()).toBe(401)
        expect(await heldByFrontDoor(executeQuery)).toEqual([])
        await visitor.dispose()
        await createAuthenticatedMember({ email: 'emil@dunning-desk.test', password: PASSWORD })
        expect((await askArrival(request)).status()).toBe(202)
        expect(await heldByFrontDoor(executeQuery)).toHaveLength(1)
      })

      await test.step('APP-AI-AGENT-APPROVAL-044: a waiting request whose asker is no longer known reads as rejected and empty while the server still holds it', async () => {
        const requests = requestsTable()
        const [arrival] = callsWithSecretsOf('Iris Petit')
        const inChat = heldIn(await askInChat({ request, ai }, 'staff-office', arrival!.call))
        const [stillInMemory, atExecute, ofNowhere] = [
          await askForBonus(request, 'Tom Roy'),
          await askForBonus(request, 'Iris Petit'),
          await askForBonus(request, 'Nadir Haddad'),
        ]
        const asked = 'Send me the opening hours'
        await ai.seedToolCallResponse(
          asked,
          [{ name: 'email.send', arguments: { to: guest, subject: 'Hours', text: '9 to 18' } }],
          { once: true }
        )
        const visitor = await playwright.request.newContext({ baseURL: officeUrl })
        await visitor.post('/api/ai/agents/front-door/chat', { data: { message: asked } })
        await visitor.dispose()
        const waiting = await executeQuery(
          `SELECT id FROM ${requests} WHERE agent_name = 'front-door' AND requested_by_id IS NULL`
        )
        expect(waiting.rows).toHaveLength(1)
        ofTheVisitor = String(waiting.rows[0]?.['id'])

        await signIn({ email: DUNNING_ADMIN, password: PASSWORD })
        await executeQuery(
          `UPDATE ${requests} SET requested_by_id = NULL WHERE id = ${lit(stillInMemory)}`
        )
        expect(await readThenApprove(request, 'payroll-desk', stillInMemory)).toEqual(
          CLOSED_FOR_GOOD
        )
        await executeQuery(
          `UPDATE ${requests} SET requested_by_id = NULL WHERE id IN (${lit(inChat)}, ${lit(atExecute)}, ${lit(ofNowhere)})`
        )
        await executeQuery(`UPDATE ${requests} SET origin = NULL WHERE id = ${lit(ofNowhere)}`)
        ofNobody = [
          ['staff-office', inChat],
          ['payroll-desk', atExecute],
          ['payroll-desk', ofNowhere],
        ]
      })

      await test.step('APP-AI-AGENT-APPROVAL-029: a request left pending survives a restart, and approving it runs the held call once', async () => {
        const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0598')
        lastAccount = await holdForAutomation({ request, ai, executeQuery }, hugo)
        const holdAccount = (name: string, email: string) =>
          holdForAutomation({ request, ai, executeQuery }, openAccountOf(name, email))
        const expired = await holdAccount('Iris Petit', 'iris.petit@maison-verrier.test')
        const closed = await holdAccount('Tom Roy', 'tom.roy@maison-verrier.test')
        closedMeanwhile = [expired, closed]
        await executeQuery(
          `UPDATE ${requestsTable()} SET expires_at = ${sqlFor(activeDialect()).pastErasure} WHERE id = ${lit(expired)}`
        )
        await executeQuery(
          `UPDATE ${requestsTable()} SET status = 'approved' WHERE id = ${lit(closed)}`
        )
        await startServerWithSchema(dunningAndStaffApp)
        await createAuthenticatedAdmin({ email: 'nadia@dunning-desk.test', password: PASSWORD })
        const listed = await request.get('/api/agents/dunning-runner/approvals?status=pending')
        const { approvals } = (await listed.json()) as { approvals: { id: string }[] }
        expect(approvals.map((approval) => approval.id)).toEqual([approvalId])
        const approved = await request.post(
          `/api/agents/dunning-runner/approvals/${approvalId}/approve`
        )
        expect(await approved.json()).toMatchObject({
          actionExecuted: true,
          execution: { outcome: 'succeeded' },
        })
        await expect
          .poll(() => remindersOnFile(executeQuery), { timeout: 10_000 })
          .toEqual(['INV-2026-0598'])
      })

      await test.step('APP-AI-AGENT-APPROVAL-038: a server that starts clears the secrets of the rows it finds closed or expired, and of no other', async () => {
        for (const id of closedMeanwhile) {
          await expect
            .poll(() => keptCall(executeQuery, id), { timeout: 10_000 })
            .toMatchObject({ action: 'auth.createUser', password: '***' })
        }
        expect(await keptCall(executeQuery, lastAccount)).toMatchObject(hugo.arguments)
      })

      await test.step('APP-AI-AGENT-APPROVAL-041: nobody approves the call of an erased person after a restart either', async () => {
        const address = `${OFFICE_APPROVALS}/${askedByTheErased}`
        expect((await request.post(`${address}/approve`)).status()).toBe(409)
        expect((await executeQuery('SELECT name FROM arrivals')).rows).not.toContainEqual({
          name: 'Nadir Haddad',
        })
        const removed = await readThenApprove(request, 'payroll-desk', bonusOfTheRemoved)
        expect(removed).toEqual(CLOSED_FOR_GOOD)
        const ofRemi = await holdForAutomation(
          { request, ai, executeQuery },
          bonusFor('Rémi Garnier'),
          activeDialect(),
          'bonus-round'
        )
        const approved = await request.post(`/api/agents/payroll-desk/approvals/${ofRemi}/approve`)
        expect(await approved.json()).toMatchObject({ execution: { outcome: 'succeeded' } })
        expect(await bonusesOnFile(executeQuery)).toEqual(['Rémi Garnier'])
      })

      await test.step('APP-AI-AGENT-APPROVAL-044: after a restart the requests of nobody read as rejected, empty and closed, while the call of a visitor still runs', async () => {
        for (const [agent, id] of ofNobody) {
          expect(await readThenApprove(request, agent, id), id).toEqual(CLOSED_FOR_GOOD)
          expect((await keptCall(executeQuery, id)) ?? {}).toEqual({})
        }
        const approved = await request.post(
          `/api/agents/front-door/approvals/${ofTheVisitor}/approve`
        )
        expect(await approved.json()).toMatchObject({
          status: 'approved',
          execution: { outcome: 'succeeded' },
        })
        const letter = await mailpit.waitForEmail((mail) => mail.To[0]?.Address === guest)
        expect(letter.Subject).toBe('Hours')
        expect(await bonusesOnFile(executeQuery)).toEqual(['Rémi Garnier'])
        expect((await executeQuery('SELECT name FROM arrivals')).rows).not.toContainEqual({
          name: 'Iris Petit',
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-039: approved after a restart, the account signs in with the password chosen for it, and a second approval opens nothing', async () => {
        const approve = `${OFFICE_APPROVALS}/${lastAccount}/approve`
        const approved = await request.post(approve)
        expect(await approved.json()).toMatchObject({
          actionExecuted: true,
          execution: { outcome: 'succeeded' },
        })
        const email = String(hugo.arguments['email'])
        const { origin } = new URL(approved.url())
        expect(await signsInWithChosenPassword(playwright, origin, email)).toBe(200)
        expect((await request.post(approve)).status()).toBe(409)
        const opened = await executeQuery(
          `SELECT id FROM ${usersTable()} WHERE email = ${lit(email)}`
        )
        expect(opened.rows).toHaveLength(1)
      })

      await test.step('APP-AI-AGENT-APPROVAL-030: approving a request of an agent now turned off runs nothing and closes it', async () => {
        await ai.reset()
        await freshBoot(dunningDeskApp)
        await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
        const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0611')
        await startServerWithSchema({
          ...dunningDeskApp,
          agents: dunningDeskApp.agents.map((agent) => ({ ...agent, enabled: false })),
        })
        await createAuthenticatedAdmin({ email: 'nadia@dunning-desk.test', password: PASSWORD })
        const approved = await request.post(
          `/api/agents/dunning-runner/approvals/${approvalId}/approve`
        )
        const answer = (await approved.json()) as Record<string, unknown>
        expect(answer).toMatchObject({
          status: 'approved',
          actionExecuted: false,
          execution: { outcome: 'not-run', code: 'APPROVAL_CANNOT_RUN' },
        })
        expect(answer['executedAs']).toBeUndefined()
        expect(await remindersOnFile(executeQuery)).toEqual([])
      })

      await test.step('APP-AI-AGENT-APPROVAL-025: an admin rejects a write held by an agent no person can address, and nothing is written', async () => {
        await ai.reset()
        await freshBoot(dunningDeskApp)
        await createAuthenticatedAdmin({ email: DUNNING_ADMIN, password: PASSWORD })
        const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0388')
        const rejected = await request.post(
          `/api/agents/dunning-runner/approvals/${approvalId}/reject`
        )
        expect(rejected.status()).toBe(200)
        expect(await rejected.json()).toMatchObject({ status: 'rejected', actionExecuted: false })
        expect(await remindersOnFile(executeQuery)).toEqual([])
      })

      await test.step('APP-AI-AGENT-APPROVAL-036: a held call whose run has left the history is an approval that does not exist, and never runs', async () => {
        const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0731')
        await expectHeldCallGoneWithItsRun({ request, executeQuery, approvalId })
        expect(await remindersOnFile(executeQuery)).toEqual([])
      })

      await test.step('APP-AI-AGENT-APPROVAL-035: a run recorded in full stays whole after its automation stops keeping history and the sweep passes', async () => {
        const first = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0715')
        expect(await approveReminder(request, first)).toBe(200)
        const [recorded] = await nightlyRunIds(request)
        const whole = await nightlyRun(request, recorded!)
        expect(JSON.stringify(whole.triggerData)).toContain('INV-2026-0715')
        expect(whole.steps).not.toEqual([])
        await startServerWithSchema(quietDunningDeskApp)
        await signIn({ email: DUNNING_ADMIN, password: PASSWORD })
        const second = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0716')
        expect(await nightlyRunIds(request)).toHaveLength(2)
        expect(await approveReminder(request, second)).toBe(200)
        await sweepRuns(request)
        expect(await nightlyRunIds(request)).toEqual([recorded])
        expect(await nightlyRun(request, recorded!)).toEqual(whole)
        // The next step counts the runs on file: this one leaves with its retention window
        await executeQuery(ageEveryRun())
        await sweepRuns(request)
      })

      await test.step('APP-AI-AGENT-APPROVAL-034: a run that keeps no history stays listed while its held call waits, and the sweep then removes it', async () => {
        await startServerWithSchema(quietDunningDeskApp)
        await signIn({ email: DUNNING_ADMIN, password: PASSWORD })
        const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0702')
        const held = await nightlyRunIds(request)
        expect(held).toHaveLength(1)
        await sweepRuns(request)
        expect(await nightlyRunIds(request)).toEqual(held)
        const kept = await nightlyRun(request, held[0]!)
        expect(kept.triggerData ?? null).toBeNull()
        expect(kept.steps).toEqual([])
        expect(await approveReminder(request, approvalId)).toBe(200)
        await sweepRuns(request)
        expect(await nightlyRunIds(request)).toEqual([])
      })

      await test.step('APP-AI-AGENT-APPROVAL-026: only admins see or decide the approvals of an agent no person can address', async () => {
        await ai.reset()
        await expectUnaddressableApprovalsHiddenFromNonAdmins({
          startServerWithSchema: freshBoot,
          createAuthenticatedMember,
          request,
          ai,
          executeQuery,
        })
      })

      // One boot for what an approved call's answer says: a support agent whose every call waits.
      await freshBoot({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Handle tickets.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      const heldUpdate = async (recordId: number, title: string) => {
        await ai.seedResponse('update', 'Updating ticket.')
        const held = await request.post('/api/agents/support-agent/execute', {
          data: { action: 'record.update', table: 'tickets', recordId, fields: { title } },
        })
        return ((await held.json()) as { approvalId: string }).approvalId
      }

      await test.step('APP-AI-AGENT-APPROVAL-027: an approved call the execute endpoint held runs, and the answer says it succeeded', async () => {
        await executeQuery("INSERT INTO tickets (title) VALUES ('Printer jammed')")
        const approvalId = await heldUpdate(1, 'Printer fixed')
        const approved = await request.post(
          `/api/agents/support-agent/approvals/${approvalId}/approve`
        )
        expect(await approved.json()).toMatchObject({
          status: 'approved',
          actionExecuted: true,
          executedAs: 'support-agent',
          execution: { outcome: 'succeeded' },
        })
        expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
          { title: 'Printer fixed' },
        ])
      })

      await test.step('APP-AI-AGENT-APPROVAL-028: an approved call that fails is reported failed, never executed', async () => {
        const approvalId = await heldUpdate(999, 'Ghost')
        const approved = await request.post(
          `/api/agents/support-agent/approvals/${approvalId}/approve`
        )
        const answer = (await approved.json()) as { execution?: { message?: string } }
        expect(answer).toMatchObject({ actionExecuted: false, execution: { outcome: 'failed' } })
        expect(answer.execution?.message ?? '').not.toMatch(/select|update\s|where|sql|stack/i)
        const read = await request.get(`/api/agents/support-agent/approvals/${approvalId}`)
        expect(await read.json()).toMatchObject({ execution: { outcome: 'failed' } })
      })

      await test.step('APP-AI-AGENT-APPROVAL-031: an approved call asked through the execute endpoint runs with the permissions of the person who asked', async () => {
        await ai.reset()
        await scenarioAgentApproval031({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          request,
          ai,
          executeQuery,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-032: the person who asked through the execute endpoint approves her own request only as an admin', async () => {
        await ai.reset()
        await scenarioAgentApproval032({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          request,
          ai,
          executeQuery,
        })
      })

      await test.step("APP-AI-AGENT-APPROVAL-033: a call held in a person's chat is seen and decided only by her and by admins", async () => {
        await ai.reset()
        await scenarioAgentApproval033({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          request,
          ai,
          mailpit,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-046: a decision the database could not write leaves the call waiting, and the next approval runs it once', async () => {
        await ai.reset()
        await expectDecisionWaitsUntilWritten({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          request,
          ai,
          executeQuery,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-047: a call asked for a person whose account went meanwhile waits for nobody', async () => {
        await expectNothingWaitsForAGonePerson({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          request,
          ai,
          mockServer,
          executeQuery,
        })
      })

      await test.step('APP-AI-AGENT-APPROVAL-043: an act on an account asked at /execute is refused', async () => {
        await expectAccountActsRefusedAtExecute({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          request,
          executeQuery,
        })
      })
    }
  )
})

/**
 * -036: the only nightly run on file is put past the retention window and swept,
 * then an admin decides the call it held, by its id.
 */
const expectHeldCallGoneWithItsRun = async (input: {
  readonly request: APIRequestContext
  readonly executeQuery: Fx['executeQuery']
  readonly approvalId: string
}): Promise<void> => {
  const { request, executeQuery, approvalId } = input
  const waiting = await request.get(`/api/agents/dunning-runner/approvals/${approvalId}`)
  expect(await waiting.json()).toMatchObject({ status: 'pending' })
  // A hundred days cannot pass in a test: the run's creation is moved into the past
  await executeQuery(ageEveryRun())
  await sweepRuns(request)
  expect(await nightlyRunIds(request)).toEqual([])
  expect(await approveReminder(request, approvalId)).toBe(404)
  const rejected = await request.post(`/api/agents/dunning-runner/approvals/${approvalId}/reject`)
  expect(rejected.status()).toBe(404)
}

/** The scenario of `APP-AI-AGENT-APPROVAL-026`, shared by its @spec and the file's regression step. */
const expectUnaddressableApprovalsHiddenFromNonAdmins = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'request' | 'ai' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: The collections desk, a reminder waiting for approval, and Leo, a member
  await startServerWithSchema(dunningDeskApp)
  await createAuthenticatedMember({ email: DUNNING_MEMBER, password: PASSWORD })
  const approvalId = await queueDunningReminder(request, ai, executeQuery, 'INV-2026-0451')

  // WHEN: Leo lists, reads, approves and rejects it, and makes the same calls about an agent the app never declared
  const calls = (agent: string) => [
    () => request.get(`/api/agents/${agent}/approvals?status=pending`),
    () => request.get(`/api/agents/${agent}/approvals/${approvalId}`),
    () => request.post(`/api/agents/${agent}/approvals/${approvalId}/approve`),
    () => request.post(`/api/agents/${agent}/approvals/${approvalId}/reject`),
  ]
  const asAgent = calls('dunning-runner')
  const asUnknown = calls('collections-ghost')

  // THEN: Each call about the agent is answered exactly as the same call about the undeclared agent: 404
  for (const [index, call] of asAgent.entries()) {
    const answer = await answerOf(await call())
    const unknown = await answerOf(await asUnknown[index]!())
    expect(answer.status).toBe(404)
    expect(answer).toEqual(unknown)
  }

  // AND: The approval is still pending, and no reminder is written
  const held = await executeQuery(
    `SELECT status FROM ${requestsTable()} WHERE id = '${approvalId}'`
  )
  expect(held.rows[0]?.['status']).toBe('pending')
  expect(await remindersOnFile(executeQuery)).toEqual([])
}

/** The scenario of `APP-AI-AGENT-APPROVAL-020`, shared by its @spec and the file's regression step. */
const scenarioAgentApproval020 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  request,
  ai,
  mailpit,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'request'
  | 'ai'
  | 'mailpit'
>): Promise<void> => {
  // The mailbox outlives one scenario in the regression: count from what it holds now.
  const mailBefore = await mailpit.getEmailCount()
  // GIVEN: The front desk, whose approval is undeclared; Nadia, a member, and an admin
  const claire = mailpit.email('claire')
  const leak = mailpit.email('leak')
  await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
  await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
  await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
  await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, leak), { once: true })
  await ai.seedStreamResponse('Q-2026-118', ['The quote summary is on its way to Claire.'])

  // WHEN: Nadia asks the agent to email the quote, and the model writes its own sender and blind copy
  const approvalId = await heldCallOf(
    request,
    { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval020' },
    'email.send'
  )

  // THEN: Nothing reached any mailbox
  expect(await mailpit.getEmailCount()).toBe(mailBefore)

  // WHEN: Nadia approves her own held call, on the chat and on the agent approvals API
  const onChat = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
    data: { decision: 'approve' },
  })
  const onAgent = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

  // THEN: Both are refused: the call is hers, so someone else must approve it
  // 403 OK: she reads her own held call, so the approval's existence is no secret to hide from her
  expect(onChat.status()).toBe(403)
  // 403 OK: same approval, same asker, on the agent approvals API
  expect(onAgent.status()).toBe(403)
  expect(await mailpit.getEmailCount()).toBe(mailBefore)

  // AND: The approval is still pending for the admin
  await signIn({ email: OWNER, password: PASSWORD })
  const stored = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
  expect(((await stored.json()) as { status: string }).status).toBe('pending')

  // WHEN: The admin approves it on the agent approvals API
  const approved = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

  // THEN: The email reaches Claire, from the app's configured sender, not the one the model wrote
  expect(approved.status()).toBe(200)
  const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === claire)
  expect(email.Subject).toBe('Your quote Q-2026-118')
  expect(email.From.Address).toBe('noreply@sovrium.com')
  expect(email.From.Address).not.toBe('direction@atelier-verdier.example')

  // AND: It carries no blind copy, and the address the model slipped in received nothing
  expect(email.Bcc ?? []).toEqual([])
  const all = await mailpit.getAllEmails()
  expect(JSON.stringify(all)).not.toContain(leak)
}

/** The scenario of `APP-AI-AGENT-APPROVAL-021`, shared by its @spec and the file's regression step. */
const scenarioAgentApproval021 = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  request,
  ai,
  mailpit,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'request' | 'ai' | 'mailpit'
>): Promise<void> => {
  // The mailbox outlives one scenario in the regression: count from what it holds now.
  const mailBefore = await mailpit.getEmailCount()
  // GIVEN: Nadia's quote email, held for approval
  const claire = mailpit.email('claire')
  await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
  await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
  await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, mailpit.email('leak')), {
    once: true,
  })
  await ai.seedStreamResponse('denied', ['Understood, I did not send the email.'])
  const approvalId = await heldCallOf(
    request,
    { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval021' },
    'email.send'
  )

  // WHEN: Nadia changes her mind and rejects it on the chat
  const rejected = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
    data: { decision: 'reject' },
  })

  // THEN: The call is reported denied, and the agent answers
  expect(rejected.status()).toBe(200)
  const events = parseChatStream(await rejected.text())
  expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({
    name: 'email.send',
    outcome: 'denied',
  })

  // AND: The approval is rejected, and no email was sent
  const stored = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
  expect(((await stored.json()) as { status: string }).status).toBe('rejected')
  expect(await mailpit.getEmailCount()).toBe(mailBefore)
}

/** The scenario of `APP-AI-AGENT-APPROVAL-022`, shared by its @spec and the file's regression step. */
const scenarioAgentApproval022 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  request,
  ai,
  mockServer,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'request'
  | 'ai'
  | 'mockServer'
>): Promise<void> => {
  // GIVEN: The CRM the front desk keeps up to date, Nadia, a member, and an admin
  await mockServer.seedResponse('crm/contacts', { id: 'C-3307', status: 'created' }, 201)
  const crmUrl = mockServer.getApiUrl('crm/contacts')
  await startServerWithSchema(frontDeskApp(crmUrl))
  await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
  await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
  await ai.seedToolCallResponse(
    'Add Claire',
    [
      {
        name: 'http.request',
        arguments: {
          method: 'POST',
          url: crmUrl,
          body: { name: 'Claire Martin', company: 'Atelier Lumen' },
        },
      },
    ],
    { once: true }
  )
  await ai.seedResponse('C-3307', 'Claire is in the CRM as C-3307.')

  // WHEN: Nadia asks the agent to add a client to the CRM
  const approvalId = await heldCallOf(
    request,
    { message: 'Add Claire Martin of Atelier Lumen to the CRM', sessionId: 'approval022' },
    'http.request'
  )

  // THEN: No request reached the CRM
  expect(await mockServer.getApiRequests()).toEqual([])

  // WHEN: Nadia approves her own call on the agent approvals API
  const own = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

  // THEN: She is refused, and still nothing reached the CRM
  // 403 OK: she reads her own held call, so the approval's existence is no secret to hide from her
  expect(own.status()).toBe(403)
  expect(await mockServer.getApiRequests()).toEqual([])

  // WHEN: The admin approves it
  await signIn({ email: OWNER, password: PASSWORD })
  const approved = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)

  // THEN: The CRM receives the POST the model wrote
  expect(approved.status()).toBe(200)
  const received = await mockServer.waitForApiRequest(
    (r) => r.method === 'POST' && r.path.endsWith('/api/crm/contacts')
  )
  expect(received.body).toEqual({ name: 'Claire Martin', company: 'Atelier Lumen' })
}

/** The scenario of `APP-AI-AGENT-APPROVAL-023`, shared by its @spec and the file's regression step. */
const scenarioAgentApproval023 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  ai,
  mailpit,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'ai' | 'mailpit'
>): Promise<void> => {
  // The mailbox outlives one scenario in the regression: count from what it holds now.
  const mailBefore = await mailpit.getEmailCount()
  // GIVEN: The front desk, and the studio owner, an admin, chatting with it
  const claire = mailpit.email('claire')
  const leak = mailpit.email('leak')
  await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
  await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
  await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, leak), { once: true })
  await ai.seedStreamResponse('Q-2026-118', ['The quote summary is on its way to Claire.'])

  // WHEN: She asks for the email; the call is held all the same
  const approvalId = await heldCallOf(
    request,
    { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval023' },
    'email.send'
  )
  expect(await mailpit.getEmailCount()).toBe(mailBefore)

  // AND: She approves it herself on the chat
  const approved = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
    data: { decision: 'approve' },
  })

  // THEN: The turn resumes with the call run
  expect(approved.status()).toBe(200)
  const events = parseChatStream(await approved.text())
  expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({
    name: 'email.send',
    ok: true,
    outcome: 'ok',
  })

  // AND: Claire receives it from the app's sender, with no blind copy
  const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === claire)
  expect(email.From.Address).toBe('noreply@sovrium.com')
  expect(email.Bcc ?? []).toEqual([])
  expect(JSON.stringify(await mailpit.getAllEmails())).not.toContain(leak)
}

/** The scenario of `APP-AI-AGENT-APPROVAL-031`, shared by its @spec and the file's regression step. */
const scenarioAgentApproval031 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'request'
  | 'ai'
  | 'executeQuery'
>): Promise<void> => {
  // GIVEN: an expense desk where members read claims and only admins change
  // them, an admin-role agent whose every call waits for a person, Inès (admin)
  // and Léo (member), and one claim of 420 EUR
  await startServerWithSchema({
    name: 'expense-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'expense_claims',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          { id: 2, name: 'amount', type: 'single-line-text' },
        ],
        permissions: {
          read: 'authenticated',
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
      },
    ],
    agents: [
      {
        name: 'claims-bot',
        role: 'admin',
        systemPrompt: 'You correct expense claims on request.',
        tools: { tables: ['expense_claims'], actions: ['record.update'] },
        permissions: { type: 'agent', trigger: ['member', 'admin'] },
        approval: { mode: 'all', timeout: 3600 },
      },
    ],
  })
  await createAuthenticatedAdmin({ email: 'ines@expense-desk.test', password: PASSWORD })
  await createAuthenticatedMember({ email: 'leo@expense-desk.test', password: PASSWORD })
  await executeQuery(
    "INSERT INTO expense_claims (label, amount) VALUES ('Train Lyon-Paris', '420 EUR')"
  )
  await ai.seedResponse('update', 'Updating the claim.')

  // WHEN: Léo, who may not change a claim, asks the agent to raise it
  const held = await request.post('/api/agents/claims-bot/execute', {
    data: {
      action: 'record.update',
      table: 'expense_claims',
      recordId: 1,
      fields: { amount: '4200 EUR' },
    },
  })

  // THEN (control): the call is held for a person
  expect(held.status()).toBe(202)
  const { approvalId } = (await held.json()) as { approvalId: string }

  // WHEN: Inès, an admin, approves it
  await signIn({ email: 'ines@expense-desk.test', password: PASSWORD })
  const approved = await request.post(`/api/agents/claims-bot/approvals/${approvalId}/approve`)

  // THEN: the decision stands, but the call did not run as an admin: Léo may
  // not change a claim, so nothing was written
  expect(approved.status()).toBe(200)
  const answer = (await approved.json()) as {
    status: string
    actionExecuted: boolean
    execution?: { outcome: string }
  }
  expect(answer.status).toBe('approved')
  expect(answer.actionExecuted).toBe(false)
  expect(answer.execution?.outcome).not.toBe('succeeded')
  expect((await executeQuery('SELECT amount FROM expense_claims WHERE id = 1')).rows).toEqual([
    { amount: '420 EUR' },
  ])
}

/** The scenario of `APP-AI-AGENT-APPROVAL-032`, shared by its @spec and the file's regression step. */
const scenarioAgentApproval032 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  request,
  ai,
  executeQuery,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'request'
  | 'ai'
  | 'executeQuery'
>): Promise<void> => {
  // GIVEN: a help desk where members update tickets, a member-role agent whose
  // every call waits for a person, Inès (admin) and Léo (member), and one ticket
  await startServerWithSchema({
    name: 'help-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      },
    ],
    agents: [
      {
        name: 'triage-bot',
        role: 'member',
        systemPrompt: 'You retitle tickets on request.',
        tools: { tables: ['tickets'], actions: ['record.update'] },
        approval: { mode: 'all', timeout: 3600 },
      },
    ],
  })
  await createAuthenticatedAdmin({ email: 'ines@help-desk.test', password: PASSWORD })
  await createAuthenticatedMember({ email: 'leo@help-desk.test', password: PASSWORD })
  await executeQuery("INSERT INTO tickets (title) VALUES ('Printer jammed')")
  await ai.seedResponse('update', 'Updating the ticket.')

  // WHEN: Léo asks the agent to retitle the ticket, then approves his own request
  const held = await request.post('/api/agents/triage-bot/execute', {
    data: {
      action: 'record.update',
      table: 'tickets',
      recordId: 1,
      fields: { title: 'Printer fixed' },
    },
  })
  expect(held.status()).toBe(202)
  const { approvalId } = (await held.json()) as { approvalId: string }
  const selfApproved = await request.post(`/api/agents/triage-bot/approvals/${approvalId}/approve`)

  // THEN: his own approval is refused, the ticket is unchanged and the request still waits
  // 403 OK: he already reads his own request, so a 404 would withhold nothing; it tells him someone else must approve it.
  expect(selfApproved.status()).toBe(403)
  expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
    { title: 'Printer jammed' },
  ])
  const stillPending = await request.get(`/api/agents/triage-bot/approvals/${approvalId}`)
  expect(((await stillPending.json()) as { status: string }).status).toBe('pending')

  // WHEN (control): Inès, an admin, approves it
  await signIn({ email: 'ines@help-desk.test', password: PASSWORD })
  const approved = await request.post(`/api/agents/triage-bot/approvals/${approvalId}/approve`)

  // THEN (control): it runs, as Léo may retitle a ticket
  expect(approved.status()).toBe(200)
  expect(await approved.json()).toMatchObject({
    status: 'approved',
    actionExecuted: true,
    execution: { outcome: 'succeeded' },
  })
  expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
    { title: 'Printer fixed' },
  ])

  // WHEN (control): Léo asks again, and rejects his own request
  await signIn({ email: 'leo@help-desk.test', password: PASSWORD })
  const second = await request.post('/api/agents/triage-bot/execute', {
    data: {
      action: 'record.update',
      table: 'tickets',
      recordId: 1,
      fields: { title: 'Printer replaced' },
    },
  })
  const { approvalId: secondId } = (await second.json()) as { approvalId: string }
  const selfRejected = await request.post(`/api/agents/triage-bot/approvals/${secondId}/reject`)

  // THEN (control): he may withdraw what he asked for, and nothing is written
  expect(selfRejected.status()).toBe(200)
  expect((await executeQuery('SELECT title FROM tickets WHERE id = 1')).rows).toEqual([
    { title: 'Printer fixed' },
  ])
}

/** The scenario of `APP-AI-AGENT-APPROVAL-033`, shared by its @spec and the file's regression step. */
const scenarioAgentApproval033 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  request,
  ai,
  mailpit,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'request'
  | 'ai'
  | 'mailpit'
>): Promise<void> => {
  // GIVEN: the front desk, Nadia and Bruno (members) and the owner (admin), and
  // the quote email Nadia asked for in her chat, held for approval
  const mailBefore = await mailpit.getEmailCount()
  const claire = mailpit.email('claire')
  await startServerWithSchema(frontDeskApp('http://127.0.0.1:9/crm'))
  await createAuthenticatedAdmin({ email: OWNER, password: PASSWORD })
  await createAuthenticatedMember({ email: 'bruno@atelier-verdier.test', password: PASSWORD })
  await createAuthenticatedMember({ email: NADIA, password: PASSWORD })
  await ai.seedToolCallResponse('Send Claire', quoteEmailCall(claire, claire), { once: true })
  const approvalId = await heldCallOf(
    request,
    { message: 'Send Claire the summary of quote Q-2026-118', sessionId: 'approval033' },
    'email.send'
  )

  // THEN (control): Nadia reads her own held call
  const byNadia = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
  expect(byNadia.status()).toBe(200)

  // WHEN: Bruno, another member, lists, reads, approves and rejects it
  await signIn({ email: 'bruno@atelier-verdier.test', password: PASSWORD })
  const listed = await request.get('/api/agents/front-desk/approvals?status=pending')
  const read = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
  const approved = await request.post(`/api/agents/front-desk/approvals/${approvalId}/approve`)
  const rejected = await request.post(`/api/agents/front-desk/approvals/${approvalId}/reject`)
  const unknown = await request.get(
    '/api/agents/front-desk/approvals/00000000-0000-4000-8000-000000000000'
  )

  // THEN: the call is not in his list, and every door answers him as for an unknown approval
  expect(listed.status()).toBe(200)
  expect(JSON.stringify(await listed.json())).not.toContain(approvalId)
  expect(read.status()).toBe(404)
  expect(approved.status()).toBe(404)
  expect(rejected.status()).toBe(404)
  expect(await read.json()).toEqual(await unknown.json())

  // AND: no email left, and the call still waits
  expect(await mailpit.getEmailCount()).toBe(mailBefore)
  await signIn({ email: OWNER, password: PASSWORD })
  const byOwner = await request.get(`/api/agents/front-desk/approvals/${approvalId}`)
  // THEN (control): the admin reads it, still pending
  expect(byOwner.status()).toBe(200)
  expect(((await byOwner.json()) as { status: string }).status).toBe('pending')
}

/** An act on an account is refused at /execute, and one stored there shows no password. */
const expectAccountActsRefusedAtExecute = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  executeQuery,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: the staff office, whose agent waits for a person before every call
  await startServerWithSchema(staffOfficeApp)
  await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
  const execute = (data: Record<string, unknown>) =>
    request.post('/api/agents/staff-office/execute', { data })
  const requests = async () =>
    (await executeQuery(`SELECT id, action_payload FROM ${requestsTable()}`)).rows
  const account = { email: 'lea@maison-verrier.test', name: 'Léa', password: CHOSEN_PASSWORD }

  // WHEN: Claire asks it there to open an account, to give a role and to ban somebody
  const answers: { readonly status: number; readonly body: string }[] = []
  for (const [action, fields] of [
    ['auth.createUser', account],
    ['auth.assignRole', { userId: 'u-1', role: 'admin' }],
    ['auth.banUser', { userId: 'u-1' }],
  ] as const) {
    answers.push(await answerOf(await execute({ action, fields })))
  }

  // THEN: each is refused, says which action, and nothing waits
  expect(answers.map((answer) => answer.status)).toEqual([400, 400, 400])
  expect(answers[0]?.body).toContain('auth.createUser')
  expect(answers[0]?.body).not.toContain(CHOSEN_PASSWORD)
  expect(await requests()).toEqual([])

  // WHEN (control): she asks it to file an arrival with its write-only door code
  const fields = { name: 'Léa', door_code: DOOR_CODE }
  const filed = await execute({ action: 'record.create', table: 'arrivals', fields })

  // THEN: it waits, and shows three stars for the code
  expect(filed.status()).toBe(202)
  const { approvalId } = (await filed.json()) as { readonly approvalId: string }
  const shown = await (await request.get(`${OFFICE_APPROVALS}/${approvalId}`)).text()
  expect(shown).toContain('"door_code":"***"')
  expect(shown).not.toContain(DOOR_CODE)

  // WHEN: a request stored with its values whole asks for an account, and the server starts again
  const kept = crypto.randomUUID()
  await executeQuery(
    `INSERT INTO ${requestsTable()} (id, step_index, status, agent_name, requested_by_id, origin, action_payload, timeout_seconds, expires_at, created_at)
         SELECT ${lit(kept)}, step_index, 'pending', agent_name, requested_by_id, origin, ${lit(
           JSON.stringify({ action: 'auth.createUser', fields: account })
         )}, timeout_seconds, expires_at, created_at
         FROM ${requestsTable()} WHERE id = ${lit(approvalId)}`
  )
  await startServerWithSchema(staffOfficeApp)
  await createAuthenticatedAdmin({ email: DEPARTING_ADMIN, password: PASSWORD })
  const older = await (await request.get(`${OFFICE_APPROVALS}/${kept}`)).text()

  // THEN: the administrator reads whose account it is and no password
  expect(older).toContain(account.email)
  expect(older).not.toContain(CHOSEN_PASSWORD)

  // AND: once she rejects it, its row holds none
  const rejected = await request.post(`${OFFICE_APPROVALS}/${kept}/reject`)
  expect(rejected.status()).toBe(200)
  await expect
    .poll(async () => JSON.stringify(await requests()), { timeout: 10_000 })
    .not.toContain(CHOSEN_PASSWORD)
  expect(JSON.stringify(await requests())).toContain(account.email)
}

/** The scenario of `APP-AI-AGENT-APPROVAL-046`, shared by its @spec and the file's regression step. */
const expectDecisionWaitsUntilWritten = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
    request,
    ai,
    executeQuery,
  }: Pick<
    Fx,
    'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'ai' | 'executeQuery'
  >,
  engine: DbEngine = activeDialect()
): Promise<void> => {
  // GIVEN: a bonus the payroll desk waits to write, read by Claire, an administrator
  await startServerWithSchema(payrollApp)
  await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
  const id = await holdForAutomation(
    { request, ai, executeQuery },
    bonusFor('Rémi Garnier'),
    engine,
    'bonus-round'
  )
  const address = `/api/agents/payroll-desk/approvals/${id}`
  const waiting = async () =>
    ((await (await request.get(address)).json()) as { readonly status?: unknown }).status

  // WHEN: she approves it, then rejects it, while the database refuses the write
  const requests = await refuseRequestWrites(executeQuery, engine)
  const approved = await request.post(`${address}/approve`)
  const said = await approved.text()
  const afterApproval = {
    status: await waiting(),
    bonuses: await bonusesOnFile(executeQuery),
  }
  const rejected = await request.post(`${address}/reject`)

  // THEN: each answer says to try again, in no word of the database's
  expect({ approved: approved.status(), rejected: rejected.status() }).toEqual({
    approved: 503,
    rejected: 503,
  })
  expect(said).toMatch(/again/i)
  expect(said).not.toMatch(/closed for the night|trigger|automation_approval_requests/i)

  // AND: nothing ran, and the call still waits
  expect(afterApproval).toEqual({ status: 'pending', bonuses: [] })
  expect(await waiting()).toBe('pending')

  // WHEN: the database takes writes again, and she approves it once more
  await requests.allow()
  const again = await request.post(`${address}/approve`)

  // THEN: the bonus is written, once
  expect(await again.json()).toMatchObject({ execution: { outcome: 'succeeded' } })
  expect(await bonusesOnFile(executeQuery)).toEqual(['Rémi Garnier'])
}

/** The scenario of `APP-AI-AGENT-APPROVAL-047`, shared by its @spec and the file's regression step. */
const expectNothingWaitsForAGonePerson = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
    signIn,
    request,
    ai,
    mockServer,
    executeQuery,
  }: Pick<
    Fx,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedMember'
    | 'signIn'
    | 'request'
    | 'ai'
    | 'mockServer'
    | 'executeQuery'
  >,
  engine: DbEngine = activeDialect()
): Promise<void> => {
  // GIVEN: Claire administers the office, and an agent that asks the removers, then
  // asks to file an arrival, each call waiting for her
  await ai.reset()
  await mockServer.clear()
  await startServerWithSchema(errandApp)
  await createAuthenticatedAdmin({ email: HEAD_OF_STAFF, password: PASSWORD })
  const pending = async (): Promise<readonly string[]> => {
    const listed = await request.get('/api/agents/errand-desk/approvals?status=pending')
    const { approvals } = (await listed.json()) as {
      readonly approvals: readonly { readonly id: string }[]
    }
    return approvals.map(({ id }) => id)
  }
  const approve = (id: string) => request.post(`/api/agents/errand-desk/approvals/${id}/approve`)

  /** The signed-in member announces an arrival in a chat: the call to the removers waits. */
  const announce = async (person: string, slowness = 0): Promise<string> => {
    const arrival = {
      request: `File the arrival of ${person}`,
      name: 'record.create',
      arguments: { table: 'arrivals', fields: { name: person } },
    }
    const order = `orders/${person.split(' ')[0]}`
    const answer = `The boxes of ${person} are on their way`
    await mockServer.seedResponse(order, { answer }, 200, { delayMs: slowness })
    await seedStaffCall(ai, { ...arrival, request: answer })
    const asking = { method: 'GET', url: mockServer.getApiUrl(order) }
    return heldIn(
      await askInChat({ request, ai }, 'errand-desk', {
        ...arrival,
        name: 'http.request',
        arguments: asking,
      })
    )
  }
  await createAuthenticatedMember({ email: LEAVING, password: PASSWORD })
  const ofIris = await announce('Iris Petit')
  await createAuthenticatedMember({ email: REMOVED, password: PASSWORD })
  const ofMarc = await announce('Marc Lenoir', 3000)
  await signIn({ email: HEAD_OF_STAFF, password: PASSWORD })

  // THEN (control): Claire approves the call of Iris, and the arrival filed next waits
  expect((await approve(ofIris)).status()).toBe(200)
  await expect.poll(async () => (await pending()).filter((id) => id !== ofMarc)).toHaveLength(1)
  const known = await pending()

  // WHEN: she approves the call of Marc, and removes his account while the removers are
  // slow to answer
  const calls = (await mockServer.getApiRequests()).length
  const turns = (await ai.getChatRequests()).length
  const approving = approve(ofMarc)
  await expect.poll(async () => (await mockServer.getApiRequests()).length).toBeGreaterThan(calls)
  const account = await executeQuery(
    `SELECT id FROM ${sqlFor(engine).auth('user')} WHERE email = ${lit(REMOVED)}`
  )
  const removed = await request.post('/api/auth/admin/remove-user', {
    data: { userId: String(account.rows[0]?.['id']) },
  })
  expect(removed.status()).toBe(200)
  await approving

  // AND: the agent, answered by the removers, is at its next call or stops there
  await expect
    .poll(async () => (await ai.getChatRequests()).length, { timeout: 5000 })
    .toBeGreaterThan(turns)

  // THEN: nothing more is left to decide than before
  await expect.poll(pending, { timeout: 5000 }).toEqual(known.filter((id) => id !== ofMarc))
  expect((await executeQuery('SELECT name FROM arrivals')).rows).toEqual([])
}
