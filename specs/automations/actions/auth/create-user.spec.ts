/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { activeDialect } from '@/specs/fixtures/default-database'
import { freshOnFirstBoot } from '@/specs/fixtures/fresh-boot'
import { MCP_AUTH, asApiKey, type McpTestHelper } from '@/specs/fixtures/mcp'
import { runWeeklyDigest } from '@/specs/fixtures/weekly-digest'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import { bootNaming, DB_ENGINES, type DbEngine } from '@/specs/helpers/db-engines'
import type { APIRequestContext, PlaywrightWorkerArgs } from '@playwright/test'

type Fx = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auth Create User Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-CREATE-USER
 */

/** The password chosen for a newcomer, by whoever starts the run or by a step of it. */
const CHOSEN_PASSWORD = 'Genet-Marine-47!'
const CLAIRE = { email: 'claire@maison-verrier.test', password: 'Tilleul-Gare-29!' }
const YANIS = { email: 'yanis@maison-verrier.test', password: 'Tilleul-Gare-30!' }

/** Opens an account with `password`, then writes it to the newcomer. */
const openThenWelcome = (password: string) => [
  {
    name: 'openAccount',
    type: 'auth' as const,
    operator: 'createUser' as const,
    props: { email: '{{trigger.data.email}}', name: '{{trigger.data.name}}', password },
  },
  {
    name: 'welcome',
    type: 'email' as const,
    operator: 'send' as const,
    props: {
      to: '{{trigger.data.email}}',
      subject: 'Welcome {{trigger.data.name}}',
      body: `Your first password is ${password}`,
    },
  },
]

/**
 * A workshop that opens accounts three ways (-004, -005): by hand, a member
 * typing the password; from another tool, which sends it; by hand, a step of
 * the run making it up.
 */
const newcomersApp = {
  name: 'maison',
  auth: MCP_AUTH,
  automations: [
    {
      name: 'open-by-hand',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: openThenWelcome('{{trigger.data.password}}'),
    },
    {
      name: 'open-as-sent',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: openThenWelcome('{{trigger.data.password}}'),
    },
    {
      name: 'open-made-up',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'choose',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: `async function execute(context: CodeContext) { return { password: "${CHOSEN_PASSWORD}" } }`,
          },
        },
        ...openThenWelcome('{{steps.choose.password}}'),
      ],
    },
  ],
}

/** A code step that answers `answer`, reading `p` as the password it is handed. */
const script = (name: string, p: string, answer: string) => ({
  name,
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { p },
    code: `async function execute(context: CodeContext) { const p = String(context.inputData['p']); return ${answer} }`,
  },
})

/** Opens the newcomer's account with `password`. */
const openWith = (password: string) => openThenWelcome(password)[0]!

/** Writes `body` to the newcomer. */
const writeTo = (name: string, subject: string, body: string) => ({
  name,
  type: 'email' as const,
  operator: 'send' as const,
  props: { to: '{{trigger.data.email}}', subject, body },
})

/** Gives the newcomer a badge: it fails while a badge carries their email already. */
const giveBadge = {
  name: 'giveBadge',
  type: 'record' as const,
  operator: 'create' as const,
  props: { table: 'badges', data: { holder: '{{trigger.data.email}}' } },
}

/** Asks `agent` for what the caller's request says. */
const askClerk = (agent: string) => ({
  name: 'askClerk',
  type: 'ai' as const,
  operator: 'agent' as const,
  props: { agent, task: '{{trigger.data.request}}', maxSteps: 3 },
})

/** An agent of the reception that opens accounts, reached by automations alone. */
const clerk = (name: string) => ({
  name,
  role: 'member',
  systemPrompt: 'You open the account of each person who joins the workshop.',
  tools: { tables: ['badges'], actions: ['auth.createUser' as const] },
  permissions: { type: 'agent' as const, trigger: 'none' as const },
})

const BY_HAND = { type: 'manual' as const, requiredRole: 'member' }
const FROM_A_TOOL = { type: 'webhook' as const, method: 'POST' as const }
const LETTER = '{ letter: "Welcome. Your first password is " + p }'

/**
 * The same workshop where a password travels before and after the account is
 * opened (-006 to -011): quoted in a letter, renamed, handed to a script or to
 * an agent, answered to whoever started the run.
 */
const lettersApp = {
  name: 'maison',
  auth: MCP_AUTH,
  tables: [
    {
      id: 1,
      name: 'badges',
      fields: [{ id: 1, name: 'holder', type: 'single-line-text' as const, unique: true }],
    },
  ],
  agents: [
    clerk('newcomer-clerk'),
    { ...clerk('newcomer-registrar'), approval: { mode: 'all' as const, timeout: 3600 } },
  ],
  automations: [
    {
      name: 'open-on-approval',
      trigger: BY_HAND,
      actions: [
        script('choose', '', `{ password: "${CHOSEN_PASSWORD}" }`),
        script('tidy', '{{steps.choose.password}}', '{ pw: p.trim() }'),
        script('compose', '{{steps.choose.password}}', LETTER),
        openWith('{{steps.tidy.pw}}'),
        {
          name: 'askAdmin',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Write to {{trigger.data.name}}?',
            notifyVia: 'webhook' as const,
          },
        },
        writeTo('welcome', 'Welcome', '{{steps.compose.letter}}'),
        writeTo('reminder', 'Reminder', 'Your password is {{steps.choose.password}}'),
      ],
    },
    {
      name: 'open-then-badge',
      trigger: BY_HAND,
      actions: [
        script('choose', '', `{ password: "${CHOSEN_PASSWORD}" }`),
        script('compose', '{{steps.choose.password}}', LETTER),
        openWith('{{steps.choose.password}}'),
        giveBadge,
        writeTo('welcome', 'Welcome', '{{steps.compose.letter}}'),
      ],
    },
    {
      name: 'open-renamed',
      trigger: FROM_A_TOOL,
      actions: [
        script('tidy', '{{trigger.data.password}}', '{ pw: p.trim() }'),
        openWith('{{steps.tidy.pw}}'),
        giveBadge,
      ],
    },
    {
      name: 'open-by-script',
      trigger: FROM_A_TOOL,
      actions: [
        {
          name: 'openAccount',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { email: '{{trigger.data.email}}', p: '{{trigger.data.password}}' },
            code: `async function execute(context: CodeContext) {
              const email = String(context.inputData['email'])
              await context.actions.auth.createUser({ email, name: 'Newcomer', password: String(context.inputData['p']) })
              return { opened: email }
            }`,
          },
        },
        giveBadge,
      ],
    },
    {
      name: 'open-by-clerk',
      trigger: FROM_A_TOOL,
      actions: [askClerk('newcomer-clerk'), giveBadge],
    },
    {
      name: 'open-by-registrar',
      trigger: FROM_A_TOOL,
      actions: [askClerk('newcomer-registrar')],
    },
    {
      name: 'open-and-tell',
      trigger: BY_HAND,
      actions: [
        script('choose', '', `{ password: "${CHOSEN_PASSWORD}" }`),
        openWith('{{steps.choose.password}}'),
        script('tell', '{{steps.choose.password}}', '{ told: "The password is " + p }'),
      ],
    },
    {
      name: 'open-and-answer',
      trigger: FROM_A_TOOL,
      actions: [
        script('choose', '', `{ password: "${CHOSEN_PASSWORD}" }`),
        openWith('{{steps.choose.password}}'),
        respondWithStepOutput('{{steps.choose.password}}'),
      ],
    },
    {
      name: 'open-and-write',
      trigger: FROM_A_TOOL,
      actions: [
        script('compose', '{{trigger.data.password}}', LETTER),
        openWith('{{trigger.data.password}}'),
        writeTo('welcome', 'Welcome {{trigger.data.name}}', '{{steps.compose.letter}}'),
      ],
    },
  ],
}

/** Tells the workshop's directory, another system, about the newcomer. */
const tellDirectory = {
  name: 'tellDirectory',
  type: 'connection' as const,
  operator: 'call' as const,
  props: { connection: 'directory', operation: 'announce' },
}

/** A script that opens the account itself, with the password it is handed. */
const openByScript = (password: string) => ({
  name: 'openAccount',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { email: '{{trigger.data.email}}', p: password },
    code: `async function execute(context: CodeContext) {
      const email = String(context.inputData['email'])
      await context.actions.auth.createUser({ email, name: 'Newcomer', password: String(context.inputData['p']) })
      return { opened: email }
    }`,
  },
})

/**
 * The same workshop, whose directory at `root` is told of each newcomer once
 * their account is open (-012, -013): the password comes under a name of the
 * caller's own, and a step renames it, a script takes it, or an agent reads it
 * in a sentence.
 */
const directoryApp = (root: string) => ({
  name: 'maison',
  auth: MCP_AUTH,
  tables: lettersApp.tables,
  agents: [clerk('newcomer-clerk')],
  connections: [
    {
      name: 'directory',
      type: 'bearer' as const,
      label: 'Directory',
      props: { token: 'dir-tok-55170' },
      baseUrl: root,
      operations: [{ name: 'announce', method: 'GET' as const, path: '/newcomers' }],
    },
  ],
  automations: [
    {
      name: 'join-renamed',
      trigger: FROM_A_TOOL,
      actions: [
        script('tidy', '{{trigger.data.first_secret}}', '{ pw: p.trim() }'),
        openWith('{{steps.tidy.pw}}'),
        tellDirectory,
      ],
    },
    {
      name: 'join-by-script',
      trigger: FROM_A_TOOL,
      actions: [openByScript('{{trigger.data.first_secret}}'), tellDirectory],
    },
    {
      name: 'join-by-clerk',
      trigger: FROM_A_TOOL,
      actions: [askClerk('newcomer-clerk'), tellDirectory],
    },
    {
      name: 'join-as-sent',
      trigger: FROM_A_TOOL,
      actions: [openWith('{{trigger.data.password}}'), tellDirectory],
    },
    { name: 'announce-only', trigger: FROM_A_TOOL, actions: [tellDirectory] },
  ],
})

