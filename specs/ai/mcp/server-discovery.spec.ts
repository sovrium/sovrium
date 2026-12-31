/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for MCP Tool Discovery & Capability Negotiation
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-discovery.md
 *
 * Validates the modern (2026-07-28) `server/discover` + `tools/list` discovery flow: the
 * advertised protocol revision, server identity stamped in the response `_meta`, capabilities
 * shape, an empty tools-array for a caller whose role may use nothing, the canonical fields on
 * each tool definition, role-based filtering of mutation tools — and the older (2025-era)
 * revisions served statelessly beside it (-007 to -010).
 *
 * The modern revision defines no `initialize` method at all — `server/discover`
 * advertises the supported revisions and every request carries its own `_meta`
 * envelope. `server/discover` is NOT a handshake and establishes no session;
 * only the specs whose subject is the advertisement itself call it. An older
 * client opens with `initialize` and no envelope; the server answers it in its
 * own revision, one request at a time, with no session.
 */

/** The older revisions a client may still speak, newest first. */
const LEGACY_REVISIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const

/** A 2025-era JSON-RPC answer, as far as these specs read it. */
interface LegacyAnswer {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: {
    readonly result?: {
      readonly protocolVersion?: string
      readonly serverInfo?: { readonly name?: string }
      readonly capabilities?: { readonly tools?: unknown }
      readonly tools?: ReadonlyArray<{ readonly name: string }>
    }
    readonly error?: { readonly code?: number; readonly message?: string }
  }
}

/**
 * POST one 2025-era JSON-RPC message the way an older client does: no `_meta`
 * envelope, no `Mcp-Method` header, `Accept` naming both answer forms, and
 * `MCP-Protocol-Version` on every request after `initialize`. The answer is
 * read whether it comes back as JSON or as one event of a stream.
 */
const legacyPost = async (
  request: APIRequestContext,
  credential: Readonly<Record<string, string>>,
  message: Readonly<Record<string, unknown>>,
  protocolVersion?: string
): Promise<LegacyAnswer> => {
  const response = await request.post('/mcp', {
    headers: {
      ...credential,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(protocolVersion === undefined ? {} : { 'MCP-Protocol-Version': protocolVersion }),
    },
    data: message,
  })
  const text = await response.text()
  const streamed = (response.headers()['content-type'] ?? '').includes('text/event-stream')
  const payload = streamed
    ? text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .at(-1)
    : text
  return {
    status: response.status(),
    headers: response.headers(),
    body:
      payload === undefined || payload === '' ? {} : (JSON.parse(payload) as LegacyAnswer['body']),
  }
}

