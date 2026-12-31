/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { connect, createServer, type Server, type Socket } from 'node:net'
import { test, expect } from '@/specs/fixtures'
import { generateTestDatabaseName } from '@/specs/fixtures/database'
import { getTemplateManager } from '@/specs/fixtures/server'

/**
 * E2E Tests for GET /api/health
 *
 * Source: src/presentation/api/compose-api-routes.ts
 * Schema: src/domain/models/api/server/health.ts
 *
 * Health Endpoint Behavior:
 * - Returns JSON with status, timestamp, app name
 * - Response shape: { status: 'ok', timestamp: '<ISO 8601>', app: { name: '<name>' } }
 * - Must return 200 OK status with application/json content type
 * - Does not require authentication (registered before auth middleware)
 * - Critical for load balancer health checks
 * - Used by monitoring and deployment verification
 *
 * Test Organization:
 * 1. @spec tests - One per valid acceptance criterion (3 tests)
 * 2. @regression test - ONE comprehensive test (all behaviors)
 */

/**
 * A TCP relay between the server and its PostgreSQL database, under the spec's
 * control — the only way to make a database fail from outside the process
 * without touching anything another worker shares.
 *
 * - `freeze()` keeps every connection open but stops forwarding bytes in either
 *   direction: a database that has stopped answering.
 * - `refuse()` drops every connection and stops listening: a database that is
 *   gone.
 */
interface DatabaseRelay {
  readonly url: string
  readonly freeze: () => void
  readonly refuse: () => Promise<void>
  readonly close: () => Promise<void>
}

async function startDatabaseRelay(upstreamUrl: string): Promise<DatabaseRelay> {
  const upstream = new URL(upstreamUrl)
  const sockets = new Set<Socket>()
  const state = new Map<'frozen', boolean>([['frozen', false]])

  const server: Server = createServer((client) => {
    const target = connect(Number(upstream.port || 5432), upstream.hostname)
    sockets.add(client)
    sockets.add(target)
    client.on('data', (chunk) => {
      if (state.get('frozen') !== true) target.write(chunk)
    })
    target.on('data', (chunk) => {
      if (state.get('frozen') !== true) client.write(chunk)
    })
    const teardown = (): void => {
      client.destroy()
      target.destroy()
      sockets.delete(client)
      sockets.delete(target)
    }
    client.on('close', teardown)
    target.on('close', teardown)
    client.on('error', teardown)
    target.on('error', teardown)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('relay has no TCP address')

  const relayed = new URL(upstreamUrl)
  relayed.hostname = '127.0.0.1'
  relayed.port = String(address.port)

  const refuse = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      for (const socket of sockets) socket.destroy()
    })
  }

  return {
    url: relayed.toString(),
    freeze: () => state.set('frozen', true),
    refuse,
    close: () => (server.listening ? refuse() : Promise.resolve()),
  }
}

/**
 * A PostgreSQL database of the spec's own, cloned from the shared template and
 * reached through a {@link DatabaseRelay}. Dropped by `release`.
 */
async function relayedDatabase(workerIndex: number): Promise<{
  readonly relay: DatabaseRelay
  readonly release: () => Promise<void>
}> {
  const manager = await getTemplateManager()
  const name = generateTestDatabaseName({ workerIndex })
  const directUrl = await manager.duplicateTemplate(name)
  const relay = await startDatabaseRelay(directUrl)
  return {
    relay,
    release: async () => {
      await relay.close()
      await manager.dropTestDatabase(name)
    },
  }
}

/** The readiness probe answers inside its own two-second budget, plus transport slack. */
const PROBE_ANSWER_BUDGET_MS = 5000

