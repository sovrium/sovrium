/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, userAccessInsert, emptyAppTables } from '@/specs/fixtures'
import {
  asApiKey,
  asBearer,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
} from '@/specs/fixtures/mcp'

/**
 * E2E Tests for MCP Credential Authentication (API keys)
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-auth-tokens.md
 * Decision: docs/user-stories/decisions.md → DEC-095
 *
 * ## What `/mcp` accepts
 *
 * An API key (`x-api-key`) or an OAuth access token, both bound to a real user,
 * so row-level `user_access` rules apply to every caller (DEC-095, D7). Keys are
 * hashed at rest, revocable, expiring, and suspended when their user is banned;
 * the older `MCP_TOKEN_*` variables are refused at boot (-009, -010). -001 is the
 * negative control that keeps the rest of the file from passing on a surface
 * that lets everyone in.
 *
 * ## Isolation discipline — read before editing
 *
 * These specs drive `/mcp` through the per-test `request` context, NOT the
 * browser page. It carries no session cookie, so a 200 is attributable to the
 * credential and nothing else. Do NOT "simplify" any of these to
 * `page.request` — setting a custom header there silently drops the session
 * cookie, which would make the isolation incidental rather than stated (the
 * same trap `API-AUTH-API-KEYS-003` documents).
 *
 * Every absence assertion below is paired with BOTH controls the vacuity rule
 * demands: a matchability control (the thing that SHOULD appear does) and a
 * reachability control (the withheld thing is reachable by someone else). -005
 * is where that matters most — a Z-3 filter and a broken tool call are
 * indistinguishable from an empty result set.
 */

const CONTACTS_APP = {
  name: 'crm',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    apiKeys: true,
  },
  tables: [
    {
      name: 'contacts',
      fields: [{ name: 'email', type: 'email' as const }],
      // Every signed-in role reads the contacts, so each is offered the list tool.
      permissions: { read: ['admin', 'member', 'viewer'] as const },
      allowDestructive: true,
    },
  ],
} as const

/** MCP on. No `MCP_TOKEN_*`, no `MCP_AUTH_STRATEGY` — both retired by DEC-095. */
const MCP_ON = { MCP_ENABLED: 'true' } as const

