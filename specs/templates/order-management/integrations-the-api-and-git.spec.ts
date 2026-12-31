/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { join } from 'node:path'
import { request, type Page } from '@playwright/test'
import { Pool } from 'pg'
import { Server, utils } from 'ssh2'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  asBearer,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
  type JsonRpcResponse,
  type McpListToolsResult,
} from '@/specs/fixtures/mcp'
import { startFakeMcpServer, type FakeMcpServer } from '@/specs/fixtures/mcp-fake-server'
import { OAuthTestHelper, generatePkcePair } from '@/specs/fixtures/oauth'
import { holdReads } from '@/specs/helpers/first-answers'
import {
  NINA,
  ROSA,
  THEO,
  apiAs,
  dataGrid,
  fileRefund,
  latestRun,
  listRecords,
  orderActions,
  recordBy,
  recordRows,
  runFromShell,
  scaffoldNotes,
  scaffoldTemplate,
  signIn,
  useEditedTemplate,
  useSeededTemplate,
  withBootedCopy,
  withdrawRefund,
} from './alder-pine'

/**
 * E2E Tests for the order-management template: integrations, the API and Git (area INT)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-010)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, INT-01 to INT-16
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each. The notes for two host rows (090, 092), which no template can wire, stay `test.fixme`.
 */

