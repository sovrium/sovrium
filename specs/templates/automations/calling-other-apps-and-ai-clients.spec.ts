/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { McpTestHelper, asApiKey } from '@/specs/fixtures/mcp'
import { projectNotes } from '@/specs/helpers/project-notes'
import {
  ARI,
  CONFIG_PATH,
  LOU,
  recordBy,
  scaffoldFile,
  scaffoldTemplate,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './birch'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: calling other apps and AI clients (area INT)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-011)
 * Rows: docs/user-stories/template-apps/automations/stories.md, INT-16 to INT-21
 *
 * Every criterion asserts what the template does, and the regression replays them all. The
 * catalogue rows INT-01 to INT-15 and INT-20 are out of scope by product design.
 *
 * The app boots with the warehouse pointed at a local receiver and a key for it, for the criteria
 * that read the connection.
 */

const WAREHOUSE_KEY = 'birch-warehouse-key-0123456789'

/** The warehouse the template would call, standing in as a local receiver. */
const warehouse: {
  url: string
  received: readonly { headers: Record<string, unknown>; body: unknown }[]
} = {
  url: '',
  received: [],
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-077 — INT-16 */
async function expectWarehouseCalledWithItsKey(page: Page, url: string): Promise<void> {
  const before = warehouse.received.length
  // Lou sends BC-1044 to the warehouse again, from the button on the order
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1044'])
  const pressed = await page.request.post(
    `${url}/api/tables/orders/records/${order.id}/buttons/resend_to_warehouse`
  )
  expect(pressed.status()).toBeLessThan(300)
  // The call goes over the warehouse connection, which signs it with its key
  await expect.poll(() => warehouse.received.length, { timeout: 30_000 }).toBeGreaterThan(before)
  const call = warehouse.received.at(-1)
  expect(call?.headers['authorization']).toBe(`Bearer ${WAREHOUSE_KEY}`)
  expect(call?.body).toMatchObject({ ref: 'BC-1044' })
}

/** APP-TEMPLATE-AUTOMATIONS-078 — INT-17 */
async function expectShopConnectionDeclared(page: Page, url: string): Promise<void> {
  // The shop is a private integration: one connection of the app's own
  const response = await page.request.get(`${url}/api/admin/connections`)
  const body = (await response.json()) as { connections: readonly { name: string }[] }
  expect(body.connections.map((c) => c.name)).toContain('birch-shop')
}

/** APP-TEMPLATE-AUTOMATIONS-079 — INT-18 */
async function expectAiClientActsAsLou(page: Page, url: string): Promise<void> {
  // The scaffold says how to turn the MCP server on
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('MCP_ENABLED')

  // Lou creates an API key from her account, for her AI client
  const created = await page.request.post(`${url}/api/auth/api-key/create`, {
    data: { name: 'Lou on Claude Desktop' },
  })
  expect(created.ok()).toBe(true)
  const { key } = (await created.json()) as { key: string }

  // The AI client holds only the key, no session
  const client = await request.newContext({ baseURL: url })
  try {
    const mcp = new McpTestHelper(client)
    await mcp.connect('http', asApiKey(key))

    // It sees the orders and the resend-to-warehouse workflow among its tools
    const { tools } = await mcp.listTools()
    const names = tools.map((tool) => tool.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'birch-and-co_automation_resend-to-warehouse',
        'birch-and-co_orders_list',
      ])
    )

    // Asked to send BC-1044 to the warehouse again, it runs the workflow as Lou
    const before = warehouse.received.length
    const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1044'])
    const result = await mcp.callTool('birch-and-co_automation_resend-to-warehouse', {
      recordId: order.id,
    })
    expect(result.isError).not.toBe(true)

    // The warehouse receives the order, signed with its key, as from the button
    await expect.poll(() => warehouse.received.length, { timeout: 30_000 }).toBeGreaterThan(before)
    const call = warehouse.received.at(-1)
    expect(call?.headers['authorization']).toBe(`Bearer ${WAREHOUSE_KEY}`)
    expect(call?.body).toMatchObject({ ref: 'BC-1044', resent: true })
  } finally {
    await client.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-080 — INT-19 */
async function expectShopMcpServerNamedAndListed(page: Page, url: string): Promise<void> {
  // The assistant names the shop platform's MCP server; the scaffold lists, for the operator,
  // the variables that declare it, the key as a placeholder and never a secret
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const agent = await readFile(
      join(scaffold.dir, 'config', 'agents', 'orders-assistant.yaml'),
      'utf8'
    )
    expect(agent).toMatch(/^mcp:\s*\n\s+servers:\s*\[\s*shop\s*\]/m)
    const env = await readFile(join(scaffold.dir, '.env.example'), 'utf8')
    expect(env).toMatch(/^#?\s*MCP_CLIENT_SERVERS=/m)
    expect(env).toMatch(/^#?\s*MCP_AUTH_TYPE_SHOP=/m)
    // Commented out, with the placeholder the shop's key replaces: no secret ships
    expect(env).toMatch(/^#\s*MCP_AUTH_TOKEN_SHOP=your-shop-mcp-token(\s+#.*)?$/m)
    const notes = await projectNotes(scaffold.dir)
    for (const word of ['mcp.servers', 'MCP_CLIENT_SERVERS', 'MCP_AUTH_TOKEN_SHOP']) {
      expect(notes, word).toContain(word)
    }
  } finally {
    await scaffold.cleanup()
  }

  // Undeclared, it does not stop the template: validate passes and warns, naming the shop
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)
  const said = `${validated.stdout}${validated.stderr}`
  expect(said).toContain('orders-assistant')
  expect(said).toContain('shop')
  expect(said).toContain('MCP_CLIENT_SERVERS')

  // The app this file booted, with no MCP_CLIENT_SERVERS, lists the shop as not declared
  const status = await page.request.get(`${url}/api/ai/mcp/client/status`)
  expect(status.status()).toBe(200)
  const servers = (
    (await status.json()) as {
      readonly servers: readonly {
        readonly name: string
        readonly status: string
        readonly agents?: readonly string[]
      }[]
    }
  ).servers
  expect(servers.find((server) => server.name === 'shop')).toMatchObject({
    status: 'undeclared',
    agents: ['orders-assistant'],
  })

  // And the admin reads it on the Workflows page, under Outside tools
  await page.goto(`${url}/workflows`)
  await expect(page.getByRole('heading', { level: 2, name: 'Outside tools' })).toBeVisible()
  const shop = page
    .getByRole('table', { name: 'Outside tools' })
    .locator('tbody tr')
    .filter({ hasText: 'shop' })
  await expect(shop).toHaveCount(1)
  await expect(shop).toContainText('Not declared yet')
}

/** APP-TEMPLATE-AUTOMATIONS-104 — INT-18 */
async function expectMemberCreatesHisOwnKey(page: Page, url: string): Promise<void> {
  // Ari, a member, signs in and opens his Account page
  await page.context().clearCookies()
  await signIn(page, url, ARI)
  try {
    await page.goto(`${url}/account`)
    // He names a key for his AI client and creates it himself
    const create = page.getByRole('form', { name: 'Create an API key' })
    await create.getByLabel('Name').fill("Ari's AI client")
    await create.getByRole('button', { name: 'Create a key' }).click()
    // The key is shown to him once
    const revealed = page.getByTestId('api-key-secret')
    await expect(revealed).toBeVisible()
    const key = (await revealed.textContent())?.trim() ?? ''
    expect(key.length).toBeGreaterThan(20)
    // A tool holding only that key reads the orders, as Ari
    const read = await fetch(`${url}/api/tables/orders/records?limit=100`, {
      headers: { 'x-api-key': key },
    })
    expect(read.status).toBe(200)
    expect(((await read.json()) as { records: readonly unknown[] }).records).toHaveLength(6)
    // …and once the page is left, the key is shown nowhere on it again
    await page.reload()
    expect(await page.content()).not.toContain(key)
  } finally {
    await page.context().clearCookies()
    await signIn(page, url, LOU)
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-011: Calling other apps and AI clients', () => {
  const receiver: { close: () => Promise<void> } = { close: async () => undefined }

  test.beforeAll(async () => {
    const started = await startReceiver()
    warehouse.url = started.url
    warehouse.received = started.received as unknown as typeof warehouse.received
    receiver.close = started.close
  })

  const app = useSeededTemplate(() => ({
    WAREHOUSE_WEBHOOK_URL: `${warehouse.url}/orders`,
    WAREHOUSE_API_KEY: WAREHOUSE_KEY,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${new URL(warehouse.url).port}`,
    MCP_ENABLED: 'true',
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test.afterAll(async () => {
    await receiver.close()
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-077: INT-16 · the template calls the warehouse over a connection that holds its key, so an order sent from its button reaches it signed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where resend-to-warehouse calls through the warehouse connection reading WAREHOUSE_API_KEY
      // WHEN: Lou presses Resend to warehouse on BC-1044
      // THEN: the warehouse receives BC-1044 with the key as a bearer token
      await expectWarehouseCalledWithItsKey(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-078: INT-17 · the template declares the shop as a private integration, a birch-shop connection of its own',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the birch-shop connection
      // WHEN: Lou lists the connections of the app
      // THEN: birch-shop is one of them
      await expectShopConnectionDeclared(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-079: INT-18 · an AI client holding the API key Lou created lists the orders and the resend-to-warehouse workflow, and sends BC-1044 to the warehouse as her',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template with MCP_ENABLED=true, its scaffold .env.example naming MCP_ENABLED
      // WHEN: Lou creates an API key and her AI client lists the tools and calls resend-to-warehouse on BC-1044
      // THEN: the tools include the orders and the workflow, and the warehouse receives BC-1044 signed with its key
      await expectAiClientActsAsLou(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-080: INT-19 · orders-assistant names the shop platform's MCP server, whose address and key the scaffold lists for the operator; while it is not declared the app starts, validate warns naming it, and the Workflows page lists it as Not declared yet",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(120_000)
      // GIVEN: the template, its assistant naming shop in mcp.servers, booted with no MCP_CLIENT_SERVERS
      // WHEN: the scaffold is read, the template validated, and Lou reads the MCP client status and the Workflows page
      // THEN: the agent names shop, .env.example lists MCP_CLIENT_SERVERS, MCP_AUTH_TYPE_SHOP and a placeholder MCP_AUTH_TOKEN_SHOP, validate passes with a warning naming orders-assistant, shop and MCP_CLIENT_SERVERS, the status lists shop undeclared for orders-assistant, and the Outside tools table reads it Not declared yet
      await expectShopMcpServerNamedAndListed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-104: INT-18 · a member creates an API key for his AI client himself on his Account page, shown once, and that key reads the orders',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose Account page lets each person create an API key
      // WHEN: Ari names and creates a key at /account, then a tool reads the orders with it
      // THEN: the key is shown once, the tool reads the six orders, and the reloaded page no longer shows the key
      await expectMemberCreatesHisOwnKey(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-INT-REGRESSION: the template reaches other apps through connections, and AI clients reach it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-077: the warehouse called with its key', async () => {
        await expectWarehouseCalledWithItsKey(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-078: the shop connection', async () => {
        await expectShopConnectionDeclared(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-079: an AI client acting as Lou over MCP', async () => {
        await expectAiClientActsAsLou(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-080: the shop MCP server named, and listed while not declared', async () => {
        await expectShopMcpServerNamedAndListed(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-104: a member creates his own API key', async () => {
        await expectMemberCreatesHisOwnKey(page, url)
      })
    }
  )
})