test.describe('US-API-HEALTH-CHECK: GET /api/health', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of valid acceptance criteria
  // ============================================================================

  test(
    'API-HEALTH-001: should return 200 OK with status ok and correct JSON structure',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application server is running with a configured app name
      await startServerWithSchema({
        name: 'health-spec-app',
      })

      // WHEN: Client sends GET request to /api/health
      const response = await page.goto('/api/health')

      // THEN: Response status is 200
      expect(response?.status()).toBe(200)

      // THEN: Response content type is JSON
      const contentType = response?.headers()['content-type']
      expect(contentType).toContain('application/json')

      // THEN: Response body contains status 'ok'
      const json = await response?.json()
      expect(json).toHaveProperty('status', 'ok')

      // THEN: Response body contains app object with name matching schema
      expect(json).toHaveProperty('app')
      expect(json.app).toHaveProperty('name', 'health-spec-app')
    }
  )

  test(
    'API-HEALTH-002: should include current ISO 8601 timestamp in response',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application server is running
      await startServerWithSchema({
        name: 'timestamp-test-app',
      })

      // WHEN: Client sends GET request to /api/health
      const beforeRequest = new Date()
      const response = await page.goto('/api/health')
      const afterRequest = new Date()

      // THEN: Response contains a timestamp field
      const json = await response?.json()
      expect(json).toHaveProperty('timestamp')

      // THEN: Timestamp is in ISO 8601 format (YYYY-MM-DDTHH:mm:ss.sssZ)
      expect(json.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z$/)

      // THEN: Timestamp represents the current time (within reasonable tolerance)
      const timestamp = new Date(json.timestamp)
      expect(timestamp.getTime()).toBeGreaterThanOrEqual(beforeRequest.getTime() - 1000)
      expect(timestamp.getTime()).toBeLessThanOrEqual(afterRequest.getTime() + 1000)
    }
  )

  test(
    'API-HEALTH-003: should not require authentication to access',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with authentication enabled (protected routes exist)
      await startServerWithSchema({
        name: 'auth-health-test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Unauthenticated client sends GET request to /api/health
      // (no sign-in, no cookies, no auth headers)
      const response = await page.goto('/api/health')

      // THEN: Response is 200 OK (not 401 or 403)
      expect(response?.status()).toBe(200)

      // THEN: Response reports the server as up. What else an anonymous caller
      // may read is pinned by API-HEALTH-005, not here.
      const json = await response?.json()
      expect(json).toHaveProperty('status', 'ok')
    }
  )

  test(
    'API-HEALTH-004: reports the AI-compute two-phase descriptor',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema }) => {
      // The descriptor names two phases: a baseline value, then a refined one when a provider
      // answers.

      // GIVEN: an app with an AI-compute field, booted with an AI provider
      // configured (the `ai` mock fixture wires `AI_PROVIDER` by default).
      await startServerWithSchema({
        name: 'ai-compute-health-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: a client probes the health endpoint.
      const response = await page.goto('/api/health')
      expect(response?.status()).toBe(200)
      const json = await response?.json()

      // THEN: the AI subsystem reports the two-phase compute descriptor with the
      // reshaped flag `{ enabled, mode: 'baseline-then-refined', refinement }`.
      // The per-engine descriptor (`sqlite-heuristic`/`postgres-trigger`) is dropped.
      expect(json.ai).toBeDefined()
      expect(json.ai).toHaveProperty('compute')
      expect(json.ai.compute).toMatchObject({
        enabled: true,
        mode: 'baseline-then-refined',
      })
      // `refinement` reflects whether the provider is configured/reachable. With a
      // provider wired, refinement is on (off → baseline is the final value).
      expect(['on', 'off']).toContain(json.ai.compute.refinement)
      expect(json.ai.compute.refinement).toBe('on')
      // The retired per-engine descriptor must NOT resurface.
      expect(json.ai.compute).not.toHaveProperty('engine')
    }
  )

  // ============================================================================
  // @spec tests — what an anonymous caller learns (005-006)
  //
  // In an app that declares authentication, the probe a load balancer calls
  // answers anonymously with the least it needs: that the server is up, and
  // which release of the app is running. The detail — the AI provider, model
  // and endpoint, the routing decision, the speech service — is operator
  // information and goes to an admin session only. An app that declares no
  // authentication has no caller to tell apart and keeps the full body.
  // ============================================================================

  test(
    'API-HEALTH-005: an anonymous caller of an app with authentication receives only the status and the app version',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an api-only invoicing app with authentication, running with an AI provider configured
      await startServerWithSchema({
        name: 'invoicing-api',
        description: 'Issue, send and reconcile customer invoices.',
        version: '2.4.0',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
          },
        ],
      })

      // WHEN: a load balancer probes the health endpoint with no session
      const response = await request.get('/api/health')

      // THEN: the server answers that it is up, with the running release of the app
      expect(response.status()).toBe(200)
      const json = await response.json()
      expect(json).toEqual({ status: 'ok', version: '2.4.0' })

      // THEN: nothing about the AI provider or the speech service reaches the anonymous caller
      expect(json).not.toHaveProperty('ai')
      expect(json).not.toHaveProperty('speech')
    }
  )

  test(
    'API-HEALTH-006: a member session receives the same short answer and an admin session keeps the detailed status',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signOut, signIn }) => {
      // GIVEN: the same invoicing app, with an operator account bootstrapped
      await startServerWithSchema(
        {
          name: 'invoicing-api',
          description: 'Issue, send and reconcile customer invoices.',
          version: '2.4.0',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'invoices',
              fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'ops@invoicing.example',
            password: 'OpsPass123!',
            name: 'Invoicing Operator',
          },
        }
      )

      // WHEN: a signed-in member probes the health endpoint
      await createAuthenticatedMember({ email: 'clerk@invoicing.example' })
      const memberResponse = await request.get('/api/health')

      // THEN: a member is not an operator and receives the short answer
      expect(memberResponse.status()).toBe(200)
      expect(await memberResponse.json()).toEqual({ status: 'ok', version: '2.4.0' })

      // WHEN: the operator probes it with an admin session
      await signOut()
      await signIn({ email: 'ops@invoicing.example', password: 'OpsPass123!' })
      const adminResponse = await request.get('/api/health')

      // THEN: the operator keeps the detailed status, the app release included
      expect(adminResponse.status()).toBe(200)
      const detail = await adminResponse.json()
      expect(detail.status).toBe('ok')
      expect(detail.version).toBe('2.4.0')
      expect(detail.app).toEqual({ name: 'invoicing-api' })
      expect(detail.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z$/)
      expect(detail.ai).toHaveProperty('status')
      expect(detail.ai).toHaveProperty('compute')
    }
  )

  // ============================================================================
  // SQLite-engine parity probe (@spec)
  // The API-HEALTH-001..003 @spec tests above boot Postgres. SQLite is the zero-config default DB
  // (no DATABASE_URL), so this probe is the smoke proof that the default deployment is healthy: on
  // a SQLite-backed boot, the server comes up and GET /api/health returns 200 with the same JSON
  // contract (status 'ok', ISO timestamp, app name).
  // ============================================================================
  test(
    'API-HEALTH-SQLITE-001: zero-config SQLite boots and GET /api/health returns 200 with the JSON contract',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A zero-config SQLite app (no DATABASE_URL) — the default
      // self-hosted deployment shape — booted with a configured app name.
      await startServerWithSchema(
        {
          name: 'sqlite-health-default',
        },
        { databaseEngine: 'sqlite' }
      )

      await test.step('GET /api/health returns 200 with status ok and the configured app name', async () => {
        // WHEN: A client probes the health endpoint on the SQLite-backed server.
        const response = await page.goto('/api/health')

        // THEN: The server is healthy (200 JSON) and echoes the same contract as
        // the Postgres path — proving the default deployment boots correctly.
        expect(response?.status()).toBe(200)
        const contentType = response?.headers()['content-type']
        expect(contentType).toContain('application/json')
        const json = await response?.json()
        expect(json).toHaveProperty('status', 'ok')
        expect(json).toHaveProperty('app')
        expect(json.app).toHaveProperty('name', 'sqlite-health-default')
        // AND: the timestamp is a valid ISO 8601 instant, identical to the PG path.
        expect(json).toHaveProperty('timestamp')
        expect(json.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z$/)
      })
    }
  )

  // ============================================================================
  // @regression test - ONE comprehensive test covering all behaviors
  // ============================================================================

  test(
    'API-HEALTH-REGRESSION: health endpoint returns complete status information',
    { tag: ['@regression', '@domain:api'] },
    async ({
      page,
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      signOut,
      signIn,
    }) => {
      test.setTimeout(120_000)

      await test.step('1: Start server with app name', async () => {
        await startServerWithSchema({
          name: 'health-test-app',
        })
      })

      await test.step('API-HEALTH-001: Returns 200 OK with status ok and correct JSON structure', async () => {
        const response = await page.goto('/api/health')

        expect(response?.status()).toBe(200)

        const contentType = response?.headers()['content-type']
        expect(contentType).toContain('application/json')

        const json = await response?.json()
        expect(json).toHaveProperty('status', 'ok')
        expect(json).toHaveProperty('app')
        expect(json.app).toHaveProperty('name', 'health-test-app')
      })

      await test.step('API-HEALTH-002: Includes current ISO 8601 timestamp in response', async () => {
        const beforeRequest = new Date()
        const response = await page.goto('/api/health')
        const afterRequest = new Date()
        const json = await response?.json()

        expect(json).toHaveProperty('timestamp')
        expect(json.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z$/)

        const timestamp = new Date(json.timestamp)
        expect(timestamp.getTime()).toBeGreaterThanOrEqual(beforeRequest.getTime() - 1000)
        expect(timestamp.getTime()).toBeLessThanOrEqual(afterRequest.getTime() + 1000)
      })

      await test.step('API-HEALTH-003: Does not require authentication to access', async () => {
        // No auth configured in this test - endpoint should still work
        const response = await page.goto('/api/health')
        expect(response?.status()).toBe(200)

        const json = await response?.json()
        expect(json).toHaveProperty('status', 'ok')
      })

      await test.step('Handles scoped package names', async () => {
        await startServerWithSchema({
          name: '@myorg/dashboard',
        })

        const response = await page.goto('/api/health')
        const json = await response?.json()

        expect(json.app.name).toBe('@myorg/dashboard')
      })

      await test.step('API-HEALTH-004: reports the AI-compute two-phase descriptor', async () => {
        // Reboot with an AI-compute table + provider.
        await startServerWithSchema({
          name: 'ai-compute-health-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'body', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'summary',
                  type: 'ai-summary',
                  sourceFields: ['body'],
                  computeOn: 'create',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const response = await page.goto('/api/health')
        const json = await response?.json()
        expect(json.ai.compute).toMatchObject({
          enabled: true,
          mode: 'baseline-then-refined',
        })
        expect(json.ai.compute.refinement).toBe('on')
      })

      await test.step('API-HEALTH-SQLITE-001: zero-config SQLite boots and serves the same health contract', async () => {
        // The SQLite variant needs its own boot (`{ databaseEngine: 'sqlite' }`),
        // so it is a re-boot inside this flow rather than a shared step — the
        // same pattern the migration regressions use for their SQLite lanes.
        await startServerWithSchema(
          { name: 'sqlite-health-regression' },
          { databaseEngine: 'sqlite' }
        )

        const response = await page.goto('/api/health')

        expect(response?.status()).toBe(200)
        expect(response?.headers()['content-type']).toContain('application/json')
        const json = await response?.json()
        expect(json).toHaveProperty('status', 'ok')
        expect(json.app).toHaveProperty('name', 'sqlite-health-regression')
        expect(json.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z$/)
      })

      // ── Story: API-HEALTH-DISCLOSURE-REGRESSION ──
      {
        await test.step('API-HEALTH-DISCLOSURE-REGRESSION: only an operator session reads the detailed health of an app with authentication', async () => {
          await startServerWithSchema(
            {
              name: 'invoicing-api',
              description: 'Issue, send and reconcile customer invoices.',
              version: '2.4.0',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'invoices',
                  fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
                },
              ],
            },
            {
              freshDatabase: true,
              adminBootstrap: {
                email: 'ops@invoicing.example',
                password: 'OpsPass123!',
                name: 'Invoicing Operator',
              },
            }
          )
        })

        await test.step('API-HEALTH-005: an anonymous caller of an app with authentication receives only the status and the app version', async () => {
          const response = await request.get('/api/health')
          expect(response.status()).toBe(200)
          expect(await response.json()).toEqual({ status: 'ok', version: '2.4.0' })
        })

        await test.step('API-HEALTH-006: a member session receives the same short answer and an admin session keeps the detailed status', async () => {
          await createAuthenticatedMember({ email: 'clerk@invoicing.example' })
          expect(await (await request.get('/api/health')).json()).toEqual({
            status: 'ok',
            version: '2.4.0',
          })
          await signOut()
          await signIn({ email: 'ops@invoicing.example', password: 'OpsPass123!' })
          const detail = await (await request.get('/api/health')).json()
          expect(detail.version).toBe('2.4.0')
          expect(detail.app).toEqual({ name: 'invoicing-api' })
          expect(detail.ai).toHaveProperty('compute')
        })
      }
      // ── Story: API-HEALTH-READINESS-REGRESSION ──
      // The failing-database criteria run on PostgreSQL through a relay the
      // spec controls; the healthy SQLite criterion re-boots last.
      {
        const { relay, release } = await relayedDatabase(test.info().workerIndex)
        try {
          await test.step('API-HEALTH-010: an anonymous probe of an app with authentication is minimal plus checks', async () => {
            await startServerWithSchema(
              {
                name: 'invoicing-api',
                version: '2.4.0',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
              },
              { rawDatabaseUrl: relay.url }
            )
            const response = await request.get('/api/health?probe=db')
            expect(response.status()).toBe(200)
            const json = await response.json()
            expect(json).toEqual({ status: 'ok', version: '2.4.0', checks: { db: 'ok' } })
            expect(json).not.toHaveProperty('ai')
            expect(json).not.toHaveProperty('app')
          })

          await test.step('API-HEALTH-008: a database that stops answering is a timeout, liveness unchanged', async () => {
            relay.freeze()
            const startedAt = Date.now()
            const probe = await request.get('/api/health?probe=db', {
              timeout: PROBE_ANSWER_BUDGET_MS * 2,
            })
            expect(Date.now() - startedAt).toBeLessThan(PROBE_ANSWER_BUDGET_MS)
            expect(probe.status()).toBe(503)
            expect((await probe.json()).checks).toEqual({ db: 'timeout' })
            expect((await request.get('/api/health')).status()).toBe(200)
          })

          await test.step('API-HEALTH-009: a database that is gone is an error', async () => {
            await relay.refuse()
            const probe = await request.get('/api/health?probe=db', {
              timeout: PROBE_ANSWER_BUDGET_MS * 2,
            })
            expect(probe.status()).toBe(503)
            expect(await probe.json()).toEqual({
              status: 'degraded',
              version: '2.4.0',
              checks: { db: 'error' },
            })
          })
        } finally {
          await release()
        }

        await test.step('API-HEALTH-007: a healthy SQLite instance is ready', async () => {
          await startServerWithSchema({ name: 'readiness-sqlite' }, { databaseEngine: 'sqlite' })
          const response = await request.get('/api/health?probe=db')
          expect(response.status()).toBe(200)
          expect(await response.json()).toEqual({ status: 'ok', checks: { db: 'ok' } })
        })
      }
    }
  )
  // ============================================================================
  // @spec tests — readiness: GET /api/health?probe=db (007-010)
  //
  // The plain route says the process can answer HTTP. A deploy step, a load
  // balancer or a fleet agent deciding whether to send traffic needs the other
  // answer: can it reach its database. The failing-database criteria run against PostgreSQL through
  // a relay the spec controls; SQLite cannot be made to fail `SELECT 1` from outside the process,
  // so it is pinned by the healthy criterion alone.
  // ============================================================================

  test(
    'API-HEALTH-007: `GET /api/health?probe=db` answers 200 with `checks.db: ok` when the database answers',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A zero-config SQLite app with no authentication — the default
      //        self-hosted shape
      await startServerWithSchema({ name: 'readiness-sqlite' }, { databaseEngine: 'sqlite' })

      // WHEN: A deploy step asks whether the instance is ready
      const response = await request.get('/api/health?probe=db')

      // THEN: It is, and the answer names the check that proved it — nothing more
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual({ status: 'ok', checks: { db: 'ok' } })
    }
  )

  test(
    'API-HEALTH-008: A database that stops answering makes the probe answer 503 `degraded` with `checks.db: timeout` within its budget, while plain `/api/health` still answers 200',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An inventory app on PostgreSQL, reached through a relay, and ready
      const { relay, release } = await relayedDatabase(test.info().workerIndex)
      try {
        await startServerWithSchema(
          { name: 'inventory', version: '3.0.1' },
          { rawDatabaseUrl: relay.url }
        )
        const ready = await request.get('/api/health?probe=db')
        expect(ready.status()).toBe(200)

        // WHEN: The database stops answering — connections stay open, nothing comes back
        relay.freeze()
        const startedAt = Date.now()
        const probe = await request.get('/api/health?probe=db', {
          timeout: PROBE_ANSWER_BUDGET_MS * 2,
        })
        const elapsedMs = Date.now() - startedAt

        // THEN: The probe gives up on its own budget and says why
        expect(probe.status()).toBe(503)
        expect(await probe.json()).toEqual({
          status: 'degraded',
          version: '3.0.1',
          checks: { db: 'timeout' },
        })
        expect(elapsedMs).toBeLessThan(PROBE_ANSWER_BUDGET_MS)

        // AND: Liveness is a different question and keeps its answer
        expect((await request.get('/api/health')).status()).toBe(200)
      } finally {
        await release()
      }
    }
  )

  test(
    'API-HEALTH-009: A database that refuses connections makes the probe answer 503 `degraded` with `checks.db: error`',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An inventory app on PostgreSQL, reached through a relay, and ready
      const { relay, release } = await relayedDatabase(test.info().workerIndex)
      try {
        await startServerWithSchema(
          { name: 'inventory', version: '3.0.1' },
          { rawDatabaseUrl: relay.url }
        )
        expect((await request.get('/api/health?probe=db')).status()).toBe(200)

        // WHEN: The database goes away — every connection dropped, new ones refused
        await relay.refuse()
        const probe = await request.get('/api/health?probe=db', {
          timeout: PROBE_ANSWER_BUDGET_MS * 2,
        })

        // THEN: The probe reports an error, not a timeout and not a ready instance
        expect(probe.status()).toBe(503)
        expect(await probe.json()).toEqual({
          status: 'degraded',
          version: '3.0.1',
          checks: { db: 'error' },
        })
      } finally {
        await release()
      }
    }
  )

  test(
    'API-HEALTH-010: In an app with authentication, an anonymous probe receives only `status`, `version` and `checks`, nothing about the AI provider',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An api-only invoicing app with authentication and an AI provider configured
      await startServerWithSchema({
        name: 'invoicing-api',
        version: '2.4.0',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
          },
        ],
      })

      // WHEN: A load balancer with no session asks whether the instance is ready
      const response = await request.get('/api/health?probe=db')

      // THEN: It learns that it is ready, which release runs, and which check
      //       said so — the minimal body plus checks, nothing operator-facing
      expect(response.status()).toBe(200)
      const json = await response.json()
      expect(json).toEqual({ status: 'ok', version: '2.4.0', checks: { db: 'ok' } })
      expect(json).not.toHaveProperty('ai')
      expect(json).not.toHaveProperty('app')
    }
  )
})
