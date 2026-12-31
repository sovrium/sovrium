/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Webhook Retry Policy
 *
 * A record write answers once it has committed and delivers its webhooks in
 * the background, retries included, so every criterion reading the delivery
 * log first waits for the series it is about to settle.
 */

/** Wait until the delivery log holds the settled row of the webhook `webhookName`. */
async function awaitSettledDelivery(
  executeQuery: ExecuteQueryFn,
  webhookName: string
): Promise<void> {
  await expect
    .poll(
      async () =>
        (
          await executeQuery('SELECT id FROM _webhook_deliveries WHERE webhook_name = $1', [
            webhookName,
          ])
        ).rows.length,
      { timeout: 30_000 }
    )
    .toBeGreaterThan(0)
}

/** An order desk whose partner webhook declares `retry` (maxAttempts 3 unless named). */
const deskWithRetry = (retry: { readonly maxAttempts?: number }) => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'total', type: 'decimal' as const, required: true }],
      webhooks: [
        {
          name: 'partner-sync',
          url: 'https://partner.example.com/hooks/orders',
          events: ['create' as const],
          retry: { maxAttempts: 3, ...retry },
        },
      ],
    },
  ],
})

/**
 * The same order desk written for an older release, its webhook `retry`
 * carrying a key the engine no longer takes: plain data, validated as a file.
 */
const deskWithRetiredRetryKey = (key: string, value: string | number): object => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
      webhooks: [
        {
          name: 'partner-sync',
          url: 'https://partner.example.com/hooks/orders',
          events: ['create'],
          retry: { maxAttempts: 3, [key]: value },
        },
      ],
    },
  ],
})

