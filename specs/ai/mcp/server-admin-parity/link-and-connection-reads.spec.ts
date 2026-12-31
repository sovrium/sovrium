/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  connectionDetailResponseSchema,
  connectionsListResponseSchema,
} from '@/domain/models/api/admin/connections/connections'
import {
  adminLinkDetailResponseSchema,
  adminLinksListResponseSchema,
} from '@/domain/models/api/admin/links'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import {
  bootAdmin,
  callJson,
  expectAdminOffered,
  expectHiddenAndRefusedForLesserRoles,
  expectIndistinguishableNotFound,
  mintLesserKeys,
  readAuditOf,
  textOf,
} from './_helpers'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Link and Connection Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292
 *
 *   crm_admin_links_list        → GET /api/admin/links            (not audited, as the route)
 *   crm_admin_link_read         → GET /api/admin/links/:slug      (not audited, as the route)
 *   crm_admin_connections_list  → GET /api/admin/connections      (connection.list.queried)
 *   crm_admin_connection_read   → GET /api/admin/connections/:id  (connection.detail.queried)
 *
 * NOT mirrored: `GET /api/admin/connections/:name/callback`. It is a GET only
 * because OAuth redirects the browser there; it exchanges a code and stores a
 * token, so it is an action, not a read. Nor are the link mutations, the
 * connection authorize/disconnect actions, or anything that writes.
 *
 * Redaction parity is the point of the connection half: the tools answer what
 * the routes answer, so a token, a refresh token or a credential never reaches
 * an MCP client either.
 */

const LINK_AND_CONNECTION_TOOLS = [
  'crm_admin_links_list',
  'crm_admin_link_read',
  'crm_admin_connections_list',
  'crm_admin_connection_read',
] as const

const SECRET_ACCESS_TOKEN = 'eyJhbGciOiJub25lIn0.mcp-parity-access.must-not-leak'
const SECRET_REFRESH_TOKEN = 'eyJhbGciOiJub25lIn0.mcp-parity-refresh.must-not-leak'

/** Any secret-bearing key or value the routes never serialize. */
const SECRET_PATTERN =
  /credentials|accessToken|access_token|refreshToken|refresh_token|must-not-leak|clientSecret|password/

/** Three declared links in three states, and the table every role sees. */
const LINKS_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      // Every signed-in role reads the invoices, so each is offered their tools.
      permissions: { read: ['admin', 'member', 'viewer'] },
      fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
    },
  ],
  links: [
    {
      slug: 'autumn-offer',
      to: 'https://crm.example/pricing',
      title: 'Autumn offer',
      tags: ['q4-campaign'],
      utm: { source: 'newsletter', medium: 'email', campaign: 'autumn' },
    },
    {
      slug: 'webinar-replay',
      to: 'https://crm.example/webinars/onboarding',
      tags: ['q4-campaign'],
      lifecycle: { validFrom: '2099-01-01T00:00:00Z' },
    },
    {
      slug: 'summer-sale',
      to: 'https://crm.example/sale',
      lifecycle: { validUntil: '2020-09-01T00:00:00Z' },
    },
  ],
} as const

const isoFromNow = (days: number): string =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()

/**
 * Two runtime connections — a Stripe API key and a Google Drive OAuth
 * connection holding one live token of `userId` — seeded the way the admin
 * connections specs seed them: straight into `system.connections` and
 * `system.connection_tokens`, secrets at rest included.
 */
