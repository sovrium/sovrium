/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/mcp/tools` — the tools this config compiles for
 * MCP, as rows the console's MCP page renders through a row template.
 *
 * Source story: docs/user-stories/as-business-admin/admin/config/mcp-tools.md
 * Schema: src/domain/models/api/admin/mcp/tools.ts
 *
 * The endpoint is a read operation in
 * `src/application/use-cases/admin/developer-read-operations.ts`, mounted by
 * `src/presentation/api/admin/read-operation-routes.ts`, over
 * `src/application/use-cases/admin/config/mcp-tool-listing.ts`.
 *
 * ─── THE PROMISE THIS ENDPOINT MAKES ────────────────────────────────────────
 *
 * That what an operator reads here and what an AI receives over `tools/list`
 * are one set of identifiers. `-001` is the only spec that can check it, and it
 * does so by asserting the exact `{appName}_{entity}_{operation}` names rather
 * than a shape — a listing that agreed on shape and disagreed on names would be
 * worse than no listing, because an operator would act on it.
 *
 * ─── THE WHOLE CATALOGUE, NO AI-SPECIFIC KEY ────────────────────────────────
 *
 * An AI connected to an account does what that account may do, so the config
 * compiles five tools per table and one per manual automation, with nothing
 * declared for AI. The listing is that whole catalogue, never one role's view:
 * what one account is offered is the consent screen's and `tools/list`'s
 * business. An action template is never a tool, so `action` is no category.
 *
 * ─── WHERE THE WORDS LIVE ───────────────────────────────────────────────────
 *
 * A tool's own `description` is published, because `listMcpTools` builds it from
 * the same shared helpers the wire compiler calls — it is the sentence an AI
 * already receives. The category HEADINGS are not, because "Data" and
 * "Automations" exist nowhere but on the console's page. `-002` asserts that
 * split at the HTTP boundary (DEC-117).
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { mcpToolsResponseSchema } from '@/domain/models/api/admin/mcp'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'MCP Admin' }

/** The five operations every table compiles to, in the listing's order. */
const OPERATIONS = ['read', 'list', 'create', 'update', 'delete'] as const

/**
 * A partner desk with two tables, one manual automation and one action
 * template, and no AI-specific key anywhere: both families have rows, and the
 * action template is the one thing that must never become one.
 */
const exposedApp = {
  name: 'mcp-listing-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { name: 'clients', fields: [{ name: 'email', type: 'single-line-text' }] },
    { name: 'demandes', fields: [{ name: 'subject', type: 'single-line-text' }] },
  ],
  automations: [
    {
      name: 'close-quarter',
      trigger: { type: 'manual', label: 'Close the quarter' },
      actions: [
        {
          name: 'mark_closed',
          type: 'state',
          operator: 'set',
          props: { key: 'quarter_closed', value: 'true' },
        },
      ],
    },
  ],
  actions: [
    {
      name: 'notify-client',
      action: {
        name: 'notify',
        type: 'state',
        operator: 'set',
        props: { key: 'client_notified', value: 'true' },
      },
    },
  ],
} as const

/** Every name the catalogue of {@link exposedApp} holds: the tables, then the automation. */
const EXPOSED_NAMES = [
  ...['clients', 'demandes'].flatMap((table) =>
    OPERATIONS.map((operation) => `mcp-listing-app_${table}_${operation}`)
  ),
  'mcp-listing-app_automation_close-quarter',
]

/**
 * An app with no table and no manual automation: the config that compiles no
 * tool. Its positive control is {@link exposedApp}, which the same endpoint
 * answers with eleven named rows.
 */
const bareApp = {
  name: 'mcp-listing-bare-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

test.describe('US-ADMIN-CONFIG-MCP-TOOLS: the MCP tools this config exposes to an AI', () => {
  test(
    'ADMIN-CONFIG-MCP-TOOLS-001: every table’s five operations and every manual automation appear as rows whose names are the ones the MCP server advertises, with no AI-specific key in the config',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a desk with two tables, a manual automation and an action
      // template, none of them declaring anything for AI
      await startServerWithSchema(exposedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the tools listing
      const response = await page.request.get('/api/admin/mcp/tools')

      // THEN: 200 with a body that parses against the canonical contract
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(mcpToolsResponseSchema)(await response.json())

      // AND: the names are the EXACT identifiers the server advertises,
      // namespaced by `app.name`: five per table, one for the automation.
      // Asserting the names rather than the count is the whole point: a listing
      // that agreed on shape and disagreed on names would be worse than none.
      expect(parsed.tools.map((tool) => tool.name).toSorted()).toEqual(EXPOSED_NAMES.toSorted())
      expect(parsed.total).toBe(11)

      // AND: the catalogue keeps the operator's order: the tables' rows first,
      // then the automation's
      expect(parsed.tools.map((tool) => tool.category)).toEqual([
        ...Array.from({ length: 10 }, () => 'table'),
        'automation',
      ])

      // AND: the action template is never a row
      expect(parsed.tools.some((tool) => tool.name.includes('notify-client'))).toBe(false)

      // AND: each row carries its own description, the sentence the wire
      // compiler sends an AI client
      expect(parsed.tools.every((tool) => tool.description.length > 0)).toBe(true)
    }
  )

  test(
    'ADMIN-CONFIG-MCP-TOOLS-002: a config with no table and no manual automation answers with an empty array and a zero, never a message',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with no table and no manual automation
      await startServerWithSchema(bareApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the tools listing
      const response = await page.request.get('/api/admin/mcp/tools')
      const body = await response.text()

      // THEN: 200, not 404. An app compiling no tool is a valid configuration,
      // and a 404 would say the address is wrong rather than that the answer
      // is "nothing".
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(mcpToolsResponseSchema)(JSON.parse(body))
      expect(parsed.tools).toEqual([])
      expect(parsed.total).toBe(0)

      // AND: no sentence explaining the emptiness crosses the wire: the empty
      // state is this page's words, gated in its own config on a published
      // count (DEC-117), and no AI-specific key is suggested. The positive
      // control is -001: the same endpoint returns eleven named rows for an
      // app with tables and an automation.
      expect(body).not.toContain('No tools exposed')
      expect(body).not.toContain('aiAccess')

      // AND: no category heading either. The discriminant is published; the
      // word a reader sees is not.
      expect(body).not.toContain('Automations')
      expect(body).not.toContain('"label"')
    }
  )

  test(
    'ADMIN-CONFIG-MCP-TOOLS-003: the category param narrows the listing to tables or automations, total counts the matches rather than the catalogue, and action is refused as no category',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the desk compiling ten table tools and one automation tool
      await startServerWithSchema(exposedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin narrows to the table category
      const tables = decodeOrThrow(mcpToolsResponseSchema)(
        await (await page.request.get('/api/admin/mcp/tools?category=table')).json()
      )

      // THEN: the ten table tools, and `total` counts the MATCHES — the figure
      // a consumer gating on this response needs, not the catalogue size
      expect(tables.tools).toHaveLength(10)
      expect(tables.total).toBe(10)
      expect(tables.tools.every((tool) => tool.category === 'table')).toBe(true)

      // WHEN: the admin narrows to the automation category
      const automations = decodeOrThrow(mcpToolsResponseSchema)(
        await (await page.request.get('/api/admin/mcp/tools?category=automation')).json()
      )

      // THEN: the one automation tool, not the unfiltered catalogue
      expect(automations.tools.map((tool) => tool.name)).toEqual([
        'mcp-listing-app_automation_close-quarter',
      ])
      expect(automations.total).toBe(1)

      // AND: `action` is no category, and is refused like any other word the catalogue
      // does not hold, rather than answered with the whole catalogue or an empty list
      const actions = await page.request.get('/api/admin/mcp/tools?category=action')
      expect(actions.status()).toBe(400)
      const bogus = await page.request.get('/api/admin/mcp/tools?category=agent')
      expect(bogus.status()).toBe(400)
    }
  )

  test(
    'ADMIN-CONFIG-MCP-TOOLS-004: an anonymous caller receives 404, never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an auth-enabled app with nobody signed in
      await startServerWithSchema(exposedApp)

      // WHEN: an anonymous caller probes the endpoint
      const response = await page.request.get('/api/admin/mcp/tools')

      // THEN: 404. Which tools an instance compiles is a map of its write
      // surface; a 401 would confirm the address answers to an admin (rule S1).
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-CONFIG-MCP-TOOLS-REGRESSION: an operator reads their exposed tool surface across both branches',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('ADMIN-CONFIG-MCP-TOOLS-001: every table and manual automation contributes the names the server advertises', async () => {
        await startServerWithSchema(exposedApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const parsed = decodeOrThrow(mcpToolsResponseSchema)(
          await (await page.request.get('/api/admin/mcp/tools')).json()
        )
        expect(parsed.tools.map((tool) => tool.name).toSorted()).toEqual(EXPOSED_NAMES.toSorted())
      })

      await test.step('ADMIN-CONFIG-MCP-TOOLS-003: the category param narrows, and action or an unknown word is refused', async () => {
        const automations = decodeOrThrow(mcpToolsResponseSchema)(
          await (await page.request.get('/api/admin/mcp/tools?category=automation')).json()
        )
        expect(automations.total).toBe(1)
        expect((await page.request.get('/api/admin/mcp/tools?category=action')).status()).toBe(400)
        expect((await page.request.get('/api/admin/mcp/tools?category=agent')).status()).toBe(400)
      })

      await test.step('ADMIN-CONFIG-MCP-TOOLS-002: an app with no table and no manual automation answers a zero', async () => {
        await startServerWithSchema(bareApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const body = await (await page.request.get('/api/admin/mcp/tools')).text()
        const parsed = decodeOrThrow(mcpToolsResponseSchema)(JSON.parse(body))
        expect(parsed.total).toBe(0)
        expect(body).not.toContain('No tools exposed')
      })

      // LAST, because it drops the session. Signing OUT is what makes the
      // caller anonymous: a second `startServerWithSchema` leaves the session intact.
      await test.step('ADMIN-CONFIG-MCP-TOOLS-004: an anonymous caller gets 404', async () => {
        await page.request.post('/api/auth/sign-out').catch(() => undefined)
        expect((await page.request.get('/api/admin/mcp/tools')).status()).toBe(404)
      })
    }
  )
})