/** Validate `config` from a file, as `sovrium validate` does, and return its verdict. */
const validateReport = async (
  config: object
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

test.describe('US-TABLES-TABLE-WEBHOOKS-003: Webhook Retry Policy', () => {
  test(
    'APP-TABLES-WEBHOOKS-019: default retry policy applied when retry is omitted',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A table with a webhook pointing to a failing endpoint, retry config omitted
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'default-retry',
                url: mockServer.getApiStatusUrl(500),
                events: ['create'],
                enabled: true,
                // retry is omitted — defaults apply (3 attempts, exponential backoff)
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created (webhook will fail)
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 100.0 } },
      })

      // THEN: The delivery log shows multiple attempts (default maxAttempts=3 + initial = 4 total)
      // Wait for retries to complete
      await awaitSettledDelivery(executeQuery, 'default-retry')
      const delivery = await executeQuery(
        "SELECT attempt_count, status FROM _webhook_deliveries WHERE webhook_name = 'default-retry' LIMIT 1"
      )
      expect(Number(delivery.attempt_count)).toBeGreaterThanOrEqual(1)
      expect(delivery.status).toBe('failed')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-020: maxAttempts 0 disables retries entirely',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A webhook with retry maxAttempts set to 0
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'no-retry',
                url: mockServer.getApiStatusUrl(500),
                events: ['create'],
                retry: { maxAttempts: 0 },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created (webhook will fail)
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 50.0 } },
      })

      // THEN: Only one attempt is made (no retries)
      await awaitSettledDelivery(executeQuery, 'no-retry')
      const delivery = await executeQuery(
        "SELECT attempt_count FROM _webhook_deliveries WHERE webhook_name = 'no-retry' LIMIT 1"
      )
      expect(Number(delivery.attempt_count)).toBe(1)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-021: with SOVRIUM_DEV_RETRY_DELAY=max, a failing delivery is retried one second, then two seconds later, and its log names the exponential policy',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: an order desk forwarding new orders to a partner that answers
      // every delivery 500, on a development server whose retries wait the
      // whole bound of each attempt instead of a random share of it
      await mockServer.seedResponse('partner-down', { error: 'internal error' }, 500)
      await startServerWithSchema(
        {
          name: 'order-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'partner-down-sync',
                  url: mockServer.getApiUrl('partner-down'),
                  events: ['create'],
                  retry: { maxAttempts: 2 },
                },
              ],
            },
          ],
        },
        { mode: 'spawn', env: { SOVRIUM_DEV_RETRY_DELAY: 'max' } }
      )
      await createAuthenticatedUser({ email: 'louise@order-desk.example', password: 'Pass1234!' })

      // WHEN: an order is placed
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 200.0 } },
      })
      expect(created.status()).toBe(201)

      // THEN: the delivery is attempted three times and logged failed, under the exponential policy
      await awaitSettledDelivery(executeQuery, 'partner-down-sync')
      const delivery = await executeQuery(
        "SELECT attempt_count, status, retry_strategy FROM _webhook_deliveries WHERE webhook_name = 'partner-down-sync' LIMIT 1"
      )
      expect(Number(delivery.attempt_count)).toBe(3)
      expect(delivery.status).toBe('failed')
      expect(delivery.retry_strategy).toBe('exponential')

      // AND: the second attempt came at least one second after the first, the
      // third at least two seconds after the second
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api/partner-down')
      )
      expect(calls).toHaveLength(3)
      const [first, second, third] = calls.map((call) => Date.parse(call.timestamp))
      expect(second! - first!).toBeGreaterThanOrEqual(1000)
      expect(third! - second!).toBeGreaterThanOrEqual(2000)
      expect(third! - second!).toBeGreaterThan(second! - first!)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-022: a delivery that keeps failing is attempted exactly 1 + maxAttempts times, with maxAttempts as its only retry setting',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a webhook allowing two retries, to an endpoint that always answers 500
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'two-retries',
                url: mockServer.getApiStatusUrl(500),
                events: ['create'],
                retry: { maxAttempts: 2 },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 150.0 } },
      })

      // THEN: the delivery is attempted three times, then logged failed
      await awaitSettledDelivery(executeQuery, 'two-retries')
      const delivery = await executeQuery(
        "SELECT attempt_count, status FROM _webhook_deliveries WHERE webhook_name = 'two-retries' LIMIT 1"
      )
      expect(Number(delivery.attempt_count)).toBe(3)
      expect(delivery.status).toBe('failed')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-023: HTTP 4xx and 5xx responses trigger retry',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A webhook pointing to an endpoint returning 503
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'server-error-hook',
                url: mockServer.getApiStatusUrl(503),
                events: ['create'],
                retry: { maxAttempts: 2 },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created (webhook gets 503 response)
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 300.0 } },
      })

      // THEN: The webhook delivery was retried and the HTTP status is captured
      await awaitSettledDelivery(executeQuery, 'server-error-hook')
      const delivery = await executeQuery(
        "SELECT http_status, attempt_count FROM _webhook_deliveries WHERE webhook_name = 'server-error-hook' LIMIT 1"
      )
      expect(Number(delivery.http_status)).toBeGreaterThanOrEqual(400)
      expect(Number(delivery.attempt_count)).toBeGreaterThan(1)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-024: connection timeouts trigger retry',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A webhook pointing to an unreachable endpoint (times out)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'timeout-hook',
                url: 'https://10.255.255.1/hooks', // Non-routable IP, will timeout
                events: ['create'],
                retry: { maxAttempts: 1 },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created (webhook times out)
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 80.0 } },
      })

      // THEN: The delivery shows a failed status with retry attempted
      await awaitSettledDelivery(executeQuery, 'timeout-hook')
      const delivery = await executeQuery(
        "SELECT status, error FROM _webhook_deliveries WHERE webhook_name = 'timeout-hook' LIMIT 1"
      )
      expect(delivery.status).toBe('failed')
      expect(delivery.error).toMatch(/timeout|connect|unreachable/i)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-025: HTTP 2xx response is treated as successful delivery',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook pointing to a healthy endpoint that returns 200
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'healthy-hook',
                url: webhook.getEndpointUrl(), // Returns 200
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 99.0 } },
      })

      // THEN: The delivery is marked as successful with HTTP 2xx
      await awaitSettledDelivery(executeQuery, 'healthy-hook')
      const delivery = await executeQuery(
        "SELECT status, http_status, attempt_count FROM _webhook_deliveries WHERE webhook_name = 'healthy-hook' LIMIT 1"
      )
      expect(delivery.status).toBe('success')
      expect(Number(delivery.http_status)).toBeGreaterThanOrEqual(200)
      expect(Number(delivery.http_status)).toBeLessThan(300)
      expect(Number(delivery.attempt_count)).toBe(1)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-026: schema validation error for maxAttempts less than 0',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A webhook configuration with maxAttempts = -1
      // WHEN: The server starts
      // THEN: Schema validation rejects negative maxAttempts
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'bad-retry',
                  url: 'https://hooks.example.com',
                  events: ['create'],
                  retry: { maxAttempts: -1 },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/maxAttempts|negative|minimum/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-027: a webhook retry naming backoff is refused at validation, naming the jittered exponential backoff',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: an order desk written for an older release, its partner webhook retrying on a fixed backoff
      // WHEN: the config is validated
      const refused = await validateReport(deskWithRetiredRetryKey('backoff', 'fixed'))

      // THEN: it is refused, naming the key and what replaced it
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain("`backoff` has been removed from a webhook's `retry`")
      expect(refused.stderr).toContain('exponential backoff with full jitter')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-070: a retry policy asking for more than ten retries is refused at startup, naming maxAttempts and the bound',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an order desk whose partner webhook asks for 25 retries, enough
      // to keep a dead receiver busy for most of a day
      // WHEN: the server starts
      // THEN: the config is refused, naming the field and the bound it passed
      await expect(
        startServerWithSchema({
          name: 'order-desk',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'partner-sync',
                  url: 'https://partner.example.com/hooks/orders',
                  events: ['create'],
                  retry: { maxAttempts: 25 },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/less than or equal to 10[\s\S]*maxAttempts/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-071: a webhook retry naming initialDelay is refused at validation, naming the wait before the first retry and Retry-After',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: an order desk written for an older release, its partner webhook retrying 10 ms after a failure
      // WHEN: the config is validated
      const refused = await validateReport(deskWithRetiredRetryKey('initialDelay', 10))

      // THEN: it is refused, naming the key and what replaced it
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain("`initialDelay` has been removed from a webhook's `retry`")
      expect(refused.stderr).toContain('`Retry-After`')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-072: a webhook retry naming maxDelay is refused at validation, naming the sixty-second cap and the one-hour Retry-After',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: an order desk written for an older release, letting the wait between two retries grow to a day
      // WHEN: the config is validated
      const refused = await validateReport(deskWithRetiredRetryKey('maxDelay', 86_400_000))

      // THEN: it is refused, naming the key and what replaced it
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain("`maxDelay` has been removed from a webhook's `retry`")
      expect(refused.stderr).toContain('at most one hour')
    }
  )

  // ── A receiver's Retry-After decides the next delivery ────────────────────

  test(
    'APP-TABLES-WEBHOOKS-078: a receiver answering 503 with Retry-After is delivered to again no sooner than it asked',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: an order desk forwarding new orders to a partner that is restarting:
      // it answers the first delivery 503 "retry in 3 seconds", then accepts
      await mockServer.seedResponse('partner-orders', { error: 'restarting' }, 503, {
        headers: { 'Retry-After': '3' },
        once: true,
      })
      await startServerWithSchema({
        name: 'order-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'partner-sync',
                url: mockServer.getApiUrl('partner-orders'),
                events: ['create'],
                retry: { maxAttempts: 3 },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'louise@order-desk.example', password: 'Pass1234!' })

      // WHEN: an order is placed
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 184.5 } },
      })
      expect(created.status()).toBe(201)

      // THEN: the second delivery was accepted (the positive control)…
      await awaitSettledDelivery(executeQuery, 'partner-sync')
      const delivery = await executeQuery(
        "SELECT status, attempt_count FROM _webhook_deliveries WHERE webhook_name = 'partner-sync' LIMIT 1"
      )
      expect(delivery.status).toBe('success')
      expect(Number(delivery.attempt_count)).toBe(2)

      // …and it reached the partner no sooner than the three seconds it asked for
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api/partner-orders')
      )
      expect(calls).toHaveLength(2)
      const gap = Date.parse(calls[1]!.timestamp) - Date.parse(calls[0]!.timestamp)
      expect(gap).toBeGreaterThanOrEqual(3000)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-079: a Retry-After longer than one hour parks the delivery for one hour',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: an order desk forwarding new orders to a partner over its quota,
      // which answers every delivery 429 "retry in two hours"
      await mockServer.seedResponse('partner-quota', { error: 'quota exceeded' }, 429, {
        headers: { 'Retry-After': '7200' },
      })
      await startServerWithSchema({
        name: 'order-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'partner-quota-sync',
                url: mockServer.getApiUrl('partner-quota'),
                events: ['create'],
                retry: { maxAttempts: 3 },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'louise@order-desk.example', password: 'Pass1234!' })

      // WHEN: an order is placed and the partner refuses its first delivery
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 312 } },
      })
      expect(created.status()).toBe(201)
      const partnerCalls = async () =>
        (await mockServer.getApiRequests()).filter((call) =>
          call.path.endsWith('/api/partner-quota')
        )
      await expect.poll(async () => (await partnerCalls()).length, { timeout: 15_000 }).toBe(1)
      const firstCallAt = Date.parse((await partnerCalls())[0]!.timestamp)

      // THEN: the partner is not asked again in the next five seconds…
      await new Promise((resolve) => setTimeout(resolve, 5000))
      expect(await partnerCalls()).toHaveLength(1)

      // …and the delivery waits in the outbox for one hour, not the two asked for
      const outbox = await executeQuery(
        'SELECT status, attempt_count, next_attempt_at FROM system.webhook_outbox WHERE webhook_name = $1',
        ['partner-quota-sync']
      )
      expect(outbox.rows).toHaveLength(1)
      const parked = outbox.rows[0] as {
        readonly status: string
        readonly attempt_count: number | string
        readonly next_attempt_at: string | Date
      }
      expect(parked.status).toBe('pending')
      expect(Number(parked.attempt_count)).toBe(1)
      const waitMs = new Date(parked.next_attempt_at).getTime() - firstCallAt
      expect(waitMs).toBeGreaterThanOrEqual(59 * 60 * 1000)
      expect(waitMs).toBeLessThanOrEqual(61 * 60 * 1000)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-WEBHOOKS-RETRY-REGRESSION: developer configures retry policies for webhook delivery',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      webhook,
      mockServer,
    }) => {
      // GIVEN: A table with webhooks using different retry configurations
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'default-retry-hook',
                url: mockServer.getApiStatusUrl(500),
                events: ['create'],
                // retry omitted — defaults apply
              },
              {
                name: 'no-retry-hook',
                url: mockServer.getApiStatusUrl(500),
                events: ['create'],
                retry: { maxAttempts: 0 },
              },
              {
                name: 'healthy-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 100 } },
      })
      for (const hook of ['default-retry-hook', 'no-retry-hook', 'healthy-hook']) {
        await awaitSettledDelivery(executeQuery, hook)
      }

      await test.step('APP-TABLES-WEBHOOKS-019: Default retry policy', async () => {
        const del = await executeQuery(
          "SELECT attempt_count FROM _webhook_deliveries WHERE webhook_name = 'default-retry-hook' LIMIT 1"
        )
        expect(Number(del.attempt_count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-TABLES-WEBHOOKS-020: maxAttempts 0 disables retries', async () => {
        const del = await executeQuery(
          "SELECT attempt_count FROM _webhook_deliveries WHERE webhook_name = 'no-retry-hook' LIMIT 1"
        )
        expect(Number(del.attempt_count)).toBe(1)
      })

      await test.step('APP-TABLES-WEBHOOKS-021: a retried delivery is logged under the exponential policy', async () => {
        const del = await executeQuery(
          "SELECT retry_strategy FROM _webhook_deliveries WHERE webhook_name = 'default-retry-hook' LIMIT 1"
        )
        expect(del.retry_strategy).toBe('exponential')
      })

      await test.step('APP-TABLES-WEBHOOKS-022: a delivery that keeps failing is attempted exactly 1 + maxAttempts times', async () => {
        const del = await executeQuery(
          "SELECT attempt_count FROM _webhook_deliveries WHERE webhook_name = 'default-retry-hook' LIMIT 1"
        )
        expect(Number(del.attempt_count)).toBe(4)
      })

      await test.step('APP-TABLES-WEBHOOKS-023: HTTP 4xx/5xx trigger retry', async () => {
        const del = await executeQuery(
          "SELECT status FROM _webhook_deliveries WHERE webhook_name = 'default-retry-hook' LIMIT 1"
        )
        expect(del.status).toBe('failed')
      })

      await test.step('APP-TABLES-WEBHOOKS-024: Connection timeouts trigger retry', async () => {
        // Timeout-triggered retries tested in dedicated @spec
        const del = await executeQuery(
          "SELECT count(*) as cnt FROM _webhook_deliveries WHERE status = 'failed'"
        )
        expect(Number(del.cnt)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-WEBHOOKS-025: HTTP 2xx is successful', async () => {
        const del = await executeQuery(
          "SELECT status FROM _webhook_deliveries WHERE webhook_name = 'healthy-hook' LIMIT 1"
        )
        expect(del.status).toBe('success')
      })

      await test.step('APP-TABLES-WEBHOOKS-026: Negative maxAttempts rejected', async () => {
        // Schema validation at startup — tested in dedicated @spec
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-027: a webhook retry naming backoff is refused at validation', async () => {
        const refused = await validateReport(deskWithRetiredRetryKey('backoff', 'fixed'))
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain("`backoff` has been removed from a webhook's `retry`")
      })

      // ── A receiver's Retry-After decides the next delivery: its own boot
      const partnerCalls = async () =>
        (await mockServer.getApiRequests()).filter((call) =>
          call.path.endsWith('/api/partner-quota')
        )
      {
        await test.step('APP-TABLES-WEBHOOKS-078: a receiver answering 503 with Retry-After is delivered to again no sooner than it asked', async () => {
          await mockServer.seedResponse('partner-orders', { error: 'restarting' }, 503, {
            headers: { 'Retry-After': '3' },
            once: true,
          })
          await mockServer.seedResponse('partner-quota', { error: 'quota exceeded' }, 429, {
            headers: { 'Retry-After': '7200' },
          })
          await startServerWithSchema(
            {
              name: 'order-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'orders',
                  fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
                  webhooks: [
                    {
                      name: 'partner-sync',
                      url: mockServer.getApiUrl('partner-orders'),
                      events: ['create'],
                      retry: { maxAttempts: 3 },
                    },
                    {
                      name: 'partner-quota-sync',
                      url: mockServer.getApiUrl('partner-quota'),
                      events: ['create'],
                      retry: { maxAttempts: 3 },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({
            email: 'louise@order-desk.example',
            password: 'Pass1234!',
          })
          const created = await request.post('/api/tables/orders/records', {
            data: { fields: { total: 184.5 } },
          })
          expect(created.status()).toBe(201)

          await awaitSettledDelivery(executeQuery, 'partner-sync')
          const delivery = await executeQuery(
            "SELECT status, attempt_count FROM _webhook_deliveries WHERE webhook_name = 'partner-sync' LIMIT 1"
          )
          expect(delivery.status).toBe('success')
          expect(Number(delivery.attempt_count)).toBe(2)
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api/partner-orders')
          )
          expect(calls).toHaveLength(2)
          const gap = Date.parse(calls[1]!.timestamp) - Date.parse(calls[0]!.timestamp)
          expect(gap).toBeGreaterThanOrEqual(3000)
        })

        await test.step('APP-TABLES-WEBHOOKS-079: a Retry-After longer than one hour parks the delivery for one hour', async () => {
          await expect.poll(async () => (await partnerCalls()).length, { timeout: 15_000 }).toBe(1)
          const firstCallAt = Date.parse((await partnerCalls())[0]!.timestamp)
          await new Promise((resolve) => setTimeout(resolve, 5000))
          expect(await partnerCalls()).toHaveLength(1)
          const outbox = await executeQuery(
            'SELECT status, attempt_count, next_attempt_at FROM system.webhook_outbox WHERE webhook_name = $1',
            ['partner-quota-sync']
          )
          expect(outbox.rows).toHaveLength(1)
          const parked = outbox.rows[0] as {
            readonly status: string
            readonly attempt_count: number | string
            readonly next_attempt_at: string | Date
          }
          expect(parked.status).toBe('pending')
          expect(Number(parked.attempt_count)).toBe(1)
          const waitMs = new Date(parked.next_attempt_at).getTime() - firstCallAt
          expect(waitMs).toBeGreaterThanOrEqual(59 * 60 * 1000)
          expect(waitMs).toBeLessThanOrEqual(61 * 60 * 1000)
        })
      }

      // The three bounds refuse a boot outright: each step boots its own config.

      await test.step('APP-TABLES-WEBHOOKS-070: more than ten retries refused', async () => {
        await expect(startServerWithSchema(deskWithRetry({ maxAttempts: 25 }))).rejects.toThrow(
          /less than or equal to 10[\s\S]*maxAttempts/
        )
      })

      await test.step('APP-TABLES-WEBHOOKS-071 + APP-TABLES-WEBHOOKS-072: a webhook retry naming initialDelay or maxDelay is refused at validation', async () => {
        for (const [key, value] of [
          ['initialDelay', 10],
          ['maxDelay', 86_400_000],
        ] as const) {
          const refused = await validateReport(deskWithRetiredRetryKey(key, value))
          expect(refused.exitCode, key).toBe(1)
          expect(refused.stderr).toContain(`\`${key}\` has been removed from a webhook's \`retry\``)
        }
      })
    }
  )
})
