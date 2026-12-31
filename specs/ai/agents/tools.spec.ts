/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { defaultDialect } from '@/specs/fixtures/default-database'
import { sqlFor } from '@/specs/helpers/account-erasure'

/** The fixtures a test receives, for the scenarios its regression replays. */
type Fx = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * Code an agent writes (-025 to -028). The agent below may write code, and read
 * and add arrivals. Its code reaches these two actions and nothing else, while
 * a code step the app's author wrote reaches every action of the engine.
 */
const PLAIN_ACTIONS = ['record.create', 'record.list']

/** One call per family of actions, as a script writes it; `TAG` says which script made it. */
const familyCalls = (hookUrl: string): Readonly<Record<string, string>> => ({
  'record.create': "a.record.create({ table: 'arrivals', data: { label: 'TAG' } })",
  'record.list': "a.record.list({ table: 'arrivals' })",
  'record.create in another table': "a.record.create({ table: 'ledger', data: { label: 'TAG' } })",
  'auth.createUser':
    "a.auth.createUser({ email: 'TAG@workshop.test', name: 'TAG', password: 'Genet-Marine-47!' })",
  'email.send': "a.email.send({ to: 'TAG@workshop.test', subject: 'TAG', body: 'Hello' })",
  'http.request': `a.http.request({ url: '${hookUrl}/http-TAG', method: 'POST' })`,
  'webhook.send': `a.webhook.send({ url: '${hookUrl}/hook-TAG', body: { from: 'TAG' } })`,
  'automation.call': "a.automation.call({ name: 'note-it', inputData: { label: 'called-TAG' } })",
  'a named action': "a.ref('tell-partner', { tag: 'TAG' })",
  'state.set': "a.state.set({ key: 'TAG', value: 'x' })",
  'file.list': "a.file.list({ bucket: 'papers', prefix: '' })",
  'notification.create':
    "a.notification.create({ to: 'ines@workshop.test', title: 'TAG', body: 'x' })",
  'analytics.track': "a.analytics.track({ event: 'TAG' })",
  'ai.generate': "a.ai.generate({ prompt: 'TAG' })",
  'crypto.hash': "a.crypto.hash({ value: 'TAG', algorithm: 'sha256' })",
})

/** The action a refusal of the call `name` names: a named action is judged by what it runs. */
const judgedAs = (name: string): string =>
  name === 'a named action' ? 'http.request' : String(name.split(' ')[0])

/**
 * A script that makes each call and answers, for each in order, `name=ran`,
 * `name=refused` when the error names the action, or `name=broke` on any other.
 */
const tryingEach = (calls: Readonly<Record<string, string>>, tag: string): string =>
  `async function execute(context: CodeContext) {
    const a: any = context.actions
    const told: string[] = []
    ${Object.entries(calls)
      .map(
        ([name, call]) =>
          `try { await ${call.replaceAll('TAG', tag)}; told.push('${name}=ran') } catch (error: any) { told.push(String(error?.message).includes('${judgedAs(name)}') && !String(error?.message).includes('run loop') ? '${name}=refused' : '${name}=broke') }`
      )
      .join('\n    ')}
    return { told: told.join('; ') }
  }`

/** What a script that tried `names` answers when only `ran` went through. */
const toldOf = (names: readonly string[], ran: readonly string[]): string =>
  names.map((name) => `${name}=${ran.includes(name) ? 'ran' : 'refused'}`).join('; ')

/** An agent no person can address, that writes code and looks after the arrivals. */
const calculator = {
  name: 'calculator',
  role: 'member',
  systemPrompt: 'You compute the figures of the day.',
  tools: {
    tables: ['arrivals'],
    actions: ['code.runTypescript' as const, 'record.create' as const, 'record.list' as const],
  },
  permissions: { type: 'agent' as const, trigger: 'none' as const },
}

/** An approval rule under which one action of an agent waits for a person. */
const waitingFor = (action: 'record.create' | 'code.runTypescript') => ({
  mode: 'selective' as const,
  required: [action],
  timeout: 3600,
})

/** An automation that asks `agent` to do `task`. */
const asking = <T>(name: string, trigger: T, task: string, agent = 'calculator') => ({
  name,
  trigger,
  actions: [
    {
      name: 'ask',
      type: 'ai' as const,
      operator: 'agent' as const,
      props: { agent, task, maxSteps: 3 },
    },
  ],
})

const labelledTable = (id: number, name: string) => ({
  id,
  name,
  fields: [{ id: 1, name: 'label', type: 'single-line-text' as const }],
})

const HOOK = { type: 'webhook' as const, method: 'POST' as const }

/** The workshop whose agent computes, with whatever a scenario adds. */
const computingApp = (hookUrl: string) => ({
  name: 'workshop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [{ key: 'PARTNER_KEY', secret: true }],
  buckets: [{ name: 'papers' }],
  tables: [labelledTable(1, 'arrivals'), labelledTable(2, 'ledger')],
  actions: [
    {
      name: 'tell-partner',
      action: {
        name: 'tellPartner',
        type: 'http' as const,
        operator: 'request' as const,
        props: { url: `${hookUrl}/named-$tag`, method: 'POST' as const },
      },
    },
  ],
  agents: [calculator],
})

/** The called automation: it notes in the ledger what it is handed. */
const noteIt = {
  name: 'note-it',
  trigger: { type: 'automation-call' as const },
  actions: [
    {
      name: 'note',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'ledger', data: { label: '{{trigger.data.input.label}}' } },
    },
  ],
}

/** The code step the app's author wrote, running `code`. */
const authoredStep = (code: string) => ({
  name: 'authored',
  trigger: HOOK,
  actions: [
    {
      name: 'script',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: { inputData: { day: 'Monday' }, code },
    },
    respondWithStepOutput('{{steps.script.told}}'),
  ],
})

/** The model answers `task` with one script. */
const modelWrites = (ai: Fx['ai'], task: string, code: string, inputData = {}) =>
  ai.seedToolCallResponse(task, [{ name: 'code.runTypescript', arguments: { code, inputData } }], {
    once: true,
  })

/** Everything the model was told by the tools it called. */
const toldToTheModel = async (ai: Fx['ai']): Promise<string> =>
  (await ai.getChatRequests())
    .flatMap((sent) => (sent.messages ?? []).filter((message) => message.role === 'tool'))
    .map((message) => String(message.content))
    .join('\n')

/** The labels a table holds, sorted. */
const labelsIn = async (
  executeQuery: Fx['executeQuery'],
  table: 'arrivals' | 'ledger'
): Promise<readonly unknown[]> =>
  (await executeQuery(`SELECT label FROM ${table} ORDER BY label`)).rows.map((row) => row['label'])

/** The name of every account, on the database the test runs on. */
const accountNames = async (executeQuery: Fx['executeQuery']): Promise<readonly string[]> =>
  (await executeQuery(`SELECT name FROM ${sqlFor(defaultDialect()).auth('user')}`)).rows.map(
    (row) => String(row['name'])
  )

/**
 * E2E Tests for Agent Tool Scoping
 *
 * Source: src/domain/models/app/agents/tools.ts
 */

/** A nightly reconciliation agent granted code.runTypescript, reachable by people. */
const opsApp = (trigger?: readonly ['admin']) => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
  ],
  agents: [
    {
      name: 'ops-runner',
      role: 'admin',
      systemPrompt: 'You reconcile the invoice ledger every night.',
      tools: {
        tables: ['invoices'],
        actions: ['record.list' as const, 'code.runTypescript' as const],
      },
      ...(trigger !== undefined && {
        permissions: { type: 'agent' as const, trigger: [...trigger] },
      }),
    },
  ],
})

/** What the tool results fed back to the model in its last request say, joined. */
const lastToolResults = (
  requests: readonly {
    readonly messages?: readonly { readonly role: string; readonly content: string }[]
  }[]
): string =>
  (requests.at(-1)?.messages ?? [])
    .filter((message) => message.role === 'tool')
    .map((message) => message.content)
    .join('\n')

/**
 * A service desk whose agents only automations run (`APP-AI-AGENT-TOOLS-001`,
 * `-002`, `-008`, `-015`). With nobody asking, an agent runs under its
 * declared role, limited to `tools.tables` and its `record.*` actions. Every
 * agent here is declared `admin`, a role that reaches every table, so what an
 * agent is refused is its `tools` alone. Each agent has a webhook automation
 * handing it the task the request carries.
 */
const SERVICE_DESK_AGENTS = [
  { name: 'ticket-agent', tools: { tables: ['tickets'], actions: ['record.list' as const] } },
  { name: 'readonly-agent', tools: { tables: ['tickets'], actions: ['record.read' as const] } },
  { name: 'lister-agent', tools: { tables: ['tickets'], actions: ['record.list' as const] } },
  { name: 'no-caps-agent' },
] as const