/** The directory: it keeps every caller waiting until `answer` says what it answers. */
const startDirectory = async () => {
  const state = { calls: 0, status: 0 }
  const server = createServer((_request, response) => {
    state.calls += 1
    if (state.status === 0) return
    response.writeHead(state.status, { 'content-type': 'application/json' })
    response.end('{}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the directory did not bind')
  return {
    root: `http://127.0.0.1:${String(address.port)}`,
    calls: () => state.calls,
    answer: (status: number) => {
      state.status = status
    },
    stop: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

/** What Claire reads of a run that has not said its password: whom it is about, and no more. */
const shownByItsEmailAlone = (status: string) => ({
  status,
  email: true,
  team: false,
  password: false,
})

/** What Claire reads of a run that opens no account. */
const shownWhole = (status: string) => ({ status, email: true, team: true, password: false })

/** The administrator reads the run `id` at every address, and in the raw tables by her AI client. */
const readByAdmin = async (
  request: APIRequestContext,
  mcpClient: McpTestHelper,
  id: string
): Promise<string> => {
  const doors = ['/api/automations/runs', '/api/admin/automations/runs']
  return JSON.stringify([await historyOf(request, doors, id), await rawHistoryOf(mcpClient)])
}

/** The accounts, as the engine the test runs on spells their table. */
const usersTable = (): string => sqlFor(activeDialect()).auth('user')

/** What the engine keeps of the run `id`, its steps included. */
const keptOf = async (
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly unknown[] }>,
  engine: DbEngine,
  id: string
): Promise<string> => {
  const { sys } = sqlFor(engine)
  const run = await executeQuery(`SELECT * FROM ${sys('automation_runs')} WHERE id = ${lit(id)}`)
  const steps = await executeQuery(
    `SELECT * FROM ${sys('automation_run_steps')} WHERE run_id = ${lit(id)}`
  )
  expect(run.rows).toHaveLength(1)
  return JSON.stringify([run.rows, steps.rows])
}

/** What each address of the run history shows the caller of the run `id`. */
const historyOf = async (
  request: APIRequestContext,
  addresses: readonly string[],
  id: string
): Promise<Record<string, string>> => {
  const shown: Record<string, string> = {}
  for (const address of addresses) {
    shown[address] = await (await request.get(address)).text()
    shown[`${address}/{id}`] = await (await request.get(`${address}/${id}`)).text()
  }
  return shown
}

/** What the raw tables of the run history answer an administrator's AI client. */
const rawHistoryOf = async (mcpClient: McpTestHelper): Promise<Record<string, string>> => {
  const shown: Record<string, string> = {}
  for (const tool of ['automation_runs_list', 'automation_run_steps_list']) {
    const answer = await mcpClient.callTool(`maison_system_${tool}`, { limit: 50 })
    shown[tool] = JSON.stringify(answer)
  }
  return shown
}

/** The run that replays `id`, once it has ended. */
const replayed = async (
  request: APIRequestContext,
  id: string
): Promise<{ readonly status: string; readonly text: string }> => {
  const replay = await request.post(`/api/automations/runs/${id}/replay`)
  expect(replay.status()).toBe(200)
  const { runId } = (await replay.json()) as { readonly runId: string }
  const read = async () => {
    const text = await (await request.get(`/api/automations/runs/${runId}`)).text()
    return { status: String((JSON.parse(text) as { readonly status?: unknown }).status), text }
  }
  await expect
    .poll(async () => (await read()).status, { timeout: 15_000 })
    .toMatch(/^(completed|failed)$/)
  return read()
}

/** What signing in with `email` and `password` answers a visitor. */
const signInStatus = async (
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string,
  email: string,
  password: string
): Promise<number> => {
  const visitor = await playwright.request.newContext({ baseURL })
  const answer = await visitor.post('/api/auth/sign-in/email', { data: { email, password } })
  await visitor.dispose()
  return answer.status()
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-CREATE-USER: Create User Action', () => {
  test(
    'APP-AUTO-AUTH-CREATEUSER-001: createUser action provisions a new user with email, name, and password',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that creates a user account via webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'onboard-employee',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createAccount',
                type: 'auth',
                operator: 'createUser',
                props: {
                  email: '{{trigger.data.email}}',
                  name: '{{trigger.data.name}}',
                  password: '{{trigger.data.tempPassword}}',
                },
              },
              respondWithStepOutput('{{steps.createAccount}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with employee data
      const response = await request.post('/api/automations/onboard-employee/webhook', {
        data: {
          email: 'newemployee@example.com',
          name: 'New Employee',
          tempPassword: 'TempPass123!',
        },
      })

      // THEN: User actually exists in auth.user with the rendered template values.
      // Why: a no-op handler returning a fabricated userId would pass the body check.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const userId = body.output?.userId
      expect(userId).toBeTruthy()

      const rows = await executeQuery(
        `SELECT id, email, name FROM ${usersTable()} WHERE email = 'newemployee@example.com'`
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].id).toBe(userId)
      expect(rows.rows[0].name).toBe('New Employee')
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-002: createUser action fails with descriptive error when email is already registered',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      // GIVEN: A user already exists with the same email
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'create-duplicate',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createAccount',
                type: 'auth',
                operator: 'createUser',
                props: {
                  email: '{{trigger.data.email}}',
                  name: '{{trigger.data.name}}',
                  password: '{{trigger.data.password}}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await signUp({ email: 'existing@example.com', password: 'SecurePass123!', name: 'Existing' })

      // WHEN: The automation tries to create a user with an already-registered email
      const response = await request.post('/api/automations/create-duplicate/webhook', {
        data: { email: 'existing@example.com', name: 'Duplicate', password: 'TempPass123!' },
      })

      // THEN: Action fails AND no second user was created with the duplicate email.
      expect(response.status()).toBe(500)

      const rows = await executeQuery(
        `SELECT CAST(COUNT(*) AS integer) AS c FROM ${usersTable()} WHERE email = 'existing@example.com'`
      )
      expect(rows.rows[0].c).toBe(1)
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-003: Template variables from previous steps resolve in createUser props',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation where createUser props reference a previous step's output
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'create-from-code',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generateCredentials',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { email: "generated@example.com", name: "Generated User", password: "GenPass123!" } }',
                },
              },
              {
                name: 'createAccount',
                type: 'auth',
                operator: 'createUser',
                props: {
                  email: '{{steps.generateCredentials.email}}',
                  name: '{{steps.generateCredentials.name}}',
                  password: '{{steps.generateCredentials.password}}',
                },
              },
              respondWithStepOutput('{{steps.createAccount}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/create-from-code/webhook', {
        data: {},
      })

      // THEN: User created with the email/name resolved from the prior code step.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.userId).toBeTruthy()

      const rows = await executeQuery(
        `SELECT name FROM ${usersTable()} WHERE email = 'generated@example.com'`
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].name).toBe('Generated User')
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-004: the password an automation opens an account with reads as three stars wherever its run is read, by whoever started it and by an administrator, in the data that started it and in every step, for a run recorded before too',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      playwright,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the workshop, Claire (admin) and Yanis (member)
          const runs = sqlFor(engine).sys('automation_runs')
          const steps = sqlFor(engine).sys('automation_run_steps')
          const { url } = await startServerWithSchema(newcomersApp, {
            ...bootNaming(engine),
            env: { MCP_ENABLED: 'true' },
          })
          await createAuthenticatedAdmin(CLAIRE)
          const { key } = await createApiKey({ name: 'claire-ai-client' })
          await mcpClient.connect('http', asApiKey(key))
          await createAuthenticatedMember(YANIS)

          // WHEN: Yanis opens an account by hand with the password he types, and another with
          // one a step makes up
          const lea = { name: 'Léa Fontaine', email: mailpit.email(`lea-${engine}`) }
          const hugo = { name: 'Hugo Bernard', email: mailpit.email(`hugo-${engine}`) }
          const typed = { ...lea, password: CHOSEN_PASSWORD }
          const byHand = await request.post('/api/automations/open-by-hand/trigger', {
            data: typed,
          })
          const madeUp = await request.post('/api/automations/open-made-up/trigger', {
            data: hugo,
          })
          const { id: handRun } = (await byHand.json()) as { readonly id: string }
          const { id: madeUpRun } = (await madeUp.json()) as { readonly id: string }

          // THEN (control): each newcomer signs in with the password, and was written it
          for (const { email } of [lea, hugo]) {
            expect(await signInStatus(playwright, url, email, CHOSEN_PASSWORD)).toBe(200)
            const letter = await mailpit.waitForEmail((mail) => mail.To[0]?.Address === email)
            expect(letter.Text).toContain(CHOSEN_PASSWORD)
          }

          // AND: nothing Yanis or Claire reads of the two runs shows it, and neither does the database
          const readEverywhere = async (): Promise<Record<string, string>> => {
            const readers = [
              { who: 'the starter', as: YANIS, doors: ['/api/automations/runs'] },
              {
                who: 'an admin',
                as: CLAIRE,
                doors: ['/api/automations/runs', '/api/admin/automations/runs'],
              },
            ]
            const read: Record<string, string> = {}
            for (const { who, as, doors } of readers) {
              await signIn(as)
              for (const [run, id] of [
                ['typed', handRun],
                ['made up', madeUpRun],
              ] as const) {
                for (const [at, text] of Object.entries(await historyOf(request, doors, id))) {
                  read[`${who}, ${run}, ${at}`] = text
                }
              }
            }
            for (const [at, text] of Object.entries(await rawHistoryOf(mcpClient))) {
              read[`an admin's AI client, ${at}`] = text
            }
            return read
          }
          const showing = (places: Record<string, string>): readonly string[] =>
            Object.entries(places)
              .filter(([, text]) => text.includes(CHOSEN_PASSWORD))
              .map(([place]) => place)
          const places = await readEverywhere()
          const stored = {
            'the runs on file': JSON.stringify((await executeQuery(`SELECT * FROM ${runs}`)).rows),
            'the steps on file': JSON.stringify(
              (await executeQuery(`SELECT * FROM ${steps}`)).rows
            ),
          }
          const all = { ...places, ...stored }
          expect(
            Object.entries(all).filter(
              ([, text]) => !text.includes(lea.email) && !text.includes(hugo.email)
            )
          ).toEqual([])
          expect(showing(all)).toEqual([])

          // AND: an administrator reads that a password was set
          expect(places['an admin, typed, /api/admin/automations/runs/{id}']).toContain(
            '"password":"***"'
          )

          // WHEN: the run by hand is stored with its values whole
          const before = { input: typed, body: typed }
          await executeQuery(
            `UPDATE ${runs} SET trigger_data = ${lit(JSON.stringify(before))} WHERE id = ${lit(handRun)}`
          )
          await executeQuery(
            `UPDATE ${steps} SET input = ${lit(JSON.stringify(typed))} WHERE run_id = ${lit(handRun)} AND action_name = 'openAccount'`
          )
          const body = `Your first password is ${CHOSEN_PASSWORD}`
          await executeQuery(
            `UPDATE ${steps} SET input = ${lit(JSON.stringify({ to: lea.email, subject: 'Welcome', body }))} WHERE run_id = ${lit(handRun)} AND action_name = 'welcome'`
          )

          // THEN: nobody is shown it either
          expect(showing(await readEverywhere())).toEqual([])
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-005: a replay opens the account with the password that started the run, and never one whose password is the three stars the history shows: it says the password is not kept and opens none',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      playwright,
      executeQuery,
      mailpit,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: two runs that failed, since the address each was given had an account: one
          // was sent the password, a step of the other made it up
          const users = sqlFor(engine).auth('user')
          const { url } = await startServerWithSchema(newcomersApp, bootNaming(engine))
          await createAuthenticatedAdmin(CLAIRE)
          const lea = { name: 'Léa Fontaine', email: mailpit.email(`lea-again-${engine}`) }
          const hugo = { name: 'Hugo Bernard', email: mailpit.email(`hugo-again-${engine}`) }
          for (const { email } of [lea, hugo]) {
            await createAuthenticatedMember({ email, password: YANIS.password })
          }
          await signIn(CLAIRE)
          const asSent = await request.post('/api/automations/open-as-sent/webhook', {
            data: { ...lea, password: CHOSEN_PASSWORD },
          })
          const madeUp = await request.post('/api/automations/open-made-up/trigger', {
            data: hugo,
          })
          const { id: sentRun } = (await asSent.json()) as { readonly id: string }
          const { id: madeUpRun } = (await madeUp.json()) as { readonly id: string }

          for (const id of [sentRun, madeUpRun]) {
            const run = await request.get(`/api/automations/runs/${id}`)
            expect(await run.json()).toMatchObject({ status: 'failed' })
          }

          // WHEN: both addresses are free again, and Claire replays both runs
          await executeQuery(
            `DELETE FROM ${users} WHERE email IN (${lit(lea.email)}, ${lit(hugo.email)})`
          )
          const failed = await (await request.get(`/api/automations/runs/${sentRun}`)).text()
          const sent = await replayed(request, sentRun)
          const made = await replayed(request, madeUpRun)

          // THEN: the password that was sent opens the account, and neither run shows it
          expect(sent.status).toBe('completed')
          expect(await signInStatus(playwright, url, lea.email, CHOSEN_PASSWORD)).toBe(200)
          for (const text of [failed, sent.text]) {
            expect(text).toContain(lea.email)
            expect(text).not.toContain(CHOSEN_PASSWORD)
          }

          // AND: the password a step made up is not kept, so the replay says so and opens none
          expect(made.status).toBe('failed')
          expect(made.text).toMatch(/password[^"]*not kept/i)
          const opened = await executeQuery(
            `SELECT email FROM ${users} WHERE email = ${lit(hugo.email)}`
          )
          expect(opened.rows).toEqual([])
          expect(await signInStatus(playwright, url, hugo.email, '***')).toBe(401)
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-006: after a wait, the steps send what the run really held, so the letter written before it carries the password that opened the account, and the history shows three stars while the run waits and after',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: an account opened with a password a step made up and another renamed, the
          // letter that quotes it already written, and the run waiting for Claire
          const { url } = await startServerWithSchema(lettersApp, {
            ...bootNaming(engine),
            env: { MCP_ENABLED: 'true' },
          })
          await createAuthenticatedAdmin(CLAIRE)
          const { key } = await createApiKey({ name: 'claire-ai-client' })
          await mcpClient.connect('http', asApiKey(key))
          // WHEN: Claire reads the waiting run, then approves it
          // THEN: the letter carries the password, and the history shows three stars before and after
          await expectLetterAfterAWait(
            { request, playwright, executeQuery, mailpit, mcpClient, url },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-007: a replayed step that would read a value the history replaced does not run and says the value is not kept, so nobody is written three stars for a password, while the steps that read none of them run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      executeQuery,
      mailpit,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: a run that opened Hugo's account with a password a step made up, then failed
          // on his badge, before the letter that quotes the password was sent
          const { url } = await startServerWithSchema(lettersApp, bootNaming(engine))
          await createAuthenticatedAdmin(CLAIRE)
          // WHEN: Claire replays the run
          // THEN: the step that needs the password fails and says why, and the others run
          await expectReplayWithoutThePassword(
            { request, playwright, executeQuery, mailpit, url },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-008: the data that started a run shows three stars for the password an account was opened with, when a step renamed it, a script or an agent opened the account, or an agent holds the call, and a replay still has the real one',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
      ai,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the workshop, where the badge of each newcomer is already given
          const { url } = await startServerWithSchema(lettersApp, {
            ...bootNaming(engine),
            env: { MCP_ENABLED: 'true' },
          })
          await createAuthenticatedAdmin(CLAIRE)
          const { key } = await createApiKey({ name: 'claire-ai-client' })
          await mcpClient.connect('http', asApiKey(key))
          // WHEN: accounts are opened through a renamed value, a script, an agent and a held call
          // THEN: the starting data of each run shows three stars, and a replay still opens the account
          await expectStartingDataHidesThePassword(
            { request, playwright, executeQuery, mailpit, mcpClient, ai, url },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-009: whoever starts an automation by hand or from an AI client is answered three stars for the password it opened an account with, while an answer its author wrote for a calling system carries it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      playwright,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      // GIVEN: an automation that makes a password up and ends by quoting it, Claire (admin),
      // her AI client, and Yanis (member)
      const { url } = await startServerWithSchema(lettersApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin(CLAIRE)
      const { key } = await createApiKey({ name: 'claire-ai-client' })
      await mcpClient.connect('http', asApiKey(key))
      // WHEN: Claire, her AI client and Yanis start it, and another system calls the webhook
      // THEN: each person is answered three stars, and the calling system its password
      await expectAnswersHideThePassword({
        request,
        createAuthenticatedMember,
        signIn,
        playwright,
        mailpit,
        mcpClient,
        url,
      })
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-010: a password that itself contains three stars opens the account and is hidden like any other, and a name that contains them is passed on as it is',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      // GIVEN: the workshop, and a newcomer whose own password and name contain three stars
      const { url } = await startServerWithSchema(lettersApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin(CLAIRE)
      const { key } = await createApiKey({ name: 'claire-ai-client' })
      await mcpClient.connect('http', asApiKey(key))
      // WHEN: the account is opened
      // THEN: she signs in with that password, it is hidden, and her name is passed on as it is
      await expectStarsOfHerOwn({ request, playwright, mailpit, mcpClient, url })
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-011: a password made of one plain word is hidden in the middle of a sentence too, wherever the run is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      mailpit,
      mcpClient,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: the workshop, and a newcomer whose password is a plain word
      const { url } = await startServerWithSchema(lettersApp, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin(CLAIRE)
      const { key } = await createApiKey({ name: 'claire-ai-client' })
      await mcpClient.connect('http', asApiKey(key))
      // WHEN: the account is opened and a step quotes the word in a sentence
      // THEN: the sentence shows three stars wherever the run is read
      await expectPlainWordHidden({ request, playwright, mailpit, mcpClient, executeQuery, url })
    }
  )
})

/** What started a run is hidden, but for its email address, until the run says its password (-012). */
const expectUnsaidRunHidesWhatStartedIt = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    signIn,
    playwright,
    executeQuery,
    mailpit,
    mcpClient,
    createApiKey,
    ai,
  }: Pick<
    Fx,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'signIn'
    | 'playwright'
    | 'executeQuery'
    | 'mailpit'
    | 'mcpClient'
    | 'createApiKey'
    | 'ai'
  >,
  engine: DbEngine
): Promise<void> => {
  // GIVEN: the workshop on a server of its own, a directory that keeps its callers
  // waiting, and Claire, an administrator, with her AI client
  const { sys, auth } = sqlFor(engine)
  const directory = await startDirectory()
  const app = directoryApp(directory.root)
  const boot = (automations = app.automations) =>
    startServerWithSchema(
      { ...app, automations },
      { databaseEngine: engine, mode: 'spawn', env: { MCP_ENABLED: 'true' } }
    )
  const { url } = await boot()
  await createAuthenticatedAdmin(CLAIRE)
  const { key } = await createApiKey({ name: 'claire-ai-client' })
  await mcpClient.connect('http', asApiKey(key))
  const runOf = async (automation: string): Promise<string> => {
    const { rows } = await executeQuery(
      `SELECT r.id FROM ${sys('automation_runs')} r JOIN ${sys('automation_definitions')} d ON d.id = r.automation_id WHERE d.name = ${lit(automation)}`
    )
    expect(rows, automation).toHaveLength(1)
    return String(rows[0]?.['id'])
  }

  // WHEN: another tool sends a password three ways, and a last request opens no account
  const roads = ['join-renamed', 'join-by-script', 'join-by-clerk'] as const
  const emailOf = (road: string) => mailpit.email(`${road}-${engine}`)
  const sentence = `Open the account of ${emailOf('join-by-clerk')} with the password ${CHOSEN_PASSWORD}`
  await ai.seedToolCallResponse(
    sentence,
    [
      {
        name: 'auth.createUser',
        arguments: {
          email: emailOf('join-by-clerk'),
          name: 'Newcomer',
          password: CHOSEN_PASSWORD,
        },
      },
    ],
    { once: true }
  )
  const team = 'Atelier Nord'
  // A password that is an address, under a name that does not say so
  const spare = 'porte.nord@maison.test'
  const sendTo = (road: string, base = url) =>
    request
      .post(`${base}/api/automations/${road}/webhook`, {
        data:
          road === 'join-by-clerk'
            ? { email: emailOf(road), team, request: sentence }
            : {
                email: emailOf(road),
                name: 'Newcomer',
                team,
                ...(road === 'announce-only'
                  ? {}
                  : { first_secret: CHOSEN_PASSWORD, spare_secret: spare }),
              },
      })
      // The server stops while they wait for their answer.
      .then(
        (answer) => answer.status(),
        () => 0
      )
  const unanswered = [...roads, 'announce-only'].map((road) => sendTo(road))
  await expect.poll(directory.calls, { timeout: 30_000 }).toBe(4)

  // THEN (control): the three accounts are open with the password, and the runs go on
  for (const road of roads) {
    const signedIn = await signInStatus(playwright, url, emailOf(road), CHOSEN_PASSWORD)
    expect(signedIn, road).toBe(200)
  }
  const runs: Record<string, string> = {}
  for (const road of [...roads, 'announce-only']) runs[road] = await runOf(road)
  const statusOf = async (id: string) =>
    (
      (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
        status: string
      }
    ).status

  // AND: Claire reads whom each run is about, and neither the password nor the rest of
  // what started it; the run that opens no account is read whole
  const shown = async (): Promise<Record<string, unknown>> => {
    const read: Record<string, unknown> = {}
    for (const [road, id] of Object.entries(runs)) {
      const everywhere = await readByAdmin(request, mcpClient, id)
      const one = await (await request.get(`/api/automations/runs/${id}`)).text()
      read[road] = {
        status: await statusOf(id),
        email: one.includes(emailOf(road)),
        team: one.includes(team),
        password: [CHOSEN_PASSWORD, spare].some((each) => everywhere.includes(each)),
      }
    }
    return read
  }
  const goingOn = await shown()
  expect(goingOn).toEqual({
    'join-renamed': shownByItsEmailAlone('running'),
    'join-by-script': shownByItsEmailAlone('running'),
    'join-by-clerk': shownByItsEmailAlone('running'),
    'announce-only': shownWhole('running'),
  })

  // WHEN: one is closed by the sweep of the runs past their timeout, then the server
  // stops and starts again
  const longAgo = engine === 'sqlite' ? `${Date.now() - 7_200_000}` : `now() - INTERVAL '2 hours'`
  await executeQuery(
    `UPDATE ${sys('automation_runs')} SET started_at = ${longAgo} WHERE id = ${lit(runs['join-by-script']!)}`
  )
  const swept = await request.post('/api/internal/automations/reap-interrupted', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(await swept.json()).toMatchObject({ stuck: [runs['join-by-script']] })
  await boot()
  await Promise.all(unanswered)
  await signIn(CLAIRE)
  await mcpClient.connect('http', asApiKey(key))

  // THEN: the runs that were cut short read the same way
  expect(await shown()).toEqual({
    'join-renamed': shownByItsEmailAlone('failed'),
    'join-by-script': shownByItsEmailAlone('timed-out'),
    'join-by-clerk': shownByItsEmailAlone('failed'),
    'announce-only': shownWhole('failed'),
  })

  // AND (control): what is stored is left as it was received
  expect(await keptOf(executeQuery, engine, runs['join-by-script']!)).toContain(CHOSEN_PASSWORD)

  // WHEN: the directory answers, and the same request is sent once the address is free
  directory.answer(200)
  await executeQuery(`DELETE FROM ${auth('user')} WHERE email = ${lit(emailOf('join-by-script'))}`)
  const sentAgain = await request.post('/api/automations/join-by-script/webhook', {
    data: {
      email: emailOf('join-by-script'),
      name: 'Newcomer',
      team,
      first_secret: CHOSEN_PASSWORD,
    },
  })
  const { id: ended } = (await sentAgain.json()) as { readonly id: string }

  // THEN: a run that went to its end has said which value it was, and the rest is read
  const over = await (await request.get(`/api/automations/runs/${ended}`)).text()
  expect(over).toContain('"status":"completed"')
  expect(over).toContain(team)
  expect(over).not.toContain(CHOSEN_PASSWORD)

  // WHEN: the script's run is stored whole, to its end, and its automation then left the
  // configuration
  await executeQuery(
    `UPDATE ${sys('automation_runs')} SET status = 'completed', error = NULL, handed_values = NULL WHERE id = ${lit(runs['join-by-script']!)}`
  )
  const recorded = (await shown())['join-by-script']
  await boot(app.automations.filter(({ name }) => name !== 'join-by-script'))
  await signIn(CLAIRE)
  await mcpClient.connect('http', asApiKey(key))
  const undeclared = (await shown())['join-by-script']

  // THEN: it reads the same way, before and after
  expect({ recorded, undeclared }).toEqual({
    recorded: shownByItsEmailAlone('completed'),
    undeclared: shownByItsEmailAlone('completed'),
  })
  directory.stop()
}

/** An error quoting the password reads as three stars in the emails, the summary and the connections (-013). */
const expectToldErrorsHideThePassword = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    signIn,
    executeQuery,
    mailpit,
  }: Pick<
    Fx,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'signIn'
    | 'executeQuery'
    | 'mailpit'
  >,
  engine: DbEngine
): Promise<void> => {
  // GIVEN: the workshop, whose directory refuses every newcomer, and Claire
  const { sys } = sqlFor(engine)
  const directory = await startDirectory()
  directory.answer(422)
  const boot = () =>
    startServerWithSchema(directoryApp(directory.root), {
      databaseEngine: engine,
      mode: 'spawn',
    })
  await boot()
  const claire = { ...CLAIRE, email: mailpit.email(`claire-${engine}`) }
  await createAuthenticatedAdmin(claire)

  // AND: two runs that opened an account and failed on the directory, stored with the directory's
  // answer whole
  for (const who of ['lea', 'hugo']) {
    await request.post('/api/automations/join-as-sent/webhook', {
      data: {
        email: mailpit.email(`${who}-${engine}`),
        name: 'Newcomer',
        password: CHOSEN_PASSWORD,
      },
    })
  }
  const said = `HTTP 422: the password ${CHOSEN_PASSWORD} was used before`
  await executeQuery(`UPDATE ${sys('automation_runs')} SET error = ${lit(said)}`)
  await executeQuery(
    `UPDATE ${sys('automation_run_steps')} SET error = ${lit(said)} WHERE action_name = 'tellDirectory'`
  )
  await boot()
  await signIn(claire)

  // WHEN: the hourly email and the weekly summary leave, and Claire opens the
  // connections page
  const rollUp = await request.post('/api/internal/notifications/automation-rollup', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(await rollUp.json()).toMatchObject({ sent: true })
  const { digest } = await runWeeklyDigest(request)
  const letterAbout = async (subject: RegExp) =>
    (
      await mailpit.waitForEmail(
        (mail) => mail.To[0]?.Address === claire.email && subject.test(mail.Subject)
      )
    ).Text
  const listed = await request.get('/api/admin/connections')
  const { connections } = (await listed.json()) as {
    readonly connections: ReadonlyArray<{
      readonly id: string
      readonly lastError: unknown
    }>
  }
  const detail = await request.get(`/api/admin/connections/${connections[0]?.id}`)

  // THEN: each says what the directory answered, and none shows the password
  const places: Record<string, string> = {
    'the hourly email': await letterAbout(/failures in the last hour/),
    'the weekly summary': JSON.stringify(digest.automations.topFailing),
    'the weekly email': await letterAbout(/weekly summary/i),
    'the connections': JSON.stringify(connections),
    'the connection': await detail.text(),
  }
  const quoting = (text: string) =>
    Object.entries(places)
      .filter(([, shown]) => shown.replaceAll(/\s+/g, ' ').includes(text))
      .map(([place]) => place)
  expect({
    password: quoting(CHOSEN_PASSWORD),
    sentence: quoting('the password *** was used before'),
  }).toEqual({ password: [], sentence: Object.keys(places) })
  directory.stop()
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-CREATE-USER: the whole story', () => {
  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTO-AUTH-CREATEUSER-REGRESSION: user can complete full create user workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      playwright,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
      ai,
    }) => {
      test.setTimeout(300_000)
      const app = {
        ...newcomersApp,
        automations: [
          ...newcomersApp.automations,
          {
            name: 'create-user',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'createAccount',
                type: 'auth' as const,
                operator: 'createUser' as const,
                props: {
                  email: '{{trigger.data.email}}',
                  name: '{{trigger.data.name}}',
                  password: '{{trigger.data.password}}',
                },
              },
              respondWithStepOutput('{{steps.createAccount}}'),
            ],
          },
        ],
      }
      const { url } = await startServerWithSchema(app, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin(CLAIRE)

      await test.step('APP-AUTO-AUTH-CREATEUSER-001: provisions new user', async () => {
        const response = await request.post('/api/automations/create-user/webhook', {
          data: { email: 'new@example.com', name: 'New User', password: 'TempPass123!' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.userId).toBeTruthy()

        const rows = await executeQuery(`SELECT name FROM auth."user" WHERE email = $1`, [
          'new@example.com',
        ])
        expect(rows.rows).toHaveLength(1)
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-002: fails on duplicate email', async () => {
        const response = await request.post('/api/automations/create-user/webhook', {
          data: { email: 'new@example.com', name: 'Duplicate', password: 'TempPass123!' },
        })
        expect(response.status()).toBe(500)
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-003: resolves template variables in props', async () => {
        // Template variables resolve correctly — the entire automation above uses
        // {{trigger.data.*}} which was already validated in step 001
        const response = await request.post('/api/automations/create-user/webhook', {
          data: { email: 'template-test@example.com', name: 'Template User', password: 'Pass123!' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.userId).toBeTruthy()
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-004: the password reads as three stars wherever the run is read, for a run recorded before too', async () => {
        const { key } = await createApiKey({ name: 'claire-ai-client' })
        await mcpClient.connect('http', asApiKey(key))
        await createAuthenticatedMember(YANIS)
        const lea = { name: 'Léa Fontaine', email: mailpit.email('lea-regression') }
        const hugo = { name: 'Hugo Bernard', email: mailpit.email('hugo-regression') }
        const typed = { ...lea, password: CHOSEN_PASSWORD }
        const byHand = await request.post('/api/automations/open-by-hand/trigger', { data: typed })
        const madeUp = await request.post('/api/automations/open-made-up/trigger', { data: hugo })
        const { id: handRun } = (await byHand.json()) as { readonly id: string }
        const { id: madeUpRun } = (await madeUp.json()) as { readonly id: string }
        expect(await signInStatus(playwright, url, hugo.email, CHOSEN_PASSWORD)).toBe(200)
        const letter = await mailpit.waitForEmail((mail) => mail.To[0]?.Address === lea.email)
        expect(letter.Text).toContain(CHOSEN_PASSWORD)

        const starterDoor = ['/api/automations/runs']
        const asStarter = JSON.stringify([
          await historyOf(request, starterDoor, handRun),
          await historyOf(request, starterDoor, madeUpRun),
        ])
        await signIn(CLAIRE)
        const adminDoors = [...starterDoor, '/api/admin/automations/runs']
        const asAdmin = await historyOf(request, adminDoors, handRun)
        const raw = await rawHistoryOf(mcpClient)
        const kept = await executeQuery('SELECT input, output FROM system.automation_run_steps')
        for (const text of [asStarter, ...Object.values(asAdmin), ...Object.values(raw)]) {
          expect(text).toContain(lea.email)
          expect(text).not.toContain(CHOSEN_PASSWORD)
        }
        expect(JSON.stringify(kept.rows)).not.toContain(CHOSEN_PASSWORD)
        expect(asAdmin['/api/admin/automations/runs/{id}']).toContain('"password":"***"')

        // A run stored with its values whole
        const before = JSON.stringify({ input: typed, body: typed })
        await executeQuery(
          `UPDATE system.automation_runs SET trigger_data = ${lit(before)} WHERE id = ${lit(handRun)}`
        )
        await executeQuery(
          `UPDATE system.automation_run_steps SET input = ${lit(JSON.stringify(typed))} WHERE run_id = ${lit(handRun)} AND action_name = 'openAccount'`
        )
        const shown = [await historyOf(request, adminDoors, handRun), await rawHistoryOf(mcpClient)]
        expect(JSON.stringify(shown)).not.toContain(CHOSEN_PASSWORD)
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-005: a replay opens the account with the password that was sent, and none with one a step made up', async () => {
        const nora = { name: 'Nora Petit', email: mailpit.email('nora-regression') }
        const paul = { name: 'Paul Garnier', email: mailpit.email('paul-regression') }
        for (const { email } of [nora, paul]) {
          await createAuthenticatedMember({ email, password: YANIS.password })
        }
        await signIn(CLAIRE)
        const asSent = await request.post('/api/automations/open-as-sent/webhook', {
          data: { ...nora, password: CHOSEN_PASSWORD },
        })
        const madeUp = await request.post('/api/automations/open-made-up/trigger', { data: paul })
        const { id: sentRun } = (await asSent.json()) as { readonly id: string }
        const { id: madeUpRun } = (await madeUp.json()) as { readonly id: string }
        await executeQuery(
          `DELETE FROM auth."user" WHERE email IN (${lit(nora.email)}, ${lit(paul.email)})`
        )

        const sent = await replayed(request, sentRun)
        const made = await replayed(request, madeUpRun)
        expect(sent.status).toBe('completed')
        expect(sent.text).not.toContain(CHOSEN_PASSWORD)
        expect(await signInStatus(playwright, url, nora.email, CHOSEN_PASSWORD)).toBe(200)
        expect(made.status).toBe('failed')
        expect(made.text).toMatch(/password[^"]*not kept/i)
        expect(await signInStatus(playwright, url, paul.email, '***')).toBe(401)
      })

      // ── Story: the letters and the badges of the workshop, one boot for the six steps
      const letters = await startServerWithSchema(lettersApp, {
        env: { MCP_ENABLED: 'true' },
        freshDatabase: true,
      })
      await createAuthenticatedAdmin(CLAIRE)
      const { key: lettersKey } = await createApiKey({ name: 'claire-ai-client' })
      await mcpClient.connect('http', asApiKey(lettersKey))

      await test.step('APP-AUTO-AUTH-CREATEUSER-006: after a wait the letters carry the password the run held', async () => {
        await expectLetterAfterAWait(
          { request, playwright, executeQuery, mailpit, mcpClient, url: letters.url },
          'postgres'
        )
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-007: a replayed step that would read the password does not run', async () => {
        await expectReplayWithoutThePassword(
          { request, playwright, executeQuery, mailpit, url: letters.url },
          'postgres'
        )
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-008: the data that started a run hides the password on every road', async () => {
        await expectStartingDataHidesThePassword(
          { request, playwright, executeQuery, mailpit, mcpClient, ai, url: letters.url },
          'postgres'
        )
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-009: whoever starts the run is answered three stars for the password', async () => {
        await expectAnswersHideThePassword({
          request,
          createAuthenticatedMember,
          signIn,
          playwright,
          mailpit,
          mcpClient,
          url: letters.url,
        })
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-010: a password and a name with three stars of their own are used', async () => {
        await expectStarsOfHerOwn({ request, playwright, mailpit, mcpClient, url: letters.url })
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-011: a password that is a plain word is hidden in a sentence', async () => {
        await expectPlainWordHidden({
          request,
          playwright,
          mailpit,
          mcpClient,
          executeQuery,
          url: letters.url,
        })
      })

      // ── Story: the runs that hide more than the password, each on an app of its own
      const story = {
        request,
        createAuthenticatedAdmin,
        signIn,
        playwright,
        executeQuery,
        mailpit,
        mcpClient,
        createApiKey,
        ai,
      }

      // FIRST of the five: its server stops on calls that wait for an answer, and each boot
      // before it multiplies by three how often the fixture sends such a call again.
      await test.step('APP-AUTO-AUTH-CREATEUSER-012: a run that has not said its password shows its address and no other text that started it', async () => {
        await expectUnsaidRunHidesWhatStartedIt(
          { ...story, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
          'postgres'
        )
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-013: an error reads as three stars in the emails, the summary and the connections', async () => {
        await expectToldErrorsHideThePassword(
          { ...story, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
          'postgres'
        )
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-014: a past run is read by every configuration the app has started with', async () => {
        await expectPastRunsReadByEveryRelease(
          { ...story, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
          'postgres'
        )
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-015: a run that failed before it opened the account shows its address and no other text it was sent', async () => {
        await expectEarlyEndsHideWhatWasSent(
          { ...story, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
          'postgres'
        )
      })

      // One boot for the two steps that read what a failure is told as
      const refusing = await openRefusingWorkshop(
        { ...story, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
        'postgres'
      )

      await test.step('APP-AUTO-AUTH-CREATEUSER-016: what is told of a run as it fails reads as the page of the run does', async () => {
        await expectFailuresToldAsTheirPageShows(story, 'postgres', refusing)
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-017: the run of a past failure handler reads as the run it tells', async () => {
        await expectPastHandlersReadAsTheRunTheyTell(story, 'postgres')
      })

      // One boot for every step of the letters written before the account is open (-018 to -023)
      const place = await openLettersFirst(
        { ...story, startServerWithSchema: freshOnFirstBoot(startServerWithSchema) },
        'postgres'
      )

      await test.step('APP-AUTO-AUTH-CREATEUSER-018: a run whose starting data is too large to keep shows three stars for every text', async () => {
        await expectDataNotKeptHidesEveryText(story, 'postgres', place)
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-019: a past run recorded without its starting data shows three stars for every text', async () => {
        await expectPastRunWithoutItsDataHidesEveryText(story, 'postgres')
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-020: a run that opens no account is read whole, whatever its size', async () => {
        await expectNoAccountReadsWhole(story, 'postgres')
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-021: what an approval request asks reads as the page of its run does', async () => {
        await expectRequestsReadAsTheirRun(story, 'postgres', place)
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-022: a run that another run started hides what that one hides', async () => {
        await expectStartedRunsReadAsTheOneThatStartedThem(story, 'postgres')
      })

      await test.step('APP-AUTO-AUTH-CREATEUSER-023: the answer to whoever starts a run reads as the page of the run does', async () => {
        await expectAnswersReadAsTheirPage(story, 'postgres')
      })
    }
  )
})

/** After a wait, the letters carry the password the run held, and the history hides it. */
const expectLetterAfterAWait = async (
  {
    request,
    playwright,
    executeQuery,
    mailpit,
    mcpClient,
    url,
  }: Pick<Fx, 'request' | 'playwright' | 'executeQuery' | 'mailpit' | 'mcpClient'> & {
    readonly url: string
  },
  engine: DbEngine
): Promise<void> => {
  const lea = { name: 'Léa Fontaine', email: mailpit.email(`lea-waits-${engine}`) }
  const started = await request.post('/api/automations/open-on-approval/trigger', {
    data: lea,
  })
  const { id: run } = (await started.json()) as { readonly id: string }
  const waiting = await executeQuery(
    `SELECT id FROM ${sqlFor(engine).sys('automation_approval_requests')} WHERE run_id = ${lit(run)}`
  )
  expect(waiting.rows).toHaveLength(1)
  expect(await signInStatus(playwright, url, lea.email, CHOSEN_PASSWORD)).toBe(200)

  // THEN: nobody reads the password in the run that waits
  const whileWaiting = await readByAdmin(request, mcpClient, run)
  expect(whileWaiting).toContain(lea.email)
  expect(whileWaiting).not.toContain(CHOSEN_PASSWORD)

  // WHEN: Claire approves it
  const approved = await request.post(
    `/api/automations/runs/${run}/approvals/${String(waiting.rows[0]?.['id'])}/approve`
  )
  expect(approved.status()).toBe(200)

  // THEN: both letters carry the password that opens the account
  for (const subject of ['Welcome', 'Reminder']) {
    const letter = await mailpit.waitForEmail(
      (mail) => mail.To[0]?.Address === lea.email && mail.Subject === subject
    )
    expect(letter.Text).toContain(CHOSEN_PASSWORD)
    expect(letter.Text).not.toContain('***')
  }

  // AND: once the run is over, neither its readers nor the database hold it
  await expect
    .poll(async () =>
      (await request.get(`/api/automations/runs/${run}`))
        .json()
        .then((read: { readonly status?: unknown }) => read.status)
    )
    .toBe('completed')
  expect(await readByAdmin(request, mcpClient, run)).not.toContain(CHOSEN_PASSWORD)
  expect(await keptOf(executeQuery, engine, run)).not.toContain(CHOSEN_PASSWORD)
}

/** A replayed step that would read the password does not run, and the others do. */
const expectReplayWithoutThePassword = async (
  {
    request,
    playwright,
    executeQuery,
    mailpit,
    url,
  }: Pick<Fx, 'request' | 'playwright' | 'executeQuery' | 'mailpit'> & { readonly url: string },
  engine: DbEngine
): Promise<void> => {
  const hugo = { name: 'Hugo Bernard', email: mailpit.email(`hugo-badge-${engine}`) }
  await executeQuery(`INSERT INTO badges (holder) VALUES (${lit(hugo.email)})`)
  const started = await request.post('/api/automations/open-then-badge/trigger', {
    data: hugo,
  })
  const { id: run } = (await started.json()) as { readonly id: string }
  const failed = await request.get(`/api/automations/runs/${run}`)
  expect(await failed.json()).toMatchObject({ status: 'failed' })
  expect(await signInStatus(playwright, url, hugo.email, CHOSEN_PASSWORD)).toBe(200)

  // WHEN: the badge is free again, and Claire replays the run
  await executeQuery(`DELETE FROM badges WHERE holder = ${lit(hugo.email)}`)
  const again = await replayed(request, run)

  // THEN (control): the step that reads no password ran
  const badges = await executeQuery('SELECT holder FROM badges')
  expect(badges.rows).toEqual([{ holder: hugo.email }])

  // AND: the letter did not leave, and the run says why
  expect(again.status).toBe('failed')
  expect(again.text).toMatch(/not kept in the history/i)
  expect((await mailpit.getEmails()).filter((mail) => mail.To[0]?.Address === hugo.email)).toEqual(
    []
  )
}

/** The data that started a run hides the password, whichever step opened the account. */
const expectStartingDataHidesThePassword = async (
  {
    request,
    playwright,
    executeQuery,
    mailpit,
    mcpClient,
    ai,
    url,
  }: Pick<Fx, 'request' | 'playwright' | 'executeQuery' | 'mailpit' | 'mcpClient' | 'ai'> & {
    readonly url: string
  },
  engine: DbEngine
): Promise<void> => {
  // WHEN: another tool sends a password three ways, each run failing on the badge
  const roads = ['open-renamed', 'open-by-script', 'open-by-clerk']
  const shown: Record<string, boolean> = {}
  for (const road of roads) {
    const email = mailpit.email(`${road}-${engine}`)
    const asked = `Open the account of ${email} with the password ${CHOSEN_PASSWORD}`
    await ai.seedToolCallResponse(
      asked,
      [
        {
          name: 'auth.createUser',
          arguments: { email, name: 'Newcomer', password: CHOSEN_PASSWORD },
        },
      ],
      { once: true }
    )
    await executeQuery(`INSERT INTO badges (holder) VALUES (${lit(email)})`)
    const sent = await request.post(`/api/automations/${road}/webhook`, {
      data:
        road === 'open-by-clerk'
          ? { email, request: asked }
          : { email, name: 'Newcomer', password: CHOSEN_PASSWORD },
    })
    const { id } = (await sent.json()) as { readonly id: string }

    // THEN (control): the account opened with the real password, and the run failed after
    expect(await signInStatus(playwright, url, email, CHOSEN_PASSWORD), road).toBe(200)
    const run = await (await request.get(`/api/automations/runs/${id}`)).json()
    expect(run, road).toMatchObject({ status: 'failed' })
    const read = await readByAdmin(request, mcpClient, id)
    expect(read, road).toContain(email)
    shown[road] = read.includes(CHOSEN_PASSWORD)
  }

  // AND: no reader finds it in the data that started a run, or in a step
  expect(shown).toEqual(Object.fromEntries(roads.map((road) => [road, false])))

  // WHEN: the address of the renamed one is free again, and Claire replays its run
  const renamed = mailpit.email(`open-renamed-${engine}`)
  await executeQuery(`DELETE FROM badges WHERE holder = ${lit(renamed)}`)
  const { items } = (await (
    await request.get('/api/admin/automations/runs?automationName=open-renamed')
  ).json()) as { readonly items: ReadonlyArray<{ readonly id: string }> }
  const again = await replayed(request, String(items[0]?.id))

  // THEN: it goes to its end, and shows no password
  expect(again.status).toBe('completed')
  expect(again.text).not.toContain(CHOSEN_PASSWORD)

  // WHEN: an agent that waits for approval is asked the same
  const paul = mailpit.email(`registrar-${engine}`)
  const request_ = `Open the account of ${paul} with the password ${CHOSEN_PASSWORD}`
  await ai.seedToolCallResponse(
    request_,
    [
      {
        name: 'auth.createUser',
        arguments: { email: paul, name: 'Paul Garnier', password: CHOSEN_PASSWORD },
      },
    ],
    { once: true }
  )
  const held = await request.post('/api/automations/open-by-registrar/webhook', {
    data: { request: request_ },
  })
  const { id: heldRun } = (await held.json()) as { readonly id: string }

  // THEN: the run is over, and neither its readers nor its rows hold the password
  const read = await readByAdmin(request, mcpClient, heldRun)
  expect(read).toContain(paul)
  expect(read).not.toContain(CHOSEN_PASSWORD)
  expect(await keptOf(executeQuery, engine, heldRun)).not.toContain(CHOSEN_PASSWORD)

  // AND (control): the call Claire approves opens the account with it
  const waiting = await executeQuery(
    `SELECT id FROM ${sqlFor(engine).sys('automation_approval_requests')} WHERE status = 'pending'`
  )
  const approved = await request.post(
    `/api/agents/newcomer-registrar/approvals/${String(waiting.rows[0]?.['id'])}/approve`
  )
  expect(approved.status()).toBe(200)
  expect(await signInStatus(playwright, url, paul, CHOSEN_PASSWORD)).toBe(200)
}

/** Who starts a run is answered three stars, and a calling system what the author wrote. */
const expectAnswersHideThePassword = async ({
  request,
  createAuthenticatedMember,
  signIn,
  playwright,
  mailpit,
  mcpClient,
  url,
}: Pick<
  Fx,
  'request' | 'createAuthenticatedMember' | 'signIn' | 'playwright' | 'mailpit' | 'mcpClient'
> & { readonly url: string }): Promise<void> => {
  await createAuthenticatedMember(YANIS)
  const newcomer = (who: string) => ({ name: 'Newcomer', email: mailpit.email(who) })

  // WHEN: Yanis, then Claire, starts it by hand, and Claire's AI client does
  const answers: Record<string, string> = {}
  for (const [who, person] of [
    ['a-member', YANIS],
    ['an-admin', CLAIRE],
  ] as const) {
    await signIn(person)
    const answer = await request.post('/api/automations/open-and-tell/trigger', {
      data: newcomer(who),
    })
    expect(answer.status()).toBe(200)
    answers[who] = await answer.text()
  }
  answers['an-ai-client'] = JSON.stringify(
    await mcpClient.callTool('maison_automation_open-and-tell', newcomer('an-ai-client'))
  )

  // THEN: each account is opened with the password, and each answer hides it
  for (const [who, text] of Object.entries(answers)) {
    const { email } = newcomer(who)
    expect(await signInStatus(playwright, url, email, CHOSEN_PASSWORD), who).toBe(200)
    expect(text, who).toContain('The password is ***')
    expect(text, who).not.toContain(CHOSEN_PASSWORD)
  }

  // AND (control): the system that called gets the answer the automation's author wrote
  const system = await request.post('/api/automations/open-and-answer/webhook', {
    data: newcomer('a-system'),
  })
  expect(await system.json()).toMatchObject({ output: CHOSEN_PASSWORD })
}

/** A password and a name that contain three stars are used as they are. */
const expectStarsOfHerOwn = async ({
  request,
  playwright,
  mailpit,
  mcpClient,
  url,
}: Pick<Fx, 'request' | 'playwright' | 'mailpit' | 'mcpClient'> & {
  readonly url: string
}): Promise<void> => {
  const nora = { name: 'Nora *** Petit', email: mailpit.email('nora-stars') }
  const password = 'My***Pass9word'

  // WHEN: another tool sends them
  const sent = await request.post('/api/automations/open-and-write/webhook', {
    data: { ...nora, password },
  })
  const { id: run } = (await sent.json()) as { readonly id: string }

  // THEN: she signs in with it, and the letter carries both as they are
  expect(await signInStatus(playwright, url, nora.email, password)).toBe(200)
  const letter = await mailpit.waitForEmail((mail) => mail.To[0]?.Address === nora.email)
  expect(letter.Subject).toBe('Welcome Nora *** Petit')
  expect(letter.Text).toContain(password)

  // AND: the history hides the password and shows the name
  const read = await readByAdmin(request, mcpClient, run)
  expect(read).toContain('Nora *** Petit')
  expect(read).not.toContain(password)
}

/** A password that is a plain word is hidden in the middle of a sentence. */
const expectPlainWordHidden = async ({
  request,
  playwright,
  mailpit,
  mcpClient,
  executeQuery,
  url,
}: Pick<Fx, 'request' | 'playwright' | 'mailpit' | 'mcpClient' | 'executeQuery'> & {
  readonly url: string
}): Promise<void> => {
  const iris = { name: 'Iris Colin', email: mailpit.email('iris-plain') }
  const password = 'maisonverte'

  // WHEN: a step of the run quotes it in a letter, and the letter is sent
  const sent = await request.post('/api/automations/open-and-write/webhook', {
    data: { ...iris, password },
  })
  const { id: run } = (await sent.json()) as { readonly id: string }

  // THEN (control): she signs in with it, and the letter carries it
  expect(await signInStatus(playwright, url, iris.email, password)).toBe(200)
  const letter = await mailpit.waitForEmail((mail) => mail.To[0]?.Address === iris.email)
  expect(letter.Text).toContain(`Your first password is ${password}`)

  // AND: neither a reader of the run nor its rows hold it, the sentence around it kept
  const read = await readByAdmin(request, mcpClient, run)
  expect(read).toContain('Your first password is ***')
  expect(read).not.toContain(password)
  expect(await keptOf(executeQuery, activeDialect(), run)).not.toContain(password)
}

/** An agent of the reception that opens no account, with the one action it may take. */
const sorter = (name: string, action: 'record.read' | 'code.runTypescript') => ({
  ...clerk(name),
  systemPrompt: 'You say which team each request is for.',
  tools: { tables: ['badges'], actions: [action] },
})

/** An automation another tool starts, which takes `actions` and then tells the directory. */
const only = (name: string, ...actions: readonly object[]) => ({
  name,
  trigger: FROM_A_TOOL,
  actions: [...actions, tellDirectory],
})

/**
 * The workshop over two releases, whose directory at `root` is told of each
 * newcomer (-014). In the first, a script opens the accounts, a password comes
 * under one name, and two automations are to go. In the second, the same
 * automations open none, or read the password under another name.
 */
const releasesOf = (root: string) => {
  const app = {
    ...directoryApp(root),
    agents: [sorter('desk-sorter', 'record.read'), sorter('desk-coder', 'code.runTypescript')],
  }
  const kept = [
    only('announce-only'),
    only('sort-requests', script('trim', '{{trigger.data.request}}', '{ asked: p.trim() }'), {
      ...askClerk('desk-sorter'),
    }),
    only('sort-by-coder', askClerk('desk-coder')),
    only('join-by-letter', script('tidy', '{{trigger.data.first_secret}}', '{ pw: p.trim() }'), {
      ...openWith('{{steps.tidy.pw}}'),
      props: {
        email: '{{trigger.data.courriel}}',
        name: 'Newcomer',
        password: '{{steps.tidy.pw}}',
      },
    }),
  ]
  return {
    first: {
      ...app,
      automations: [
        ...kept,
        only('join-changed', openByScript('{{trigger.data.first_secret}}')),
        only('join-moved', openWith('{{trigger.data.first_secret}}')),
        only('join-removed', openByScript('{{trigger.data.first_secret}}')),
        only('announce-removed'),
      ],
    },
    second: {
      ...app,
      automations: [
        ...kept,
        only('join-changed'),
        only('join-moved', openWith('{{trigger.data.password}}')),
      ],
    },
  }
}

/** A run stored whole, to its end, with the steps it kept. */
interface PastRun {
  readonly automation: string
  readonly sent: Readonly<Record<string, unknown>>
  /** How many days ago it ran; just now when it does not say. */
  readonly daysAgo?: number
  readonly step?: { readonly name: string; readonly output: object; readonly logs: object }
}

/** Writes `run` in the history with its values whole, and answers its id. */
const recordPastRun = async (
  executeQuery: Fx['executeQuery'],
  engine: DbEngine,
  { automation, sent, daysAgo = 0, step }: PastRun
): Promise<string> => {
  const { sys } = sqlFor(engine)
  const [run, definition] = [crypto.randomUUID(), crypto.randomUUID()]
  const ranAt = new Date(Date.now() - daysAgo * 86_400_000)
  const at = engine === 'sqlite' ? String(ranAt.getTime()) : lit(ranAt.toISOString())
  const data = lit(JSON.stringify({ input: sent, body: sent }))
  await executeQuery(
    `INSERT INTO ${sys('automation_definitions')} (id, name, trigger, actions, created_at, updated_at)
     SELECT ${lit(definition)}, ${lit(automation)}, '{}', '[]', ${at}, ${at}
     WHERE NOT EXISTS (SELECT 1 FROM ${sys('automation_definitions')} WHERE name = ${lit(automation)})`
  )
  await executeQuery(
    `INSERT INTO ${sys('automation_runs')} (id, automation_id, status, trigger_data, started_at, completed_at, duration_ms, created_at)
     SELECT ${lit(run)}, id, 'completed', ${data}, ${at}, ${at}, 40, ${at}
     FROM ${sys('automation_definitions')} WHERE name = ${lit(automation)}`
  )
  if (step !== undefined) {
    await executeQuery(
      `INSERT INTO ${sys('automation_run_steps')} (id, run_id, action_name, step_index, status, output, logs, started_at, completed_at, duration_ms)
       VALUES (${lit(crypto.randomUUID())}, ${lit(run)}, ${lit(step.name)}, 0, 'completed', ${lit(JSON.stringify(step.output))}, ${lit(JSON.stringify(step.logs))}, ${at}, ${at}, 40)`
    )
  }
  return run
}

/**
 * The workshop where a run may end before it has opened the accounts it was
 * asked for (-015): a badge given first refuses the newcomer, or a script
 * passes over a person who has an account.
 */
const earlyEndsApp = {
  ...lettersApp,
  automations: [
    {
      name: 'badge-then-open',
      trigger: FROM_A_TOOL,
      actions: [
        script('lookUp', '{{trigger.data.team}}', '{ state: "active", team: p }'),
        giveBadge,
        openByScript('{{trigger.data.first_secret}}'),
      ],
    },
    {
      name: 'open-several',
      trigger: FROM_A_TOOL,
      actions: [
        {
          name: 'openAccounts',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { people: '{{trigger.data.people}}' },
            code: `async function execute(context: CodeContext) {
              const given = context.inputData['people']
              const people = typeof given === 'string' ? JSON.parse(given) : given
              for (const { email, first_secret, known } of people) {
                if (known) continue
                await context.actions.auth.createUser({ email, name: 'Newcomer', password: first_secret })
              }
              return { asked: people.length }
            }`,
          },
        },
      ],
    },
  ],
}

/** A past run is read by every configuration the app has started with (-014). */
const expectPastRunsReadByEveryRelease = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    signIn,
    executeQuery,
    mailpit,
    mcpClient,
    createApiKey,
    ai,
  }: Pick<
    Fx,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'signIn'
    | 'executeQuery'
    | 'mailpit'
    | 'mcpClient'
    | 'createApiKey'
    | 'ai'
  >,
  engine: DbEngine
): Promise<void> => {
  // GIVEN: the first release of the workshop, Claire, and the runs it left in the history
  const directory = await startDirectory()
  const { first, second } = releasesOf(directory.root)
  const options = {
    databaseEngine: engine,
    mode: 'spawn' as const,
    env: { MCP_ENABLED: 'true' },
  }
  await startServerWithSchema(first, options)
  await createAuthenticatedAdmin(CLAIRE)
  const { key } = await createApiKey({ name: 'claire-ai-client' })
  const team = 'Atelier Nord'
  const madeUp = 'Cerisier-Pont-88!'
  const emailOf = (road: string) => mailpit.email(`${road}-${engine}`)
  const sentTo = (road: string, more: Readonly<Record<string, unknown>> = {}) => ({
    automation: road,
    sent: { email: emailOf(road), name: 'Newcomer', team, ...more },
  })
  const secret = { first_secret: CHOSEN_PASSWORD }
  const past: Record<string, PastRun> = {
    'changed since': {
      ...sentTo('join-changed', secret),
      step: {
        name: 'openAccount',
        output: { opened: emailOf('join-changed'), spare: madeUp },
        logs: [{ level: 'info', message: `The spare one is ${madeUp}` }],
      },
    },
    'its password moved since': sentTo('join-moved', secret),
    'removed since': sentTo('join-removed', secret),
    'removed since, opened none': sentTo('announce-removed'),
    'opened none': sentTo('announce-only'),
    'a script and an agent, opened none': sentTo('sort-requests', { request: 'A badge' }),
    'an agent that wrote code': sentTo('sort-by-coder', { request: 'A badge' }),
    'before any configuration kept': { ...sentTo('announce-only'), daysAgo: 45 },
  }
  // One whose password is an address, with a script it no longer has, which made up another
  const spare = 'porte.sud@maison.test'
  const addresses = {
    courriel: mailpit.email(`courriel-${engine}`),
    work_email: 'lea.fontaine@atelier-nord.test',
    first_secret: 'porte.nord@maison.test',
    login: 'lea.f@portail.test',
  }
  const byLetter = await recordPastRun(executeQuery, engine, {
    automation: 'join-by-letter',
    sent: { name: 'Newcomer', team, ...addresses },
    step: {
      name: 'prepare',
      output: { spare, sentTo: addresses.courriel },
      logs: [{ level: 'info', message: spare }],
    },
  })
  const runs: Record<string, string> = {}
  for (const [which, run] of Object.entries(past)) {
    runs[which] = await recordPastRun(executeQuery, engine, run)
  }

  // WHEN: the second release starts, and Claire reads the history, her AI client too
  await startServerWithSchema(second, options)
  await signIn(CLAIRE)
  await mcpClient.connect('http', asApiKey(key))
  const shownOf = async (id: string, email: string) => {
    const text = await (await request.get(`/api/automations/runs/${id}`)).text()
    const { status } = JSON.parse(text) as { readonly status: string }
    const password = [CHOSEN_PASSWORD, madeUp].some((each) => text.includes(each))
    return { status, email: text.includes(email), team: text.includes(team), password }
  }
  const shown: Record<string, unknown> = {}
  for (const [which, { sent }] of Object.entries(past)) {
    shown[which] = await shownOf(runs[which]!, String(sent['email']))
  }

  // THEN: what opened an account is hidden, whatever the configuration says now, and the
  // runs of every other automation are read whole
  expect(shown).toEqual({
    'changed since': shownByItsEmailAlone('completed'),
    'its password moved since': shownWhole('completed'),
    'removed since': shownByItsEmailAlone('completed'),
    'removed since, opened none': shownWhole('completed'),
    'opened none': shownWhole('completed'),
    'a script and an agent, opened none': shownWhole('completed'),
    'an agent that wrote code': shownByItsEmailAlone('completed'),
    'before any configuration kept': shownByItsEmailAlone('completed'),
  })
  const raw = JSON.stringify(await rawHistoryOf(mcpClient))

  // AND: an address is read under a name that says it is one, or that the account step
  // takes its address from, and under no other
  const letter = (await (await request.get(`/api/automations/runs/${byLetter}`)).json()) as {
    readonly triggerData: { readonly input: unknown }
    readonly steps: ReadonlyArray<{ readonly output?: unknown }>
  }
  expect(letter.triggerData.input).toEqual({
    name: '***',
    team: '***',
    courriel: addresses.courriel,
    work_email: addresses.work_email,
    first_secret: '***',
    login: '***',
  })
  expect(letter.steps[0]?.output).toEqual({ spare: '***', sentTo: addresses.courriel })
  const read = await readByAdmin(request, mcpClient, byLetter)
  expect(read).toContain(addresses.work_email)
  expect(read).not.toContain(addresses.first_secret)
  expect(read).not.toContain(addresses.login)
  expect(read).not.toContain(spare)
  expect(raw).toContain(emailOf('join-changed'))
  expect(raw).not.toContain(CHOSEN_PASSWORD)
  expect(raw).not.toContain(madeUp)

  // WHEN: the agent that writes code, and holds no account action, is given a task now
  await ai.seedResponse('Sort the badge request', 'Reception')
  const email = mailpit.email(`sorted-${engine}`)
  const unanswered = request
    .post('/api/automations/sort-by-coder/webhook', {
      data: { email, team, request: 'Sort the badge request' },
    })
    // The directory hangs up on it at the end of the step.
    .catch(() => undefined)
  await expect.poll(directory.calls, { timeout: 30_000 }).toBe(1)

  // THEN: its run is read whole while it goes on
  const { items } = (await (
    await request.get('/api/admin/automations/runs?automationName=sort-by-coder&limit=50')
  ).json()) as { readonly items: ReadonlyArray<{ id: string; status: string }> }
  const goingOn = items.find(({ status }) => status === 'running')
  expect(await shownOf(String(goingOn?.id), email)).toEqual(shownWhole('running'))
  directory.stop()
  await unanswered
}

/** A run that ended before it opened the accounts it was asked for hides more than one password (-015). */
const expectEarlyEndsHideWhatWasSent = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    playwright,
    executeQuery,
    mailpit,
    mcpClient,
    createApiKey,
  }: Pick<
    Fx,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'playwright'
    | 'executeQuery'
    | 'mailpit'
    | 'mcpClient'
    | 'createApiKey'
  >,
  engine: DbEngine
): Promise<void> => {
  // GIVEN: the workshop, Claire and her AI client, and a badge that carries Léa's email
  const { url } = await startServerWithSchema(earlyEndsApp, {
    ...bootNaming(engine),
    env: { MCP_ENABLED: 'true' },
  })
  await createAuthenticatedAdmin(CLAIRE)
  const { key } = await createApiKey({ name: 'claire-ai-client' })
  await mcpClient.connect('http', asApiKey(key))
  const lea = mailpit.email(`lea-early-${engine}`)
  const team = 'Atelier Nord'
  await executeQuery(`INSERT INTO badges (holder) VALUES (${lit(lea)})`)

  // WHEN: another tool sends her password under a name of its own, and the badge is refused
  const sent = await request.post('/api/automations/badge-then-open/webhook', {
    data: { email: lea, team, state: 'active', first_secret: CHOSEN_PASSWORD },
  })
  const { id: failed } = (await sent.json()) as { readonly id: string }

  // THEN (control): no account was opened
  expect(await signInStatus(playwright, url, lea, CHOSEN_PASSWORD)).toBe(401)

  // AND: Claire reads whom the run is about, the names of what was sent, and which step
  // failed and why, and neither the password nor the team
  const everywhere = await readByAdmin(request, mcpClient, failed)
  expect(everywhere).toContain(lea)
  expect(everywhere).not.toContain(CHOSEN_PASSWORD)
  expect(everywhere).not.toContain(team)
  const run = (await (await request.get(`/api/automations/runs/${failed}`)).json()) as {
    readonly error: string | null
    readonly triggerData: unknown
    readonly steps: ReadonlyArray<{ name: string; status: string; output?: unknown }>
  }
  expect(run).toMatchObject({ status: 'failed' })
  expect(String(run.error)).toMatch(/unique constraint/i)
  expect(everywhere).toContain('first_secret')
  expect(run.triggerData).toMatchObject({ method: 'POST', body: { first_secret: '***' } })
  expect(run.steps.map(({ name, status }) => [name, status])).toEqual([
    ['lookUp', 'completed'],
    ['giveBadge', 'failed'],
    ['openAccount', 'skipped'],
  ])

  // AND: a step's short answer is left as it is, though a value that was sent is the same
  expect(run.steps[0]?.output).toMatchObject({ state: 'active', team: '***' })

  // WHEN: the badge is free, and Claire replays the run
  await executeQuery(`DELETE FROM badges WHERE holder = ${lit(lea)}`)
  const again = await replayed(request, failed)

  // THEN: the account opens with the password that was sent, which alone is hidden
  expect(again.status).toBe('completed')
  expect(await signInStatus(playwright, url, lea, CHOSEN_PASSWORD)).toBe(200)
  expect(again.text).toContain(team)
  expect(again.text).not.toContain(CHOSEN_PASSWORD)

  // WHEN: a list is sent, and the script passes over Hugo, who has an account
  const nora = mailpit.email(`nora-list-${engine}`)
  const hugo = mailpit.email(`hugo-list-${engine}`)
  const passedOver = 'Cerisier-Pont-88!'
  const people = [
    { email: hugo, first_secret: passedOver, known: true },
    { email: nora, first_secret: CHOSEN_PASSWORD, known: false },
  ]
  const list = await request.post('/api/automations/open-several/webhook', {
    data: { team, people },
  })
  const { id: several } = (await list.json()) as { readonly id: string }

  // THEN: Nora signs in, and neither password is read, while the rest of the list is
  expect(await signInStatus(playwright, url, nora, CHOSEN_PASSWORD)).toBe(200)
  const text = await (await request.get(`/api/automations/runs/${several}`)).text()
  expect(text).toContain('"status":"completed"')
  expect(text).toContain(hugo)
  expect(text).toContain(team)
  expect(text).not.toContain(CHOSEN_PASSWORD)
  expect(text).not.toContain(passedOver)
  expect(await readByAdmin(request, mcpClient, several)).not.toContain(passedOver)
}

/** A step that refuses the newcomer, quoting a value the run was sent beside her address. */
const refuse = (sent: string, sentence: string) => ({
  name: 'check',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { sent: `{{trigger.data.${sent}}}`, email: '{{trigger.data.email}}' },
    code: `async function execute(context: CodeContext) {
      const { sent, email } = context.inputData
      throw new Error('${sentence} ' + sent + ' of ' + email + ' was used before')
    }`,
  },
})

/**
 * The workshop whose newcomers are refused before a step has said which value is the password
 * (-016, -017), with an automation that writes to `desk` about each failure. `announce` opens
 * no account, so nothing it quotes is a password.
 */
const refusingApp = (desk: string) => {
  const refused = [
    refuse('first_secret', 'The first secret'),
    script('tidy', '{{trigger.data.first_secret}}', '{ password: p.trim() }'),
    openWith('{{steps.tidy.password}}'),
  ]
  return {
    name: 'maison',
    auth: MCP_AUTH,
    automations: [
      { name: 'join', trigger: FROM_A_TOOL, actions: refused },
      { name: 'join-by-hand', trigger: BY_HAND, actions: refused },
      {
        name: 'join-after-a-wait',
        trigger: FROM_A_TOOL,
        actions: [
          {
            name: 'askClaire',
            type: 'approval' as const,
            operator: 'request' as const,
            props: {
              approvers: 'all-admins' as const,
              message: 'Open the account?',
              notifyVia: 'webhook' as const,
            },
          },
          ...refused,
        ],
      },
      {
        name: 'join-twice',
        trigger: FROM_A_TOOL,
        notify: { afterConsecutiveFailures: 2 },
        actions: refused,
      },
      {
        name: 'announce',
        trigger: FROM_A_TOOL,
        actions: [refuse('code', 'The door code')],
      },
      {
        name: 'tell-desk',
        trigger: { type: 'automation-failure' as const },
        actions: [
          {
            name: 'write',
            type: 'email' as const,
            operator: 'send' as const,
            props: {
              to: desk,
              subject: 'Failed: {{trigger.data.automationName}}',
              body: 'Run {{trigger.data.runId}}. {{trigger.data.error}}',
            },
          },
        ],
      },
    ],
  }
}

/** What a failure handler is handed about the run it tells. */
type Handed = Readonly<Record<string, unknown>> & {
  readonly runId: string
  readonly error: string
  readonly automationName: string
}

/** The run of the failure handler that tells the run `told`: its id, and what it was handed. */
const handlerRunOf = async (
  executeQuery: Fx['executeQuery'],
  engine: DbEngine,
  told: string
): Promise<{ readonly id: string; readonly handed: Handed }> => {
  const { sys } = sqlFor(engine)
  const read = async () => {
    const { rows } = await executeQuery(
      `SELECT r.id, r.trigger_data FROM ${sys('automation_runs')} r JOIN ${sys('automation_definitions')} d ON d.id = r.automation_id WHERE d.name = 'tell-desk' AND r.status = 'completed'`
    )
    return rows
      .map((row) => {
        const data = row['trigger_data']
        const { body } = (typeof data === 'string' ? JSON.parse(data) : data) as { body: Handed }
        return { id: String(row['id']), handed: body }
      })
      .filter(({ handed }) => handed.runId === told)
  }
  await expect.poll(async () => (await read()).length, { timeout: 15_000 }).toBe(1)
  return (await read())[0]!
}

/** The error a run's own page shows an administrator. */
const errorOnItsPage = async (request: APIRequestContext, id: string): Promise<unknown> =>
  ((await (await request.get(`/api/automations/runs/${id}`)).json()) as { error: unknown }).error

/** Boots the workshop that refuses its newcomers, with Claire, her AI client and the desk. */
const openRefusingWorkshop = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
    mailpit,
    mcpClient,
    createApiKey,
  }: Pick<
    Fx,
    'startServerWithSchema' | 'createAuthenticatedAdmin' | 'mailpit' | 'mcpClient' | 'createApiKey'
  >,
  engine: DbEngine
): Promise<{ readonly desk: string; readonly claire: string }> => {
  const desk = mailpit.email(`desk-${engine}`)
  const claire = mailpit.email(`claire-told-${engine}`)
  await startServerWithSchema(refusingApp(desk), {
    ...bootNaming(engine),
    env: { MCP_ENABLED: 'true' },
  })
  await createAuthenticatedAdmin({ ...CLAIRE, email: claire })
  const { key } = await createApiKey({ name: 'claire-ai-client' })
  await mcpClient.connect('http', asApiKey(key))
  return { desk, claire }
}

/** What is told of a run as it fails reads as the run's own page does (-016). */
const expectFailuresToldAsTheirPageShows = async (
  {
    request,
    executeQuery,
    mailpit,
    mcpClient,
  }: Pick<Fx, 'request' | 'executeQuery' | 'mailpit' | 'mcpClient'>,
  engine: DbEngine,
  { desk, claire }: { readonly desk: string; readonly claire: string }
): Promise<void> => {
  // GIVEN: Claire, who is written to when a run fails, and the desk an automation writes to
  // about each failure
  const { sys } = sqlFor(engine)
  const lea = mailpit.email(`lea-told-${engine}`)
  const code = 'PORTE-4471'
  const sent = { email: lea, first_secret: CHOSEN_PASSWORD }
  const send = async (automation: string, data: object = sent): Promise<string> => {
    const answer = await request.post(`/api/automations/${automation}/webhook`, { data })
    return String(((await answer.json()) as { readonly id: unknown }).id)
  }

  // WHEN: she is refused by a run that goes straight through, by one that failed twice in a
  // row, and by one that waited for Claire
  const runs: Record<string, string> = { join: await send('join') }
  await send('join-twice')
  runs['join-twice'] = await send('join-twice')
  runs['join-after-a-wait'] = await send('join-after-a-wait')
  const asked = await executeQuery(`SELECT id FROM ${sys('automation_approval_requests')}`)
  const approved = await request.post(
    `/api/automations/runs/${runs['join-after-a-wait']}/approvals/${String(asked.rows[0]?.['id'])}/approve`
  )
  expect(approved.status()).toBe(200)

  // AND: Claire starts one by hand and one from her AI client, and replays the first
  const byHand = await request.post('/api/automations/join-by-hand/trigger', { data: sent })
  const { id: handRun, error: toldByHand } = (await byHand.json()) as {
    readonly id: string
    readonly error: unknown
  }
  runs['join-by-hand'] = handRun
  const toldToHerAi = JSON.stringify(
    await mcpClient.callTool('maison_automation_join-by-hand', sent)
  )
  const replay = await request.post(`/api/automations/join/runs/${runs['join']}/replay`)
  const { error: toldOnReplay } = (await replay.json()) as { readonly error: unknown }

  // AND: a run that opens no account fails, quoting a door code
  runs['announce'] = await send('announce', { email: lea, code })

  // THEN (control): the page of each run shows why it failed, and whom it is about
  const hidden = `The first secret *** of ${lea} was used before`
  const whole = `The door code ${code} of ${lea} was used before`
  const reads = Object.fromEntries(
    Object.keys(runs).map((name) => [name, name === 'announce' ? whole : hidden])
  )
  const pages: Record<string, unknown> = {}
  for (const [name, id] of Object.entries(runs)) {
    await expect.poll(() => errorOnItsPage(request, id), { timeout: 15_000 }).toBeTruthy()
    pages[name] = await errorOnItsPage(request, id)
  }
  expect(pages).toEqual(reads)

  // AND: the email Claire gets at once, what the handler is handed, what its own page shows,
  // and what it writes to the desk all say the same
  const letterTo = async (to: string, about: string, run: string): Promise<string> =>
    (
      await mailpit.waitForEmail(
        (mail) =>
          mail.To[0]?.Address === to && mail.Subject.endsWith(`ailed: ${about}`) && run !== ''
      )
    ).Text.replaceAll(/\s+/g, ' ')
  const told: Record<string, Record<string, boolean>> = {}
  const everywhere: Record<string, string> = {
    'the answer to a run started by hand': String(toldByHand),
    'the answer to her AI client': toldToHerAi,
    'the answer to a replay': String(toldOnReplay),
  }
  for (const [name, id] of Object.entries(runs)) {
    const handler = await handlerRunOf(executeQuery, engine, id)
    const places = {
      'the email at once': await letterTo(claire, name, id),
      'what the handler is handed': handler.handed.error,
      'the page of the handler': await (
        await request.get(`/api/automations/runs/${handler.id}`)
      ).text(),
      'the letter of the handler': await letterTo(desk, name, id),
    }
    told[name] = Object.fromEntries(
      Object.entries(places).map(([place, text]) => [place, text.includes(reads[name]!)])
    )
    for (const [place, text] of Object.entries(places)) everywhere[`${name}: ${place}`] = text
    everywhere[`${name}: what is kept of the handler`] = await keptOf(
      executeQuery,
      engine,
      handler.id
    )

    // AND (control): the handler still knows which run failed, when, and at which attempt,
    // and is handed nothing else: no step
    const { startedAt, failedAt, ...rest } = handler.handed
    expect(rest).toEqual({
      automationName: name,
      runId: id,
      error: expect.any(String),
      attempt: 1,
      maxAttempts: 1,
      triggerType: name === 'join-by-hand' ? 'manual' : 'webhook',
    })
    expect(Date.parse(String(failedAt))).toBeGreaterThanOrEqual(Date.parse(String(startedAt)))
  }
  const quoting = Object.entries(everywhere)
    .filter(([, text]) => text.includes(CHOSEN_PASSWORD))
    .map(([place]) => place)
  expect(quoting).toEqual([])
  const everyPlace = {
    'the email at once': true,
    'what the handler is handed': true,
    'the page of the handler': true,
    'the letter of the handler': true,
  }
  expect(told).toEqual(Object.fromEntries(Object.keys(runs).map((name) => [name, everyPlace])))
  for (const answer of [toldByHand, toldToHerAi, toldOnReplay]) {
    expect(String(answer)).toContain(hidden)
  }
}

/** The run of a failure handler stored whole reads as the run it tells (-017). */
const expectPastHandlersReadAsTheRunTheyTell = async (
  {
    request,
    executeQuery,
    mailpit,
    mcpClient,
  }: Pick<Fx, 'request' | 'executeQuery' | 'mailpit' | 'mcpClient'>,
  engine: DbEngine
): Promise<void> => {
  // GIVEN: two runs that failed, each told by the handler
  const { sys } = sqlFor(engine)
  const lea = mailpit.email(`lea-past-${engine}`)
  const code = 'PORTE-4471'
  const said = {
    join: `The first secret ${CHOSEN_PASSWORD} of ${lea} was used before`,
    announce: `The door code ${code} of ${lea} was used before`,
  }
  // `announce` opens no account: it is sent no password, and its run is read whole
  const data = {
    join: { email: lea, first_secret: CHOSEN_PASSWORD },
    announce: { email: lea, code },
  }
  const handlers: Record<string, { readonly id: string; readonly told: string }> = {}
  for (const name of ['join', 'announce'] as const) {
    const sent = await request.post(`/api/automations/${name}/webhook`, { data: data[name] })
    const { id: told } = (await sent.json()) as { readonly id: string }
    const { id, handed } = await handlerRunOf(executeQuery, engine, told)
    handlers[name] = { id, told }

    // AND: the handler's run is stored with the error whole, in what started it and in the letter
    // its step wrote
    const input = { to: 'desk@maison-verrier.test', body: `Run ${told}. ${said[name]}` }
    await executeQuery(
      `UPDATE ${sys('automation_runs')} SET trigger_data = ${lit(JSON.stringify({ body: { ...handed, error: said[name] } }))}, handed_values = NULL WHERE id = ${lit(id)}`
    )
    await executeQuery(
      `UPDATE ${sys('automation_run_steps')} SET input = ${lit(JSON.stringify(input))} WHERE run_id = ${lit(id)}`
    )
  }
  const shown = async (name: string) => {
    const { id, told } = handlers[name]!
    const page = await request.get(`/api/automations/runs/${id}`)
    const { triggerData } = (await page.json()) as { readonly triggerData: { body: Handed } }
    const everywhere = await readByAdmin(request, mcpClient, id)
    return {
      error: triggerData.body.error,
      tellsItsRun: triggerData.body.runId === told,
      password: everywhere.includes(CHOSEN_PASSWORD),
    }
  }

  // WHEN: Claire reads both handlers' runs, on their page and in the raw tables
  // THEN: the first reads as the page of the run it tells, and the other whole
  const hidden = said.join.replace(CHOSEN_PASSWORD, '***')
  expect(await errorOnItsPage(request, handlers['join']!.told)).toBe(hidden)
  expect({ join: await shown('join'), announce: await shown('announce') }).toEqual({
    join: { error: hidden, tellsItsRun: true, password: false },
    announce: { error: said.announce, tellsItsRun: true, password: false },
  })

  // WHEN: the two runs they tell have left the history
  for (const { told } of Object.values(handlers)) {
    await executeQuery(`DELETE FROM ${sys('automation_run_steps')} WHERE run_id = ${lit(told)}`)
    await executeQuery(`DELETE FROM ${sys('automation_runs')} WHERE id = ${lit(told)}`)
    expect((await request.get(`/api/automations/runs/${told}`)).status()).toBe(404)
  }

  // THEN: nothing says any more which value was the password, so the error of the first is
  // hidden whole, and the other is still read whole
  expect({ join: await shown('join'), announce: await shown('announce') }).toEqual({
    join: { error: '***', tellsItsRun: true, password: false },
    announce: { error: said.announce, tellsItsRun: true, password: false },
  })
}

/** Writes the newcomer's letter from the values under `from`: their password is in its text. */
const writeLetter = (from: string, sentence = 'Welcome. Your first password is ') => ({
  name: 'write',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { to: `{{${from}.email}}`, secret: `{{${from}.first_secret}}` },
    code: `async function execute(context: CodeContext) {
      const { to, secret } = context.inputData
      return { to, secret, letter: '${sentence}' + secret }
    }`,
  },
})

/** Asks Claire, by email and in the app, before the run goes on: she is shown the letter. */
const askAbout = (what: object) => ({
  name: 'askClaire',
  type: 'approval' as const,
  operator: 'request' as const,
  props: {
    approvers: 'all-admins' as const,
    message: 'For {{steps.write.to}}: {{steps.write.letter}}. Go on?',
    notifyVia: 'email' as const,
    decideByEmail: true,
    reminders: { every: '60m' },
    ...what,
  },
})
const askClaire = askAbout({})

/** Opens the account of the person the letter is for: a script takes the password from it. */
const openFromLetter = {
  name: 'openAccount',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { email: '{{steps.write.to}}', p: '{{steps.write.secret}}' },
    code: `async function execute(context: CodeContext) {
      const email = String(context.inputData['email'])
      if (email.startsWith('known-')) return { opened: 'none' }
      await context.actions.auth.createUser({ email, name: 'Newcomer', password: String(context.inputData['p']) })
      return { opened: 'one' }
    }`,
  },
}