async function connections(url: string): Promise<string> {
  const response = await (await apiAs(url, ROSA)).get('/api/admin/connections')
  expect(response.status()).toBe(200)
  return JSON.stringify(await response.json())
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-084 — INT-14 */
async function expectAppIsFiles(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    // Every table, page and workflow is a file the repository keeps
    for (const file of [
      'app.yaml',
      'config/tables/orders.yaml',
      'config/pages/approvals.yaml',
      'config/automations/refund-approval.yaml',
    ]) {
      expect(existsSync(join(scaffold.dir, file)), file).toBe(true)
    }
    const app = await readFile(scaffold.configPath, 'utf8')
    expect(app).toContain('$ref: ./config/tables/orders.yaml')
    // The data and the secrets stay out of it
    const ignored = await readFile(join(scaffold.dir, '.gitignore'), 'utf8')
    expect(ignored).toContain('.sovrium/')
    expect(ignored).toContain('.env')
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-085 — INT-02 */
async function expectCarrierConnection(page: Page, url: string): Promise<void> {
  expect(await connections(url)).toContain('carrier')
  // Track shipment sits in each order's row menu
  await signIn(page, url, THEO)
  const menu = await orderActions(page, url, 'AP-1042')
  await expect(menu.getByRole('menuitem', { name: 'Track shipment' })).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-086 — INT-05 */
async function expectOpenOrdersDeclaredOnce(url: string): Promise<void> {
  // A view is read through its table's records, never as a table of its own
  const open = await listRecords(await apiAs(url, ROSA), 'orders', '&view=open_orders')
  expect(open.length).toBeGreaterThan(0)
  expect(open.every((row) => row.fields['status'] === 'Paid')).toBe(true)
}

/**
 * APP-TEMPLATE-ORDER-MANAGEMENT-088 — INT-07
 *
 * Both runs are recorded from the shell, by a process other than the server:
 * nothing announces them to the open page, so the page can only learn of the
 * second one by reading its runs again on its own.
 */
async function expectRunHistoryRefreshesItself(
  page: Page,
  app: { readonly url: string; readonly dataDir: string }
): Promise<void> {
  await runFromShell(app.dataDir, 'stale-orders')
  await signIn(page, app.url, ROSA)
  const runs = recordRows(dataGrid(page)).filter({ hasText: 'Stale orders check' })
  // Run history arrives with its rows: no read the browser sends can bring them
  const answerReads = await holdReads(page, '/api/admin/automations/runs')
  await page.goto(`${app.url}/runs`)
  await expect(runs.first()).toBeVisible()
  const shown = await runs.count()
  answerReads()
  await answerReads.stop()
  // And a run recorded meanwhile joins them within the fifteen seconds, without a reload
  const reloads: string[] = []
  page.on('request', (request) => {
    if (request.isNavigationRequest()) reloads.push(request.url())
  })
  await runFromShell(app.dataDir, 'stale-orders')
  await expect(runs).toHaveCount(shown + 1, { timeout: 25_000 })
  expect(reloads).toEqual([])
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-090 — INT-11 */
async function expectAdminApiExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('/api/admin/users')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-092 — INT-13 */
async function expectEditorExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/VS Code/)
}

/** One server of the operator's MCP client status, as `/api/ai/mcp/client/status` answers it. */
async function mcpServerStatus(url: string, name: string): Promise<Record<string, unknown>> {
  const rosa = await apiAs(url, ROSA)
  let found: Record<string, unknown> | undefined
  await expect
    .poll(
      async () => {
        const response = await rosa.get('/api/ai/mcp/client/status')
        if (response.status() !== 200) return `answered ${String(response.status())}`
        const body = (await response.json()) as { servers?: Record<string, unknown>[] }
        found = body.servers?.find((server) => server['name'] === name)
        return found?.['status']
      },
      { timeout: 15_000 }
    )
    .toMatch(/^(connected|undeclared|error)$/)
  return found ?? {}
}

/** The Connections section of Workflows, as the admin reads it. */
async function connectionsSection(page: Page, url: string) {
  await signIn(page, url, ROSA)
  await page.goto(`${url}/workflows`)
  return page.getByRole('region', { name: 'Connections' })
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-093 — INT-16 */
async function expectCarrierNeedsDeclaring(page: Page, url: string): Promise<void> {
  // The scaffold names the carrier's MCP server and its credential for the operator to set
  const { env } = await scaffoldNotes()
  expect(env).toContain('# MCP_CLIENT_SERVERS=carrier=https://mcp.carrier.example/mcp')
  expect(env).toContain('# MCP_AUTH_TYPE_CARRIER=bearer')
  expect(env).toMatch(/^# MCP_AUTH_TOKEN_CARRIER=/m)
  // Booted without it, the app is up and the support agent starts without the carrier's tools
  const carrier = await mcpServerStatus(url, 'carrier')
  expect(carrier['status']).toBe('undeclared')
  expect(JSON.stringify(carrier)).toContain('support-desk')
  expect(carrier['url']).toBeUndefined()
  // and Workflows tells the admin the carrier still needs declaring
  const section = await connectionsSection(page, url)
  const line = section.getByRole('listitem').filter({ hasText: 'carrier' })
  await expect(line).toBeVisible()
  await expect(line).toContainText(/undeclared/i)
  await expect(section).toContainText('MCP_CLIENT_SERVERS')
}

/** The calls the carrier's MCP server received for one order reference. */
function carrierCallsFor(server: FakeMcpServer, reference: string) {
  return server
    .toolCalls()
    .filter((call) => call.name === 'track_shipment' && call.arguments['reference'] === reference)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-116 — INT-16 */
async function expectCarrierCalledFromAssistant(
  page: Page,
  url: string,
  server: FakeMcpServer,
  ai: AiTestHelper
): Promise<void> {
  // Declared, the carrier's server is connected and its tracking tool is offered
  const carrier = await mcpServerStatus(url, 'carrier')
  expect(carrier['status']).toBe('connected')
  const tools = await (await apiAs(url, ROSA)).get('/api/ai/mcp/client/tools')
  expect(tools.status()).toBe(200)
  expect(JSON.stringify(await tools.json())).toContain('track_shipment')
  // The model answers Theo's question with a call to the carrier's tool, then, once it has
  // read the carrier's answer, with prose (reached only if that answer came back to it)
  await ai.seedToolCallResponse(
    'Where is order AP-1042',
    [{ name: 'carrier__track_shipment', arguments: { reference: 'AP-1042' } }],
    { once: true }
  )
  await ai.seedResponse(
    'AP-1042: out for delivery',
    'AP-1042 is out for delivery from the carrier’s Lyon depot.'
  )
  const before = carrierCallsFor(server, 'AP-1042').length
  const chat = await (
    await apiAs(url, THEO)
  ).post('/api/agents/support-desk/chat', {
    data: {
      message: 'Where is order AP-1042 right now?',
      sessionId: 'order-management-carrier-116',
    },
  })
  expect(chat.status()).toBe(200)
  // The carrier's server received the call, and its answer is the reply Theo reads
  expect(carrierCallsFor(server, 'AP-1042')).toHaveLength(before + 1)
  expect(((await chat.json()) as { reply?: string }).reply).toBe(
    'AP-1042 is out for delivery from the carrier’s Lyon depot.'
  )
  // and Workflows reads the carrier connected
  const section = await connectionsSection(page, url)
  await expect(section.getByRole('listitem').filter({ hasText: 'carrier' })).toContainText(
    /connected/i
  )
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-125 — INT-16 */
async function expectCarrierCalledFromWorkflow(
  url: string,
  server: FakeMcpServer,
  ai: AiTestHelper
): Promise<void> {
  const theo = await apiAs(url, THEO)
  const order = await recordBy(theo, 'orders', ['reference', 'AP-1047'])
  // The workflow's agent step asks the support assistant, whose model calls the carrier
  await ai.seedToolCallResponse(
    'AP-1047',
    [{ name: 'carrier__track_shipment', arguments: { reference: 'AP-1047' } }],
    { once: true }
  )
  await ai.seedResponse(
    'AP-1047: out for delivery',
    'AP-1047 is out for delivery from the carrier’s Lyon depot.'
  )
  const before = carrierCallsFor(server, 'AP-1047').length
  const started = await theo.post('/api/automations/carrier-status/trigger', {
    data: { recordId: order.id },
  })
  expect(started.status()).toBe(200)
  // The carrier's server received the call from the workflow, and the run keeps its answer
  await expect
    .poll(() => carrierCallsFor(server, 'AP-1047').length, { timeout: 20_000 })
    .toBe(before + 1)
  const run = await latestRun(url, 'carrier-status')
  expect(run).not.toContain('"failed"')
  expect(run).toContain('AP-1047 is out for delivery from the carrier’s Lyon depot.')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-087 — INT-06 */
async function expectRefundCategories(url: string): Promise<void> {
  const damaged = 'The oak cabinet arrived with a deep scratch along one door'
  const late = 'Delivered nine days after the promised date'
  const damagedId = await fileRefund(url, THEO, { order: 'AP-1044', amount: 70, reason: damaged })
  const lateId = await fileRefund(url, THEO, { order: 'AP-1047', amount: 30, reason: late })
  try {
    // A code step of the refund approval sorts each request by its reason
    const rosa = await apiAs(url, ROSA)
    const categoryOf = async (reason: string): Promise<unknown> =>
      (await recordBy(rosa, 'refunds', ['reason', reason])).fields['category']
    await expect.poll(() => categoryOf(damaged), { timeout: 20_000 }).toBe('Damaged')
    await expect.poll(() => categoryOf(late), { timeout: 20_000 }).toBe('Late')
  } finally {
    await withdrawRefund(url, { id: damagedId, reason: damaged, order: 'AP-1044' }, 'Paid')
    await withdrawRefund(url, { id: lateId, reason: late, order: 'AP-1047' }, 'Paid')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-089 — INT-08 */
async function expectStockChecked(page: Page, url: string, service: StockService): Promise<void> {
  const before = service.asked.length
  // Check stock, in the order's row menu, asks the team's stock service over HTTP
  await signIn(page, url, THEO)
  await (
    await orderActions(page, url, 'AP-1042')
  )
    .getByRole('menuitem', { name: 'Check stock' })
    .click()
  await expect.poll(() => service.asked.length, { timeout: 20_000 }).toBeGreaterThan(before)
  expect(service.asked.at(-1)).toContain('AP-1042')
  // and its run keeps what the service answered
  const run = await latestRun(url, 'check-stock')
  expect(run).toContain('"completed"')
  expect(run).toContain('in_stock')
}

/** The table tools a `tools/list` answer offers, each as `table.operation`, sorted. */
function tableTools(names: readonly string[]): readonly string[] {
  return names
    .map((name) =>
      /_(customers|orders|refunds|settings|statements|stock)_(read|list|create|update|delete)$/.exec(
        name
      )
    )
    .flatMap((match) => (match === null ? [] : [`${match[1]}.${match[2]}`]))
    .toSorted()
}

/**
 * What an AI client connected to the app as `email` is offered: she signs it in
 * by OAuth, as Claude connects, and the client lists its tools on /mcp.
 */
async function toolsOfferedTo(url: string, email: string): Promise<readonly string[]> {
  const person = await apiAs(url, email)
  const oauth = new OAuthTestHelper(person, () => apiAs(url, ROSA))
  const redirectUri = 'http://localhost:33418/cb'
  const { client_id } = await oauth.registerClient({
    clientName: 'Nina’s AI client',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(person)
  const { code } = await oauth.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
  })
  const tokens = await oauth.exchangeCode({
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  // The client holds only its token, no session of hers
  const client = await request.newContext({ baseURL: url })
  try {
    const response = await client.post('/mcp', {
      headers: buildMcpRequestHeaders('tools/list', undefined, asBearer(tokens.access_token)),
      data: buildMcpRequestBody(1, 'tools/list'),
    })
    expect(response.status()).toBe(200)
    const body = (await response.json()) as JsonRpcResponse<McpListToolsResult>
    if ('error' in body) throw new Error(`tools/list failed: ${body.error.message}`)
    return body.result.tools.map((tool) => tool.name)
  } finally {
    await client.dispose()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-091 — INT-12 */
async function expectMcpTools(url: string): Promise<void> {
  // With MCP switched on, the console lists the tools of every table the config declares
  const response = await (await apiAs(url, ROSA)).get('/api/admin/mcp/tools?category=table')
  expect(response.status()).toBe(200)
  const catalogue = JSON.stringify(await response.json())
  for (const table of ['customers', 'orders', 'refunds', 'settings', 'statements']) {
    expect(catalogue, table).toMatch(new RegExp(`_${table}_list`))
  }
  // An AI client Nina connects is offered exactly what her viewer role reaches:
  // reading the customers, the orders, the refunds and the settings, no
  // statement (her role reads none) and no change (her role writes nothing)
  expect(tableTools(await toolsOfferedTo(url, NINA))).toEqual([
    'customers.list',
    'customers.read',
    'orders.list',
    'orders.read',
    'refunds.list',
    'refunds.read',
    'settings.list',
    'settings.read',
  ])
}

/** The team's stock service, a local HTTP endpoint standing in for it while the test runs. */
interface StockService {
  readonly url: string
  readonly asked: string[]
  stop(): void
}

function startStockService(): StockService {
  const asked: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      asked.push(`${request.url} ${await request.text()}`)
      return Response.json({ sku: 'OAK-TBL-180', in_stock: 4 })
    },
  })
  return { url: `http://127.0.0.1:${String(server.port)}`, asked, stop: () => server.stop(true) }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-117 — INT-02 */
async function expectUnsetServicesSaySo(page: Page, url: string): Promise<void> {
  const theo = await apiAs(url, THEO)
  const order = await recordBy(theo, 'orders', ['reference', 'AP-1042'])
  // Each outside service, unset, fails its run and names the variable to set
  for (const [automation, input, variable] of [
    ['track-shipment', { recordId: order.id }, 'CARRIER_API_URL'],
    ['check-stock', { recordId: order.id }, 'STOCK_SERVICE_URL'],
    ['print-labels', { reference: 'AP-1042' }, 'WAREHOUSE_SSH_'],
  ] as const) {
    const started = await theo.post(`/api/automations/${automation}/trigger`, { data: input })
    expect(started.status(), automation).not.toBe(404)
    // The answer and the run both say what is missing; nothing claims success
    expect(await started.text(), automation).toContain(variable)
    const run = await latestRun(url, automation)
    expect(run, automation).toContain('"failed"')
    expect(run, automation).toContain(variable)
    expect(run, automation).toContain('not set up')
  }
  // On the page, Check stock says so in its error toast, and claims no success
  await signIn(page, url, THEO)
  await (
    await orderActions(page, url, 'AP-1042')
  )
    .getByRole('menuitem', { name: 'Check stock' })
    .click()
  await expect(page.getByText(/Stock not checked/)).toBeVisible()
  await expect(page.getByText(/Stock not checked/)).toContainText('STOCK_SERVICE_URL')
  await expect(page.getByText(/The stock service answered/)).toHaveCount(0)
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-010: Integrations, the API and Git', () => {
  // The stock service answers before the app boots, and MCP is switched on as an operator would
  const services: { stock: StockService | undefined } = { stock: undefined }
  const stockService = (): StockService => {
    if (services.stock === undefined) throw new Error('the stock service did not start')
    return services.stock
  }

  test.beforeAll(() => {
    services.stock = startStockService()
  })

  test.afterAll(() => {
    services.stock?.stop()
  })

  const app = useSeededTemplate(() => ({
    MCP_ENABLED: 'true',
    STOCK_SERVICE_URL: stockService().url,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: new URL(stockService().url).host,
  }))

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-084: INT-14 · every table, page and workflow is a file a Git repository keeps, the data and the secrets left out',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded
      // WHEN: its files are listed and its .gitignore read
      // THEN: app.yaml points at one file per table, page and workflow, and .sovrium/ and .env are ignored
      await expectAppIsFiles()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-085: INT-02 · the template adds a carrier connection and a Track shipment action in each order row menu that calls it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the carrier connection the template declares
      // WHEN: Theo opens the row menu of AP-1042
      // THEN: the carrier connection is listed and Track shipment is offered
      await expectCarrierConnection(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-086: INT-05 · the template declares the orders still to ship once, as an open_orders view the pages and the API read',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares the open_orders view
      // WHEN: Rosa reads it through the records API
      // THEN: it lists the Paid orders only
      await expectOpenOrdersDeclaredOnce(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-087: INT-06 · a code step of the refund approval sorts each new request by its reason, a scratch into Damaged and a late delivery into Late',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two requests, one about a scratch, one about a late delivery
      // WHEN: the refund approval runs on each
      // THEN: the first reads Damaged and the second Late
      await expectRefundCategories(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-088: INT-07 · Run history arrives with its runs, then reads them again every fifteen seconds and shows a new one without a reload',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Rosa, an admin, and a run of the stale orders check
      // WHEN: she opens Run history and leaves it open while the check runs again
      // THEN: the page arrives with the first run, and shows the second on its own
      await expectRunHistoryRefreshesItself(page, { url: app.url(), dataDir: app.dataDir() })
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-089: INT-08 · Check stock in the order row menu asks the team stock service over HTTP for the order, and its run keeps the answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the stock service at STOCK_SERVICE_URL
      // WHEN: Theo chooses Check stock in the row menu of AP-1042
      // THEN: the service is asked about AP-1042, and the run keeps its answer
      await expectStockChecked(page, app.url(), stockService())
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-090: INT-11 · the template tells, in its own notes, how to add and remove people through the admin API',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the admin API note
      // WHEN: the template part of its notes are read
      // THEN: it names /api/admin/users
      await expectAdminApiExplained()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-091: INT-12 · with MCP switched on, the console lists the tools of every table, and an AI client Nina connects is offered exactly what her viewer role reaches: reading the customers, the orders, the refunds and the settings, no statement and no change',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: MCP_ENABLED set as the operator would
      // WHEN: Rosa lists the table tools on the console, and Nina, a viewer, connects an AI client by OAuth and it lists its tools
      // THEN: the console lists every table; Nina's client is offered read and list on the four tables her role reads, nothing on the statements, no write
      await expectMcpTools(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-092: INT-13 · the template tells, in its own notes, how to edit the app from VS Code with the schema checking each file',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the editor note
      // WHEN: the template part of its notes are read
      // THEN: it names VS Code
      await expectEditorExplained()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-093: INT-16 · booted without the carrier MCP server declared, the support agent starts without its tools and Workflows tells the admin the carrier needs declaring in MCP_CLIENT_SERVERS',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the support agent names the carrier server, which MCP_CLIENT_SERVERS leaves out
      // WHEN: the scaffold notes, the client status and Workflows are read
      // THEN: the notes name the carrier server and its credential, the status lists it undeclared for support-desk, and the Connections line says so
      await expectCarrierNeedsDeclaring(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-INT-REGRESSION: the app is files a repository keeps',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(720_000) // five more copies boot inside it

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-084: the app is files', async () => {
        await expectAppIsFiles()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-088: Run history arrives with its runs and refreshes itself', async () => {
        await expectRunHistoryRefreshesItself(page, { url: app.url(), dataDir: app.dataDir() })
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-085: the template adds a carrier connection and a Track shipment action in each order row menu that calls it', async () => {
        await expectCarrierConnection(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-086: the template declares the orders still to ship once, as an open_orders view the pages and the API read', async () => {
        await expectOpenOrdersDeclaredOnce(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-087: a code step of the refund approval sorts each new request by its reason, a scratch into Damaged and a late delivery into Late', async () => {
        await expectRefundCategories(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-089: Check stock in the order row menu asks the team stock service over HTTP for the order, and its run keeps the answer', async () => {
        await expectStockChecked(page, app.url(), stockService())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-091: with MCP switched on, the console lists the tools of every table, and an AI client Nina connects is offered exactly what her viewer role reaches: reading the customers, the orders, the refunds and the settings, no statement and no change', async () => {
        await expectMcpTools(app.url())
      })

      // The criteria whose own describe boots another environment, each on a copy of its own
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-117: with the carrier, the stock service and the label server unset, each action ends failed naming the variable to set', async () => {
        await withBootedCopy(
          async () => ({}),
          (copy) => expectUnsetServicesSaySo(page, copy.url)
        )
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-110: the stock table reads the warehouse PostgreSQL stock levels in place, and Stock lists them', async () => {
        const db = await startWarehouse()
        const labels = await startLabelServer()
        try {
          await withBootedCopy(
            async () => warehouseCopy(db, labels),
            (copy) => expectStockReadInPlace(page, copy.url)
          )
        } finally {
          await labels.stop()
          await db.drop()
        }
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-111: Print labels runs the label script on the warehouse server for an order, and its run keeps what the script printed', async () => {
        const db = await startWarehouse()
        const labels = await startLabelServer()
        try {
          await withBootedCopy(
            async () => warehouseCopy(db, labels),
            (copy) => expectLabelsPrinted(copy.url, labels)
          )
        } finally {
          await labels.stop()
          await db.drop()
        }
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-093: booted without the carrier MCP server declared, the support agent starts without its tools and Workflows tells the admin the carrier needs declaring in MCP_CLIENT_SERVERS', async () => {
        await expectCarrierNeedsDeclaring(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-116: with the carrier MCP server declared, Theo asks the support assistant where AP-1042 is, the carrier’s server receives track_shipment for AP-1042, its answer is the reply, and Workflows reads the carrier connected', async () => {
        await withCarrierCopy((url, server, ai) =>
          expectCarrierCalledFromAssistant(page, url, server, ai)
        )
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-125: with the carrier MCP server declared, the Carrier status workflow run for AP-1047 asks the support assistant, the carrier’s server receives track_shipment for AP-1047, and the run keeps the answer', async () => {
        await withCarrierCopy((url, server, ai) => expectCarrierCalledFromWorkflow(url, server, ai))
      })
      // Not folded: APP-TEMPLATE-ORDER-MANAGEMENT-090 and 092, host rows that stay test.fixme
    }
  )
})

// ── The warehouse: its own PostgreSQL database and its label server ────────────

const LABEL_SCRIPT = '/opt/alderpine/print-labels'

/** A fresh ed25519 pair whose halves both parse (ssh2 sometimes drops a leading zero). */
const ed25519 = (): { privateKey: string; publicKey: string } => {
  for (let attempt = 0; attempt < 32; attempt++) {
    const pair = utils.generateKeyPairSync('ed25519')
    const pub = utils.parseKey(pair.public)
    const priv = utils.parseKey(pair.private)
    if (pub instanceof Error || priv instanceof Error) continue
    const a = (Array.isArray(pub) ? pub[0]! : pub).getPublicSSH()
    const b = (Array.isArray(priv) ? priv[0]! : priv).getPublicSSH()
    if (a.equals(b)) return { privateKey: pair.private, publicKey: pair.public }
  }
  throw new Error('could not generate a well-formed ed25519 key pair')
}

const fingerprintOf = (publicKeyLine: string): string => {
  const parsed = utils.parseKey(publicKeyLine)
  if (parsed instanceof Error) throw parsed
  const key = Array.isArray(parsed) ? parsed[0]! : parsed
  return `SHA256:${createHash('sha256').update(key.getPublicSSH()).digest('base64').replace(/=+$/, '')}`
}

interface LabelServer {
  readonly port: number
  readonly fingerprint: string
  readonly clientKey: string
  readonly commands: string[]
  stop(): Promise<void>
}

/** The warehouse's label server: an SSH server that answers each command it is sent. */
async function startLabelServer(): Promise<LabelServer> {
  const hostKey = ed25519()
  const clientKey = ed25519()
  const accepted = utils.parseKey(clientKey.publicKey)
  if (accepted instanceof Error) throw accepted
  const key = Array.isArray(accepted) ? accepted[0]! : accepted
  const commands: string[] = []
  const ssh = new Server({ hostKeys: [hostKey.privateKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method !== 'publickey' || ctx.username !== 'printer') return ctx.reject(['publickey'])
      if (!ctx.key.data.equals(key.getPublicSSH())) return ctx.reject(['publickey'])
      if (ctx.signature === undefined) return ctx.accept()
      return ctx.blob !== undefined && key.verify(ctx.blob, ctx.signature, ctx.hashAlgo)
        ? ctx.accept()
        : ctx.reject(['publickey'])
    })
    client.on('ready', () => {
      client.on('session', (acceptSession) => {
        acceptSession().on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          commands.push(info.command)
          stream.on('end', () => {
            stream.write('labels printed: 1\n')
            stream.exit(0)
            stream.end()
          })
          stream.resume()
        })
      })
    })
    client.on('error', () => undefined)
  })
  const sockets = new Set<Socket>()
  const tcp = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    ssh.injectSocket(socket)
  })
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', () => resolve()))
  const { port } = tcp.address() as AddressInfo
  return {
    port,
    fingerprint: fingerprintOf(hostKey.publicKey),
    clientKey: clientKey.privateKey,
    commands,
    stop: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => tcp.close(() => resolve()))
    },
  }
}

interface Warehouse {
  readonly host: string
  readonly port: number
  readonly database: string
  readonly password: string
  drop(): Promise<void>
}

/** The warehouse's own PostgreSQL stock table, in a database of the test container. */
async function startWarehouse(): Promise<Warehouse> {
  const containerUrl = process.env['TEST_DATABASE_CONTAINER_URL']
  if (containerUrl === undefined || containerUrl === '') {
    throw new Error(
      'TEST_DATABASE_CONTAINER_URL is unset; the PostgreSQL container starts in global setup'
    )
  }
  const database = `warehouse_${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const admin = new Pool({ connectionString: containerUrl, max: 1 })
  await admin.query(`CREATE DATABASE "${database}"`)
  const url = new URL(containerUrl)
  url.pathname = `/${database}`
  const pool = new Pool({ connectionString: url.toString(), max: 1 })
  const password = 'warehouse-reader-pw-2026'
  try {
    for (const statement of [
      'CREATE SCHEMA warehouse',
      `CREATE TABLE warehouse.stock_levels (
         sku text PRIMARY KEY, product text NOT NULL, on_hand integer NOT NULL, bin text
       )`,
      `INSERT INTO warehouse.stock_levels VALUES
         ('OAK-TBL-180', 'Oak dining table 180', 4, 'A-03'),
         ('ASH-CHR-01', 'Ash side chair', 26, 'B-11'),
         ('WAL-SBD-02', 'Walnut sideboard', 0, 'C-07')`,
      `DO $$ BEGIN CREATE ROLE warehouse_reader LOGIN PASSWORD '${password}'; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      'GRANT USAGE ON SCHEMA warehouse TO warehouse_reader',
      'GRANT SELECT ON warehouse.stock_levels TO warehouse_reader',
    ]) {
      await pool.query(statement)
    }
  } finally {
    await pool.end()
  }
  return {
    host: url.hostname === 'localhost' ? '127.0.0.1' : url.hostname,
    port: Number(url.port || 5432),
    database,
    password,
    drop: async () => {
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
      await admin.end()
    },
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-110 — INT-01 */
async function expectStockReadInPlace(page: Page, url: string): Promise<void> {
  // The stock table reads the warehouse's own rows, where they are
  const stock = await listRecords(await apiAs(url, THEO), 'stock')
  expect(stock.map((row) => row.fields['sku']).sort()).toEqual([
    'ASH-CHR-01',
    'OAK-TBL-180',
    'WAL-SBD-02',
  ])
  // and Stock shows them on a page of the back office
  await signIn(page, url, THEO)
  await page.goto(`${url}/stock`)
  const rows = recordRows(dataGrid(page))
  await expect(rows).toHaveCount(3)
  await expect(rows.filter({ hasText: 'Oak dining table 180' })).toContainText('4')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-111 — INT-09 */
async function expectLabelsPrinted(url: string, server: LabelServer): Promise<void> {
  const before = server.commands.length
  // Print labels runs the label script on the warehouse server, for one order
  const started = await (
    await apiAs(url, ROSA)
  ).post('/api/automations/print-labels/trigger', {
    data: { reference: 'AP-1042' },
  })
  expect([200, 202]).toContain(started.status())
  await expect.poll(() => server.commands.length, { timeout: 30_000 }).toBeGreaterThan(before)
  // The command is the one the configuration fixes, the order passed as a quoted argument
  expect(server.commands.at(-1)).toBe(`${LABEL_SCRIPT} 'AP-1042'`)
  // and the run keeps what the script printed
  const run = await latestRun(url, 'print-labels')
  expect(run).toContain('labels printed: 1')
}

/**
 * A copy pointed at the warehouse: the two connections' ports, a literal in the
 * configuration, rewritten to the test's database and label server, and the
 * credentials set as the operator sets them.
 */
function warehouseCopy(db: Warehouse, labels: LabelServer) {
  return {
    edits: [
      { file: 'config/connections/warehouse.yaml', from: /port: 5432/, to: `port: ${db.port}` },
      { file: 'config/connections/warehouse.yaml', from: /mode: verify-full/, to: 'mode: disable' },
      {
        file: 'config/connections/warehouse-server.yaml',
        from: /port: 22\b/,
        to: `port: ${labels.port}`,
      },
    ],
    env: {
      WAREHOUSE_DB_HOST: db.host,
      WAREHOUSE_DB_NAME: db.database,
      WAREHOUSE_DB_USER: 'warehouse_reader',
      WAREHOUSE_DB_PASSWORD: db.password,
      WAREHOUSE_SSH_HOST: '127.0.0.1',
      WAREHOUSE_SSH_USER: 'printer',
      WAREHOUSE_SSH_KEY: labels.clientKey,
      WAREHOUSE_SSH_HOST_KEY: labels.fingerprint,
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${db.host}:${db.port},127.0.0.1:${labels.port}`,
    },
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-010: Integrations, the API and Git, against the warehouse', () => {
  // The warehouse's database and label server exist only while the test runs: a
  // scaffolded copy points the two connections at them (a port is a literal in
  // the configuration), and the credentials are set as the operator sets them.
  const warehouse: { db: Warehouse | undefined; labels: LabelServer | undefined } = {
    db: undefined,
    labels: undefined,
  }
  const labels = (): LabelServer => {
    if (warehouse.labels === undefined) throw new Error('the label server did not start')
    return warehouse.labels
  }
  const app = useEditedTemplate(async () => {
    warehouse.db = await startWarehouse()
    warehouse.labels = await startLabelServer()
    return warehouseCopy(warehouse.db, warehouse.labels)
  })

  test.afterAll(async () => {
    await warehouse.labels?.stop()
    await warehouse.db?.drop()
  })

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-110: INT-01 · the stock table reads the warehouse PostgreSQL stock levels in place, and Stock lists them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the warehouse database holding three stock lines, and the warehouse connection
      // WHEN: Theo lists the stock and opens Stock
      // THEN: the three lines are read where they are, and the page shows them
      await expectStockReadInPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-111: INT-09 · Print labels runs the label script on the warehouse server for an order, and its run keeps what the script printed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the warehouse label server, known by its host key
      // WHEN: Rosa runs Print labels for AP-1042
      // THEN: the server runs the fixed script with AP-1042 quoted, and the run keeps its output
      await expectLabelsPrinted(app.url(), labels())
    }
  )
})

/** A local MCP server standing in for the carrier's, with its shipment tracking tool. */
const startCarrierServer = (): Promise<FakeMcpServer> =>
  startFakeMcpServer({
    serverName: 'carrier',
    tools: [
      {
        name: 'track_shipment',
        description: 'Where a shipment is, by the order reference it carries',
        inputSchema: {
          type: 'object',
          properties: { reference: { type: 'string' } },
          required: ['reference'],
        },
        annotations: { readOnlyHint: true },
        result: (args) => `${String(args['reference'])}: out for delivery, Lyon depot`,
      },
    ],
  })

/** The environment an operator sets to declare the carrier's server, with a model set. */
const carrierEnv = (server: FakeMcpServer, ai: AiTestHelper): Record<string, string> => ({
  ...ai.getEnv(),
  MCP_CLIENT_SERVERS: `carrier=${server.url}`,
  MCP_AUTH_TYPE_CARRIER: 'bearer',
  MCP_AUTH_TOKEN_CARRIER: 'carrier-spec-token-2026',
  SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
})

/** Run `check` on a copy booted with the carrier's server declared, then stop both. */
async function withCarrierCopy(
  check: (url: string, server: FakeMcpServer, ai: AiTestHelper) => Promise<void>
): Promise<void> {
  const server = await startCarrierServer()
  const ai = new AiTestHelper()
  try {
    await withBootedCopy(
      async () => ({ env: carrierEnv(server, ai) }),
      (copy) => check(copy.url, server, ai)
    )
  } finally {
    await server.close()
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-010: Integrations, the API and Git, with the carrier MCP server declared', () => {
  // A local MCP server stands in for the carrier's, declared as the operator would
  const carrier: { server: FakeMcpServer | undefined } = { server: undefined }

  test.beforeAll(async () => {
    carrier.server = await startCarrierServer()
  })

  test.afterAll(async () => {
    await carrier.server?.close()
  })

  // The test AI provider stands in for the operator's model, scripted per question
  const ai = new AiTestHelper()
  const carrierServer = (): FakeMcpServer => {
    if (carrier.server === undefined) throw new Error('the carrier MCP server did not start')
    return carrier.server
  }

  const app = useSeededTemplate(() => carrierEnv(carrierServer(), ai))

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-116: INT-16 · with the carrier MCP server declared, Theo asks the support assistant where AP-1042 is, the carrier’s server receives track_shipment for AP-1042, its answer is the reply, and Workflows reads the carrier connected',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: MCP_CLIENT_SERVERS declares the carrier, as the operator sets it, and a model is set
      // WHEN: Theo asks the support assistant where order AP-1042 is
      // THEN: the carrier's server receives track_shipment for AP-1042, the reply carries its answer, and the Connections line reads connected
      await expectCarrierCalledFromAssistant(page, app.url(), carrierServer(), ai)
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-125: INT-16 · with the carrier MCP server declared, the Carrier status workflow run for AP-1047 asks the support assistant, the carrier’s server receives track_shipment for AP-1047, and the run keeps the answer',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the carrier declared and a model set
      // WHEN: Theo starts the carrier-status workflow for order AP-1047
      // THEN: its agent step reaches the carrier's server with track_shipment for AP-1047, the run does not fail, and it keeps the assistant's answer
      await expectCarrierCalledFromWorkflow(app.url(), carrierServer(), ai)
    }
  )
})

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-010: Integrations, the API and Git, with no outside service set', () => {
  // The carrier, the stock service and the label server are left unset, as on a fresh scaffold
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-117: INT-02 · with the carrier, the stock service and the label server unset, Track shipment, Check stock and Print labels each end failed naming the variable to set, and Check stock says so in its error toast',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: no CARRIER_API_URL, STOCK_SERVICE_URL or WAREHOUSE_SSH_* set
      // WHEN: Theo starts the three actions through the API, then chooses Check stock in the row menu of AP-1042
      // THEN: each run ends failed naming its variable, and the page shows Stock not checked naming STOCK_SERVICE_URL, with no success toast
      await expectUnsetServicesSaySo(page, app.url())
    }
  )
})