test.describe('US-AI-MCP-SERVER-DISCOVERY: Modern MCP server/discover + tools/list discovery flow', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-DISCOVERY-001: server/discover advertises exactly protocol version 2026-07-28',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: server/discover is sent (the modern-era replacement for the
      //       `initialize` handshake, which this revision does not define)
      const discovered = await mcpClient.discover()

      // THEN: The advertisement is EXACTLY the one pinned revision.
      //
      // Asserted as an exact array rather than `toContain`, which pins the version directly and
      // also guards the era-leak invariant: the SDK holds the modern list "deliberately separate
      // from SUPPORTED_PROTOCOL_VERSIONS (the legacy `initialize` list), so adding a revision
      // here can never leak a modern version string into a 2025-era handshake". A legacy revision
      // appearing here would fail — `toContain` would not catch it.
      expect(discovered.supportedVersions).toEqual(['2026-07-28'])
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-002: server identity is stamped as sovrium-{appName} in response _meta',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: An app named 'helpdesk'
      await startServerWithSchema(
        { name: 'helpdesk', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: server/discover is sent
      const discovered = await mcpClient.discover()

      // THEN: Server identifies itself as sovrium-helpdesk.
      //
      // Read from `_meta['io.modelcontextprotocol/serverInfo']`, not from a
      // body field: the 2026-07-28 DiscoverResult has NO `serverInfo` member —
      // "Server identity is not a body field: it travels in
      // _meta['io.modelcontextprotocol/serverInfo']" (spec PR #3002). The
      // helper returns undefined when the server stamps nothing, so an absent
      // stamp fails this assertion instead of throwing on a property read.
      expect(mcpClient.serverInfo(discovered)?.name).toBe('sovrium-helpdesk')
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-003: capabilities.tools.listChanged is false',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: server/discover is sent
      const discovered = await mcpClient.discover()

      // THEN: tools.listChanged is exposed and false (no mid-session list-change push).
      // `capabilities` is a body field of the discover result, unlike `serverInfo`.
      expect(discovered.capabilities.tools).toBeDefined()
      expect(discovered.capabilities.tools?.listChanged).toBe(false)
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-007: a client of an older protocol revision completes the initialize handshake for each revision it may speak, without a session',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      for (const revision of LEGACY_REVISIONS) {
        // WHEN: a client of that revision opens with `initialize` verbatim — no
        // `_meta` envelope, no `Mcp-Method` header — as Claude Desktop, Cursor
        // and most published clients still do
        const answer = await legacyPost(
          request,
          { 'x-api-key': key.key },
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: revision,
              capabilities: {},
              clientInfo: { name: 'legacy-client', version: '1.4.0' },
            },
          }
        )

        // THEN: the server answers the handshake in that same revision and
        // names itself, so the client carries on rather than giving up
        expect(answer.status, revision).toBe(200)
        expect(answer.body.error, revision).toBeUndefined()
        expect(answer.body.result?.protocolVersion, revision).toBe(revision)
        expect(answer.body.result?.serverInfo?.name, revision).toBe('sovrium-crm')
        expect(answer.body.result?.capabilities?.tools, revision).toBeDefined()

        // AND: no session is opened — every later request stands on its own
        expect(answer.headers['mcp-session-id'], revision).toBeUndefined()

        // AND: the client's `notifications/initialized` is acknowledged
        const initialized = await legacyPost(
          request,
          { 'x-api-key': key.key },
          { jsonrpc: '2.0', method: 'notifications/initialized' },
          revision
        )
        expect(initialized.status, revision).toBe(202)
      }
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-008: an older-revision client sees the same tools and gets the same refusals as a 2026-07-28 client holding the same key',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createApiKey,
    }) => {
      // GIVEN: a table every signed-in account may read, with no AI-specific
      // key, an admin key and a viewer key
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
              permissions: { read: 'authenticated' },
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      const legacyCatalogue = async (key: { readonly key: string }) => {
        // WHEN: the same key lists tools over the older revision and the current one
        const legacy = await legacyPost(
          request,
          { 'x-api-key': key.key },
          { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
          '2025-06-18'
        )
        await mcpClient.connect('http', asApiKey(key.key))
        const modern = await mcpClient.listTools()

        // THEN: the two catalogues name exactly the same tools
        const legacyNames = (legacy.body.result?.tools ?? []).map((tool) => tool.name).sort()
        expect(legacyNames.length).toBeGreaterThan(0)
        expect(legacyNames).toEqual(modern.tools.map((tool) => tool.name).sort())
        return legacyNames
      }
      const viewerNames = await legacyCatalogue(viewerKey)
      const adminNames = await legacyCatalogue(adminKey)

      // AND: the older revision filters by role as the current one does — the
      // admin's catalogue offers the delete tool, the viewer's does not, so the
      // refusal below is the role at work and not a tool nobody has
      expect(adminNames).toContain('crm_contacts_delete')
      expect(viewerNames).not.toContain('crm_contacts_delete')

      // AND WHEN: the viewer calls a delete tool by name over the older revision
      const refused = await legacyPost(
        request,
        { 'x-api-key': viewerKey.key },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'crm_contacts_delete', arguments: { id: 1 } },
        },
        '2025-06-18'
      )

      // THEN: the answer is the one a current client gets — the tool does not
      // exist for her — naming neither her role nor the operation
      expect(refused.body.error).toEqual({
        code: -32_601,
        message: 'Tool not found: crm_contacts_delete',
      })

      // AND: the admin's create call over the older revision writes the record
      const created = await legacyPost(
        request,
        { 'x-api-key': adminKey.key },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'crm_contacts_create', arguments: { email: 'lea@atelier-crm.example' } },
        },
        '2025-06-18'
      )
      expect(created.body.error).toBeUndefined()
      expect(JSON.stringify(created.body.result)).toContain('lea@atelier-crm.example')
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-009: an older-revision client that opens the event stream gets an empty stream, and one that ends its session is told there is none to end',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled and an admin key
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      const headers = { 'x-api-key': key.key, 'MCP-Protocol-Version': '2025-06-18' }

      // WHEN: the client opens the server-to-client stream, as 2025 clients do
      const stream = await request.get('/mcp', {
        headers: { ...headers, Accept: 'text/event-stream' },
        timeout: 10_000,
      })

      // THEN: it gets an event stream that carries nothing, as a current client does
      expect(stream.status()).toBe(200)
      expect(stream.headers()['content-type']).toContain('text/event-stream')

      // AND WHEN: it tries to end its session with DELETE
      const ended = await request.delete('/mcp', { headers })

      // THEN: 405 — there was never a session — and the answer says which
      // methods the endpoint does take
      expect(ended.status()).toBe(405)
      const allow = ended.headers()['allow'] ?? ''
      expect(allow).toContain('GET')
      expect(allow).toContain('POST')
      expect(allow).not.toContain('DELETE')

      // AND: without a credential, the DELETE is refused like any other call
      const anonymous = await request.delete('/mcp', {
        headers: { 'MCP-Protocol-Version': '2025-06-18' },
      })
      expect(anonymous.status()).toBe(401)
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-010: an initialize naming a revision the server does not know is answered in the newest older revision it speaks, and a malformed one is refused as invalid params',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled and an admin key
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      const initialize = (protocolVersion: unknown) =>
        legacyPost(
          request,
          { 'x-api-key': key.key },
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion,
              capabilities: {},
              clientInfo: { name: 'odd', version: '0.1.0' },
            },
          }
        )

      // WHEN: a client names a revision that never existed
      const unknown = await initialize('2023-01-01')

      // THEN: the server proposes the newest older revision it speaks, and the
      // client decides whether it can follow (the MCP version negotiation)
      expect(unknown.body.error).toBeUndefined()
      expect(unknown.body.result?.protocolVersion).toBe('2025-11-25')

      // AND WHEN: the version is not a string at all
      const malformed = await initialize(20_250_618)

      // THEN: refused as invalid params, with no result
      expect(malformed.body.result).toBeUndefined()
      expect(malformed.body.error?.code).toBe(-32_602)
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-004: tools/list returns an empty array for a caller whose role may read no table and start no manual automation, though the app declares both',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: MCP on with internals off, a ledger only admins may use and a
      // manual automation only admins may start (the default), with no
      // AI-specific key
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'ledger',
              fields: [{ name: 'entry', type: 'single-line-text' }],
              permissions: {
                read: ['admin'],
                create: ['admin'],
                update: ['admin'],
                delete: ['admin'],
              },
            },
          ],
          automations: [
            {
              name: 'close-the-month',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'markClosed',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'month_closed', value: 'true' },
                },
              ],
            },
          ],
        },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_EXPOSE_INTERNALS: 'false',
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // AND (control): the admin, who may use both, is offered them
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const adminNames = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(adminNames).toEqual(
        expect.arrayContaining(['crm_ledger_list', 'crm_automation_close-the-month'])
      )

      // WHEN: the member lists her tools
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: The catalog is empty
      expect(tools).toHaveLength(0)
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-005: each tool includes name, description, inputSchema, annotations',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A single table, with no AI-specific key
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
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched
      const { tools } = await mcpClient.listTools()

      // THEN: The list tool exposes all four required keys
      const tool = mcpClient.findTool(tools, 'crm_contacts_list')
      expect(tool).toBeDefined()
      expect(tool?.name).toBe('crm_contacts_list')
      expect(typeof tool?.description).toBe('string')
      expect(tool?.inputSchema).toBeDefined()
      expect(tool?.inputSchema.type).toBe('object')
      expect(tool?.annotations).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-006: viewer-role tools/list excludes _create / _update / _delete tools',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedViewer, createApiKey }) => {
      // GIVEN: contacts every signed-in account may read, with no AI-specific key
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
              permissions: { read: 'authenticated' },
            },
          ],
        },
        {
          env: {
            MCP_ENABLED: 'true',
          },
        }
      )
      await createAuthenticatedViewer()
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })

      // WHEN: A viewer-owned key lists tools
      await mcpClient.connect('http', asApiKey(viewerKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: the viewer may read the contacts through their tools
      expect(mcpClient.findTool(tools, 'crm_contacts_list')).toBeDefined()

      // AND: No mutating tools are exposed to the viewer
      const mutating = tools.filter(
        (t) =>
          t.name.endsWith('_create') || t.name.endsWith('_update') || t.name.endsWith('_delete')
      )
      expect(mutating).toHaveLength(0)
    }
  )

  // An https BASE_URL turns on the cross-site check of the sign-in routes, so
  // every request of -011 carries the app's own origin, as a browser on it would.
  test.describe('started on its public https address', () => {
    test.use({ extraHTTPHeaders: { origin: 'https://studio.riverside.example' } })

    test(
      'APP-AI-MCP-DISCOVERY-011: the server introduces itself with the name people read, the app’s description, its public address and the icons of its favicon set, to a current and an older client alike',
      { tag: ['@spec', '@domain:ai'] },
      async ({
        startServerWithSchema,
        mcpClient,
        request,
        createAuthenticatedAdmin,
        createApiKey,
      }) => {
        // GIVEN: an app that says what people call it, what it is for, where it
        // lives, and which icons its home page carries
        await startServerWithSchema(
          {
            name: 'riverside-crm',
            displayName: 'Riverside Studio',
            description: 'Bookings and clients of the Riverside pottery studio',
            auth: MCP_AUTH,
            pages: [
              {
                name: 'home',
                path: '/',
                meta: {
                  lang: 'en-US',
                  title: 'Riverside Studio',
                  description: 'Pottery classes in Riverside',
                  favicons: [
                    { rel: 'icon', type: 'image/png', sizes: '192x192', href: './icon-192.png' },
                    { rel: 'icon', type: 'image/png', sizes: '512x512', href: './icon-512.png' },
                    { rel: 'icon', type: 'image/png', sizes: '32x32', href: './icon-32.png' },
                  ],
                },
                components: [{ type: 'text', element: 'h1', content: 'Riverside Studio' }],
              },
            ],
          },
          { env: { MCP_ENABLED: 'true', BASE_URL: 'https://studio.riverside.example' } }
        )
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(key.key))

        // The identity a client may show: the MCP `Implementation` fields
        const expectedIdentity = {
          name: 'sovrium-riverside-crm',
          title: 'Riverside Studio',
          description: 'Bookings and clients of the Riverside pottery studio',
          websiteUrl: 'https://studio.riverside.example',
          icons: [
            {
              src: 'https://studio.riverside.example/icon-192.png',
              mimeType: 'image/png',
              sizes: ['192x192'],
            },
            {
              src: 'https://studio.riverside.example/icon-512.png',
              mimeType: 'image/png',
              sizes: ['512x512'],
            },
          ],
        }

        // WHEN: a current client sends server/discover
        const discovered = await mcpClient.discover()

        // THEN: the identity stamped in the answer's _meta carries all of it,
        // the 32-pixel favicon left out as a manifest leaves it out
        expect(mcpClient.serverInfo(discovered)).toMatchObject(expectedIdentity)

        // AND WHEN: an older client opens with initialize
        const answer = await legacyPost(
          request,
          { 'x-api-key': key.key },
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              capabilities: {},
              clientInfo: { name: 'legacy-client', version: '1.4.0' },
            },
          }
        )

        // THEN: its serverInfo carries the same identity
        expect(answer.body.result?.serverInfo).toMatchObject(expectedIdentity)
      }
    )
  })

  test(
    'APP-AI-MCP-DISCOVERY-012: an app with no display name, no favicon of its own and no https address is introduced by its name, and lists no icon, never the engine’s default one',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an app that declares only its name, served on a loopback address
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: a client sends server/discover
      const identity = mcpClient.serverInfo(await mcpClient.discover()) as
        (Readonly<Record<string, unknown>> & { readonly icons?: unknown }) | undefined

      // THEN: the title is the app's name as written, and nothing else is claimed
      expect(identity?.['title']).toBe('crm')
      expect(identity?.['description']).toBeUndefined()

      // AND: no icon is listed: the engine's own default favicon is not the app's
      expect(identity?.icons).toBeUndefined()
    }
  )

  test(
    'APP-AI-MCP-DISCOVERY-013: the protected-resource document names the resource with the name people read: the app’s display name, else its name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app that says what people call it
      await startServerWithSchema(
        { name: 'riverside-crm', displayName: 'Riverside Studio', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true' } }
      )

      // WHEN: a client reads the protected-resource document, as Claude does first
      const document = await request.get('/.well-known/oauth-protected-resource/mcp')

      // THEN: its RFC 9728 `resource_name` is the display name
      expect(document.status()).toBe(200)
      expect(await document.json()).toMatchObject({ resource_name: 'Riverside Studio' })

      // AND WHEN: the app declares no display name
      await startServerWithSchema(
        { name: 'riverside-crm', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true' } }
      )

      // THEN: the name it declares stands in, never the engine's own name
      const plain = await request.get('/.well-known/oauth-protected-resource/mcp')
      expect(await plain.json()).toMatchObject({ resource_name: 'riverside-crm' })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  // Every request carries the public address -011 boots on, as -011's own
  // describe does; a loopback boot does not check it.
  test.describe('one regression across both addresses', () => {
    test.use({ extraHTTPHeaders: { origin: 'https://studio.riverside.example' } })

    test(
      'APP-AI-MCP-DISCOVERY-REGRESSION: discovery advertisement end-to-end',
      { tag: ['@regression', '@domain:ai'] },
      async ({
        startServerWithSchema,
        mcpClient,
        request,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        createApiKey,
      }) => {
        // SHARED SETUP: A `helpdesk` schema with one table, plus an admin-owned
        // and a viewer-owned key. Covers supportedVersions / serverInfo /
        // capabilities in one boot. The tool-catalogue criteria (-004, -008)
        // boot their own apps.
        //
        // `startServerWithSchema` is destructive — every call stops the previous
        // server. Step -012 must boot a `crm` schema, which would leave the suite
        // running against an unrelated server when the next "shared" step runs.
        // Each step that needs the shared helpdesk server therefore calls
        // `startSharedServer()` itself; this keeps the steps independent and
        // order-insensitive (mirroring the M-1 server.spec.ts pattern).
        //
        // Both schemas pin `id` on every field (1, 2, ...) and use
        // `allowDestructive: true` so the schema migrator can cleanly drop
        // unused columns when the same DB is reused across server restarts
        // (test-session bleed: the previous server's schema state may carry
        // forward).
        const sharedSchema = {
          name: 'helpdesk',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'tickets',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'status',
                  type: 'single-select' as const,
                  options: ['open', 'closed'],
                },
              ],
              allowDestructive: true,
            },
          ],
        }
        const sharedEnv = { MCP_ENABLED: 'true' }
        // Returns both credentials: keys are rows in the database this call rebuilds, so a key
        // issued against a previous boot names nobody.
        const startSharedServer = async () => {
          await startServerWithSchema(sharedSchema, { env: sharedEnv, reuseIfSame: true })
          await createAuthenticatedViewer()
          const viewerKey = await createApiKey({ name: 'mcp-viewer' })
          await createAuthenticatedAdmin()
          const adminKey = await createApiKey({ name: 'mcp-admin' })
          return { adminKey, viewerKey }
        }

        await test.step('APP-AI-MCP-DISCOVERY-001: server/discover advertises exactly protocol version 2026-07-28', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server
          const { adminKey } = await startSharedServer()
          // WHEN: server/discover is sent
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const discovered = await mcpClient.discover()
          // THEN: The advertisement is exactly the one pinned modern revision
          expect(discovered.supportedVersions).toEqual(['2026-07-28'])
        })

        await test.step('APP-AI-MCP-DISCOVERY-002: server identity is stamped as sovrium-{appName} in response _meta', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server
          const { adminKey } = await startSharedServer()
          // WHEN: server/discover is sent against the helpdesk app
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const discovered = await mcpClient.discover()
          // THEN: Server identifies as sovrium-helpdesk, via response _meta
          expect(mcpClient.serverInfo(discovered)?.name).toBe('sovrium-helpdesk')
        })

        await test.step('APP-AI-MCP-DISCOVERY-003: capabilities.tools.listChanged is false', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server
          const { adminKey } = await startSharedServer()
          // WHEN: server/discover is sent
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const discovered = await mcpClient.discover()
          // THEN: tools.listChanged is exposed and false (no mid-session push)
          expect(discovered.capabilities.tools).toBeDefined()
          expect(discovered.capabilities.tools?.listChanged).toBe(false)
        })

        await test.step('APP-AI-MCP-DISCOVERY-007: a client of an older protocol revision completes the initialize handshake for each revision it may speak, without a session', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server
          const { adminKey } = await startSharedServer()
          for (const revision of LEGACY_REVISIONS) {
            // WHEN: a client of that revision opens with `initialize`, no envelope
            const answer = await legacyPost(
              request,
              { 'x-api-key': adminKey.key },
              {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                  protocolVersion: revision,
                  capabilities: {},
                  clientInfo: { name: 'legacy-client', version: '1.4.0' },
                },
              }
            )
            // THEN: answered in that revision, named, and with no session
            expect(answer.status, revision).toBe(200)
            expect(answer.body.error, revision).toBeUndefined()
            expect(answer.body.result?.protocolVersion, revision).toBe(revision)
            expect(answer.body.result?.serverInfo?.name, revision).toBe('sovrium-helpdesk')
            expect(answer.body.result?.capabilities?.tools, revision).toBeDefined()
            expect(answer.headers['mcp-session-id'], revision).toBeUndefined()
            // AND: `notifications/initialized` is acknowledged
            const initialized = await legacyPost(
              request,
              { 'x-api-key': adminKey.key },
              { jsonrpc: '2.0', method: 'notifications/initialized' },
              revision
            )
            expect(initialized.status, revision).toBe(202)
          }
        })

        await test.step('APP-AI-MCP-DISCOVERY-009: an older-revision client that opens the event stream gets an empty stream, and one that ends its session is told there is none to end', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server
          const { adminKey } = await startSharedServer()
          const headers = { 'x-api-key': adminKey.key, 'MCP-Protocol-Version': '2025-06-18' }
          // WHEN: the client opens the event stream
          const stream = await request.get('/mcp', {
            headers: { ...headers, Accept: 'text/event-stream' },
            timeout: 10_000,
          })
          // THEN: an empty event stream
          expect(stream.status()).toBe(200)
          expect(stream.headers()['content-type']).toContain('text/event-stream')
          // AND: DELETE is 405 naming GET and POST (never DELETE), and 401 without a credential
          const ended = await request.delete('/mcp', { headers })
          expect(ended.status()).toBe(405)
          const allow = ended.headers()['allow'] ?? ''
          expect(allow).toContain('GET')
          expect(allow).toContain('POST')
          expect(allow).not.toContain('DELETE')
          const anonymous = await request.delete('/mcp', {
            headers: { 'MCP-Protocol-Version': '2025-06-18' },
          })
          expect(anonymous.status()).toBe(401)
        })

        await test.step('APP-AI-MCP-DISCOVERY-010: an initialize naming a revision the server does not know is answered in the newest older revision it speaks, and a malformed one is refused as invalid params', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server
          const { adminKey } = await startSharedServer()
          const initialize = (protocolVersion: unknown) =>
            legacyPost(
              request,
              { 'x-api-key': adminKey.key },
              {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                  protocolVersion,
                  capabilities: {},
                  clientInfo: { name: 'odd', version: '0.1.0' },
                },
              }
            )
          // WHEN / THEN: an unknown revision is answered in 2025-11-25
          const unknown = await initialize('2023-01-01')
          expect(unknown.body.error).toBeUndefined()
          expect(unknown.body.result?.protocolVersion).toBe('2025-11-25')
          // AND: a non-string version is invalid params
          const malformed = await initialize(20_250_618)
          expect(malformed.body.result).toBeUndefined()
          expect(malformed.body.error?.code).toBe(-32_602)
        })

        await test.step('APP-AI-MCP-DISCOVERY-012: an app with no display name, no favicon and no https address is introduced by its name, with no icon', async () => {
          // GIVEN: a crm that declares only its name, on loopback. Field ids are
          // pinned and the table allows destructive changes, so the migration
          // from the shared `tickets` table cleanly drops its second column.
          await startServerWithSchema(
            {
              name: 'crm',
              auth: MCP_AUTH,
              tables: [
                {
                  name: 'plain',
                  fields: [{ id: 1, name: 'value', type: 'single-line-text' }],
                  allowDestructive: true,
                },
              ],
            },
            {
              env: {
                MCP_ENABLED: 'true',
                MCP_EXPOSE_INTERNALS: 'false',
              },
            }
          )
          await createAuthenticatedMember()
          const memberKey = await createApiKey({ name: 'mcp-member-identity' })
          await mcpClient.connect('http', asApiKey(memberKey.key))
          // WHEN / THEN: the title is its name, and nothing else is claimed
          const identity = mcpClient.serverInfo(await mcpClient.discover())
          expect(identity?.title).toBe('crm')
          expect(identity?.description).toBeUndefined()
          expect(identity?.icons).toBeUndefined()
        })

        await test.step("APP-AI-MCP-DISCOVERY-013: the protected-resource document names the resource by the app's name when it declares no display name", async () => {
          const plain = await request.get('/.well-known/oauth-protected-resource/mcp')
          expect(await plain.json()).toMatchObject({ resource_name: 'crm' })
        })

        await test.step('APP-AI-MCP-DISCOVERY-005: each tool includes name, description, inputSchema, annotations', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server (re-booted because
          // step -004 swapped to crm; restoring helpdesk drops `value`,
          // re-adds `subject` + `status`).
          const { adminKey } = await startSharedServer()
          // WHEN: tools/list returns the helpdesk_tickets_list tool
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const { tools } = await mcpClient.listTools()
          const tool = mcpClient.findTool(tools, 'helpdesk_tickets_list')

          // THEN: All four required keys are present and well-formed
          expect(tool).toBeDefined()
          expect(tool?.name).toBe('helpdesk_tickets_list')
          expect(typeof tool?.description).toBe('string')
          expect(tool?.inputSchema).toBeDefined()
          expect(tool?.inputSchema.type).toBe('object')
          expect(tool?.annotations).toBeDefined()
        })

        await test.step('APP-AI-MCP-DISCOVERY-006: viewer-role tools/list excludes _create / _update / _delete tools', async () => {
          // GIVEN: Shared MCP-enabled helpdesk server
          const { viewerKey } = await startSharedServer()
          // WHEN: A viewer-owned key lists tools
          await mcpClient.connect('http', asApiKey(viewerKey.key))
          const { tools } = await mcpClient.listTools()

          // THEN: No mutating tools are exposed to the viewer
          const mutating = tools.filter(
            (t) =>
              t.name.endsWith('_create') || t.name.endsWith('_update') || t.name.endsWith('_delete')
          )
          expect(mutating).toHaveLength(0)
        })

        await test.step('APP-AI-MCP-DISCOVERY-004: tools/list is empty for a caller whose role may read no table and start no manual automation', async () => {
          await startServerWithSchema(
            {
              name: 'crm',
              auth: MCP_AUTH,
              tables: [
                {
                  name: 'ledger',
                  fields: [{ name: 'entry', type: 'single-line-text' }],
                  permissions: {
                    read: ['admin'],
                    create: ['admin'],
                    update: ['admin'],
                    delete: ['admin'],
                  },
                },
              ],
              automations: [
                {
                  name: 'close-the-month',
                  trigger: { type: 'manual' },
                  actions: [
                    {
                      name: 'markClosed',
                      type: 'state',
                      operator: 'set',
                      props: { key: 'month_closed', value: 'true' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' } }
          )
          await createAuthenticatedAdmin()
          const adminKey = await createApiKey({ name: 'mcp-admin' })
          await createAuthenticatedMember()
          const memberKey = await createApiKey({ name: 'mcp-member' })
          await mcpClient.connect('http', asApiKey(adminKey.key))
          expect((await mcpClient.listTools()).tools.map((tool) => tool.name)).toEqual(
            expect.arrayContaining(['crm_ledger_list', 'crm_automation_close-the-month'])
          )
          await mcpClient.connect('http', asApiKey(memberKey.key))
          expect((await mcpClient.listTools()).tools).toHaveLength(0)
        })

        await test.step('APP-AI-MCP-DISCOVERY-008: an older-revision client sees the same tools and gets the same refusals as a current one', async () => {
          await startServerWithSchema(
            {
              name: 'crm',
              auth: MCP_AUTH,
              tables: [
                {
                  name: 'contacts',
                  fields: [{ name: 'email', type: 'email' }],
                  permissions: { read: 'authenticated' },
                },
              ],
            },
            { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
          )
          await createAuthenticatedViewer()
          const viewerKey = await createApiKey({ name: 'mcp-viewer' })
          await createAuthenticatedAdmin()
          const adminKey = await createApiKey({ name: 'mcp-admin' })
          const catalogue = async (key: { readonly key: string }) => {
            const legacy = await legacyPost(
              request,
              { 'x-api-key': key.key },
              { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
              '2025-06-18'
            )
            await mcpClient.connect('http', asApiKey(key.key))
            const modern = await mcpClient.listTools()
            const legacyNames = (legacy.body.result?.tools ?? []).map((tool) => tool.name).sort()
            expect(legacyNames.length).toBeGreaterThan(0)
            expect(legacyNames).toEqual(modern.tools.map((tool) => tool.name).sort())
            return legacyNames
          }
          expect(await catalogue(viewerKey)).not.toContain('crm_contacts_delete')
          expect(await catalogue(adminKey)).toContain('crm_contacts_delete')
          const refused = await legacyPost(
            request,
            { 'x-api-key': viewerKey.key },
            {
              jsonrpc: '2.0',
              id: 3,
              method: 'tools/call',
              params: { name: 'crm_contacts_delete', arguments: { id: 1 } },
            },
            '2025-06-18'
          )
          expect(refused.body.error).toEqual({
            code: -32_601,
            message: 'Tool not found: crm_contacts_delete',
          })
          const created = await legacyPost(
            request,
            { 'x-api-key': adminKey.key },
            {
              jsonrpc: '2.0',
              id: 4,
              method: 'tools/call',
              params: {
                name: 'crm_contacts_create',
                arguments: { email: 'lea@atelier-crm.example' },
              },
            },
            '2025-06-18'
          )
          expect(created.body.error).toBeUndefined()
          expect(JSON.stringify(created.body.result)).toContain('lea@atelier-crm.example')
        })

        await test.step('APP-AI-MCP-DISCOVERY-011: on its https address the server introduces itself by display name, description, address and favicon icons, to a current and an older client', async () => {
          // GIVEN: an app that says what people call it, on its public https address
          await startServerWithSchema(
            {
              name: 'riverside-crm',
              displayName: 'Riverside Studio',
              description: 'Bookings and clients of the Riverside pottery studio',
              auth: MCP_AUTH,
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: {
                    lang: 'en-US',
                    title: 'Riverside Studio',
                    description: 'Pottery classes in Riverside',
                    favicons: [
                      { rel: 'icon', type: 'image/png', sizes: '192x192', href: './icon-192.png' },
                      { rel: 'icon', type: 'image/png', sizes: '512x512', href: './icon-512.png' },
                      { rel: 'icon', type: 'image/png', sizes: '32x32', href: './icon-32.png' },
                    ],
                  },
                  components: [{ type: 'text', element: 'h1', content: 'Riverside Studio' }],
                },
              ],
            },
            {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true', BASE_URL: 'https://studio.riverside.example' },
            }
          )
          await createAuthenticatedAdmin()
          const key = await createApiKey({ name: 'mcp-admin' })
          await mcpClient.connect('http', asApiKey(key.key))
          const expectedIdentity = {
            name: 'sovrium-riverside-crm',
            title: 'Riverside Studio',
            description: 'Bookings and clients of the Riverside pottery studio',
            websiteUrl: 'https://studio.riverside.example',
            icons: [
              {
                src: 'https://studio.riverside.example/icon-192.png',
                mimeType: 'image/png',
                sizes: ['192x192'],
              },
              {
                src: 'https://studio.riverside.example/icon-512.png',
                mimeType: 'image/png',
                sizes: ['512x512'],
              },
            ],
          }
          // WHEN / THEN: server/discover stamps all of it
          expect(mcpClient.serverInfo(await mcpClient.discover())).toMatchObject(expectedIdentity)
          // AND: an older client's initialize carries the same identity
          const answer = await legacyPost(
            request,
            { 'x-api-key': key.key },
            {
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: {
                protocolVersion: '2025-11-25',
                capabilities: {},
                clientInfo: { name: 'legacy-client', version: '1.4.0' },
              },
            }
          )
          expect(answer.body.result?.serverInfo).toMatchObject(expectedIdentity)
          // AND (-013): the protected-resource document names it by its display name
          const document = await request.get('/.well-known/oauth-protected-resource/mcp')
          expect(await document.json()).toMatchObject({ resource_name: 'Riverside Studio' })
        })
      }
    )
  })
})