/** Join a tool result's text parts — the shape every MCP content assertion reads. */
const textOf = (result: {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): string =>
  result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')

test.describe('US-AI-MCP-SERVER-AUTH-TOKENS: Authenticate MCP clients with revocable, user-bound API keys', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUTH-TOK-001: a request carrying no credential at all is refused 401',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: MCP mounted on an auth-configured app
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })

      // WHEN: A client posts a well-formed request with no credential header
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: 401. This is the control the whole file rests on — without it,
      // every "the key authenticated" assertion below could be passing on a
      // surface that authenticates nobody and refuses no one.
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-AI-MCP-AUTH-TOK-002: a well-formed key that was never issued is refused 401, while a real one is not',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, createApiKey, request }) => {
      // GIVEN: A real key exists, so the surface demonstrably CAN authenticate
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })
      await createAuthenticatedMember()
      const issued = await createApiKey({ name: 'mcp-real' })

      // WHEN: A forgery of the same shape and length is presented instead.
      // Mutating the issued value keeps every property except membership in the
      // key table, so a 401 here cannot be blamed on length or character class.
      const forged = `${issued.key.slice(0, -4)}zzzz`
      const forgedResponse = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(forged)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: The forgery is refused
      expect(forgedResponse.status()).toBe(401)

      // AND: The genuine key on the same endpoint is not — the reachability
      // control, without which a 401 could simply mean "/mcp refuses everyone"
      const genuineResponse = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(issued.key)),
        data: buildMcpRequestBody(2, 'server/discover', {}),
      })
      expect(genuineResponse.status()).toBe(200)
    }
  )

  test(
    'APP-AI-MCP-AUTH-TOK-003: the tool surface a key sees is its OWNER’s — an admin’s key sees the delete tool, a viewer’s key does not',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
    }) => {
      // GIVEN: Two users of different roles on one server, each with their own key. The role
      // comes from the owner's `auth.user.role`, resolved live.
      //
      // The pair is viewer/admin because that is where the engine's mutating-tool
      // boundary actually is: `filterToolsForRole` withholds `_create/_update/
      // _delete` from viewers only, and members hold the full user-table catalog
      // — the contract GREEN `APP-AI-MCP-RBAC-001/002/003` pin, and which
      // `APP-AI-MCP-RBAC-006` relies on by having a member CREATE a record. What
      // this spec exists to prove is that the reach follows the OWNER, not the
      // credential; which two roles demonstrate that is incidental.
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })

      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })

      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The viewer's key lists tools
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const viewerTools = await mcpClient.listTools()

      // THEN: It reaches the catalog (matchability control — the list is real
      // and this key authenticated) but the mutating tool is withheld
      expect(mcpClient.findTool(viewerTools.tools, 'crm_contacts_list')).toBeDefined()
      expect(mcpClient.findTool(viewerTools.tools, 'crm_contacts_delete')).toBeUndefined()

      // WHEN: The admin's key lists tools on the SAME server
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const adminTools = await mcpClient.listTools()

      // THEN: The delete tool IS there — the reachability control that makes
      // the viewer's absence above mean "withheld from this role" rather than
      // "this app never compiled a delete tool"
      expect(mcpClient.findTool(adminTools.tools, 'crm_contacts_delete')).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-AUTH-TOK-004: a viewer-owned key is refused a tools/call that an admin-owned key completes',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      mcpClient,
    }) => {
      // GIVEN: A row to delete, and one key per role. Viewer/admin for the same
      // reason as -003: it is the boundary the engine actually draws, and the
      // one GREEN `APP-AI-MCP-RBAC-003` asserts with this very error code.
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })
      await executeQuery("INSERT INTO contacts (email) VALUES ('rosa.mendes@example.com')")

      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The viewer's key invokes the delete tool by name. `tools/list`
      // hid it (-003), but hiding a name is presentation — the call must be
      // refused on its own, or the surface is a menu rather than a gate.
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const refused = await mcpClient.callToolRaw('crm_contacts_delete', { id: 1 })

      // THEN: Refused exactly as a tool the server does not have, not a silent success
      mcpClient.expectJsonRpcError(refused, -32_601)

      // AND: The row is still there — the refusal REFUSED, it did not merely
      // report failure after deleting
      const survived = await executeQuery('SELECT email FROM contacts')
      expect(survived.rows).toHaveLength(1)

      // AND: The admin's key completes the same call — reachability control
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const allowed = await mcpClient.callTool('crm_contacts_delete', { id: 1 })
      expect(allowed.isError).not.toBe(true)
    }
  )

  eachDialect('APP-AI-MCP-AUTH-TOK-005: Z-3 reaches a keyed caller', (dialect) => {
    test(
      'APP-AI-MCP-AUTH-TOK-005: a key-authenticated member sees only their user_access rows, where a static token saw every row',
      { tag: ['@spec', '@domain:ai'] },
      async ({
        startServerWithSchema,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
        mcpClient,
      }) => {
        // GIVEN: A scoped table whose read predicate resolves through `$currentUser.assignments`.
        // A key names its owner, so the predicate is resolved for her on every call.
        await startServerWithSchema(
          {
            name: 'crm',
            auth: {
              strategies: [{ type: 'emailAndPassword' as const }],
              apiKeys: true,
              scopeTables: ['contacts'],
            },
            tables: [
              {
                name: 'contacts',
                primaryKey: { type: 'text' as const, field: 'id' },
                fields: [
                  { name: 'id', type: 'single-line-text' as const },
                  { name: 'name', type: 'single-line-text' as const },
                ],
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'id',
                      operator: 'in' as const,
                      value: '$currentUser.assignments.contacts',
                    },
                  },
                },
              },
            ],
          },
          { env: MCP_ON, databaseEngine: dialect }
        )

        await executeQuery("INSERT INTO contacts (id, name) VALUES ('c1', 'Assigned Contact')")
        await executeQuery("INSERT INTO contacts (id, name) VALUES ('c2', 'Unassigned Contact')")

        const member = await createAuthenticatedMember()
        const memberKey = await createApiKey({ name: 'mcp-scoped' })
        await executeQuery([
          userAccessInsert(dialect, {
            userId: member.user.id,
            tableSlug: 'contacts',
            recordIds: ['c1'],
            role: 'member',
          }),
        ])

        // WHEN: The member's key lists contacts through MCP
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const scoped = textOf(await mcpClient.callTool('crm_contacts_list', { limit: 10 }))

        // THEN: Only the assigned row comes back. Both halves are asserted: the
        // presence proves the call reached data and that a name WOULD be
        // visible if returned; the absence is the enforcement.
        expect(scoped).toContain('Assigned Contact')
        expect(scoped).not.toContain('Unassigned Contact')

        // AND: An admin's key on the same server sees BOTH rows. This is the reachability control
        // the absence above needs — without it an empty or broken result would satisfy
        // `not.toContain` and the spec would prove nothing.
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-unrestricted' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const unrestricted = textOf(await mcpClient.callTool('crm_contacts_list', { limit: 10 }))
        expect(unrestricted).toContain('Assigned Contact')
        expect(unrestricted).toContain('Unassigned Contact')
      }
    )
  })

  test(
    'APP-AI-MCP-AUTH-TOK-006: x-api-key is the credential header at /mcp — the same key as an Authorization Bearer token authenticates nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, createApiKey, request }) => {
      // GIVEN: One key, presented on two different headers. `API-AUTH-API-KEYS-008`
      // pins this same property on `/api/*`; MCP must not become the one surface
      // where a key rides on Bearer, or a leaked Authorization header means
      // something different depending on the path.
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })
      await createAuthenticatedMember()
      const issued = await createApiKey({ name: 'mcp-header-probe' })

      // WHEN: The key is presented as a Bearer token
      const asBearerResponse = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asBearer(issued.key)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: It does not authenticate
      expect(asBearerResponse.status()).toBe(401)

      // AND: The identical value on `x-api-key` does — so the 401 above is
      // attributable to the header and not to the key
      const asKeyResponse = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(issued.key)),
        data: buildMcpRequestBody(2, 'server/discover', {}),
      })
      expect(asKeyResponse.status()).toBe(200)
    }
  )

  test(
    'APP-AI-MCP-AUTH-TOK-007: revoking the key rejects the identical MCP request that succeeded a moment earlier',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createApiKey,
      deleteApiKey,
      request,
    }) => {
      // GIVEN: A working key — the positive control, captured BEFORE the
      // revocation so the later 401 is a change of state and not the steady
      // state of a key that never worked
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })
      await createAuthenticatedMember()
      const issued = await createApiKey({ name: 'mcp-revocable' })

      const before = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(issued.key)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })
      expect(before.status()).toBe(200)

      // WHEN: The owner revokes it
      await deleteApiKey(issued.id)

      // THEN: The byte-identical request is refused.
      const after = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(issued.key)),
        data: buildMcpRequestBody(2, 'server/discover', {}),
      })
      expect(after.status()).toBe(401)
    }
  )

  test(
    'APP-AI-MCP-AUTH-TOK-008: banning the owner refuses their key at /mcp, and unbanning restores it',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
      adminBanUser,
      adminUnbanUser,
      executeQuery,
      request,
    }) => {
      // GIVEN: A member's key that works, and an operator who can ban them. The
      // key value is captured before the session switches — an API key is
      // returned exactly once and cannot be re-read.
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })
      const member = await createAuthenticatedMember()
      const issued = await createApiKey({ name: 'mcp-suspendable' })

      const probe = async (id: number) =>
        request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(issued.key)),
          data: buildMcpRequestBody(id, 'server/discover', {}),
        })

      expect((await probe(1)).status()).toBe(200)

      // WHEN: An operator bans the owner
      await createAuthenticatedAdmin()
      await adminBanUser(member.user.id)

      // AND: The ban actually landed — asserted so a failure below is the
      // defect and not a ban request that quietly did nothing
      const banned = await executeQuery('SELECT banned FROM auth."user" WHERE id = $1', [
        member.user.id,
      ])
      expect(banned.rows[0]?.banned).toBe(true)

      // THEN: The key is refused at /mcp. `rejectBannedOwner` already enforces
      // this on `/api/*` (DEC-089); this asserts MCP inherits it by taking the
      // same validation path rather than re-deriving the check.
      expect((await probe(2)).status()).toBe(401)

      // WHEN: The ban is lifted
      await adminUnbanUser(member.user.id)

      // THEN: The same key resumes — a ban SUSPENDS a credential, it does not
      // destroy it (DEC-089), and that property must hold at /mcp too
      expect((await probe(3)).status()).toBe(200)
    }
  )

  test(
    'APP-AI-MCP-AUTH-TOK-009: a retired MCP_TOKEN_* or MCP_AUTH_STRATEGY=token refuses the boot rather than being ignored',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN/THEN: An operator upgrading with their old config in place.
      // Silently ignoring these is the worst available outcome: the operator
      // believes MCP is reachable by the credential they issued, their CI keeps
      // presenting it, and the failure surfaces remotely and asynchronously.
      // Refusing the boot puts the failure where the change was made.
      await expect(
        startServerWithSchema(CONTACTS_APP, {
          env: { ...MCP_ON, MCP_TOKEN_ADMIN: 'a'.repeat(64) },
        })
      ).rejects.toThrow(/MCP_TOKEN_ADMIN/)

      // AND: The strategy value `token` names no mechanism the server has, and is refused too.
      // `MCP_AUTH_STRATEGY=oauth2` is accepted as a documented no-op, since it asks for what it
      // always gets.
      await expect(
        startServerWithSchema(CONTACTS_APP, {
          env: { ...MCP_ON, MCP_AUTH_STRATEGY: 'token' },
        })
      ).rejects.toThrow(/MCP_AUTH_STRATEGY/)
    }
  )

  test(
    'APP-AI-MCP-AUTH-TOK-010: MCP_ENABLED without app.auth refuses the boot instead of mounting a route nobody can authenticate to',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: An app without `app.auth` has no way for anyone to authenticate: both
      // credentials are Better Auth plugins and neither exists without `app.auth`.
      await expect(startServerWithSchema({ name: 'crm' }, { env: MCP_ON })).rejects.toThrow(
        /app\.auth/
      )

      // THEN: And the same app WITH auth boots — otherwise this spec would pass
      // on any boot failure whatsoever, including an unrelated one
      await startServerWithSchema(CONTACTS_APP, { env: MCP_ON })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUTH-TOK-REGRESSION: an operator issues a key, it authenticates at /mcp with its owner’s reach, and revoking or banning stops it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      createAuthenticatedViewer,
      mcpClient,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
      deleteApiKey,
      adminBanUser,
      adminUnbanUser,
      executeQuery,
      request,
    }) => {
      // SHARED CONFIG: one auth-configured CRM reused across the steps that
      // exercise the mounted route. Steps -009 and -010 boot their own
      // deliberately-failing servers, so the steps that need the shared setup
      // re-call `startShared()` to stay order-insensitive — the same pattern as
      // `server.spec.ts` REGRESSION.
      const startShared = async () => {
        await startServerWithSchema(CONTACTS_APP, { env: MCP_ON, reuseIfSame: true })
      }

      const discover = async (id: number, key: string) =>
        request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key)),
          data: buildMcpRequestBody(id, 'server/discover', {}),
        })

      await test.step('APP-AI-MCP-AUTH-TOK-001: a request carrying no credential is refused 401', async () => {
        await startShared()
        const response = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        expect(response.status()).toBe(401)
      })

      await test.step('APP-AI-MCP-AUTH-TOK-002: a forged key is refused where the genuine one is accepted', async () => {
        await startShared()
        await createAuthenticatedMember()
        const issued = await createApiKey({ name: 'mcp-real' })
        expect((await discover(2, `${issued.key.slice(0, -4)}zzzz`)).status()).toBe(401)
        expect((await discover(3, issued.key)).status()).toBe(200)
      })

      await test.step('APP-AI-MCP-AUTH-TOK-003 + APP-AI-MCP-AUTH-TOK-004: the key’s reach is its owner’s, on tools/list and on tools/call', async () => {
        await startShared()
        await executeQuery("INSERT INTO contacts (email) VALUES ('rosa.mendes@example.com')")

        await createAuthenticatedViewer()
        const viewerKey = await createApiKey({ name: 'mcp-viewer' })
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-admin' })

        await mcpClient.connect('http', asApiKey(viewerKey.key))
        const viewerTools = await mcpClient.listTools()
        expect(mcpClient.findTool(viewerTools.tools, 'crm_contacts_list')).toBeDefined()
        expect(mcpClient.findTool(viewerTools.tools, 'crm_contacts_delete')).toBeUndefined()
        mcpClient.expectJsonRpcError(
          await mcpClient.callToolRaw('crm_contacts_delete', { id: 1 }),
          -32_601
        )
        expect((await executeQuery('SELECT email FROM contacts')).rows).toHaveLength(1)

        await mcpClient.connect('http', asApiKey(adminKey.key))
        const adminTools = await mcpClient.listTools()
        expect(mcpClient.findTool(adminTools.tools, 'crm_contacts_delete')).toBeDefined()
        expect((await mcpClient.callTool('crm_contacts_delete', { id: 1 })).isError).not.toBe(true)
      })

      await test.step('APP-AI-MCP-AUTH-TOK-006: the same key on Authorization: Bearer authenticates nothing', async () => {
        await startShared()
        await createAuthenticatedMember()
        const issued = await createApiKey({ name: 'mcp-header-probe' })
        const bearer = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asBearer(issued.key)),
          data: buildMcpRequestBody(4, 'server/discover', {}),
        })
        expect(bearer.status()).toBe(401)
        expect((await discover(5, issued.key)).status()).toBe(200)
      })

      await test.step('APP-AI-MCP-AUTH-TOK-007: revoking the key rejects the request that just succeeded', async () => {
        await startShared()
        await createAuthenticatedMember()
        const issued = await createApiKey({ name: 'mcp-revocable' })
        expect((await discover(6, issued.key)).status()).toBe(200)
        await deleteApiKey(issued.id)
        expect((await discover(7, issued.key)).status()).toBe(401)
      })

      await test.step('APP-AI-MCP-AUTH-TOK-008: banning the owner suspends the key, unbanning restores it', async () => {
        await startShared()
        const member = await createAuthenticatedMember()
        const issued = await createApiKey({ name: 'mcp-suspendable' })
        expect((await discover(8, issued.key)).status()).toBe(200)

        await createAuthenticatedAdmin()
        await adminBanUser(member.user.id)
        const banned = await executeQuery('SELECT banned FROM auth."user" WHERE id = $1', [
          member.user.id,
        ])
        expect(banned.rows[0]?.banned).toBe(true)
        expect((await discover(9, issued.key)).status()).toBe(401)

        await adminUnbanUser(member.user.id)
        expect((await discover(10, issued.key)).status()).toBe(200)
      })

      await test.step('APP-AI-MCP-AUTH-TOK-009: the retired env vars refuse the boot', async () => {
        await expect(
          startServerWithSchema(CONTACTS_APP, {
            env: { ...MCP_ON, MCP_TOKEN_ADMIN: 'a'.repeat(64) },
          })
        ).rejects.toThrow(/MCP_TOKEN_ADMIN/)
        await expect(
          startServerWithSchema(CONTACTS_APP, { env: { ...MCP_ON, MCP_AUTH_STRATEGY: 'token' } })
        ).rejects.toThrow(/MCP_AUTH_STRATEGY/)
      })

      await test.step('APP-AI-MCP-AUTH-TOK-010: MCP_ENABLED without app.auth refuses the boot', async () => {
        // Clear the contacts rows so the refusal asserted is the missing auth, not
        // the refusal to drop a populated table this config no longer declares.
        await emptyAppTables(executeQuery)
        await expect(startServerWithSchema({ name: 'crm' }, { env: MCP_ON })).rejects.toThrow(
          /app\.auth/
        )
        await startShared()
      })

      await test.step('APP-AI-MCP-AUTH-TOK-005: a key-authenticated member sees only their user_access rows', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          {
            ...CONTACTS_APP,
            auth: { ...CONTACTS_APP.auth, scopeTables: ['leads'] },
            tables: [
              ...CONTACTS_APP.tables,
              {
                name: 'leads',
                primaryKey: { type: 'text' as const, field: 'id' },
                fields: [
                  { name: 'id', type: 'single-line-text' as const },
                  { name: 'name', type: 'single-line-text' as const },
                ],
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'id',
                      operator: 'in' as const,
                      value: '$currentUser.assignments.leads',
                    },
                  },
                },
              },
            ],
          },
          { env: MCP_ON }
        )
        await executeQuery("INSERT INTO leads (id, name) VALUES ('c1', 'Assigned Contact')")
        await executeQuery("INSERT INTO leads (id, name) VALUES ('c2', 'Unassigned Contact')")

        const member = await createAuthenticatedMember()
        const memberKey = await createApiKey({ name: 'mcp-scoped' })
        await executeQuery([
          userAccessInsert('postgres', {
            userId: member.user.id,
            tableSlug: 'leads',
            recordIds: ['c1'],
            role: 'member',
          }),
        ])

        await mcpClient.connect('http', asApiKey(memberKey.key))
        const scoped = textOf(await mcpClient.callTool('crm_leads_list', { limit: 10 }))
        // Both halves: the presence proves the call reached data, so the
        // absence is enforcement rather than an empty or broken result.
        expect(scoped).toContain('Assigned Contact')
        expect(scoped).not.toContain('Unassigned Contact')

        // Reachability control — an admin key on the SAME server sees both.
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-unrestricted' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const unrestricted = textOf(await mcpClient.callTool('crm_leads_list', { limit: 10 }))
        expect(unrestricted).toContain('Assigned Contact')
        expect(unrestricted).toContain('Unassigned Contact')
      })

      // LAST: the scoped-table variant. It must NOT redefine `contacts`, which would read as a
      // destructive column change, so the scoped table is a SECOND table declared beside the
      // unchanged one. The dialect half stays with the `@spec`, which runs under `eachDialect`;
      // this pins the Postgres lane the rest of the rollup already runs on.
    }
  )
})