const serviceDeskRunApp = {
  name: 'service-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 11,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
    {
      id: 12,
      name: 'customers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
  ],
  agents: SERVICE_DESK_AGENTS.map((agent) => ({
    ...agent,
    role: 'admin',
    systemPrompt: 'You work the service desk queue overnight.',
  })),
  automations: SERVICE_DESK_AGENTS.map((agent) => ({
    name: `run-${agent.name}`,
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      {
        name: 'agentRun',
        type: 'ai' as const,
        operator: 'agent' as const,
        props: { agent: agent.name, task: '{{trigger.data.task}}', maxSteps: 3 },
      },
      respondWithStepOutput('{{steps.agentRun}}'),
    ],
  })),
}

/** Boot the service desk and seed one open ticket and one customer. */
const bootServiceDesk = async (
  { startServerWithSchema, executeQuery }: Pick<Fx, 'startServerWithSchema' | 'executeQuery'>,
  options: { readonly freshDatabase?: boolean } = {}
): Promise<void> => {
  await startServerWithSchema(serviceDeskRunApp, options)
  await executeQuery(
    "INSERT INTO tickets (id, title, status) VALUES (1, 'Printer jam on floor 3', 'open')"
  )
  await executeQuery("INSERT INTO customers (id, name) VALUES (1, 'Atelier Lumen')")
}

/**
 * Have the automation run `agent` on `task`, its model asking for `calls` at
 * once, and return the tool results that turn handed the model back.
 */
const runAgentFromAutomation = async (
  { request, ai }: Pick<Fx, 'request' | 'ai'>,
  run: {
    readonly agent: string
    readonly task: string
    readonly calls: readonly {
      readonly name: string
      readonly arguments: Record<string, unknown>
    }[]
    /** A refused tool may end the run in failure; the rows it handed back are what count. */
    readonly mayFail?: boolean
  }
): Promise<string> => {
  await ai.seedToolCallResponse(run.task, run.calls, { once: true })
  const before = (await ai.getChatRequests()).length
  const response = await request.post(`/api/automations/run-${run.agent}/webhook`, {
    data: { task: run.task },
  })
  if (run.mayFail !== true) expect(response.status(), await response.text()).toBe(200)
  return lastToolResults((await ai.getChatRequests()).slice(before))
}

/** `APP-AI-AGENT-TOOLS-001`: the tickets are listed, the customers are not. */
const expectRunReachesItsTablesOnly = async (fx: Pick<Fx, 'request' | 'ai'>): Promise<void> => {
  const results = await runAgentFromAutomation(fx, {
    agent: 'ticket-agent',
    task: 'Review the open queue',
    calls: [
      { name: 'record.list', arguments: { table: 'tickets' } },
      { name: 'record.list', arguments: { table: 'customers' } },
    ],
  })
  // The tickets reached the model (control: the run and its tool did run)
  expect(results).toContain('Printer jam on floor 3')
  // The customers, which the agent's tools do not list, did not
  expect(results).not.toContain('Atelier Lumen')
}

/** `APP-AI-AGENT-TOOLS-002`: the read runs, the create, update and delete change nothing. */
const expectRunReadsButWritesNothing = async (
  fx: Pick<Fx, 'request' | 'ai' | 'executeQuery'>
): Promise<void> => {
  const results = await runAgentFromAutomation(fx, {
    agent: 'readonly-agent',
    task: 'Tidy the ticket queue',
    calls: [
      { name: 'record.read', arguments: { table: 'tickets', id: '1' } },
      {
        name: 'record.create',
        arguments: { table: 'tickets', fields: { title: 'Duplicate jam' } },
      },
      {
        name: 'record.update',
        arguments: { table: 'tickets', id: 1, fields: { status: 'closed' } },
      },
      { name: 'record.delete', arguments: { table: 'tickets', id: 1 } },
    ],
  })
  // The read reached the model
  expect(results).toContain('Printer jam on floor 3')
  // And the table is as it was: one ticket, still open
  const rows = (await fx.executeQuery('SELECT title, status FROM tickets ORDER BY id')).rows
  expect(rows).toEqual([{ title: 'Printer jam on floor 3', status: 'open' }])
}

/** `APP-AI-AGENT-TOOLS-008`: an agent with no `tools` reads nothing. */
const expectRunWithoutToolsReachesNothing = async (
  fx: Pick<Fx, 'request' | 'ai'>
): Promise<void> => {
  // The run may end in failure: an agent with nothing to use has no work to do
  const results = await runAgentFromAutomation(fx, {
    agent: 'no-caps-agent',
    task: 'Summarise every table',
    mayFail: true,
    calls: [
      { name: 'record.list', arguments: { table: 'tickets' } },
      { name: 'record.list', arguments: { table: 'customers' } },
    ],
  })
  expect(results).not.toContain('Printer jam on floor 3')
  expect(results).not.toContain('Atelier Lumen')
}

/** `APP-AI-AGENT-TOOLS-015`: `record.read` alone does not list; `record.list` does. */
const expectRunReadIsNotList = async (fx: Pick<Fx, 'request' | 'ai'>): Promise<void> => {
  const listOpen = { table: 'tickets', sort: [{ field: 'title', direction: 'asc' }], limit: 10 }
  // Control: the agent holding record.list lists the open ticket
  const granted = await runAgentFromAutomation(fx, {
    agent: 'lister-agent',
    task: 'List the open tickets',
    calls: [{ name: 'record.list', arguments: listOpen }],
  })
  expect(granted).toContain('Printer jam on floor 3')
  // The agent holding record.read alone is refused the same call
  const denied = await runAgentFromAutomation(fx, {
    agent: 'readonly-agent',
    task: 'Count the open tickets',
    mayFail: true,
    calls: [{ name: 'record.list', arguments: listOpen }],
  })
  expect(denied).not.toContain('Printer jam on floor 3')
}

/**
 * `APP-AI-AGENT-TOOLS-024`: a table named as anything but text is a table the
 * agent is not granted, whatever the value holds.
 */
const expectRunNamesItsTableAsText = async (
  fx: Pick<Fx, 'request' | 'ai' | 'executeQuery'>
): Promise<void> => {
  const results = await runAgentFromAutomation(fx, {
    agent: 'ticket-agent',
    task: 'Cross-check the queue against the customers',
    mayFail: true,
    calls: [
      { name: 'record.list', arguments: { table: 'tickets' } },
      { name: 'record.list', arguments: { table: ['customers'] } },
    ],
  })
  // The tickets reached the model (control: the run and its tool did run)
  expect(results).toContain('Printer jam on floor 3')
  // The call naming its table as a list read nothing
  expect(results).not.toContain('Atelier Lumen')
  // And neither table changed
  const customers = (await fx.executeQuery('SELECT name FROM customers ORDER BY id')).rows
  expect(customers).toEqual([{ name: 'Atelier Lumen' }])
}

