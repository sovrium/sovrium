/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  MCP_AUTH,
  asApiKey,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
} from '@/specs/fixtures/mcp'

// Stays on the spawned server: its steps vary MCP environment variables validated and read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for MCP Server Foundation (env-var mount + default-off)
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server.md
 *
 * Validates that the MCP route is mounted only when MCP_ENABLED=true,
 * the env-var validation pipeline rejects misconfigured deployments at startup,
 * and the operator's switch is the only one: with MCP on, a caller's tools are
 * the tables her role may use, with no AI-specific key in the config.
 *
 * ## Credential (DEC-095)
 *
 * `/mcp` takes an API key on `x-api-key`, so every step here boots with {@link MCP_AUTH} and
 * issues a real admin-owned key. Three criteria rest on that rule:
 *
 *  - **-006**: MCP enabled with no usable credential source refuses the boot. The condition is
 *    `MCP_ENABLED=true` without `app.auth`.
 *  - **-007**: a malformed MCP environment variable refuses the boot with a descriptive error,
 *    shown on `MCP_MOUNT_PATH`, whose pattern is checked when the environment is decoded.
 *  - **-010**: with no `MCP_AUTH_STRATEGY` set at all, a key authenticates, because the header
 *    selects the verifier.
 */

test.describe('US-AI-MCP-SERVER: Mount the MCP server route from environment configuration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-SERVER-001: /mcp returns 404 when MCP_ENABLED=false even with a valid token',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, createApiKey, request }) => {
      // GIVEN: A server with a table but MCP_ENABLED unset. A retired `MCP_TOKEN_ADMIN` is left
      // in the env DELIBERATELY: the boot refusal of DEC-095 is scoped to `MCP_ENABLED=true`,
      // because a leftover var on an instance that never mounts /mcp authorizes nothing and
      // failing a whole app's boot over an inert string would be hostile. This is the only place
      // that scoping is exercised — if the server starts at all here, it holds.
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_TOKEN_ADMIN: 'a'.repeat(64) } } // MCP_ENABLED intentionally unset
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A client posts a well-formed JSON-RPC request to /mcp with a
      //       GENUINE credential — valid in every respect, so the only thing
      //       that can produce a 404 is the route not being mounted
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key.key)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: The route returns 404 (route never mounted)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AI-MCP-SERVER-002: MCP_ENABLED=true mounts /mcp and server/discover succeeds',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, createApiKey, mcpClient }) => {
      // GIVEN: A server with MCP_ENABLED=true and an admin-owned key issued
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A client connects and sends server/discover
      await mcpClient.connect('http', asApiKey(key.key))
      const discovered = await mcpClient.discover()

      // THEN: The server advertises the pinned protocol revision and its
      // capabilities
      expect(discovered.supportedVersions).toEqual(['2026-07-28'])
      expect(discovered.capabilities).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-SERVER-003: server/discover advertises the server name and version',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, createApiKey, mcpClient }) => {
      // GIVEN: A server named 'crm' with MCP enabled
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A client sends server/discover
      await mcpClient.connect('http', asApiKey(key.key))
      const discovered = await mcpClient.discover()

      // THEN: Identity is "sovrium-crm" with a non-empty version, read from
      // the response `_meta` — the modern DiscoverResult carries no
      // `serverInfo` body field.
      const info = mcpClient.serverInfo(discovered)
      expect(info?.name).toBe('sovrium-crm')
      expect(info?.version.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-SERVER-004: tools/list holds no table tool for a caller whose role may use no table, though the app declares tables',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      mcpClient,
    }) => {
      // GIVEN: MCP on, and a contacts table only admins may use, with no
      // AI-specific key
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
              permissions: {
                read: ['admin'],
                create: ['admin'],
                update: ['admin'],
                delete: ['admin'],
              },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // AND (control): the admin, who may use the table, is offered its tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const adminTools = (await mcpClient.listTools()).tools
      expect(adminTools.filter((t) => t.name.startsWith('crm_contacts_'))).toHaveLength(5)

      // WHEN: the member, whose role may use no table, lists her tools
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: no table tool is offered to her
      expect(tools.filter((t) => t.name.startsWith('crm_contacts_'))).toHaveLength(0)
    }
  )

  test(
    'APP-AI-MCP-SERVER-005: tools/list includes, with no AI-specific key, a tool for each operation the caller role may perform on each table',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, createApiKey, mcpClient }) => {
      // GIVEN: contacts every member may read but only admins may change, with
      // no AI-specific key
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
              ],
              permissions: {
                read: 'authenticated',
                create: ['admin'],
                update: ['admin'],
                delete: ['admin'],
              },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember()
      const key = await createApiKey({ name: 'mcp-member' })

      // WHEN: the member's client lists tools
      await mcpClient.connect('http', asApiKey(key.key))
      const { tools } = await mcpClient.listTools()

      // THEN: exactly the two operations her role may perform produce tools
      const tableTools = tools.filter((t) => t.name.startsWith('crm_contacts_'))
      expect(tableTools.map((t) => t.name).sort()).toEqual([
        'crm_contacts_list',
        'crm_contacts_read',
      ])
    }
  )

  test(
    'APP-AI-MCP-SERVER-006: server refuses to start when MCP is enabled with no credential source',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: MCP enabled on an app with no `app.auth`. Both credentials /mcp accepts are Better
      // Auth plugins, so nobody could authenticate to the route this would mount.
      // WHEN: The server is asked to start
      // THEN: It refuses, naming what is missing
      await expect(
        startServerWithSchema({ name: 'crm' }, { env: { MCP_ENABLED: 'true' } })
      ).rejects.toThrow(/app\.auth/)

      // AND: The same app WITH auth boots — without this the assertion above
      // would be satisfied by any boot failure at all, including an unrelated one
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
    }
  )

  test(
    'APP-AI-MCP-SERVER-007: server refuses to start when an MCP env var is malformed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: MCP enabled with a mount path that violates the schema's pattern (uppercase). The
      // mount-path pattern is checked when the environment is decoded.
      // WHEN: The server is asked to start
      // THEN: It refuses with the MCP-tagged validation error
      await expect(
        startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          { env: { MCP_ENABLED: 'true', MCP_MOUNT_PATH: '/MCP' } }
        )
      ).rejects.toThrow(/MCP env validation failed/)

      // AND: The same boot with a well-formed path succeeds, so the rejection
      // above is attributable to the value and not to the surrounding config
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true', MCP_MOUNT_PATH: '/mcp' } }
      )
    }
  )

  test(
    'APP-AI-MCP-SERVER-008: disabling MCP does not affect other Sovrium endpoints',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A server with MCP disabled but a real auth strategy mounted
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: We hit the auth API
      const response = await request.get('/api/auth/get-session')

      // THEN: It works (status not 404), confirming MCP-off doesn't break other routes
      expect(response.status()).not.toBe(404)
    }
  )

  test(
    'APP-AI-MCP-SERVER-009: custom MCP_MOUNT_PATH mounts at that path; default /mcp returns 404',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      request,
      mcpClient,
    }) => {
      // GIVEN: MCP enabled at custom mount path /api/mcp
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true', MCP_MOUNT_PATH: '/api/mcp' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: We probe the default /mcp path with an otherwise-valid request
      const defaultResponse = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key.key)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: Default path returns 404 (not mounted there)
      expect(defaultResponse.status()).toBe(404)

      // AND WHEN: We connect via the custom mount path
      await mcpClient.connect('http', asApiKey(key.key), { mountPath: '/api/mcp' })
      const discovered = await mcpClient.discover()

      // THEN: Custom path responds correctly
      expect(discovered.supportedVersions).toEqual(['2026-07-28'])
    }
  )

  test(
    'APP-AI-MCP-SERVER-010: no MCP_AUTH_STRATEGY is needed — the header presented selects the verifier',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, createApiKey, mcpClient }) => {
      // GIVEN: No MCP_AUTH_STRATEGY at all. /mcp reads the header a request carries rather than a
      // configured mode, which is what lets an OAuth client and a key-holding job be served by
      // the same instance at the same time.
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The key is presented on x-api-key with nothing configuring it
      await mcpClient.connect('http', asApiKey(key.key))
      const discovered = await mcpClient.discover()

      // THEN: It authenticates
      expect(discovered.supportedVersions).toEqual(['2026-07-28'])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-SERVER-REGRESSION: env-var-controlled MCP server mount end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      createAuthenticatedMember,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      request,
      mcpClient,
    }) => {
      // SHARED CONFIG: One MCP-enabled crm schema reused across the steps
      // that exercise the mounted route (-002, -003, -010, integration).
      //
      // Why each step that needs this calls `startSharedServer()` instead of
      // the test creating a single setup at the top: `startServerWithSchema`
      // is destructive — every call stops the previous server and the steps
      // that boot a different schema (-001, -008, -009) would leave
      // the suite running against an unrelated server when the next "shared"
      // step runs. Restarting the shared server inside each step that needs
      // it keeps the steps independent and order-insensitive.
      //
      // The shared schema uses an explicit `id: 2` on the email field so
      // schema variant in step -001 (which drops `name` but keeps
      // `email`) migrate cleanly. Without stable IDs, Effect Schema would
      // auto-number sequentially, the variants would assign email→id=1,
      // collide with the previous name→id=1, and the rename detector would
      // emit `RENAME COLUMN name TO email` (which fails because `email`
      // already exists). See `specs/fixtures/server.ts` "Test Session Bleed".
      //
      // `startSharedServer` RETURNS the credential rather than closing over one: an API key is
      // bound to a user row, and every restart brings up a fresh database, so a key issued
      // against a previous boot names nobody.
      const sharedSchema = {
        name: 'crm',
        auth: MCP_AUTH,
        tables: [
          {
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const },
              { id: 2, name: 'email', type: 'email' as const },
            ],
          },
        ],
      }
      const sharedEnv = { MCP_ENABLED: 'true' }
      const startSharedServer = async () => {
        await startServerWithSchema(sharedSchema, { env: sharedEnv, reuseIfSame: true })
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'mcp-admin' })
        return asApiKey(key.key)
      }

      await test.step('APP-AI-MCP-SERVER-001: /mcp returns 404 when MCP_ENABLED=false even with a valid token', async () => {
        // GIVEN: A separate server with a table but MCP_ENABLED unset
        // (Pinned email→id=2 + allowDestructive so the schema migration from
        // a possible shared-setup baseline cleanly drops `name`.)
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [{ id: 2, name: 'email', type: 'email' }],
                allowDestructive: true,
              },
            ],
          },
          // The retired var is left set deliberately — the boot refusal is
          // scoped to MCP_ENABLED=true, so this instance must still start.
          { env: { MCP_TOKEN_ADMIN: 'a'.repeat(64) } } // no MCP_ENABLED
        )
        await createAuthenticatedAdmin()
        const offKey = await createApiKey({ name: 'mcp-admin' })
        // WHEN: A client posts an otherwise-valid request to /mcp
        const response = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(offKey.key)),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: 404 (route never mounted)
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AI-MCP-SERVER-002: MCP_ENABLED=true mounts /mcp and server/discover succeeds', async () => {
        // GIVEN: Shared MCP-enabled server
        const credential = await startSharedServer()
        // WHEN: A client connects to the shared server and sends server/discover
        await mcpClient.connect('http', credential)
        const discovered = await mcpClient.discover()
        // THEN: Server advertises the pinned revision and its capabilities
        expect(discovered.supportedVersions).toEqual(['2026-07-28'])
        expect(discovered.capabilities).toBeDefined()
      })

      await test.step('APP-AI-MCP-SERVER-003: server/discover advertises the server name and version', async () => {
        // GIVEN: Shared MCP-enabled server
        const credential = await startSharedServer()
        // WHEN: A client sends server/discover
        await mcpClient.connect('http', credential)
        const discovered = await mcpClient.discover()
        // THEN: Identity is sovrium-crm with a non-empty version, via _meta
        const info = mcpClient.serverInfo(discovered)
        expect(info?.name).toBe('sovrium-crm')
        expect(info?.version.length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-MCP-SERVER-004: a caller whose role may use no table is offered none of its tools', async () => {
        // GIVEN: contacts only admins may use (pinned email id, as the shared schema)
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [{ id: 2, name: 'email', type: 'email' }],
                allowDestructive: true,
                permissions: {
                  read: ['admin'],
                  create: ['admin'],
                  update: ['admin'],
                  delete: ['admin'],
                },
              },
            ],
          },
          { env: sharedEnv }
        )
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        await createAuthenticatedMember()
        const memberKey = await createApiKey({ name: 'mcp-member' })
        // AND (control): the admin is offered the table's five tools
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const adminTools = (await mcpClient.listTools()).tools
        expect(adminTools.filter((t) => t.name.startsWith('crm_contacts_'))).toHaveLength(5)
        // WHEN/THEN: the member is offered none
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const { tools } = await mcpClient.listTools()
        expect(tools.filter((t) => t.name.startsWith('crm_contacts_'))).toHaveLength(0)
      })

      await test.step('APP-AI-MCP-SERVER-005: a member is offered a tool for each operation her role may perform', async () => {
        // GIVEN: contacts every member may read and only admins may change
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                ],
                allowDestructive: true,
                permissions: {
                  read: 'authenticated',
                  create: ['admin'],
                  update: ['admin'],
                  delete: ['admin'],
                },
              },
            ],
          },
          { env: sharedEnv }
        )
        await createAuthenticatedMember()
        const key = await createApiKey({ name: 'mcp-member' })
        // WHEN: the member's client lists tools
        await mcpClient.connect('http', asApiKey(key.key))
        const { tools } = await mcpClient.listTools()
        // THEN: exactly her two read operations produce tools
        expect(
          tools
            .filter((t) => t.name.startsWith('crm_contacts_'))
            .map((t) => t.name)
            .sort()
        ).toEqual(['crm_contacts_list', 'crm_contacts_read'])
      })

      await test.step('APP-AI-MCP-SERVER-006: server refuses to start when MCP is enabled with no credential source', async () => {
        // WHEN/THEN: Boot rejects MCP_ENABLED=true on an app without app.auth
        await expect(
          startServerWithSchema({ name: 'crm' }, { env: { MCP_ENABLED: 'true' } })
        ).rejects.toThrow(/app\.auth/)
      })

      await test.step('APP-AI-MCP-SERVER-007: server refuses to start when an MCP env var is malformed', async () => {
        // WHEN/THEN: Boot rejects a mount path that violates the schema pattern
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH },
            { env: { MCP_ENABLED: 'true', MCP_MOUNT_PATH: '/MCP' } }
          )
        ).rejects.toThrow(/MCP env validation failed/)
      })

      await test.step('APP-AI-MCP-SERVER-008: disabling MCP does not affect other Sovrium endpoints', async () => {
        // GIVEN: A separate server with MCP disabled but a real auth strategy
        await startServerWithSchema({
          name: 'crm',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        // WHEN: We hit the auth API
        const response = await request.get('/api/auth/get-session')
        // THEN: It works (status not 404), confirming MCP-off doesn't break other routes
        expect(response.status()).not.toBe(404)
      })

      await test.step('APP-AI-MCP-SERVER-009: custom MCP_MOUNT_PATH mounts at that path; default /mcp returns 404', async () => {
        // GIVEN: A separate server with custom mount /api/mcp
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          { env: { MCP_ENABLED: 'true', MCP_MOUNT_PATH: '/api/mcp' } }
        )
        await createAuthenticatedAdmin()
        const customKey = await createApiKey({ name: 'mcp-admin' })
        // WHEN: Probing default /mcp with an otherwise-valid request
        const defaultResponse = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(customKey.key)),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: Default path 404
        expect(defaultResponse.status()).toBe(404)

        // AND: Custom path responds correctly
        await mcpClient.connect('http', asApiKey(customKey.key), { mountPath: '/api/mcp' })
        const discovered = await mcpClient.discover()
        expect(discovered.supportedVersions).toEqual(['2026-07-28'])
      })

      await test.step('APP-AI-MCP-SERVER-010: no MCP_AUTH_STRATEGY is needed — the header presented selects the verifier', async () => {
        // GIVEN: The shared server sets no MCP_AUTH_STRATEGY at all
        const credential = await startSharedServer()
        // WHEN: The key authenticates against the default mount path. Pass the
        // explicit mountPath because mcpClient remembers the override from
        // step -009 across connect() calls.
        await mcpClient.connect('http', credential, { mountPath: '/mcp' })
        const discovered = await mcpClient.discover()
        // THEN: It is accepted with nothing configuring which verifier runs
        expect(discovered.supportedVersions).toEqual(['2026-07-28'])
      })

      await test.step('integration: unauthenticated request to /mcp is 401 on the shared server', async () => {
        // GIVEN: Shared MCP-enabled server (route mounted, credential required)
        await startSharedServer()
        // WHEN: A request with no Authorization header is sent — well-formed
        //       in every other respect, so only the missing credential can
        //       explain the refusal
        const r = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}),
          data: buildMcpRequestBody(999, 'server/discover', {}),
        })
        // THEN: 401 (route mounted, but no bearer)
        expect(r.status()).toBe(401)
      })
    }
  )
})