/** Opens that account in a step of its own, with the password as it was sent. */
const openAtOnce = {
  name: 'openAccount',
  type: 'auth' as const,
  operator: 'createUser' as const,
  props: {
    email: '{{trigger.data.email}}',
    name: 'Newcomer',
    password: '{{trigger.data.first_secret}}',
  },
}

/** Sends the letter as it was written. */
const sendLetter = {
  name: 'send',
  type: 'email' as const,
  operator: 'send' as const,
  props: { to: '{{steps.write.to}}', subject: 'Welcome', body: '{{steps.write.letter}}' },
}

/** Refuses the letter, quoting it. */
const refuseLetter = {
  name: 'check',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { letter: '{{steps.write.letter}}' },
    code: `async function execute(context: CodeContext) { throw new Error('Refused: ' + context.inputData['letter']) }`,
  },
}

/** Hands `note` to the automation that notes each visit. */
const noteVisit = (note: string) => ({
  name: 'noteVisit',
  type: 'automation' as const,
  operator: 'call' as const,
  props: { name: 'visit', inputData: { note } },
})

const DOOR_CODE = 'PORTE-4471'

/**
 * The workshop whose newcomers are written a letter before their account is open (-018 to
 * -023). The automations named `announce…` write the same letter about a door code and open
 * no account, so nothing they carry is a password.
 */