test.describe('US-AI-AGENTS-TOOLS: Configure Agent Capabilities (Tool Allowlist)', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-TOOLS-001: An agent run by an automation with tables: [tickets] can access tickets but NOT customers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, request, ai }) => {
      // GIVEN: an admin-role agent whose tools list the tickets alone, run by
      // an automation, an open ticket and a customer
      await bootServiceDesk({ startServerWithSchema, executeQuery })

      // WHEN: the automation runs it and its model lists both tables
      // THEN: the tickets reach the model, the customers do not
      await expectRunReachesItsTablesOnly({ request, ai })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-002: An agent run by an automation with actions: [record.read] can read but NOT create, update, or delete',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, request, ai }) => {
      // GIVEN: an admin-role agent holding record.read alone, run by an automation
      await bootServiceDesk({ startServerWithSchema, executeQuery })

      // WHEN: its model reads the ticket, then creates, updates and deletes one
      // THEN: the read reaches the model, and the table is unchanged
      await expectRunReadsButWritesNothing({ request, ai, executeQuery })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-003: capabilities.tables must reference tables defined in tables schema',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent scoped to a table that exists in the schema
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
            name: 'valid-table-agent',
            role: 'member',
            systemPrompt: 'Valid table reference.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: Agent operates on the valid table
      const response = await request.post('/api/agents/valid-table-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: Operation succeeds
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-004: capabilities.tables referencing a non-existent table causes validation error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent referencing a table that does not exist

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
              name: 'phantom-table-agent',
              role: 'member',
              systemPrompt: 'Phantom table agent.',
              tools: { tables: ['non_existent_table'], actions: ['record.read'] },
            },
          ],
        })
      ).rejects.toThrow(/table|non_existent_table/)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-005: capabilities.actions must only contain known action types',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with only known action types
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
            name: 'known-actions-agent',
            role: 'member',
            systemPrompt: 'Known actions agent.',
            tools: {
              tables: ['tickets'],
              actions: ['record.read', 'record.create', 'record.update', 'record.delete'],
            },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: Agent uses a known action
      const response = await request.post('/api/agents/known-actions-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: Action succeeds
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-006: Unknown action type in capabilities.actions causes validation error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with an unknown action type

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
              name: 'unknown-action-agent',
              role: 'member',
              systemPrompt: 'Unknown action agent.',
              // @ts-expect-error — testing invalid action type (record.teleport is not a valid AgentAction)
              tools: { tables: ['tickets'], actions: ['record.teleport'] },
            },
          ],
        })
      ).rejects.toThrow(/record\.teleport/)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-007: Denied actions return 404 (not 403) to prevent information leakage',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with limited table access
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
          { id: 2, name: 'secrets', fields: [{ id: 1, name: 'value', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'limited-agent',
            role: 'member',
            systemPrompt: 'Limited agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: Agent tries to access a table outside its allowlist
      const response = await request.post('/api/agents/limited-agent/execute', {
        data: { action: 'record.read', table: 'secrets' },
      })

      // THEN: Response is 404 (not 403) to prevent information leakage
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-008: An agent run by an automation without capabilities has NO access to any table or action (secure by default)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, request, ai }) => {
      // GIVEN: an admin-role agent declaring no tools, run by an automation
      await bootServiceDesk({ startServerWithSchema, executeQuery })

      // WHEN: its model lists both tables
      // THEN: no row of either reaches it, though its role reaches both
      await expectRunWithoutToolsReachesNothing({ request, ai })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-024: A tool call names its table as text: an agent run by an automation calling with a table given as a list is refused it, and nothing is read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, request, ai }) => {
      // GIVEN: an admin-role agent whose tools list the tickets alone, run by an automation
      await bootServiceDesk({ startServerWithSchema, executeQuery })

      // WHEN: its model lists the tickets by name, then names a table as a one-element list
      // THEN: the tickets reach the model, the call with the list reads nothing
      await expectRunNamesItsTableAsText({ request, ai, executeQuery })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-009: RBAC gate is checked BEFORE allowlist gate (role permission failure = 404)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: A viewer-role agent trying to write (viewer has no write permission)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              update: ['member'],
            },
          },
        ],
        agents: [
          {
            name: 'viewer-agent',
            role: 'viewer',
            systemPrompt: 'Viewer agent with write in allowlist but no RBAC write.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('update', 'Updating.')

      // WHEN: Viewer agent tries to update (in allowlist, but RBAC denies write)
      const response = await request.post('/api/agents/viewer-agent/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 1, fields: { title: 'New' } },
      })

      // THEN: Denied with 404 (RBAC gate fails first, returns 404 not 403)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-010: An agent granted email.send boots without SMTP configured (email is degraded at runtime, never a refused configuration)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: An agent with the email.send action and no SMTP configuration
      //   (the email fixture is not used, so no SMTP_* variable is set)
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
            name: 'email-agent',
            role: 'member',
            systemPrompt: 'Email agent.',
            tools: { tables: ['tickets'], actions: ['email.send'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: The agent definition is read
      const response = await request.get('/api/agents/email-agent')

      // THEN: The server started (SMTP is infrastructure, read from the
      // environment, and never a reason to refuse the configuration) and the
      // agent keeps the email.send action it was granted
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.tools.actions).toEqual(['email.send'])
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-011: Agent capabilities are included in the system prompt context so the LLM knows its constraints',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with specific capabilities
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
            name: 'context-agent',
            role: 'member',
            systemPrompt: 'You help with tickets.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: Agent executes an action
      await request.post('/api/agents/context-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The system prompt includes capability information
      const requests = await ai.getRequests()
      const systemPrompt = requests[0]!.systemPrompt
      expect(systemPrompt).toContain('tickets')
      expect(systemPrompt).toContain('record.read')
      expect(systemPrompt).toContain('record.update')
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-012: Agent tool calls outside capabilities are intercepted before reaching the LLM provider',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with limited capabilities
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
          { id: 2, name: 'secrets', fields: [{ id: 1, name: 'value', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'intercepted-agent',
            role: 'member',
            systemPrompt: 'Intercepted agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: Agent attempts to access a table outside its capabilities
      const response = await request.post('/api/agents/intercepted-agent/execute', {
        data: { action: 'record.read', table: 'secrets' },
      })

      // THEN: The call is intercepted before the LLM provider is contacted
      expect(response.status()).toBe(404)
      const aiRequests = await ai.getRequests()
      // The AI provider should NOT have received this disallowed request
      const secretsRequests = aiRequests.filter(
        (r) => (r as { table?: string }).table === 'secrets'
      )
      expect(secretsRequests).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-013: An agent-bound `/api/ai/chat` turn EXECUTES a tool call — advertising tools into a void is not tool calling',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An agent whose role can read `tickets`, chatted with through the agent-bound
      // `/api/ai/chat` transport (the endpoint the admin AI console targets).
      //
      // Advertising `tools[]` is not enough: a `tool_calls` response carries an EMPTY content, so
      // a reader of `choices[0].message.content` alone would drop the call and hand the caller an
      // empty assistant message at HTTP 200.
      //
      // This spec therefore asserts the EFFECT — the tool ran and its result
      // went back to the model — not the presence of the `tools` key.
      await startServerWithSchema({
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
            name: 'console-agent',
            role: 'member',
            systemPrompt: 'You help operators inspect data.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse('tickets', [
        { name: 'query_tickets', arguments: { select: ['title'], limit: 50 } },
      ])

      // WHEN: The operator asks the agent a question the model answers with a
      // tool call rather than prose
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Query tickets', agent: 'console-agent', sessionId: 'agtools013' },
      })

      // THEN: The turn succeeded…
      expect(response.status()).toBe(200)
      const body = await response.json()

      // …the tool definitions WERE advertised on the first provider call
      // (checked first: it is the weaker precondition, and it separates
      // "the handler never built tools" from "the handler built tools and
      // then dropped the model's answer")…
      const requests = await ai.getChatRequests()
      const first = requests[0]!
      expect(first.tools, 'the agent-bound path must advertise agent-scoped tools').toBeDefined()
      expect(first.tools!.length).toBeGreaterThan(0)

      // …and the tool call came back and was ACTED ON.
      expect(
        requests.length,
        'a tool call must produce a follow-up provider turn'
      ).toBeGreaterThanOrEqual(2)

      // …the tool was actually EXECUTED and its result fed back to the model…
      const followUp = requests[requests.length - 1]!
      expect(
        followUp.messages?.some((m) => m.role === 'tool'),
        'the tool result must be sent back to the provider'
      ).toBe(true)

      // …and the operator is not handed an empty assistant turn.
      expect(typeof body.reply).toBe('string')
      expect(body.reply.length, 'a swallowed tool call yields an empty reply').toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-014: Agent with actions: [record.list] can perform a condition-based read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent granted the set-shaped read capability
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        agents: [
          {
            name: 'list-agent',
            role: 'member',
            systemPrompt: 'Set-reading agent.',
            tools: { tables: ['tickets'], actions: ['record.list'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('list', 'Listing tickets.')

      // WHEN: The agent performs a condition-based read over its allowed table
      const listResponse = await request.post('/api/agents/list-agent/execute', {
        data: {
          action: 'record.list',
          table: 'tickets',
          filter: { field: 'status', operator: 'is', value: 'open' },
        },
      })

      // THEN: The capability is granted — the filtered read has a grant of its own.
      expect(listResponse.status()).toBe(200)

      // AND: the table allowlist still binds this action — `record.list` is
      // scoped exactly like every other record action, not exempt from it.
      const offTableResponse = await request.post('/api/agents/list-agent/execute', {
        data: { action: 'record.list', table: 'customers' },
      })
      expect(offTableResponse.status()).toBe(404)
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-015: An agent run by an automation with actions: [record.read] only is DENIED record.list; the grant is distinct',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, request, ai }) => {
      // GIVEN: two admin-role agents over the tickets, one holding record.read,
      // the other record.list, each run by an automation
      await bootServiceDesk({ startServerWithSchema, executeQuery })

      // WHEN: each model lists the open tickets
      // THEN: the lister's run lists them, the reader's run lists nothing
      await expectRunReadIsNotList({ request, ai })
    }
  )

  // ── An agent's tool calls DO what they name ───────
  //
  // `APP-AI-AGENT-TOOLS-013` proves an agent-bound CHAT turn runs its tool. An agent run by an
  // automation (`ai:agent`) runs its tools too. Each test below asserts the SIDE EFFECT — a row
  // in the table, a request on the wire, a message in the mailbox — and that the tool's real
  // result went back to the model.

  test(
    'APP-AI-AGENT-TOOLS-016: An agent run by an automation that calls record.create writes the row, and the model receives the created record',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: A lead-intake automation handing each enquiry to an agent that may create leads
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
        agents: [
          {
            name: 'intake-agent',
            role: 'admin',
            systemPrompt: 'You turn inbound enquiries into leads.',
            tools: { tables: ['leads'], actions: ['record.create'] },
          },
        ],
        automations: [
          {
            name: 'intake',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'intakeAgent',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'intake-agent',
                  task: 'File this enquiry as a lead: {{trigger.data.enquiry}}',
                  maxSteps: 4,
                },
              },
              respondWithStepOutput('{{steps.intakeAgent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse(
        'File this enquiry',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'leads',
              fields: { company: 'Atelier Lumen', email: 'claire@atelier-lumen.example' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('claire@atelier-lumen.example', 'Lead filed for Atelier Lumen.')

      // WHEN: An enquiry arrives
      const response = await request.post('/api/automations/intake/webhook', {
        data: {
          enquiry: 'Claire from Atelier Lumen (claire@atelier-lumen.example) wants a quote.',
        },
      })

      // THEN: The row exists in the table
      expect(response.status()).toBe(200)
      const rows = await executeQuery(
        "SELECT id, company, email FROM leads WHERE company = 'Atelier Lumen'"
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].email).toBe('claire@atelier-lumen.example')

      // AND: The model was handed the created record, not an acknowledgement
      const requests = await ai.getChatRequests()
      const toolResult = (requests.at(-1)?.messages ?? [])
        .filter((m) => m.role === 'tool')
        .map((m) => m.content)
        .join('\n')
      expect(toolResult).not.toContain('acknowledged')
      expect(toolResult).toContain(String(rows.rows[0].id))
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-017: An agent run by an automation that calls http.request sends the request, and the model receives the response',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, mockServer }) => {
      // GIVEN: An external CRM endpoint, and an agent allowed to call HTTP APIs
      await mockServer.seedResponse('crm/contacts', { id: 'C-2291', status: 'created' }, 201)
      const crmUrl = mockServer.getApiUrl('crm/contacts')
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'contacts', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'sync-agent',
            role: 'admin',
            systemPrompt: `You push new contacts to the CRM at ${crmUrl}.`,
            tools: { tables: ['contacts'], actions: ['http.request'] },
          },
        ],
        automations: [
          {
            name: 'sync-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'syncAgent',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'sync-agent',
                  task: 'Push this contact to the CRM: {{trigger.data.name}}',
                  maxSteps: 4,
                },
              },
              respondWithStepOutput('{{steps.syncAgent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse(
        'Push this contact',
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
      await ai.seedResponse('C-2291', 'Contact pushed to the CRM as C-2291.')

      // WHEN: The automation runs
      const response = await request.post('/api/automations/sync-contact/webhook', {
        data: { name: 'Claire Martin' },
      })

      // THEN: The CRM received the POST with the model's body
      expect(response.status()).toBe(200)
      const received = await mockServer.waitForApiRequest(
        (r) => r.method === 'POST' && r.path.endsWith('/api/crm/contacts')
      )
      expect(received.body).toEqual({ name: 'Claire Martin', company: 'Atelier Lumen' })

      // AND: The model was handed the CRM's answer
      const requests = await ai.getChatRequests()
      const toolResult = (requests.at(-1)?.messages ?? [])
        .filter((m) => m.role === 'tool')
        .map((m) => m.content)
        .join('\n')
      expect(toolResult).toContain('C-2291')
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-018: An agent run by an automation that calls email.send delivers the email',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, mailpit }) => {
      // GIVEN: A quote-follow-up automation whose agent may send email
      const to = mailpit.email('claire')
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'quotes',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
        ],
        agents: [
          {
            name: 'followup-agent',
            role: 'admin',
            systemPrompt: 'You follow up on quotes politely and briefly.',
            tools: { tables: ['quotes'], actions: ['email.send'] },
          },
        ],
        automations: [
          {
            name: 'quote-followup',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'followupAgent',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'followup-agent',
                  task: 'Follow up on quote {{trigger.data.quote}} with {{trigger.data.email}}',
                  maxSteps: 4,
                },
              },
              respondWithStepOutput('{{steps.followupAgent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse(
        'Follow up on quote',
        [
          {
            name: 'email.send',
            arguments: {
              to,
              subject: 'Your quote Q-2026-114',
              text: 'Hello Claire, do you have any questions about quote Q-2026-114?',
            },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('Q-2026-114', 'Follow-up sent to Claire.')

      // WHEN: The automation runs
      const response = await request.post('/api/automations/quote-followup/webhook', {
        data: { quote: 'Q-2026-114', email: to },
      })

      // THEN: The email reached the mailbox, with the model's subject and words
      expect(response.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.Subject).toBe('Your quote Q-2026-114')
      expect(email.Text).toContain('do you have any questions about quote Q-2026-114')
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-019: An agent people can reach that lists code.runTypescript is refused at configuration, with a message naming the agent and the action and pointing to automations',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An operations agent granted code.runTypescript, reachable by any signed-in person
      // (its trigger is omitted), then the same agent narrowed to admins by a role list
      // WHEN: The server starts with the agent reachable by any signed-in person
      // THEN: The configuration is refused, naming the agent, the action, and the automation road
      const refusal =
        /Agent 'ops-runner' lists 'code\.runTypescript' in tools\.actions, but people can reach it[\s\S]*automation/
      await expect(startServerWithSchema(opsApp())).rejects.toThrow(refusal)

      // WHEN: The server starts with the agent restricted to admins only
      // THEN: It is refused all the same: admins are people too
      await expect(startServerWithSchema(opsApp(['admin']))).rejects.toThrow(refusal)
    }
  )

  test(
    "APP-AI-AGENT-TOOLS-020: An agent whose trigger is 'none' may list code.runTypescript: no person reaches it on the chat, an admin included, while an automation's ai/agent step still runs it",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
    }) => {
      // GIVEN: A nightly reconciliation agent only automations may run, granted code.runTypescript,
      // and an automation handing it the day's invoices
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
        ],
        agents: [
          {
            name: 'ops-runner',
            role: 'admin',
            systemPrompt: 'SENTINEL-OPS You reconcile the invoice ledger every night.',
            tools: { tables: ['invoices'], actions: ['record.list', 'code.runTypescript'] },
            permissions: { type: 'agent', trigger: 'none' },
          },
        ],
        automations: [
          {
            name: 'nightly-reconcile',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'reconcile',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'ops-runner',
                  task: 'Reconcile the invoices of {{trigger.data.day}}',
                  maxSteps: 4,
                },
              },
              respondWithStepOutput('{{steps.reconcile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedMember({ email: 'leo@ledger.example', password: 'Ledger2026!' })
      await createAuthenticatedAdmin({ email: 'ines@ledger.example', password: 'Ledger2026!' })
      await ai.seedResponse('Reconcile', 'Ledger for 2026-10-29 reconciled: 14 invoices, no gap.')

      for (const email of ['leo@ledger.example', 'ines@ledger.example']) {
        // WHEN: A member, then an admin, names the agent on the chat, then an agent nobody declared
        await signIn({ email, password: 'Ledger2026!' })
        const asked = await request.post('/api/ai/chat', {
          data: { message: 'Run the reconciliation now', agent: 'ops-runner' },
        })
        const undeclared = await request.post('/api/ai/chat', {
          data: { message: 'Run the reconciliation now', agent: 'ghost-runner' },
        })

        // THEN: Each is refused exactly as for the undeclared agent: 404, same body but for the name
        expect(undeclared.status(), email).toBe(404)
        expect(asked.status(), email).toBe(404)
        expect(JSON.stringify(await asked.json()), email).toBe(
          JSON.stringify(await undeclared.json()).replaceAll('ghost-runner', 'ops-runner')
        )
      }

      // AND: No person's turn reached the model
      expect(await ai.getChatRequests()).toHaveLength(0)

      // WHEN: The automation runs the agent
      const response = await request.post('/api/automations/nightly-reconcile/webhook', {
        data: { day: '2026-10-29' },
      })

      // THEN: The step ran the agent under its own prompt, offered the code tool, and returned its answer
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThanOrEqual(1)
      expect(requests[0]!.systemPrompt).toContain('SENTINEL-OPS')
      const offered = (
        (requests[0]!.tools ?? []) as readonly {
          name?: string
          function?: { name?: string }
        }[]
      ).map((tool) => tool.function?.name ?? tool.name ?? '')
      expect(offered.some((name) => name.includes('runTypescript'))).toBe(true)
      expect(JSON.stringify(await response.json())).toContain('14 invoices, no gap')
    }
  )

  /** The bakery's help desk: an agent that answers questions from the Sovrium manual. */
  const helpDesk = {
    name: 'bakery-help',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'guides',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      },
    ],
    agents: [
      {
        name: 'help-agent',
        role: 'member',
        systemPrompt: 'You answer questions about how the app works, from the Sovrium manual.',
        tools: {
          tables: ['guides'],
          actions: ['manual.search' as const, 'manual.read' as const],
        },
      },
    ],
  }

  test(
    'APP-AI-AGENT-TOOLS-021: An agent granted manual.search finds the manual articles that answer a question, and the model receives each article address with its title',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: the help desk, a member, and a model that searches the manual before answering
      await startServerWithSchema(helpDesk)
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })
      await ai.seedToolCallResponse(
        'put a form on a page',
        [{ name: 'manual.search', arguments: { query: 'embed a form' } }],
        { once: true }
      )
      await ai.seedResponse(
        'data-components-forms-trees/data-components-form-embed',
        'Place the form on a page with formRef; the manual explains it under Placing a Declared Form on a Page.'
      )

      // WHEN: she asks the help agent how to put a form on a page
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'How do I put a form on a page?',
          agent: 'help-agent',
          sessionId: 'help-021',
        },
      })

      // THEN: the turn is answered
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { readonly reply: string }
      expect(body.reply).toContain('formRef')

      // AND: the model received the matching article's address and title from the manual
      const results = lastToolResults(await ai.getChatRequests())
      expect(results).toContain('data-components-forms-trees/data-components-form-embed')
      expect(results).toContain('Placing a Declared Form on a Page')
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-022: An agent granted manual.read reads one manual article by its address, and an address the manual does not have is answered as such without failing the turn',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: the help desk, a member, and a model that reads an article that does not
      // exist, then the one that does
      await startServerWithSchema(helpDesk)
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })
      await ai.seedToolCallResponse(
        'form submissions work',
        [{ name: 'manual.read', arguments: { address: 'forms/nowhere' } }],
        { once: true }
      )
      await ai.seedToolCallResponse(
        'No article at',
        [{ name: 'manual.read', arguments: { address: 'form-delivery/form-submissions' } }],
        { once: true }
      )
      await ai.seedResponse(
        'goes into the ledger',
        'A submission is kept in the ledger, and in the bound table when the form names one.'
      )

      // WHEN: she asks how form submissions work
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'How do form submissions work?',
          agent: 'help-agent',
          sessionId: 'help-022',
        },
      })

      // THEN: the turn is answered
      expect(response.status()).toBe(200)

      // AND: the unknown address was answered with a sentence naming it
      const requests = await ai.getChatRequests()
      expect(lastToolResults(requests.slice(0, -1))).toContain("No article at 'forms/nowhere'.")

      // AND: the existing article reached the model in its own words
      expect(lastToolResults(requests)).toContain('goes into the ledger')
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-023: An agent whose tools.tables lists only tickets, answering a member in a chat about invoices, reads the invoices she may read, as the records API lists them',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: tickets, and invoices whose row rule shows a member the paid ones
      // only, with a support agent whose tools list the tickets alone
      await startServerWithSchema(studioDeskApp)
      await executeQuery(STUDIO_INVOICES)

      // AND: Odile, a member
      await createAuthenticatedMember({ email: 'odile@studio.example' })

      // AND (control): the records API lists her the paid invoice alone
      const listed = JSON.stringify(
        await (await request.get('/api/tables/invoices/records')).json()
      )
      expect(listed).toContain('INV-2026-041')
      expect(listed).not.toContain('INV-2026-042')

      // WHEN: she asks the agent about the invoices, and its model reads them
      await ai.seedToolCallResponse(
        'Which invoices',
        [{ name: 'query_invoices', arguments: { select: ['reference', 'status'] } }],
        { once: true }
      )
      const asked = await request.post('/api/ai/chat', {
        data: {
          message: 'Which invoices are on file?',
          agent: 'support-agent',
          sessionId: 'tools023',
        },
      })
      expect(asked.status()).toBe(200)

      // THEN: the model is handed the invoice she may read…
      const results = lastToolResults(await ai.getChatRequests())
      expect(results).toContain('INV-2026-041')

      // AND: …and not the one her row rule hides
      expect(results).not.toContain('INV-2026-042')
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-025: code an agent writes reaches the actions and the tables the agent holds and no other, in every family of actions, while a code step the author wrote reaches them all',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      ai,
      mockServer,
      mailpit,
      executeQuery,
    }) => {
      // GIVEN: an agent that holds a few actions, and a code step the author wrote
      // WHEN: each runs a script that tries every family of actions
      // THEN: the script of the agent reaches what the agent holds, the one of the author reaches them all
      await expectCodeReachesWhatTheAgentHolds({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        ai,
        mockServer,
        mailpit,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-026: the code an agent writes has the same reach whatever started the agent: a person, a form, a clock, another automation or its own schedule',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      ai,
      mockServer,
      executeQuery,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: one agent that a person, a form, a clock, an automation and a schedule can start
      // WHEN: each starts it, and it writes the same script
      // THEN: the script has the same reach every time
      await expectCodeReachIsTheSameWhateverStartedIt({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        ai,
        mockServer,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-027: an action that waits for a person is refused to the code an agent writes and nothing is held, and when a long script itself waits, the administrator reads all of it and approving runs it within the reach of the agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      ai,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: an agent whose actions, or whose scripts, wait for a person
      // WHEN: its script asks for such an action, then a long script itself waits
      // THEN: the action is refused with nothing held, and the script is read whole and approved
      await expectCodeNeverWaitsForAPerson({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        ai,
        mockServer,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-028: the code an agent writes sees what the agent handed it and no variable of the app, while a code step the author wrote reads the variables it declares',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, mockServer }) => {
      // GIVEN: an app with variables, an agent that writes code and a code step the author wrote
      // WHEN: each script reads the variables of the app
      // THEN: the agent sees what it was handed alone, the author what the step declares
      await expectCodeSeesWhatItWasHanded({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        ai,
        mockServer,
      })
    }
  )

  test(
    'APP-AI-AGENT-TOOLS-029: a text the code an agent writes passes to a named code action arrives as the text it is, whatever it contains, and the agent is told what that action returns and nothing else',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, mockServer }) => {
      // GIVEN: an agent that writes code, and a named code action of the author's
      // WHEN: its script hands that action texts holding quotes, line breaks and code
      // THEN: each arrives unchanged, and the agent reads what the action returned
      await expectNamedCodeTakesTextsAsGiven({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        ai,
        mockServer,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-TOOLS-REGRESSION: user can complete full agent tool scoping workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      request,
      ai,
      executeQuery,
      mockServer,
      mailpit,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Consolidated tool scoping configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
          { id: 2, name: 'customers', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'scoped-agent',
            role: 'member',
            systemPrompt: 'Ticket-only agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
          {
            name: 'no-tools-agent',
            role: 'member',
            systemPrompt: 'No tools agent.',
          },
          {
            name: 'lister-agent',
            role: 'member',
            systemPrompt: 'Set-reading agent.',
            tools: { tables: ['tickets'], actions: ['record.list'] },
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('read', 'Reading.')

      await test.step('APP-AI-AGENT-TOOLS-003: tables must reference defined tables', async () => {
        const response = await request.post('/api/agents/scoped-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-TOOLS-004: non-existent table causes validation error (tested in @spec)', async () => {
        // Agent with valid tables was accepted — verify it can access its allowed table
        const response = await request.post('/api/agents/scoped-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-TOOLS-005: actions must be known types', async () => {
        // Agent with known action types (record.read) was accepted
        const response = await request.get('/api/agents/scoped-agent')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.tools.actions).toContain('record.read')
      })

      await test.step('APP-AI-AGENT-TOOLS-006: unknown action causes validation error (tested in @spec)', async () => {
        // Verify configured agent has only valid known actions
        const response = await request.get('/api/agents/scoped-agent')
        const body = await response.json()
        expect(body.tools.actions.length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-AGENT-TOOLS-007: denied actions return 404 not 403', async () => {
        const denied = await request.post('/api/agents/scoped-agent/execute', {
          data: { action: 'record.read', table: 'customers' },
        })
        expect(denied.status()).toBe(404)
      })

      await test.step('APP-AI-AGENT-TOOLS-009: RBAC gate checked before allowlist (tested in @spec)', async () => {
        // RBAC prevents access to tables outside agent's scope — returns 404
        const denied = await request.post('/api/agents/scoped-agent/execute', {
          data: { action: 'record.read', table: 'customers' },
        })
        expect(denied.status()).toBe(404)
      })

      await test.step('APP-AI-AGENT-TOOLS-010: email.send without SMTP boots (tested in @spec)', async () => {
        // Email action tested in @spec; verify agent without email action returns 404
        const denied = await request.post('/api/agents/scoped-agent/execute', {
          data: { action: 'email.send', to: 'test@example.com' },
        })
        expect(denied.status()).toBe(404)
      })

      await test.step('APP-AI-AGENT-TOOLS-011: capabilities in system prompt context', async () => {
        const requests = await ai.getRequests()
        expect(requests[0]!.systemPrompt).toContain('tickets')
        expect(requests[0]!.systemPrompt).toContain('record.read')
      })

      await test.step('APP-AI-AGENT-TOOLS-012: tool calls outside capabilities intercepted before LLM', async () => {
        const denied = await request.post('/api/agents/scoped-agent/execute', {
          data: { action: 'record.read', table: 'customers' },
        })
        expect(denied.status()).toBe(404)
      })

      await test.step('APP-AI-AGENT-TOOLS-013: agent-bound /api/ai/chat executes a tool call', async () => {
        await ai.clearRequests()
        await ai.clearResponses()
        await ai.seedToolCallResponse('tickets', [
          { name: 'query_tickets', arguments: { select: ['title'], limit: 50 } },
        ])
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Query tickets', agent: 'scoped-agent', sessionId: 'reg_agtools013' },
        })
        expect(r.status()).toBe(200)
        const reqs = await ai.getChatRequests()
        // A swallowed tool call produces exactly one provider turn and an empty reply.
        expect(reqs.length).toBeGreaterThanOrEqual(2)
        expect(reqs[reqs.length - 1]!.messages?.some((m) => m.role === 'tool')).toBe(true)
        const b = await r.json()
        expect(String(b.reply).length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-AGENT-TOOLS-014: record.list grants a condition-based read', async () => {
        const granted = await request.post('/api/agents/lister-agent/execute', {
          data: {
            action: 'record.list',
            table: 'tickets',
            filter: { field: 'title', operator: 'is', value: 'open' },
          },
        })
        expect(granted.status()).toBe(200)
      })

      // AND GIVEN (a re-boot): one agent allowed to create leads, call HTTP APIs
      // and send email, run by one automation
      await mockServer.seedResponse('crm/contacts', { id: 'C-2291', status: 'created' }, 201)
      const crmUrl = mockServer.getApiUrl('crm/contacts')
      const to = mailpit.email('claire')
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'leads',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
        agents: [
          {
            name: 'intake-agent',
            role: 'admin',
            systemPrompt: `You file leads, push them to the CRM at ${crmUrl}, and greet the customer.`,
            tools: { tables: ['leads'], actions: ['record.create', 'http.request', 'email.send'] },
          },
        ],
        automations: [
          {
            name: 'intake',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'intakeAgent',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'intake-agent',
                  task: 'Handle this enquiry: {{trigger.data.enquiry}}',
                  maxSteps: 6,
                },
              },
              respondWithStepOutput('{{steps.intakeAgent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse(
        'Handle this enquiry',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'leads',
              fields: { company: 'Atelier Lumen', email: 'claire@atelier-lumen.example' },
            },
          },
          {
            name: 'http.request',
            arguments: {
              method: 'POST',
              url: crmUrl,
              body: { name: 'Claire Martin', company: 'Atelier Lumen' },
            },
          },
          {
            name: 'email.send',
            arguments: {
              to,
              subject: 'Thank you for your enquiry',
              text: 'Hello Claire, we received your request and will send a quote this week.',
            },
          },
        ],
        { once: true }
      )
      await ai.seedResponse('C-2291', 'Lead filed, pushed to the CRM and Claire greeted.')
      const response = await request.post('/api/automations/intake/webhook', {
        data: {
          enquiry: 'Claire from Atelier Lumen (claire@atelier-lumen.example) wants a quote.',
        },
      })
      expect(response.status()).toBe(200)

      await test.step('APP-AI-AGENT-TOOLS-016: record.create writes the row', async () => {
        const rows = await executeQuery("SELECT id FROM leads WHERE company = 'Atelier Lumen'")
        expect(rows.rows).toHaveLength(1)
      })

      await test.step('APP-AI-AGENT-TOOLS-017: http.request reaches the CRM', async () => {
        const received = await mockServer.waitForApiRequest(
          (r) => r.method === 'POST' && r.path.endsWith('/api/crm/contacts')
        )
        expect(received.body).toEqual({ name: 'Claire Martin', company: 'Atelier Lumen' })
      })

      await test.step('APP-AI-AGENT-TOOLS-018: email.send delivers the email', async () => {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(email.Subject).toBe('Thank you for your enquiry')
      })

      // Each scenario below boots its own app on a fresh database.
      const freshBoot: typeof startServerWithSchema = (config, options) =>
        startServerWithSchema(config, { ...options, freshDatabase: true })

      await test.step('APP-AI-AGENT-TOOLS-019: an agent people can reach is refused the code action at configuration', async () => {
        await ai.reset()
        await scenarioAgentTools019({ startServerWithSchema: freshBoot })
      })

      await test.step('APP-AI-AGENT-TOOLS-020: an agent no person can reach keeps the code action for automations', async () => {
        await ai.reset()
        await scenarioAgentTools020({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          request,
          ai,
        })
      })

      // The help desk boots once for both manual steps.
      await freshBoot(helpDesk)
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })

      await test.step('APP-AI-AGENT-TOOLS-021: manual.search hands the model the matching article address and title', async () => {
        await ai.reset()
        await ai.seedToolCallResponse(
          'put a form on a page',
          [{ name: 'manual.search', arguments: { query: 'embed a form' } }],
          { once: true }
        )
        await ai.seedResponse(
          'data-components-forms-trees/data-components-form-embed',
          'Place the form on a page with formRef; the manual explains it under Placing a Declared Form on a Page.'
        )
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'How do I put a form on a page?',
            agent: 'help-agent',
            sessionId: 'help-021',
          },
        })
        expect(response.status()).toBe(200)
        const results = lastToolResults(await ai.getChatRequests())
        expect(results).toContain('data-components-forms-trees/data-components-form-embed')
        expect(results).toContain('Placing a Declared Form on a Page')
      })

      await test.step('APP-AI-AGENT-TOOLS-022: manual.read answers an unknown address as such, then reads the article', async () => {
        await ai.reset()
        await ai.seedToolCallResponse(
          'form submissions work',
          [{ name: 'manual.read', arguments: { address: 'forms/nowhere' } }],
          { once: true }
        )
        await ai.seedToolCallResponse(
          'No article at',
          [{ name: 'manual.read', arguments: { address: 'form-delivery/form-submissions' } }],
          { once: true }
        )
        await ai.seedResponse(
          'goes into the ledger',
          'A submission is kept in the ledger, and in the bound table when the form names one.'
        )
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'How do form submissions work?',
            agent: 'help-agent',
            sessionId: 'help-022',
          },
        })
        expect(response.status()).toBe(200)
        const requests = await ai.getChatRequests()
        expect(lastToolResults(requests.slice(0, -1))).toContain("No article at 'forms/nowhere'.")
        expect(lastToolResults(requests)).toContain('goes into the ledger')
      })

      // ── Story: an agent only automations run keeps to its tools
      // (re-boot: the service desk, whose agents an automation runs)
      await test.step('APP-AI-AGENT-TOOLS-001: an automation-run agent reaches its tables only', async () => {
        await ai.reset()
        await bootServiceDesk({ startServerWithSchema, executeQuery }, { freshDatabase: true })
        await expectRunReachesItsTablesOnly({ request, ai })
      })

      await test.step('APP-AI-AGENT-TOOLS-002: an automation-run reader writes nothing', async () => {
        await expectRunReadsButWritesNothing({ request, ai, executeQuery })
      })

      await test.step('APP-AI-AGENT-TOOLS-008: an automation-run agent with no tools reaches nothing', async () => {
        await expectRunWithoutToolsReachesNothing({ request, ai })
      })

      await test.step('APP-AI-AGENT-TOOLS-015: an automation-run reader is refused record.list', async () => {
        await expectRunReadIsNotList({ request, ai })
      })

      await test.step('APP-AI-AGENT-TOOLS-024: an automation-run agent names its table as text', async () => {
        await expectRunNamesItsTableAsText({ request, ai, executeQuery })
      })

      // (re-boot: a studio desk, whose agent a member chats with)
      await test.step('APP-AI-AGENT-TOOLS-023: in a chat, an agent listing only tickets reads the invoices the member may read', async () => {
        await ai.reset()
        await startServerWithSchema(studioDeskApp, { freshDatabase: true })
        await executeQuery(STUDIO_INVOICES)
        await createAuthenticatedMember({ email: 'odile@studio.example' })
        await ai.seedToolCallResponse(
          'Which invoices',
          [{ name: 'query_invoices', arguments: { select: ['reference', 'status'] } }],
          { once: true }
        )
        const asked = await request.post('/api/ai/chat', {
          data: {
            message: 'Which invoices are on file?',
            agent: 'support-agent',
            sessionId: 'reg023',
          },
        })
        expect(asked.status()).toBe(200)
        const results = lastToolResults(await ai.getChatRequests())
        expect(results).toContain('INV-2026-041')
        expect(results).not.toContain('INV-2026-042')
      })

      // ── Story: the code an agent writes, each step on a workshop of its own
      await test.step('APP-AI-AGENT-TOOLS-025: code an agent writes reaches what the agent holds and no more', async () => {
        await ai.reset()
        await expectCodeReachesWhatTheAgentHolds({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          request,
          ai,
          mockServer,
          mailpit,
          executeQuery,
        })
      })

      await test.step('APP-AI-AGENT-TOOLS-026: code an agent writes has the same reach whatever started it', async () => {
        await ai.reset()
        await expectCodeReachIsTheSameWhateverStartedIt({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          request,
          ai,
          mockServer,
          executeQuery,
        })
      })

      await test.step('APP-AI-AGENT-TOOLS-027: code an agent writes makes no call that waits for a person', async () => {
        await ai.reset()
        await expectCodeNeverWaitsForAPerson({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          request,
          ai,
          mockServer,
          executeQuery,
        })
      })

      await test.step('APP-AI-AGENT-TOOLS-028: code an agent writes sees what it was handed and no variable', async () => {
        await ai.reset()
        await expectCodeSeesWhatItWasHanded({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          request,
          ai,
          mockServer,
        })
      })

      await test.step('APP-AI-AGENT-TOOLS-029: a text code an agent writes passes to a named code action arrives as the text it is', async () => {
        await ai.reset()
        await expectNamedCodeTakesTextsAsGiven({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          request,
          ai,
          mockServer,
        })
      })
    }
  )
})