const seedConnections = async (executeQuery: ExecuteQueryFn, userId: string): Promise<void> => {
  await executeQuery(
    `INSERT INTO system.connections (id, name, provider, type, credentials, created_at, updated_at)
     VALUES ('conn-stripe', 'stripe-billing', 'stripe', 'apiKey', $1, $2, $2),
            ('conn-drive', 'google-drive', 'google', 'oauth2', $1, $3, $3)`,
    [
      JSON.stringify({ clientId: 'public-id', clientSecret: 'must-not-leak' }),
      isoFromNow(-30),
      isoFromNow(-10),
    ]
  )
  await executeQuery(
    `INSERT INTO system.connection_tokens
       (id, connection_id, user_id, access_token, refresh_token, expires_at, created_at, updated_at)
     VALUES ('tok-drive-1', 'conn-drive', $1, $2, $3, $4, $5, $5)`,
    [userId, SECRET_ACCESS_TOKEN, SECRET_REFRESH_TOKEN, isoFromNow(20), isoFromNow(-10)]
  )
}

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-LINKS-CONNECTIONS: Link and connection reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-001: an admin credential is offered the four link and connection read tools, each read-only, and no action',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with three links and MCP on
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the four reads are offered, each read-only, non-destructive, idempotent
      expectAdminOffered(mcpClient, tools, LINK_AND_CONNECTION_TOOLS)

      // AND: neither the OAuth callback nor any link or connection action is mirrored
      expect(
        tools
          .map((tool) => tool.name)
          .filter((name) =>
            /^crm_admin_(link|connection)s?_.*(callback|authorize|disconnect|create|update|delete|enable|disable)/.test(
              name
            )
          )
      ).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-002: the links list answers every declared link with its state, and narrows by tag and by state',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an active, a scheduled and an expired link
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))
      const listLinks = async (args: Record<string, unknown>) =>
        decodeOrThrow(adminLinksListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_links_list', args)
        )

      // WHEN: the admin lists every link
      const all = await listLinks({})

      // THEN: the three, each in the state its lifecycle gives it
      expect(all.total).toBe(3)
      expect(Object.fromEntries(all.items.map((link) => [link.slug, link.state]))).toEqual({
        'autumn-offer': 'active',
        'webinar-replay': 'scheduled',
        'summer-sale': 'expired',
      })

      // WHEN: the admin narrows to the campaign tag, then to what is live
      const campaign = await listLinks({ tag: 'q4-campaign' })
      const live = await listLinks({ state: 'active' })

      // THEN: the two tagged links, then the one active link
      expect(campaign.items.map((link) => link.slug).sort()).toEqual([
        'autumn-offer',
        'webinar-replay',
      ])
      expect(live.items.map((link) => link.slug)).toEqual(['autumn-offer'])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-003: reading one link answers its targets and tracking parameters, and an unknown slug is not found',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the autumn offer link, which carries UTM parameters
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads it
      const detail = decodeOrThrow(adminLinkDetailResponseSchema)(
        await callJson(mcpClient, 'crm_admin_link_read', { slug: 'autumn-offer' })
      )

      // THEN: one target, the pricing page, and the newsletter tracking parameters
      expect(detail.link.targets.map((target) => target.to)).toEqual([
        'https://crm.example/pricing',
      ])
      expect(detail.link.utm?.source).toBe('newsletter')
      expect(detail.link.utm?.campaign).toBe('autumn')

      // WHEN: the admin reads a slug never declared
      const missing = await mcpClient.callToolRaw('crm_admin_link_read', { slug: 'black-friday' })

      // THEN: not found
      expect('error' in missing ? missing.error.message : undefined).toMatch(/not found/i)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-004: the connections list answers each runtime connection with its token count and status and never a secret',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a Stripe API key connection and a Google Drive OAuth connection with one live token
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConnections(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the connections
      const result = await mcpClient.callTool('crm_admin_connections_list', {})
      const listed = decodeOrThrow(connectionsListResponseSchema)(JSON.parse(textOf(result)))

      // THEN: both connections, the OAuth one counting its one token
      const byName = new Map(listed.connections.map((connection) => [connection.name, connection]))
      expect(byName.get('google-drive')).toMatchObject({ type: 'oauth2', tokenCount: 1 })
      expect(byName.get('stripe-billing')).toMatchObject({ type: 'apiKey', tokenCount: 0 })

      // AND: no token, refresh token or credential is anywhere in the answer
      expect(JSON.stringify(result)).not.toMatch(SECRET_PATTERN)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-005: reading one connection answers its per-user token status and never a secret',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the Google Drive connection with one live token of the admin
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConnections(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads it
      const result = await mcpClient.callTool('crm_admin_connection_read', { id: 'conn-drive' })
      const detail = decodeOrThrow(connectionDetailResponseSchema)(JSON.parse(textOf(result)))

      // THEN: the connection, and one token row naming its user and expiry
      expect(detail.connection.name).toBe('google-drive')
      expect(detail.tokens.map((token) => token.userId)).toEqual([adminId])
      expect(detail.tokens[0]!.expiresAt).not.toBeNull()

      // AND: the token itself is not in the answer
      expect(JSON.stringify(result)).not.toMatch(SECRET_PATTERN)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-006: an unknown connection id and a malformed one get the same not-found error and no detail event',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: real connections exist, so "not found" is not an empty store
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConnections(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads a connection id nobody has, then a malformed one
      // THEN: both are the same not-found error
      expectIndistinguishableNotFound(
        await mcpClient.callToolRaw('crm_admin_connection_read', { id: 'conn-salesforce' }),
        await mcpClient.callToolRaw('crm_admin_connection_read', { id: "conn-drive' OR '1'='1" })
      )

      // AND: no connection detail event was written
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.filter((entry) => entry.action === 'connection.detail.queried')).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-007: member and viewer credentials are not offered the link and connection reads and are refused by name',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: two connections, member and viewer keys, then the admin
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConnections(executeQuery, adminId)

      // WHEN: each lesser credential lists its tools and calls every read by name
      // THEN: none is offered, every call is refused, and no refusal names a link target or a connection
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: [
          ['crm_admin_links_list', {}],
          ['crm_admin_link_read', { slug: 'autumn-offer' }],
          ['crm_admin_connections_list', {}],
          ['crm_admin_connection_read', { id: 'conn-drive' }],
        ],
        positiveControl: 'crm_invoices_list',
        secrets: ['https://crm.example/pricing', 'google-drive', 'stripe-billing'],
      })

      // AND: no read was recorded
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-008: the connection reads write the events their endpoints write, over MCP, and the link reads write none',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three links, two connections, the admin connected
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConnections(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin calls each of the four reads once
      await mcpClient.callTool('crm_admin_links_list', {})
      await mcpClient.callTool('crm_admin_link_read', { slug: 'autumn-offer' })
      await mcpClient.callTool('crm_admin_connections_list', {})
      await mcpClient.callTool('crm_admin_connection_read', { id: 'conn-drive' })

      // THEN: two events, the connection list and the connection read, stamped
      // as MCP reads — the link routes write none, so the link tools write none
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.map((entry) => [entry.action, entry.transport]).sort()).toEqual([
        ['connection.detail.queried', 'mcp'],
        ['connection.list.queried', 'mcp'],
      ])
      expect(audit.find((entry) => entry.action === 'connection.detail.queried')?.resource.id).toBe(
        'conn-drive'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-REGRESSION: an admin checks links and integrations over MCP without a secret leaving the server',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three links, two connections, member and viewer keys, then the admin
      await startServerWithSchema(LINKS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConnections(executeQuery, adminId)

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-007: member and viewer credentials are not offered the link and connection reads', async () => {
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: [
            ['crm_admin_links_list', {}],
            ['crm_admin_connection_read', { id: 'conn-drive' }],
          ],
          positiveControl: 'crm_invoices_list',
          secrets: ['google-drive'],
        })
      })

      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-001: an admin credential is offered the four read tools and no action', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, LINK_AND_CONNECTION_TOOLS)
      })

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-002: the links list answers every declared link with its state', async () => {
        const all = decodeOrThrow(adminLinksListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_links_list')
        )
        expect(all.total).toBe(3)
      })

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-003: reading one link answers its targets and tracking parameters', async () => {
        const detail = decodeOrThrow(adminLinkDetailResponseSchema)(
          await callJson(mcpClient, 'crm_admin_link_read', { slug: 'autumn-offer' })
        )
        expect(detail.link.utm?.source).toBe('newsletter')
      })

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-004: the connections list answers token counts and never a secret', async () => {
        const result = await mcpClient.callTool('crm_admin_connections_list', {})
        decodeOrThrow(connectionsListResponseSchema)(JSON.parse(textOf(result)))
        expect(JSON.stringify(result)).not.toMatch(SECRET_PATTERN)
      })

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-005: reading one connection answers its token status and never a secret', async () => {
        const result = await mcpClient.callTool('crm_admin_connection_read', { id: 'conn-drive' })
        const detail = decodeOrThrow(connectionDetailResponseSchema)(JSON.parse(textOf(result)))
        expect(detail.tokens).toHaveLength(1)
        expect(JSON.stringify(result)).not.toMatch(SECRET_PATTERN)
      })

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-006: an unknown connection id and a malformed one get the same not-found error', async () => {
        expectIndistinguishableNotFound(
          await mcpClient.callToolRaw('crm_admin_connection_read', { id: 'conn-salesforce' }),
          await mcpClient.callToolRaw('crm_admin_connection_read', { id: '../conn-drive' })
        )
      })

      await test.step('APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-008: the connection reads write their endpoint events over MCP and the link reads write none', async () => {
        const audit = await readAuditOf(page.request, adminId)
        expect(audit.map((entry) => [entry.action, entry.transport]).sort()).toEqual([
          ['connection.detail.queried', 'mcp'],
          ['connection.list.queried', 'mcp'],
        ])
      })
    }
  )
})