const lettersFirstApp = (() => {
  const write = writeLetter('trigger.data')
  const announce = writeLetter('trigger.data', 'Welcome. Your door code is ')
  const refused = [write, askClaire, refuseLetter, openFromLetter]
  return {
    name: 'maison',
    auth: MCP_AUTH,
    tables: [
      {
        id: 1,
        name: 'newcomers',
        fields: [
          { id: 1, name: 'email', type: 'email' as const },
          { id: 2, name: 'first_secret', type: 'single-line-text' as const },
        ],
      },
    ],
    automations: [
      {
        name: 'open-then-ask',
        trigger: FROM_A_TOOL,
        actions: [write, openAtOnce, askClaire, sendLetter],
      },
      {
        name: 'ask-then-open',
        trigger: FROM_A_TOOL,
        actions: [
          write,
          askAbout({ tables: { names: ['newcomers'] } }),
          openFromLetter,
          sendLetter,
        ],
      },
      { name: 'ask-then-refuse', trigger: FROM_A_TOOL, actions: refused },
      {
        name: 'refuse-briefly',
        trigger: { ...FROM_A_TOOL, history: 'minimal' as const },
        actions: refused,
      },
      { name: 'announce', trigger: FROM_A_TOOL, actions: [announce, askClaire, refuseLetter] },
      {
        name: 'ask-on-record',
        trigger: { type: 'record' as const, table: 'newcomers', events: ['create' as const] },
        actions: [
          writeLetter('trigger.data.record'),
          askAbout({ record: { table: 'newcomers', id: '{{trigger.data.record.id}}' } }),
          openFromLetter,
        ],
      },
      { name: 'ask-by-hand', trigger: BY_HAND, actions: [write, askClaire, openFromLetter] },
      { name: 'open-by-hand', trigger: BY_HAND, actions: [write, openFromLetter] },
      { name: 'announce-by-hand', trigger: BY_HAND, actions: [announce] },
      {
        name: 'join-with-visit',
        trigger: FROM_A_TOOL,
        actions: [write, noteVisit('{{steps.write.letter}}'), openFromLetter],
      },
      {
        name: 'announce-with-visit',
        trigger: FROM_A_TOOL,
        actions: [announce, noteVisit('{{steps.write.letter}}')],
      },
      {
        name: 'visit',
        trigger: { type: 'automation-call' as const },
        actions: [script('note', '{{trigger.data.input.note}}', '{ noted: p }')],
      },
      {
        name: 'pass-on',
        trigger: { type: 'automation-failure' as const },
        actions: [noteVisit('{{trigger.data.error}}')],
      },
    ],
  }
})()