/** The scenario of `APP-AI-AGENT-TOOLS-019`, shared by its @spec and the file's regression step. */
const scenarioAgentTools019 = async ({
  startServerWithSchema,
}: Pick<Fx, 'startServerWithSchema'>): Promise<void> => {
  // GIVEN: An operations agent granted code.runTypescript, reachable by any signed-in person
  // (its trigger is omitted), then the same agent narrowed to admins by a role list
  // WHEN: The server starts with the agent reachable by any signed-in person
  // THEN: The configuration is refused, naming the agent, the action, and the automation road
  const refusal =
    /Agent 'ops-runner' lists 'code\.runTypescript' in tools\.actions, but people can reach it[\s\S]*automation/
  await expect(startServerWithSchema(opsApp())).rejects.toThrow(refusal)

  // WHEN: The server starts with the agent restricted to admins only
  // THEN: It is refused all the same: admins are people too
  await expect(startServerWithSchema(opsApp(['admin']))).rejects.toThrow(refusal)
}

/** The scenario of `APP-AI-AGENT-TOOLS-020`, shared by its @spec and the file's regression step. */
const scenarioAgentTools020 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  request,
  ai,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'request'
  | 'ai'
>): Promise<void> => {
  // GIVEN: A nightly reconciliation agent only automations may run, granted code.runTypescript,
  // and an automation handing it the day's invoices
  await startServerWithSchema({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
      },
    ],
    agents: [
      {
        name: 'ops-runner',
        role: 'admin',
        systemPrompt: 'SENTINEL-OPS You reconcile the invoice ledger every night.',
        tools: { tables: ['invoices'], actions: ['record.list', 'code.runTypescript'] },
        permissions: { type: 'agent', trigger: 'none' },
      },
    ],
    automations: [
      {
        name: 'nightly-reconcile',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'reconcile',
            type: 'ai',
            operator: 'agent',
            props: {
              agent: 'ops-runner',
              task: 'Reconcile the invoices of {{trigger.data.day}}',
              maxSteps: 4,
            },
          },
          respondWithStepOutput('{{steps.reconcile}}'),
        ],
      },
    ],
  })
  await createAuthenticatedMember({ email: 'leo@ledger.example', password: 'Ledger2026!' })
  await createAuthenticatedAdmin({ email: 'ines@ledger.example', password: 'Ledger2026!' })
  await ai.seedResponse('Reconcile', 'Ledger for 2026-10-29 reconciled: 14 invoices, no gap.')

  for (const email of ['leo@ledger.example', 'ines@ledger.example']) {
    // WHEN: A member, then an admin, names the agent on the chat, then an agent nobody declared
    await signIn({ email, password: 'Ledger2026!' })
    const asked = await request.post('/api/ai/chat', {
      data: { message: 'Run the reconciliation now', agent: 'ops-runner' },
    })
    const undeclared = await request.post('/api/ai/chat', {
      data: { message: 'Run the reconciliation now', agent: 'ghost-runner' },
    })

    // THEN: Each is refused exactly as for the undeclared agent: 404, same body but for the name
    expect(undeclared.status(), email).toBe(404)
    expect(asked.status(), email).toBe(404)
    expect(JSON.stringify(await asked.json()), email).toBe(
      JSON.stringify(await undeclared.json()).replaceAll('ghost-runner', 'ops-runner')
    )
  }

  // AND: No person's turn reached the model
  expect(await ai.getChatRequests()).toHaveLength(0)

  // WHEN: The automation runs the agent
  const response = await request.post('/api/automations/nightly-reconcile/webhook', {
    data: { day: '2026-10-29' },
  })

  // THEN: The step ran the agent under its own prompt, offered the code tool, and returned its answer
  expect(response.status()).toBe(200)
  const requests = await ai.getChatRequests()
  expect(requests.length).toBeGreaterThanOrEqual(1)
  expect(requests[0]!.systemPrompt).toContain('SENTINEL-OPS')
  const offered = (
    (requests[0]!.tools ?? []) as readonly {
      name?: string
      function?: { name?: string }
    }[]
  ).map((tool) => tool.function?.name ?? tool.name ?? '')
  expect(offered.some((name) => name.includes('runTypescript'))).toBe(true)
  expect(JSON.stringify(await response.json())).toContain('14 invoices, no gap')
}

