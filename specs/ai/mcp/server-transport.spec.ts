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
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { generatePkcePair } from '@/specs/fixtures/oauth'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for MCP Transport Selection (stdio + Streamable HTTP)
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-transport.md
 *
 * Validates the env-driven transport selection: streamable-http (default)
 * mounts a Hono route at MCP_MOUNT_PATH, stdio mode does not mount the HTTP
 * route at all, and the path/transport schema validation rejects malformed
 * values at boot.
 */

test.describe('US-AI-MCP-SERVER-TRANSPORT: Support both stdio and Streamable HTTP transports', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-TRANSPORT-001: default MCP_TRANSPORT resolves to streamable-http',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP_TRANSPORT unset
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A client connects via HTTP and issues a real request
      await mcpClient.connect('http', asApiKey(key.key))
      const discovered = await mcpClient.discover()

      // THEN: HTTP transport is active (default) and serving the pinned
      // revision. `connect()` performs no I/O — it only records the bearer
      // token — so the advertisement is what actually proves the transport
      // is up.
      expect(discovered.supportedVersions).toEqual(['2026-07-28'])
    }
  )

  test(
    'APP-AI-MCP-TRANSPORT-002: streamable-http accepts a JSON-RPC POST carrying the 2026-07-28 envelope',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: streamable-http transport
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_TRANSPORT: 'streamable-http',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A POST is sent with the full modern wire shape — the `_meta`
      //       envelope in the body and the standard `MCP-Protocol-Version` /
      //       `Mcp-Method` headers. Built from the fixture's exported helpers
      //       rather than hand-copied literals so the envelope has one
      //       definition across every spec that hand-rolls a request.
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key.key)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: 200 with a well-formed advertisement. Asserting the body — not
      // just the status — is what makes this a transport test rather than a
      // reachability test: a 200 carrying a JSON-RPC error would otherwise
      // pass.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        result?: { supportedVersions?: ReadonlyArray<string> }
      }
      expect(body.result?.supportedVersions).toEqual(['2026-07-28'])
    }
  )

  test(
    'APP-AI-MCP-TRANSPORT-003: streamable-http GET responds with text/event-stream',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: streamable-http transport
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_TRANSPORT: 'streamable-http',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A GET request is made (SSE upgrade)
      const response = await request.get('/mcp', {
        headers: {
          'x-api-key': key.key,
          Accept: 'text/event-stream',
        },
      })

      // THEN: Response Content-Type is text/event-stream
      expect(response.headers()['content-type']).toContain('text/event-stream')
    }
  )

  test(
    'APP-AI-MCP-TRANSPORT-004: invalid MCP_TRANSPORT value fails schema decode',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN/THEN: Boot fails when MCP_TRANSPORT is not in {stdio, streamable-http}
      await expect(
        startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          { env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'tcp' } }
        )
      ).rejects.toThrow(/MCP_TRANSPORT|stdio|streamable-http|Literal/i)
    }
  )

  test(
    'APP-AI-MCP-TRANSPORT-005: custom MCP_MOUNT_PATH=/api/v1/mcp mounts there; default /mcp is 404',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A custom mount path
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_MOUNT_PATH: '/api/v1/mcp',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: Default path is probed with a request that would be VALID if
      //       the path were mounted — a well-formed `server/discover` with a
      //       complete envelope. Probing with a malformed or retired method
      //       would leave the 404 ambiguous between "path not mounted" and
      //       "request rejected"; this isolates the mount path.
      const defaultPath = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key.key)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: Default returns 404
      expect(defaultPath.status()).toBe(404)

      // AND: Custom path responds correctly
      await mcpClient.connect('http', asApiKey(key.key), { mountPath: '/api/v1/mcp' })
      const discovered = await mcpClient.discover()
      expect(discovered.supportedVersions).toEqual(['2026-07-28'])
    }
  )

  test(
    'APP-AI-MCP-TRANSPORT-006: MCP_MOUNT_PATH=mcp (no leading slash) fails schema decode',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN/THEN: Pattern requires leading slash
      await expect(
        startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_MOUNT_PATH: 'mcp',
            },
          }
        )
      ).rejects.toThrow(
        // The message names the setting by its decoded property path and states the violated
        // regexp verbatim, not the environment variable. Asserting both the subsystem tag and
        // `mountPath` keeps this from matching any other parse error.
        /MCP env validation failed: Expected a string matching the RegExp[\s\S]*mountPath/
      )
    }
  )

  test(
    'APP-AI-MCP-TRANSPORT-007: MCP_MOUNT_PATH=/MCP (uppercase) fails schema decode',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN/THEN: Pattern excludes uppercase
      await expect(
        startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_MOUNT_PATH: '/MCP',
            },
          }
        )
      ).rejects.toThrow(
        // See TRANSPORT-006: this pins the subsystem tag, the violated regexp and the decoded
        // property path.
        /MCP env validation failed: Expected a string matching the RegExp[\s\S]*mountPath/
      )
    }
  )

  test(
    'APP-AI-MCP-TRANSPORT-008: stdio mode does NOT mount HTTP route',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: stdio transport
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_TRANSPORT: 'stdio',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A client tries the default HTTP path with a request that would
      //       be valid if the route were mounted
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key.key)),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: 404 (HTTP route not mounted in stdio mode)
      expect(response.status()).toBe(404)
    }
  )

  // The env schema reads `TRUE` and `1` as `true`, and the route mounts for
  // either; everything /mcp needs must then be set up as for `true`, the
  // resource server's own OAuth client included, or no OAuth token passes.
  test(
    'APP-AI-MCP-TRANSPORT-009: with MCP_ENABLED spelled TRUE or 1, which mounts /mcp as true does, a genuine OAuth access token is accepted and the tools of the account that signed in are listed, never a 500',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient, mcpClient, request }) => {
      const app = {
        name: 'crm',
        auth: MCP_AUTH,
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
            permissions: { read: ['admin', 'member'] },
          },
        ],
      }
      const redirectUri = 'http://localhost:33418/callback'

      /** Register a native client, authorize with PKCE for the MCP address, exchange the code. */
      const connectWithOAuth = async (): Promise<string> => {
        const { client_id } = await oauthClient.registerClient({
          clientName: 'Garonne Desktop',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        const resource = await discoverMcpResourceIdentifier(request)
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
          resource,
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
          resource,
        })
        return tokens.access_token
      }

      // GIVEN: the CRM with MCP_ENABLED=TRUE, and Inès signed in
      await startServerWithSchema(app, { env: { MCP_ENABLED: 'TRUE' } })
      await createAuthenticatedUser({
        email: 'ines@crm-garonne.example',
        password: 'SuperSecret123!',
        name: 'Inès Carvalho',
      })

      // WHEN: her client connects with OAuth and lists its tools
      await mcpClient.connect('http', await connectWithOAuth())
      const upper = await mcpClient.listTools()

      // THEN: the token is accepted and her contacts table is a tool
      expect(mcpClient.findTool(upper.tools, 'crm_contacts_list')).toBeDefined()

      // GIVEN: the same CRM restarted on a fresh database with MCP_ENABLED=1, so
      // nothing the first boot seeded carries over, and Inès signed in again
      await startServerWithSchema(app, { env: { MCP_ENABLED: '1' }, freshDatabase: true })
      await createAuthenticatedUser({
        email: 'ines@crm-garonne.example',
        password: 'SuperSecret123!',
        name: 'Inès Carvalho',
      })

      // WHEN: her client connects the same way
      await mcpClient.connect('http', await connectWithOAuth())
      const one = await mcpClient.listTools()

      // THEN: the token is accepted there too
      expect(mcpClient.findTool(one.tools, 'crm_contacts_list')).toBeDefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-TRANSPORT-REGRESSION: streamable-http transport workflow with custom mount',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createApiKey,
      oauthClient,
    }) => {
      // SHARED SETUP: streamable-http transport at custom mount path /api/v2/mcp
      // with a single contacts table. Steps -002, -003, -005, integration reuse
      // this server. Steps -001, -004, -006, -007, -008 boot their own servers
      // (they either assert schema-decode-time validation failures or need a
      // different transport / mount-path layout).
      //
      // Why each step that needs the shared server calls `startSharedServer()`
      // instead of relying on a single setup at the top: `startServerWithSchema`
      // is destructive — every call stops the previous server. The steps that
      // boot a different schema/env (e.g. stdio mode, schema-decode-failure
      // probes) would leave the suite running against an unrelated server when
      // the next "shared" step runs. Restarting the shared server inside each
      // step that needs it keeps the steps independent and order-insensitive.
      // (Mirrors the pattern in `server.spec.ts` APP-AI-MCP-SERVER-REGRESSION.)
      const sharedSchema = {
        name: 'crm',
        auth: MCP_AUTH,
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'email', type: 'email' as const }],
          },
        ],
      }
      const sharedEnv = {
        MCP_ENABLED: 'true',
        MCP_TRANSPORT: 'streamable-http',
        MCP_MOUNT_PATH: '/api/v2/mcp',
      }
      // Returns the credential: an API key is a row in the database this call
      // rebuilds, so one issued against a previous boot names nobody.
      const startSharedServer = async () => {
        await startServerWithSchema(sharedSchema, { env: sharedEnv, reuseIfSame: true })
        await createAuthenticatedAdmin()
        return await createApiKey({ name: 'mcp-admin' })
      }

      await test.step('APP-AI-MCP-TRANSPORT-001: default MCP_TRANSPORT resolves to streamable-http', async () => {
        // GIVEN: A separate server with no MCP_TRANSPORT env override
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          { env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedAdmin()
        const defaultKey = await createApiKey({ name: 'mcp-admin' })
        // WHEN: A client connects via HTTP using the default mount path
        await mcpClient.connect('http', asApiKey(defaultKey.key))
        const discovered = await mcpClient.discover()
        // THEN: HTTP transport is active and serving the pinned revision
        expect(discovered.supportedVersions).toEqual(['2026-07-28'])
      })

      await test.step('APP-AI-MCP-TRANSPORT-002: streamable-http accepts a JSON-RPC POST carrying the 2026-07-28 envelope', async () => {
        // GIVEN: Shared server (streamable-http at /api/v2/mcp)
        const key = await startSharedServer()
        // WHEN: A POST with the full modern wire shape is sent to the custom
        //       mount path
        const response = await request.post('/api/v2/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key.key)),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: 200 with a well-formed advertisement
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          result?: { supportedVersions?: ReadonlyArray<string> }
        }
        expect(body.result?.supportedVersions).toEqual(['2026-07-28'])
      })

      await test.step('APP-AI-MCP-TRANSPORT-003: streamable-http GET responds with text/event-stream', async () => {
        // GIVEN: Shared server (streamable-http at /api/v2/mcp)
        const key = await startSharedServer()
        // WHEN: A GET request is made (SSE upgrade) to the custom mount
        const response = await request.get('/api/v2/mcp', {
          headers: {
            'x-api-key': key.key,
            Accept: 'text/event-stream',
          },
        })
        // THEN: Response Content-Type is text/event-stream
        expect(response.headers()['content-type']).toContain('text/event-stream')
      })

      await test.step('APP-AI-MCP-TRANSPORT-004: invalid MCP_TRANSPORT value fails schema decode', async () => {
        // WHEN/THEN: Boot rejects unknown transport literal
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH },
            { env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'tcp' } }
          )
        ).rejects.toThrow(/MCP_TRANSPORT|stdio|streamable-http|Literal/i)
      })

      await test.step('APP-AI-MCP-TRANSPORT-005: custom MCP_MOUNT_PATH=/api/v1/mcp mounts there; default /mcp is 404', async () => {
        // GIVEN: Shared server (streamable-http at /api/v2/mcp). The shared
        // mount path differs from the spec ID (-005 in standalone uses
        // /api/v1/mcp); the assertion is identical: default /mcp is 404 and
        // the configured custom path responds.
        const key = await startSharedServer()
        // WHEN: The default /mcp path is probed on the shared server (mounted at /api/v2/mcp)
        const defaultPath = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(key.key)),
          data: buildMcpRequestBody(99, 'server/discover', {}),
        })
        // THEN: Default path returns 404
        expect(defaultPath.status()).toBe(404)

        // AND: Custom path responds correctly
        await mcpClient.connect('http', asApiKey(key.key), { mountPath: '/api/v2/mcp' })
        const discovered = await mcpClient.discover()
        expect(discovered.supportedVersions).toEqual(['2026-07-28'])
      })

      await test.step('APP-AI-MCP-TRANSPORT-006: MCP_MOUNT_PATH=mcp (no leading slash) fails schema decode', async () => {
        // WHEN/THEN: Pattern requires leading slash
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH },
            {
              env: {
                MCP_ENABLED: 'true',
                MCP_MOUNT_PATH: 'mcp',
              },
            }
          )
        ).rejects.toThrow(
          // The message names the setting by its decoded property path and states the violated
          // regexp verbatim, not the environment variable. Asserting both the subsystem tag and
          // `mountPath` keeps this from matching any parse error.
          /MCP env validation failed: Expected a string matching the RegExp[\s\S]*mountPath/
        )
      })

      await test.step('APP-AI-MCP-TRANSPORT-007: MCP_MOUNT_PATH=/MCP (uppercase) fails schema decode', async () => {
        // WHEN/THEN: Pattern excludes uppercase
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH },
            {
              env: {
                MCP_ENABLED: 'true',
                MCP_MOUNT_PATH: '/MCP',
              },
            }
          )
        ).rejects.toThrow(
          // See TRANSPORT-006: this pins the subsystem tag, the violated regexp and the decoded
          // property path.
          /MCP env validation failed: Expected a string matching the RegExp[\s\S]*mountPath/
        )
      })

      await test.step('APP-AI-MCP-TRANSPORT-008: stdio mode does NOT mount HTTP route', async () => {
        // GIVEN: A separate server in stdio transport mode
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_TRANSPORT: 'stdio',
            },
          }
        )
        await createAuthenticatedAdmin()
        const stdioKey = await createApiKey({ name: 'mcp-admin' })
        // WHEN: A client tries the default HTTP path
        const response = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(stdioKey.key)),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: 404 (HTTP route not mounted in stdio mode)
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AI-MCP-TRANSPORT-009: MCP_ENABLED spelled TRUE or 1 accepts an OAuth token', async () => {
        const app = {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
              permissions: { read: ['admin', 'member'] },
            },
          ],
        }
        const redirectUri = 'http://localhost:33418/callback'
        const ines = {
          email: 'ines@crm-garonne.example',
          password: 'SuperSecret123!',
          name: 'Inès Carvalho',
        }
        const connectWithOAuth = async (): Promise<string> => {
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Garonne Desktop',
            redirectUris: [redirectUri],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          const pkce = await generatePkcePair()
          const resource = await discoverMcpResourceIdentifier(request)
          const { code } = await oauthClient.getAuthorizationCodeWithPkce({
            clientId: client_id,
            redirectUri,
            scope: 'openid',
            codeChallenge: pkce.codeChallenge,
            codeChallengeMethod: 'S256',
            resource,
          })
          const tokens = await oauthClient.exchangeCode({
            clientId: client_id,
            code,
            redirectUri,
            codeVerifier: pkce.codeVerifier,
            resource,
          })
          return tokens.access_token
        }

        for (const spelling of ['TRUE', '1']) {
          // The transport and mount said outright: an in-process boot keeps the
          // previous boot's variables, and -008 booted on stdio
          await startServerWithSchema(app, {
            env: {
              MCP_ENABLED: spelling,
              MCP_TRANSPORT: 'streamable-http',
              MCP_MOUNT_PATH: '/mcp',
            },
            freshDatabase: true,
          })
          await createAuthenticatedUser(ines)
          // The mount said outright too: the client keeps -005's custom path
          await mcpClient.connect('http', await connectWithOAuth(), { mountPath: '/mcp' })
          const { tools } = await mcpClient.listTools()
          expect(mcpClient.findTool(tools, 'crm_contacts_list')).toBeDefined()
        }
      })
    }
  )
})