type LettersFirst = Pick<Fx, 'request' | 'executeQuery' | 'mailpit' | 'mcpClient'>

/** Boots that workshop, with Claire and her AI client; answers her address and the server's. */
const openLettersFirst = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
    mailpit,
    mcpClient,
    createApiKey,
  }: Pick<
    Fx,
    'startServerWithSchema' | 'createAuthenticatedAdmin' | 'mailpit' | 'mcpClient' | 'createApiKey'
  >,
  engine: DbEngine
): Promise<{ readonly claire: string; readonly url: string }> => {
  const claire = mailpit.email(`claire-letters-${engine}`)
  const { url } = await startServerWithSchema(lettersFirstApp, {
    ...bootNaming(engine),
    env: { MCP_ENABLED: 'true', MCP_RATE_LIMIT_PER_MINUTE: '1000' },
  })
  await createAuthenticatedAdmin({ ...CLAIRE, email: claire })
  const { key } = await createApiKey({ name: 'claire-ai-client' })
  await mcpClient.connect('http', asApiKey(key))
  return { claire, url }
}

/** More than the engine keeps of the data that starts a run: 64 KiB of its JSON. */
const PHOTO = 'QUJD'.repeat(20_000)

/** Starts the webhook automation `name` with `data`, and answers the run's id. */
const sendTo = async (
  request: APIRequestContext,
  name: string,
  data: Readonly<Record<string, unknown>>
): Promise<string> => {
  const answer = await request.post(`/api/automations/${name}/webhook`, { data })
  return String(((await answer.json()) as { readonly id: unknown }).id)
}