/**
 * A studio desk (`APP-AI-AGENT-TOOLS-023`): tickets and invoices every
 * signed-in person reads, a row rule showing a member the paid invoices only,
 * and a support agent whose `tools.tables` lists the tickets alone, which a
 * chat does not read.
 */
const studioDeskApp = {
  name: 'studio-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'paid' } },
      },
    },
  ],
  agents: [
    {
      name: 'support-agent',
      role: 'member',
      systemPrompt: 'You answer the studio team.',
      tools: { tables: ['tickets'], actions: ['record.read' as const] },
    },
  ],
}

const STUDIO_INVOICES =
  "INSERT INTO invoices (reference, status) VALUES ('INV-2026-041', 'paid'), ('INV-2026-042', 'disputed')"

/** The code an agent writes makes the calls the agent holds, in every family, and no other. */
const expectCodeReachesWhatTheAgentHolds = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  ai,
  mockServer,
  mailpit,
  executeQuery,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'request'
  | 'ai'
  | 'mockServer'
  | 'mailpit'
  | 'executeQuery'
>): Promise<void> => {
  // GIVEN: an agent that may read and add arrivals, an author's code step, and one script that
  // makes a call of each family
  const hookUrl = mockServer.getApiUrl('partner')
  const calls = familyCalls(hookUrl)
  const byAgent = `agent-${mailpit.testId}`
  const byAuthor = `author-${mailpit.testId}`
  await startServerWithSchema(
    {
      ...computingApp(hookUrl),
      automations: [
        asking('compute', HOOK, 'COMPUTE the figures'),
        noteIt,
        authoredStep(tryingEach(calls, byAuthor)),
      ],
    },
    { env: { PARTNER_KEY: 'pk-88120' } }
  )
  await createAuthenticatedAdmin({ email: 'ines@workshop.test' })
  await modelWrites(ai, 'COMPUTE', tryingEach(calls, byAgent))

  // WHEN: the author's step runs the script, then the agent does
  const authored = await request.post('/api/automations/authored/webhook', { data: {} })
  const asked = await request.post('/api/automations/compute/webhook', { data: {} })
  expect(asked.status()).toBe(200)

  // THEN (control): the author's step made every call
  const names = Object.keys(calls)
  expect(await authored.json()).toMatchObject({ output: toldOf(names, names) })

  // AND: the agent's script made the two calls the agent holds, and was refused the others
  expect(await toldToTheModel(ai)).toContain(toldOf(names, PLAIN_ACTIONS))

  // AND: nothing the agent does not hold took place, where the author's calls all left a trace
  expect(await labelsIn(executeQuery, 'arrivals')).toEqual([byAgent, byAuthor])
  expect(await labelsIn(executeQuery, 'ledger')).toEqual([byAuthor, `called-${byAuthor}`])
  const accounts = await accountNames(executeQuery)
  expect(accounts).toContain(byAuthor)
  expect(accounts).not.toContain(byAgent)
  const reached = (await mockServer.getApiRequests()).map((sent) => sent.path.split('/').at(-1))
  for (const door of ['http', 'hook', 'named']) {
    expect(reached).toContain(`${door}-${byAuthor}`)
    expect(reached).not.toContain(`${door}-${byAgent}`)
  }
  const subjects = (await mailpit.getAllEmails()).map((mail) => mail.Subject)
  expect(subjects).toContain(byAuthor)
  expect(subjects).not.toContain(byAgent)
}

/** The same reach by hand, by a form, a clock, another automation and a schedule. */
const expectCodeReachIsTheSameWhateverStartedIt = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  ai,
  mockServer,
  executeQuery,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'request'
  | 'ai'
  | 'mockServer'
  | 'executeQuery'
>): Promise<void> => {
  // GIVEN: the same agent, asked by each thing that may start a run, and a second one that
  // keeps its own schedule
  const roads = ['by-hand', 'by-form', 'by-clock', 'by-automation', 'own-schedule']
  const calls = Object.fromEntries(
    Object.entries(familyCalls(mockServer.getApiUrl('partner'))).filter(([name]) =>
      ['record.create', 'record.create in another table', 'auth.createUser'].includes(name)
    )
  )
  for (const road of roads) {
    await modelWrites(ai, road.toUpperCase(), tryingEach(calls, road))
  }
  const base = computingApp(mockServer.getApiUrl('partner'))
  await startServerWithSchema(
    {
      ...base,
      agents: [
        calculator,
        {
          ...calculator,
          name: 'night-calculator',
          schedule: { cron: '*/2 * * * * *', taskPrompt: 'OWN-SCHEDULE figures' },
        },
      ],
      forms: [
        {
          id: 1,
          name: 'join',
          title: 'Join',
          submitTo: { storeSubmission: true },
          fields: [
            {
              kind: 'standalone' as const,
              name: 'email',
              inputType: 'email' as const,
              required: true,
            },
          ],
        },
      ],
      automations: [
        asking('hand', { type: 'manual' as const, requiredRole: 'member' }, 'BY-HAND figures'),
        asking('form', { type: 'form' as const, form: 'join' }, 'BY-FORM figures'),
        asking('clock', { type: 'cron' as const, expression: '*/2 * * * * *' }, 'BY-CLOCK figures'),
        asking('called', { type: 'automation-call' as const }, 'BY-AUTOMATION figures'),
        {
          name: 'caller',
          trigger: HOOK,
          actions: [
            {
              name: 'call',
              type: 'automation' as const,
              operator: 'call' as const,
              props: { name: 'called', inputData: {} },
            },
          ],
        },
      ],
    },
    { env: { PARTNER_KEY: 'pk-88120' } }
  )
  await createAuthenticatedAdmin({ email: 'ines@workshop.test' })

  // WHEN: each of them starts the agent
  expect((await request.post('/api/automations/hand/trigger', { data: {} })).status()).toBe(200)
  await request.post('/api/forms/join/submissions', { data: { email: 'paul@workshop.test' } })
  await request.post('/api/automations/caller/webhook', { data: {} })

  // THEN: each automation's script wrote the arrival the agent may add
  const wrote = async () => await labelsIn(executeQuery, 'arrivals')
  for (const road of roads.filter((each) => each !== 'own-schedule')) {
    await expect.poll(wrote, { timeout: 20_000 }).toContain(road)
  }

  // AND: none wrote in the other table or opened an account
  const beyond = async () => ({
    ledger: await labelsIn(executeQuery, 'ledger'),
    accounts: (await accountNames(executeQuery)).filter((name) => roads.includes(name)),
  })
  expect(await beyond()).toEqual({ ledger: [], accounts: [] })

  // AND: it is the same for the script of the agent's own schedule
  await expect.poll(wrote, { timeout: 20_000 }).toEqual(roads.toSorted())
  expect(await beyond()).toEqual({ ledger: [], accounts: [] })
}