/** The requests Claire is listed, whatever was decided, by the run that raised them. */
const requestsListed = async (
  request: APIRequestContext
): Promise<ReadonlyMap<string, { readonly approvalId: string; readonly message: string }>> => {
  const lists = await Promise.all(
    ['pending', 'approved', 'rejected'].map(async (status) => {
      const answer = await request.get(`/api/automations/approvals?status=${status}`)
      expect(answer.status()).toBe(200)
      return (
        (await answer.json()) as {
          approvals: readonly { runId: string; approvalId: string; message: string }[]
        }
      ).approvals
    })
  )
  return new Map(lists.flat().map((listed) => [listed.runId, listed]))
}

/** What the page of the run `id` shows. */
const pageOf = async (request: APIRequestContext, id: string) =>
  (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
    readonly status: string
    readonly error: string | null
    readonly triggerData: unknown
    readonly steps: readonly { name: string; status: string; output?: unknown }[]
  }

/** Claire approves the request of the run `id`, which then goes to its end. */
const approvedToItsEnd = async (request: APIRequestContext, id: string): Promise<void> => {
  const asked = (await requestsListed(request)).get(id)
  const approved = await request.post(
    `/api/automations/runs/${id}/approvals/${String(asked?.approvalId)}/approve`
  )
  expect(approved.status()).toBe(200)
  await expect
    .poll(async () => (await pageOf(request, id)).status, { timeout: 15_000 })
    .toMatch(/^(completed|failed)$/)
}