/** A call that waits for a person is refused to the code; code that itself waits is read whole. */
const expectCodeNeverWaitsForAPerson = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  ai,
  mockServer,
  executeQuery,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'request'
  | 'ai'
  | 'mockServer'
  | 'executeQuery'
>): Promise<void> => {
  // GIVEN: an agent whose new arrivals wait for a person, and one whose scripts do
  const calls = Object.fromEntries(
    Object.entries(familyCalls(mockServer.getApiUrl('partner'))).filter(([name]) =>
      name.startsWith('record.')
    )
  )
  const names = Object.keys(calls)
  await startServerWithSchema(
    {
      ...computingApp(mockServer.getApiUrl('partner')),
      agents: [
        { ...calculator, approval: waitingFor('record.create') },
        { ...calculator, name: 'reviewed', approval: waitingFor('code.runTypescript') },
      ],
      automations: [
        asking('compute', HOOK, 'COMPUTE the figures'),
        asking('review', HOOK, 'REVIEW the figures', 'reviewed'),
      ],
    },
    { env: { PARTNER_KEY: 'pk-88120' } }
  )
  await createAuthenticatedAdmin({ email: 'ines@workshop.test' })
  const pending = async () =>
    (
      await executeQuery(
        `SELECT id FROM ${sqlFor(defaultDialect()).sys('automation_approval_requests')} WHERE status = 'pending'`
      )
    ).rows.map((row) => String(row['id']))

  // WHEN: the first agent's script adds an arrival
  await modelWrites(ai, 'COMPUTE', tryingEach(calls, 'computed'))
  await request.post('/api/automations/compute/webhook', { data: {} })

  // THEN: the script only read, nothing was added, and nothing waits for a person
  expect(await toldToTheModel(ai)).toContain(toldOf(names, ['record.list']))
  expect(await labelsIn(executeQuery, 'arrivals')).toEqual([])
  expect(await pending()).toEqual([])

  // WHEN: the second agent writes the same script, which waits
  const figures = 'The figures of the day, line by line. '.repeat(70)
  const script = `/* ${figures} */\n${tryingEach(calls, 'reviewed')}`
  await modelWrites(ai, 'REVIEW', script, { day: 'Monday 14 December' })
  await request.post('/api/automations/review/webhook', { data: {} })
  const [held] = await pending()

  // THEN: the administrator reads the whole script and what it is handed
  const read = await request.get(`/api/agents/reviewed/approvals/${held}`)
  const shown = JSON.stringify(await read.json())
  expect(shown).toContain(JSON.stringify(script).slice(1, -1))
  expect(shown).toContain('Monday 14 December')

  // WHEN: she approves it
  const approved = await request.post(`/api/agents/reviewed/approvals/${held}/approve`)
  expect(approved.status()).toBe(200)

  // THEN: the script ran once: it added the arrival, and was refused the other table
  expect(await labelsIn(executeQuery, 'arrivals')).toEqual(['reviewed'])
  expect(await labelsIn(executeQuery, 'ledger')).toEqual([])
  expect(await pending()).toEqual([])
}