/** The places that quote the password: the runs and their requests, listed and in the raw tables. */
const placesQuotingThePassword = async (
  { request, mcpClient }: Pick<LettersFirst, 'request' | 'mcpClient'>,
  runs: Readonly<Record<string, string>>
): Promise<readonly string[]> => {
  const places: Record<string, string> = {
    ...(await rawHistoryOf(mcpClient)),
    'the raw requests': JSON.stringify(
      await mcpClient.callTool('maison_system_automation_approval_requests_list', { limit: 50 })
    ),
    'the requests': JSON.stringify([...(await requestsListed(request)).values()]),
  }
  for (const [name, id] of Object.entries(runs)) {
    const doors = ['/api/automations/runs', '/api/admin/automations/runs']
    for (const [door, text] of Object.entries(await historyOf(request, doors, id))) {
      places[`${name}: ${door}`] = text
    }
  }
  return Object.entries(places)
    .filter(([, text]) => text.includes(CHOSEN_PASSWORD))
    .map(([place]) => place)
}

/** What a person is shown of the run `id`: its error, its request, and what its letter step kept. */
const shownOf = async (request: APIRequestContext, id: string) => {
  const { status, error, steps } = await pageOf(request, id)
  const letter = JSON.stringify(steps.find(({ name }) => name === 'write')?.output ?? null)
  return {
    status,
    error,
    request: (await requestsListed(request)).get(id)?.message,
    letter: letter.includes('Welcome') ? 'read' : letter.includes('***') ? 'hidden' : 'not kept',
  }
}

/** Every email Claire was sent whose subject holds `about`, with its text. */
const mailsToClaire = async (mailpit: Fx['mailpit'], claire: string, about: string) => {
  const mails = (await mailpit.searchMessages(`to:${claire}`)).filter(({ Subject }) =>
    Subject.includes(about)
  )
  return Promise.all(mails.map(({ ID }) => mailpit.getEmailById(ID)))
}

/** A run whose starting data is not kept shows no text of it (-018). */
const expectDataNotKeptHidesEveryText = async (
  { request, playwright, mailpit, mcpClient }: LettersFirst & Pick<Fx, 'playwright'>,
  engine: DbEngine,
  { claire, url }: { readonly claire: string; readonly url: string }
): Promise<void> => {
  // WHEN: newcomers send a photo with their password, more than the history keeps, and each
  // run waits for Claire: before or after the account is open
  const names = ['open-then-ask', 'ask-then-open', 'ask-then-refuse', 'refuse-briefly'] as const
  const people = Object.fromEntries(
    names.map((name) => [name, mailpit.email(`photo-${name}-${engine}`)])
  )
  const runs: Record<string, string> = {}
  for (const name of names) {
    runs[name] = await sendTo(request, name, {
      email: people[name],
      first_secret: CHOSEN_PASSWORD,
      photo: PHOTO,
    })
  }
  const shown = async () =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(runs).map(async ([name, id]) => [name, await shownOf(request, id)] as const)
      )
    )

  // THEN: while they wait, each says that it waits, and three stars for every text
  const waits = { status: 'waiting-approval', error: null, request: '***', letter: 'hidden' }
  expect(await shown()).toEqual(Object.fromEntries(names.map((name) => [name, waits])))
  expect(await placesQuotingThePassword({ request, mcpClient }, runs)).toEqual([])

  // AND (control): the page says why, and which steps ran
  const waiting = await pageOf(request, runs['ask-then-open']!)
  expect(waiting.triggerData).toMatchObject({ method: 'POST', body: { truncated: true } })
  expect(waiting.steps[0]).toMatchObject({ name: 'write', status: 'completed' })

  // WHEN: Claire approves them all, and each goes to its end
  for (const name of names) await approvedToItsEnd(request, runs[name]!)

  // THEN: they still show three stars for every text
  const opened = { status: 'completed', error: null, request: '***', letter: 'hidden' }
  const failed = { status: 'failed', error: '***', request: '***', letter: 'hidden' }
  expect(await shown()).toEqual({
    'open-then-ask': opened,
    'ask-then-open': opened,
    'ask-then-refuse': failed,
    'refuse-briefly': { ...failed, letter: 'not kept' },
  })
  expect(await placesQuotingThePassword({ request, mcpClient }, runs)).toEqual([])

  // AND: the steps after the wait had the real values: the letters carry the password, and it
  // opens both accounts
  for (const name of ['open-then-ask', 'ask-then-open'] as const) {
    const letter = await mailpit.waitForEmail(
      (mail) => mail.To[0]?.Address === people[name] && mail.Subject === 'Welcome'
    )
    expect(letter.Text).toContain(CHOSEN_PASSWORD)
    expect(await signInStatus(playwright, url, people[name]!, CHOSEN_PASSWORD)).toBe(200)
  }

  // AND: no email Claire was sent about them quotes the password
  for (const [about, name] of [
    ['Approval requested', 'open-then-ask'],
    ['Approval requested', 'ask-then-open'],
    ['failed', 'ask-then-refuse'],
    ['failed', 'refuse-briefly'],
  ] as const) {
    await mailpit.waitForEmail(
      ({ To, Subject }) =>
        To[0]?.Address === claire && Subject.includes(about) && Subject.includes(name)
    )
  }
  const mails = await mailsToClaire(mailpit, claire, '')
  expect(mails.filter(({ Text }) => Text.includes(CHOSEN_PASSWORD)).map((m) => m.Subject)).toEqual(
    []
  )

  // WHEN: a run whose history is kept short is sent no photo, and fails after its wait
  const brief = await sendTo(request, 'refuse-briefly', {
    email: people['refuse-briefly'],
    first_secret: CHOSEN_PASSWORD,
  })
  await approvedToItsEnd(request, brief)

  // THEN: its error was written with the password hidden, so its sentence is read
  expect((await pageOf(request, brief)).error).toBe('Refused: Welcome. Your first password is ***')
}

/** A run stored without its starting data shows no text of it (-019). */
const expectPastRunWithoutItsDataHidesEveryText = async (
  { request, executeQuery, mailpit, mcpClient }: LettersFirst,
  engine: DbEngine
): Promise<void> => {
  // GIVEN: runs that failed after a wait, stored with the letter and the error whole, and of what
  // started them the size alone, nothing, or all of it
  const { sys } = sqlFor(engine)
  const email = mailpit.email(`past-letter-${engine}`)
  const size = { body: { truncated: true, bytes: 80_112 } }
  const kept = {
    'its size alone': ['ask-then-refuse', CHOSEN_PASSWORD, size],
    nothing: ['refuse-briefly', CHOSEN_PASSWORD, null],
    'all of it': [
      'ask-then-refuse',
      CHOSEN_PASSWORD,
      { body: { email, first_secret: CHOSEN_PASSWORD } },
    ],
    'its size, and no account': ['announce', DOOR_CODE, size],
  } as const
  const runs: Record<string, string> = {}
  for (const [name, [automation, secret, data]] of Object.entries(kept)) {
    const id = await sendTo(request, automation, { email, first_secret: secret })
    await approvedToItsEnd(request, id)
    const what = automation === 'announce' ? 'door code' : 'first password'
    const letter = `Welcome. Your ${what} is ${secret}`
    const stored = data === null ? 'NULL' : lit(JSON.stringify(data))
    await executeQuery(
      `UPDATE ${sys('automation_runs')} SET trigger_data = ${stored}, handed_values = NULL, error = ${lit(`Refused: ${letter}`)} WHERE id = ${lit(id)}`
    )
    await executeQuery(
      `UPDATE ${sys('automation_run_steps')} SET output = ${lit(JSON.stringify({ to: email, secret, letter }))} WHERE run_id = ${lit(id)} AND action_name = 'write'`
    )
    await executeQuery(
      `UPDATE ${sys('automation_run_steps')} SET error = ${lit(`Refused: ${letter}`)} WHERE run_id = ${lit(id)} AND action_name = 'check'`
    )
    await executeQuery(
      `UPDATE ${sys('automation_approval_requests')} SET message = ${lit(`For ${email}: ${letter}. Go on?`)} WHERE run_id = ${lit(id)}`
    )
    runs[name] = id
  }

  // WHEN: Claire reads them
  const shown = Object.fromEntries(
    await Promise.all(
      Object.entries(runs).map(async ([name, id]) => [name, await shownOf(request, id)] as const)
    )
  )

  // THEN: nothing says which text was the password, so every text of the first two is hidden,
  // the third hides the password alone, and the one that opens no account is read whole
  const lost = { status: 'failed', error: '***', request: '***' }
  expect(shown).toEqual({
    'its size alone': { ...lost, letter: 'hidden' },
    nothing: { ...lost, letter: 'not kept' },
    'all of it': {
      status: 'failed',
      error: 'Refused: Welcome. Your first password is ***',
      request: `For ${email}: Welcome. Your first password is ***. Go on?`,
      letter: 'read',
    },
    'its size, and no account': {
      status: 'failed',
      error: `Refused: Welcome. Your door code is ${DOOR_CODE}`,
      request: `For ${email}: Welcome. Your door code is ${DOOR_CODE}. Go on?`,
      letter: 'read',
    },
  })
  expect(await placesQuotingThePassword({ request, mcpClient }, runs)).toEqual([])

  // AND: neither the weekly summary nor a search by failure text tells it
  const { digest } = await runWeeklyDigest(request)
  expect(JSON.stringify(digest)).not.toContain(CHOSEN_PASSWORD)
  const found = async (q: string): Promise<string> =>
    (await request.get(`/api/admin/automations/runs?q=${encodeURIComponent(q)}`)).text()
  expect(await found(DOOR_CODE)).toContain(runs['its size, and no account'])
  const matching = await found('Genet')
  expect(Object.values(runs).filter((id) => matching.includes(id))).toEqual([])
}

/** A run that opens no account is read whole, however large what started it (-020). */
const expectNoAccountReadsWhole = async (
  { request, mailpit }: LettersFirst,
  engine: DbEngine
): Promise<void> => {
  // WHEN: a door code is announced with a photo, more than the history keeps
  const email = mailpit.email(`door-${engine}`)
  const run = await sendTo(request, 'announce', { email, first_secret: DOOR_CODE, photo: PHOTO })

  // THEN: while it waits for Claire, she reads what it asks and what its step answered
  const letter = `Welcome. Your door code is ${DOOR_CODE}`
  const whole = { request: `For ${email}: ${letter}. Go on?`, letter: 'read' }
  expect(await shownOf(request, run)).toEqual({
    ...whole,
    status: 'waiting-approval',
    error: null,
  })
  expect((await pageOf(request, run)).triggerData).toMatchObject({ body: { truncated: true } })

  // WHEN: she approves it, and it fails
  await approvedToItsEnd(request, run)

  // THEN: she reads why, the door code included
  expect(await shownOf(request, run)).toEqual({
    ...whole,
    status: 'failed',
    error: `Refused: ${letter}`,
  })
  expect((await pageOf(request, run)).steps[0]?.output).toEqual({
    to: email,
    secret: DOOR_CODE,
    letter,
  })
}

/** What a request asks reads as the page of its run does, wherever it is read (-021). */
const expectRequestsReadAsTheirRun = async (
  { request, executeQuery, mailpit, mcpClient }: LettersFirst,
  engine: DbEngine,
  { claire }: { readonly claire: string }
): Promise<void> => {
  // WHEN: three runs ask Claire before they go on: one about a table, one about a record,
  // and one about a door code
  const { sys } = sqlFor(engine)
  const email = mailpit.email(`asked-${engine}`)
  const ofRecord = mailpit.email(`asked-record-${engine}`)
  const before = new Set((await requestsListed(request)).keys())
  const runs: Record<string, string> = {
    join: await sendTo(request, 'ask-then-open', { email, first_secret: CHOSEN_PASSWORD }),
    announce: await sendTo(request, 'announce', { email, first_secret: DOOR_CODE }),
  }
  const added = await request.post('/api/tables/newcomers/records', {
    data: { fields: { email: ofRecord, first_secret: CHOSEN_PASSWORD } },
  })
  const { id: record } = (await added.json()) as { readonly id: string }
  const onRecord = async () =>
    [...(await requestsListed(request)).keys()].find(
      (run) => !before.has(run) && !Object.values(runs).includes(run)
    )
  await expect.poll(onRecord, { timeout: 15_000 }).toBeTruthy()
  runs['record'] = String(await onRecord())

  // THEN: her list says what each asks, three stars in place of the password alone
  const says = {
    join: `For ${email}: Welcome. Your first password is ***. Go on?`,
    announce: `For ${email}: Welcome. Your door code is ${DOOR_CODE}. Go on?`,
    record: `For ${ofRecord}: Welcome. Your first password is ***. Go on?`,
  }
  const listed = async () => {
    const all = await requestsListed(request)
    return Object.fromEntries(
      Object.entries(runs).map(([name, id]) => [name, all.get(id)?.message])
    )
  }
  expect(await listed()).toEqual(says)

  // AND: so do the lists of the table one is about, and of the record another is about
  const ofTable = await request.get('/api/tables/newcomers/approvals')
  expect(await ofTable.text()).toContain(says.join)
  const onIt = await request.get(`/api/tables/newcomers/records/${record}/approvals`)
  expect(await onIt.text()).toContain(says.record)

  // WHEN: an hour passes, and Claire is reminded
  const asked = await requestsListed(request)
  const ids = Object.values(runs).map((id) => lit(id))
  const earlier = new Date(Date.now() - 2 * 3_600_000)
  const at = engine === 'sqlite' ? String(earlier.getTime()) : lit(earlier.toISOString())
  await executeQuery(
    `UPDATE ${sys('automation_approval_requests')} SET created_at = ${at}, next_reminder_at = ${at} WHERE run_id IN (${ids.join(', ')})`
  )
  const swept = await request.post('/api/internal/automations/remind-approvals', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  const { reminded } = (await swept.json()) as { readonly reminded: readonly string[] }
  for (const id of Object.values(runs)) expect(reminded).toContain(asked.get(id)?.approvalId)

  // THEN: the first email, the reminder, and the page its Approve link opens say the same
  const told: Record<string, Record<string, string>> = {}
  for (const [name, subject] of [
    ['join', 'ask-then-open'],
    ['announce', 'announce'],
    ['record', 'ask-on-record'],
  ] as const) {
    const about = (text: string): boolean =>
      text.replaceAll(/\s+/g, ' ').includes(`For ${name === 'record' ? ofRecord : email}`)
    const mails = async () =>
      (await mailsToClaire(mailpit, claire, subject)).filter(({ Text }) => about(Text))
    await expect.poll(async () => (await mails()).length, { timeout: 15_000 }).toBe(2)
    const texts: Record<string, string> = {}
    for (const mail of await mails()) {
      texts[mail.Subject.startsWith('Reminder') ? 'reminder' : 'first email'] = mail.Text
      const link = mail.HTML.match(/href="([^"]+)"[^>]*>\s*Approve\s*</)?.[1] ?? ''
      const { pathname, search } = new URL(link.replaceAll('&amp;', '&'))
      texts['the page it opens'] = await (await request.get(`${pathname}${search}`)).text()
    }
    told[name] = Object.fromEntries(
      Object.entries(texts).map(([place, text]) => [
        place,
        text.replaceAll(/\s+/g, ' ').includes(says[name]) ? says[name] : text,
      ])
    )
  }
  const places = ['first email', 'reminder', 'the page it opens']
  expect(told).toEqual(
    Object.fromEntries(
      Object.entries(says).map(([name, text]) => [
        name,
        Object.fromEntries(places.map((place) => [place, text])),
      ])
    )
  )

  // WHEN: she approves the first, which opens the account
  await approvedToItsEnd(request, runs['join']!)

  // THEN: what it asked still reads so, in her list and in the raw tables
  expect(await listed()).toEqual(says)
  expect(await placesQuotingThePassword({ request, mcpClient }, runs)).toEqual([])
}