/** The code an agent writes reads what it was handed, and no variable of the app. */
const expectCodeSeesWhatItWasHanded = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  ai,
  mockServer,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'ai' | 'mockServer'
>): Promise<void> => {
  // GIVEN: an app that declares a secret variable, its agent, and an author's code step
  const looking = `async function execute(context: CodeContext) {
        const input: any = context.inputData
        const env: any = context.env ?? {}
        return { told: [input.day, 'key ' + (env.PARTNER_KEY ?? 'unknown'), 'Buffer ' + typeof Buffer, 'timer ' + typeof setTimeout].join('; ') }
      }`
  await startServerWithSchema(
    {
      ...computingApp(mockServer.getApiUrl('partner')),
      automations: [asking('compute', HOOK, 'COMPUTE the figures'), authoredStep(looking)],
    },
    { env: { PARTNER_KEY: 'pk-88120' } }
  )
  await createAuthenticatedAdmin({ email: 'ines@workshop.test' })
  await modelWrites(ai, 'COMPUTE', looking, { day: 'Monday' })

  // WHEN: both run the same code
  const authored = await request.post('/api/automations/authored/webhook', { data: {} })
  await request.post('/api/automations/compute/webhook', { data: {} })

  // THEN (control): the author's step reads the variable and has the runtime's tools
  expect(await authored.json()).toMatchObject({
    output: 'Monday; key pk-88120; Buffer function; timer function',
  })

  // AND: the agent's code reads what it was handed, and has the language alone
  const told = await toldToTheModel(ai)
  expect(told).toContain('Monday; key unknown; Buffer undefined; timer undefined')
  expect(told).not.toContain('pk-88120')
}

/** Days as a person writes them, each holding something a program gives a meaning to. */
const DAYS_AS_WRITTEN = [
  'Monday',
  "Monday' + 'Tuesday",
  "La veille de l'Épiphanie",
  'The "long" Friday',
  'Saturday\nand Sunday',
  '${day} \\ `noon`',
]

/** A named code action reads the texts the code of an agent passes it, as they are. */
const expectNamedCodeTakesTextsAsGiven = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  request,
  ai,
  mockServer,
}: Pick<
  Fx,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'request' | 'ai' | 'mockServer'
>): Promise<void> => {
  // GIVEN: a named code action that writes a day in its source, beside a variable of the app
  const app = computingApp(mockServer.getApiUrl('partner'))
  await startServerWithSchema(
    {
      ...app,
      actions: [
        ...app.actions,
        {
          name: 'stamp-day',
          variables: { day: 'no day' },
          action: {
            name: 'stampDay',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: `async function execute(context: CodeContext) {
                const key = '$env.PARTNER_KEY'
                const day = '$day'
                return { day, stamped: key.length }
              }`,
            },
          },
        },
      ],
      automations: [asking('compute', HOOK, 'COMPUTE the stamps')],
    },
    { env: { PARTNER_KEY: 'pk-88120' } }
  )
  await createAuthenticatedAdmin({ email: 'ines@workshop.test' })
  const stamping = `async function execute(context: CodeContext) {
    const actions: any = context.actions
    const told: string[] = []
    for (const day of context.inputData.days) {
      try {
        const stamp = await actions.ref('stamp-day', { day })
        told.push(stamp.day === day && stamp.stamped === 8 ? 'as given' : 'changed')
      } catch (error: any) { told.push('failed') }
    }
    return { told: told.join('; ') }
  }`
  await modelWrites(ai, 'COMPUTE', stamping, { days: DAYS_AS_WRITTEN })

  // WHEN: the agent's script stamps each day
  await request.post('/api/automations/compute/webhook', { data: {} })

  // THEN: the action read each text character for character, and ran to its end
  const told = await toldToTheModel(ai)
  expect(told).toContain(DAYS_AS_WRITTEN.map(() => 'as given').join('; '))

  // AND: the agent reads the answer of the action, never the variable its source holds
  expect(told).not.toContain('pk-88120')
}