/** The run of `visit` that the run `by` started. */
const visitOf = async (
  { executeQuery }: Pick<LettersFirst, 'executeQuery'>,
  engine: DbEngine,
  by: string
): Promise<string> => {
  const { sys } = sqlFor(engine)
  const read = async () => {
    const { rows } = await executeQuery(`SELECT id, relay FROM ${sys('automation_runs')}`)
    return rows
      .filter(({ relay }) => {
        const said = (typeof relay === 'string' ? JSON.parse(relay) : relay) as {
          readonly run?: string
        } | null
        return said?.run === by
      })
      .map(({ id }) => String(id))
  }
  await expect.poll(async () => (await read()).length, { timeout: 15_000 }).toBe(1)
  return (await read())[0]!
}

/** A run another run started hides what that one hides (-022). */
const expectStartedRunsReadAsTheOneThatStartedThem = async (
  { request, executeQuery, mailpit, mcpClient }: LettersFirst,
  engine: DbEngine
): Promise<void> => {
  // GIVEN: a newcomer whose letter is noted by another automation before the account is open,
  // a door code noted the same way, and a refused newcomer whose failure is passed on
  const { sys } = sqlFor(engine)
  const email = mailpit.email(`noted-${engine}`)
  const refusedRun = await sendTo(request, 'ask-then-refuse', {
    email: mailpit.email(`passed-on-${engine}`),
    first_secret: CHOSEN_PASSWORD,
  })
  await approvedToItsEnd(request, refusedRun)
  const starters: Record<string, string> = {
    join: await sendTo(request, 'join-with-visit', { email, first_secret: CHOSEN_PASSWORD }),
    announce: await sendTo(request, 'announce-with-visit', { email, first_secret: DOOR_CODE }),
    'pass-on': await visitOf({ executeQuery }, engine, refusedRun),
  }
  const visits: Record<string, string> = {}
  for (const [name, id] of Object.entries(starters)) {
    visits[name] = await visitOf({ executeQuery }, engine, id)
  }
  const noted = async (names: readonly string[]) => {
    const shown: Record<string, unknown> = {}
    for (const name of names) {
      const { status, steps } = await pageOf(request, visits[name]!)
      shown[name] = { status, noted: (steps[0]?.output as { readonly noted: string }).noted }
    }
    return shown
  }
  const reads = {
    join: { status: 'completed', noted: 'Welcome. Your first password is ***' },
    announce: { status: 'completed', noted: `Welcome. Your door code is ${DOOR_CODE}` },
    'pass-on': { status: 'completed', noted: 'Refused: Welcome. Your first password is ***' },
  }
  const names = Object.keys(reads)

  // WHEN: Claire reads the three notes
  // THEN: each hides what the run that started it hides
  await expect.poll(async () => noted(names), { timeout: 15_000 }).toEqual(reads)
  expect(await placesQuotingThePassword({ request, mcpClient }, visits)).toEqual([])

  // GIVEN: the same runs, stored with what was handed on whole
  const letter = `Welcome. Your first password is ${CHOSEN_PASSWORD}`
  const past = { join: letter, 'pass-on': `Refused: ${letter}` }
  for (const [name, note] of Object.entries(past)) {
    await executeQuery(
      `UPDATE ${sys('automation_runs')} SET trigger_data = ${lit(JSON.stringify({ input: { note } }))}, handed_values = NULL WHERE id = ${lit(visits[name]!)}`
    )
    await executeQuery(
      `UPDATE ${sys('automation_run_steps')} SET output = ${lit(JSON.stringify({ noted: note }))} WHERE run_id = ${lit(visits[name]!)}`
    )
  }
  const { rows } = await executeQuery(
    `SELECT trigger_data FROM ${sys('automation_runs')} WHERE id = ${lit(starters['pass-on']!)}`
  )
  const data = rows[0]?.['trigger_data']
  const { body } = (typeof data === 'string' ? JSON.parse(data) : data) as { body: Handed }
  await executeQuery(
    `UPDATE ${sys('automation_runs')} SET trigger_data = ${lit(JSON.stringify({ body: { ...body, error: past['pass-on'] } }))} WHERE id = ${lit(starters['pass-on']!)}`
  )
  const early = [...Object.values(starters), refusedRun].map((id) => lit(id)).join(', ')
  await executeQuery(
    `UPDATE ${sys('automation_runs')} SET handed_values = NULL WHERE id IN (${early})`
  )

  // WHEN: Claire reads them again
  // THEN: they read the same, the one two runs away from the failure included
  expect(await noted(names)).toEqual(reads)
  expect(await placesQuotingThePassword({ request, mcpClient }, visits)).toEqual([])

  // WHEN: the run that started the first note has left the history
  await executeQuery(
    `DELETE FROM ${sys('automation_run_steps')} WHERE run_id = ${lit(starters['join']!)}`
  )
  await executeQuery(`DELETE FROM ${sys('automation_runs')} WHERE id = ${lit(starters['join']!)}`)

  // THEN: nothing says any more what it hid, so the note is hidden whole
  expect(await noted(['join'])).toEqual({ join: { status: 'completed', noted: '***' } })
  expect(await placesQuotingThePassword({ request, mcpClient }, visits)).toEqual([])
}

/** The answer to whoever starts a run reads as its page, whether it waits or succeeds (-023). */
const expectAnswersReadAsTheirPage = async (
  { request, mailpit, mcpClient }: LettersFirst,
  engine: DbEngine
): Promise<void> => {
  // WHEN: Claire starts by hand a run that waits for her, one whose person has an account
  // already, and one that opens none; then starts the first two from her AI client
  const lea = mailpit.email(`answered-${engine}`)
  const hugo = `known-${lea}`
  const byHand = async (name: string, email: string, first_secret: string) => {
    const answer = await request.post(`/api/automations/${name}/trigger`, {
      data: { email, first_secret },
    })
    expect(answer.status()).toBe(200)
    return (await answer.json()) as { id: string; status: string; output?: { letter?: string } }
  }
  const waiting = await byHand('ask-by-hand', lea, CHOSEN_PASSWORD)
  const ended = await byHand('open-by-hand', hugo, CHOSEN_PASSWORD)
  const announced = await byHand('announce-by-hand', lea, DOOR_CODE)
  const toHerAi = [
    await mcpClient.callTool('maison_automation_ask-by-hand', {
      email: lea,
      first_secret: CHOSEN_PASSWORD,
    }),
    await mcpClient.callTool('maison_automation_open-by-hand', {
      email: hugo,
      first_secret: CHOSEN_PASSWORD,
    }),
  ].map((answer) => JSON.stringify(answer))

  // THEN: she is answered the letter as the page of each run shows it
  const hidden = 'Welcome. Your first password is ***'
  const answers = [waiting, ended, announced].map(({ status, output }) => [status, output?.letter])
  expect(answers).toEqual([
    ['waiting-approval', hidden],
    ['completed', hidden],
    ['completed', `Welcome. Your door code is ${DOOR_CODE}`],
  ])
  for (const { id, output } of [waiting, ended, announced]) {
    expect((await pageOf(request, id)).steps[0]?.output).toMatchObject({ letter: output?.letter })
  }
  for (const answer of toHerAi) {
    expect(answer).toContain(hidden)
    expect(answer).not.toContain(CHOSEN_PASSWORD)
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-CREATE-USER: which runs hide more than the password', () => {
  test(
    'APP-AUTO-AUTH-CREATEUSER-012: as long as a run has not said which value was the password, while it goes on, once it was cut short, and when its record does not say, every text that started it reads as three stars but an email address, wherever it is read, and one that went to its end hides the password alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      playwright,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
      ai,
    }) => {
      test.setTimeout(240_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the workshop, whose directory keeps its callers waiting, and Claire
          // WHEN: passwords are sent, the runs go on, are cut short, and one is a past run
          // THEN: each shows its email address alone, and one that ended hides the password alone
          await expectUnsaidRunHidesWhatStartedIt(
            {
              request,
              startServerWithSchema,
              createAuthenticatedAdmin,
              signIn,
              playwright,
              executeQuery,
              mailpit,
              mcpClient,
              createApiKey,
              ai,
            },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-013: a recorded error whose text holds the password reads three stars in its place in the weekly summary, in the hourly failure email and on the connections page, the sentence around it kept',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: past runs whose error quotes the password the directory refused
          // WHEN: the emails leave, and Claire opens the connections page
          // THEN: each place keeps the sentence, three stars in place of the password
          await expectToldErrorsHideThePassword(
            {
              request,
              startServerWithSchema,
              createAuthenticatedAdmin,
              signIn,
              executeQuery,
              mailpit,
            },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-014: a recorded run is read by every configuration the app has started with, so a password stays hidden once its automation was changed or removed, and a run whose automation never opened an account in a way the configuration does not follow is read whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
      ai,
    }) => {
      test.setTimeout(240_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the runs the first release of the workshop left in the history
          // WHEN: the second release starts, and Claire reads them
          // THEN: what opened an account is hidden, and every other run is read whole
          await expectPastRunsReadByEveryRelease(
            {
              request,
              startServerWithSchema,
              createAuthenticatedAdmin,
              signIn,
              executeQuery,
              mailpit,
              mcpClient,
              createApiKey,
              ai,
            },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-015: a run that failed before it opened the account it was asked for shows its email address and no other text it was sent, a replay that opens it hides the password alone, and the password of a person a script passed over is hidden too',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: a badge that refuses Léa, and a list with a person who has an account
          // WHEN: her password is sent, the run is replayed, and the list is sent
          // THEN: the failed run shows her address alone, and no password is ever read
          await expectEarlyEndsHideWhatWasSent(
            {
              request,
              startServerWithSchema,
              createAuthenticatedAdmin,
              playwright,
              executeQuery,
              mailpit,
              mcpClient,
              createApiKey,
            },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-016: what is told of a run as it fails, in the email sent at once, to the automation that handles the failure, in the letter that one writes and in the answer to whoever starts or replays the run, reads as the page of the run does, after a wait too, and a handler is handed no step',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: runs refused before a step has said which value is the password
          // WHEN: each fails, at once, after a wait, twice in a row, by hand and on a replay
          // THEN: whoever is told reads three stars in place of it, the sentence around it kept
          const place = await openRefusingWorkshop(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectFailuresToldAsTheirPageShows(
            { request, executeQuery, mailpit, mcpClient },
            engine,
            place
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-017: the recorded run of a failure handler reads as the run it tells, wherever it is read, its error is hidden whole once that run has left the history, and a handler that told a run opening no account is read whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(120_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: two handlers' runs stored with the error whole
          // WHEN: Claire reads them, before and after the runs they tell left the history
          // THEN: the password is never read, and what tells no account is read whole
          await openRefusingWorkshop(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectPastHandlersReadAsTheRunTheyTell(
            { request, executeQuery, mailpit, mcpClient },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-018: when the history does not keep the data that started a run which opens an account, because it is larger than 64 KiB, the run shows three stars for every text of it, its error and the request it waits on included, while it waits and once it ended, while its steps go on with the real values',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: newcomers whose data is larger than the history keeps
          // WHEN: each run waits for Claire, is approved, and goes to its end
          // THEN: every text of it reads three stars, and the letters sent carry the real password
          const place = await openLettersFirst(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectDataNotKeptHidesEveryText(
            { request, playwright, executeQuery, mailpit, mcpClient },
            engine,
            place
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-019: a run recorded without the data that started it, and which opens an account, shows three stars for its error, its steps and its request, in the weekly summary and to a search too, while one whose data is kept hides the password alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: past runs that quote the password, with and without the data that started them
          // WHEN: Claire reads them, the weekly summary, and searches them
          // THEN: what cannot be judged is hidden whole, and the rest is read
          await openLettersFirst(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectPastRunWithoutItsDataHidesEveryText(
            { request, executeQuery, mailpit, mcpClient },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-020: a run that opens no account is read whole, its request, its steps and its error, however large the data that started it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: a door code announced with a photo larger than the history keeps
          // WHEN: the run waits for Claire, is approved, and fails
          // THEN: she reads the door code at each stage
          await openLettersFirst(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectNoAccountReadsWhole({ request, executeQuery, mailpit, mcpClient }, engine)
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-021: what an approval request asks reads as the page of its run does, in the list of requests, in the lists of a table and of a record, in the raw tables, in the first email, in the reminder and on the page the email opens, before and after the decision',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: three runs that ask Claire before they go on
          // WHEN: she reads her lists, her emails and the page they open
          // THEN: the password alone is hidden, and a door code is read
          const place = await openLettersFirst(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectRequestsReadAsTheirRun(
            { request, executeQuery, mailpit, mcpClient },
            engine,
            place
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-022: a run that another run started hides what that one hides, one or two runs away and whatever its record holds, and every text it was handed once the run that started it has left the history',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: a letter noted by another automation, and a failure passed on
          // WHEN: Claire reads the notes, whatever way the runs are stored
          // THEN: each hides what the run that started it hides
          await openLettersFirst(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectStartedRunsReadAsTheOneThatStartedThem(
            { request, executeQuery, mailpit, mcpClient },
            engine
          )
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-CREATEUSER-023: the answer to whoever starts a run by hand or from an AI client reads as the page of the run does when the run waits and when it succeeds, and the answer of a run that opens no account is whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mcpClient,
      createApiKey,
    }) => {
      test.setTimeout(180_000)
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: automations Claire starts by hand
          // WHEN: one waits for her, one ends without an account to open, one opens none
          // THEN: she is answered what the page of each run shows
          await openLettersFirst(
            { startServerWithSchema, createAuthenticatedAdmin, mailpit, mcpClient, createApiKey },
            engine
          )
          await expectAnswersReadAsTheirPage({ request, executeQuery, mailpit, mcpClient }, engine)
        })
      }
    }
  )
})
