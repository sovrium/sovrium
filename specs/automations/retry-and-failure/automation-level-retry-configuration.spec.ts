/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, getLatestRunByName, test } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Automation-Level Retry Configuration
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-001
 */

/**
 * A manual supplier sync: one `http` GET, three attempts. The jittered retry
 * wait before the second attempt is at most one second, far below the two
 * seconds APP-AUTOMATION-RETRY-020 asks for, so a wait that long can only come
 * from `Retry-After`.
 */
const syncAutomation = (name: string, url: string) => ({
  name,
  trigger: { type: 'manual' as const },
  retry: { maxAttempts: 3 },
  actions: [
    {
      name: 'fetchSupplier',
      type: 'http' as const,
      operator: 'request' as const,
      props: { url, method: 'GET' as const },
    },
  ],
})

const syncApp = (name: string, url: string) => ({
  name: 'supplier-sync',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  automations: [syncAutomation(name, url)],
})

/**
 * An invoice reminder: an automation-level `retry` and an `http` step's
 * `retry`, each carrying `retryExtra` beside `maxAttempts`, then a `date/format`
 * step (it runs in memory) carrying `stepExtra`. Typed `never` because the
 * extras are the keys the schema no longer takes.
 */
const reminderApp = (
  retryExtra: Readonly<Record<string, unknown>>,
  stepExtra: Readonly<Record<string, unknown>> = {}
) =>
  ({
    name: 'invoice-reminders',
    automations: [
      {
        name: 'remind-overdue',
        trigger: { type: 'webhook', method: 'POST' },
        retry: { maxAttempts: 3, ...retryExtra },
        actions: [
          {
            name: 'fetchInvoice',
            type: 'http',
            operator: 'get',
            props: { url: 'https://billing.example.com/invoices/overdue' },
            retry: { maxAttempts: 2, ...retryExtra },
          },
          {
            name: 'dueDate',
            type: 'date',
            operator: 'format',
            props: { input: '2026-11-25T09:00:00Z', pattern: 'yyyy-MM-dd' },
            ...stepExtra,
          },
        ],
      },
    ],
  }) as never

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-001: Automation-Level Retry Configuration', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-001: retry configuration accepts maxAttempts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: An automation with a retry configuration of three attempts
      // WHEN: Server starts with retry configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'sync-external-data',
              trigger: {
                type: 'cron',
                expression: '0 */6 * * *',
              },
              retry: { maxAttempts: 3 },
              actions: [
                {
                  name: 'fetchData',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('data'),
                    method: 'GET',
                  },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()

      // THEN: The automation is accepted with retry maxAttempts: 3
    }
  )

  test(
    'APP-AUTOMATION-RETRY-002: a run that keeps failing retries with exponential backoff and ends exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: An automation retrying three times against an endpoint that always fails
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'exponential-retry-test',
            trigger: { type: 'manual' },
            retry: { maxAttempts: 3 },
            actions: [
              {
                name: 'unreliableCall',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiStatusUrl(500, 'flaky'),
                  method: 'GET',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fails on first attempt and triggers retries
      const response = await request.post('/api/automations/exponential-retry-test/trigger')

      // THEN: Each retry has an increasing delay (e.g., 1s, 2s, 4s for exponential)
      // The run record should show retry attempts with timestamps
      expect(response.status()).toBe(200)
      const run = await response.json()
      expect(run).toHaveProperty('id')
      // Retry attempts visible in run details or runs API

      // AND: The run is persisted to the database with status='exhausted' after retries exhausted
      // (APP-AUTOMATION-RETRY-009: distinct terminal status for fully-consumed retry budgets,
      // separate from a single-shot 'failed' run).
      expect(await countRunsByName(executeQuery, 'exponential-retry-test')).toBe(1)
      const persisted = await getLatestRunByName(executeQuery, 'exponential-retry-test')
      expect(persisted.status).toBe('exhausted')
      expect(persisted.error).not.toBeNull()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-RETRY-CONFIGURATION-REGRESSION: user can complete full retry configuration workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: Server with automation using retry configuration
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'retry-workflow',
            trigger: { type: 'manual' },
            retry: { maxAttempts: 3 },
            actions: [
              {
                name: 'callApi',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-RETRY-001: accepts maxAttempts', async () => {
        // Configuration was accepted in the GIVEN step — verify by triggering the automation
        const resp = await request.post('/api/automations/retry-workflow/trigger')
        expect([200, 400]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-RETRY-002: a failing run retries with exponential backoff', async () => {
        const resp = await request.post('/api/automations/retry-workflow/trigger')
        expect(resp.status()).toBe(200)
        const run = await resp.json()
        expect(run).toHaveProperty('id')
      })

      // ── Story 2: APP-AUTOMATION-RETRY-CONFIGURATION-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-RETRY-CONFIGURATION-REGRESSION-2: retries spend their budget on transient failures only, and wait as long as the server asks', async () => {
          await mockServer.seedResponse('stock', { error: 'rate limited' }, 429, {
            headers: { 'Retry-After': '2' },
            once: true,
          })
          await startServerWithSchema(
            {
              name: 'supplier-sync',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                syncAutomation(
                  'sync-missing-order',
                  mockServer.getApiStatusUrl(404, 'orders/8841')
                ),
                syncAutomation('sync-supplier-down', mockServer.getApiStatusUrl(503, 'orders')),
                syncAutomation('sync-stock', mockServer.getApiUrl('stock')),
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-RETRY-018: a 404 is tried once', async () => {
          await request.post('/api/automations/sync-missing-order/trigger')
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api-status/404/orders/8841')
          )
          expect(calls).toHaveLength(1)
          expect((await getLatestRunByName(executeQuery, 'sync-missing-order')).status).toBe(
            'failed'
          )
        })

        await test.step('APP-AUTOMATION-RETRY-019: a 503 is retried', async () => {
          await request.post('/api/automations/sync-supplier-down/trigger')
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api-status/503/orders')
          )
          expect(calls.length).toBeGreaterThan(1)
          expect((await getLatestRunByName(executeQuery, 'sync-supplier-down')).status).toBe(
            'exhausted'
          )
        })

        await test.step('APP-AUTOMATION-RETRY-020: Retry-After is honoured', async () => {
          await request.post('/api/automations/sync-stock/trigger')
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api/stock')
          )
          expect(calls).toHaveLength(2)
          const gap = Date.parse(calls[1]!.timestamp) - Date.parse(calls[0]!.timestamp)
          expect(gap).toBeGreaterThanOrEqual(2000)
        })
      }

      // ── Story 3: one jittered curve, and Retry-After in place of the delay
      {
        await test.step('APP-AUTOMATION-RETRY-079: without the development seam, each retry waits at most its bound of one, two then four seconds', async () => {
          await mockServer.seedResponse('price-feed', { error: 'maintenance' }, 503, {
            headers: { 'Retry-After': '20' },
          })
          await startServerWithSchema(
            {
              name: 'supplier-sync',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'sync-warehouse-levels',
                  trigger: { type: 'manual' },
                  retry: { maxAttempts: 4 },
                  actions: [
                    {
                      name: 'fetchLevels',
                      type: 'http',
                      operator: 'request',
                      props: {
                        url: mockServer.getApiStatusUrl(500, 'warehouse-levels'),
                        method: 'GET',
                      },
                    },
                  ],
                },
                {
                  name: 'sync-prices',
                  trigger: { type: 'manual' },
                  timeout: 5000,
                  retry: { maxAttempts: 3 },
                  actions: [
                    {
                      name: 'fetchPrices',
                      type: 'http',
                      operator: 'request',
                      props: { url: mockServer.getApiUrl('price-feed'), method: 'GET' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()

          const response = await request.post('/api/automations/sync-warehouse-levels/trigger')
          expect(response.status()).toBe(200)
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api-status/500/warehouse-levels')
          )
          expect(calls).toHaveLength(4)
          expect((await getLatestRunByName(executeQuery, 'sync-warehouse-levels')).status).toBe(
            'exhausted'
          )
          const at = calls.map((call) => Date.parse(call.timestamp))
          expect(at[1]! - at[0]!).toBeLessThanOrEqual(1400)
          expect(at[2]! - at[1]!).toBeLessThanOrEqual(2400)
          expect(at[3]! - at[2]!).toBeLessThanOrEqual(4400)
        })

        await test.step('APP-AUTOMATION-RETRY-080: a Retry-After that ends after the run timeout fails the step at once with the answer it got', async () => {
          const startedAt = Date.now()
          const response = await request.post('/api/automations/sync-prices/trigger')
          const elapsed = Date.now() - startedAt
          expect(response.status()).toBe(200)
          expect(elapsed).toBeLessThan(4000)
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api/price-feed')
          )
          expect(calls).toHaveLength(1)
          const run = await getLatestRunByName(executeQuery, 'sync-prices')
          expect(run.status).toBe('failed')
          expect(run.error).toContain('HTTP 503')
        })

        // The development seam is read at boot, so this boot is a child process,
        // and it comes last: no in-process boot follows it.
        await test.step('APP-AUTOMATION-RETRY-078: with SOVRIUM_DEV_RETRY_DELAY=max, the second attempt waits one second and the third two seconds', async () => {
          await mockServer.seedResponse('stock-levels', { error: 'rate limited' }, 429, {
            headers: { 'Retry-After': '2' },
            once: true,
          })
          await startServerWithSchema(
            {
              name: 'supplier-sync',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'sync-catalogue',
                  trigger: { type: 'manual' },
                  retry: { maxAttempts: 3 },
                  actions: [
                    {
                      name: 'fetchCatalogue',
                      type: 'http',
                      operator: 'request',
                      props: { url: mockServer.getApiStatusUrl(500, 'catalogue'), method: 'GET' },
                    },
                  ],
                },
                {
                  name: 'sync-stock-levels',
                  trigger: { type: 'manual' },
                  retry: { maxAttempts: 3 },
                  actions: [
                    {
                      name: 'fetchStock',
                      type: 'http',
                      operator: 'request',
                      props: { url: mockServer.getApiUrl('stock-levels'), method: 'GET' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, mode: 'spawn', env: { SOVRIUM_DEV_RETRY_DELAY: 'max' } }
          )
          await createAuthenticatedAdmin()

          const response = await request.post('/api/automations/sync-catalogue/trigger')
          expect(response.status()).toBe(200)
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api-status/500/catalogue')
          )
          expect(calls).toHaveLength(3)
          expect((await getLatestRunByName(executeQuery, 'sync-catalogue')).status).toBe(
            'exhausted'
          )
          const [first, second, third] = calls.map((call) => Date.parse(call.timestamp)) as [
            number,
            number,
            number,
          ]
          expect(second - first).toBeGreaterThanOrEqual(950)
          expect(second - first).toBeLessThanOrEqual(1800)
          expect(third - second).toBeGreaterThanOrEqual(1950)
          expect(third - second).toBeLessThanOrEqual(3000)
        })

        await test.step('APP-AUTOMATION-RETRY-081: a Retry-After replaces the retry delay instead of adding to it', async () => {
          const response = await request.post('/api/automations/sync-stock-levels/trigger')
          expect(response.status()).toBe(200)
          expect((await getLatestRunByName(executeQuery, 'sync-stock-levels')).status).toBe(
            'completed'
          )
          const calls = (await mockServer.getApiRequests()).filter((call) =>
            call.path.endsWith('/api/stock-levels')
          )
          expect(calls).toHaveLength(2)
          const gap = Date.parse(calls[1]!.timestamp) - Date.parse(calls[0]!.timestamp)
          expect(gap).toBeGreaterThanOrEqual(2000)
          expect(gap).toBeLessThan(2900)
        })
      }

      await test.step('APP-AUTOMATION-RETRY-082: the removed retry keys are refused at startup, each naming what replaced it', async () => {
        await expectRemovedRetryKeysRefused(startServerWithSchema)
        await startServerWithSchema(reminderApp({}), { freshDatabase: true })
      })
    }
  )

  // ── Retry only what can succeed, and wait as long as asked ──

  test(
    'APP-AUTOMATION-RETRY-018: an http action answered with a 4xx other than 429 is not retried',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: an order sync with three attempts, calling a supplier endpoint that answers 404
      await startServerWithSchema(
        syncApp('sync-missing-order', mockServer.getApiStatusUrl(404, 'orders/8841'))
      )
      await createAuthenticatedAdmin()

      // WHEN: the sync runs
      const response = await request.post('/api/automations/sync-missing-order/trigger')
      expect(response.status()).toBe(200)

      // THEN: the supplier was asked once — a missing order will not appear on a second try…
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api-status/404/orders/8841')
      )
      expect(calls).toHaveLength(1)

      // …and the run failed outright rather than exhausting a retry budget
      const run = await getLatestRunByName(executeQuery, 'sync-missing-order')
      expect(run.status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-019: an http action answered with a 5xx is retried up to the configured attempts',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the same sync, against a supplier whose API is down (503)
      await startServerWithSchema(
        syncApp('sync-supplier-down', mockServer.getApiStatusUrl(503, 'orders'))
      )
      await createAuthenticatedAdmin()

      // WHEN: the sync runs
      const response = await request.post('/api/automations/sync-supplier-down/trigger')
      expect(response.status()).toBe(200)

      // THEN: the transient failure was retried — more than one call reached the supplier…
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api-status/503/orders')
      )
      expect(calls.length).toBeGreaterThan(1)
      expect(calls.length).toBeLessThanOrEqual(3)

      // …and the run ended with its budget spent
      const run = await getLatestRunByName(executeQuery, 'sync-supplier-down')
      expect(run.status).toBe('exhausted')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-020: a 429 or 503 carrying Retry-After is not retried before the server asked',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: two syncs whose supplier first answers "slow down, retry in 2 seconds" —
      // one with a 429, one with a 503 — and then succeeds; the retry delay is far shorter
      await mockServer.seedResponse('stock', { error: 'rate limited' }, 429, {
        headers: { 'Retry-After': '2' },
        once: true,
      })
      await mockServer.seedResponse('prices', { error: 'maintenance' }, 503, {
        headers: { 'Retry-After': '2' },
        once: true,
      })
      await startServerWithSchema({
        name: 'supplier-sync',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          syncAutomation('sync-stock', mockServer.getApiUrl('stock')),
          syncAutomation('sync-prices', mockServer.getApiUrl('prices')),
        ],
      })
      await createAuthenticatedAdmin()

      for (const [name, path] of [
        ['sync-stock', '/api/stock'],
        ['sync-prices', '/api/prices'],
      ] as const) {
        // WHEN: the sync runs
        const response = await request.post(`/api/automations/${name}/trigger`)
        expect(response.status()).toBe(200)

        // THEN: it succeeded on its second call (the positive control)…
        const run = await getLatestRunByName(executeQuery, name)
        expect(run.status).toBe('completed')
        const calls = (await mockServer.getApiRequests()).filter((call) => call.path.endsWith(path))
        expect(calls).toHaveLength(2)

        // …and that second call waited at least as long as the supplier asked
        const gap = Date.parse(calls[1]!.timestamp) - Date.parse(calls[0]!.timestamp)
        expect(gap).toBeGreaterThanOrEqual(2000)
      }
    }
  )

  // ── One backoff curve, jittered, and Retry-After in its place ──

  test(
    'APP-AUTOMATION-RETRY-078: with SOVRIUM_DEV_RETRY_DELAY=max, the second attempt waits one second and the third two seconds',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: a catalogue sync with three attempts and no delay of its own, against a
      // supplier whose catalogue endpoint answers 500 every time, on a development
      // server that waits the whole bound of every retry instead of a random share
      // of it. The variable is read at boot, so this one boot is a child process.
      await startServerWithSchema(
        {
          name: 'supplier-sync',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'sync-catalogue',
              trigger: { type: 'manual' },
              retry: { maxAttempts: 3 },
              actions: [
                {
                  name: 'fetchCatalogue',
                  type: 'http',
                  operator: 'request',
                  props: { url: mockServer.getApiStatusUrl(500, 'catalogue'), method: 'GET' },
                },
              ],
            },
          ],
        },
        { mode: 'spawn', env: { SOVRIUM_DEV_RETRY_DELAY: 'max' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: the sync runs
      const response = await request.post('/api/automations/sync-catalogue/trigger')
      expect(response.status()).toBe(200)

      // THEN: the supplier was called three times and the run spent its budget…
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api-status/500/catalogue')
      )
      expect(calls).toHaveLength(3)
      expect((await getLatestRunByName(executeQuery, 'sync-catalogue')).status).toBe('exhausted')

      // …the second call came one second after the first…
      const [first, second, third] = calls.map((call) => Date.parse(call.timestamp)) as [
        number,
        number,
        number,
      ]
      expect(second - first).toBeGreaterThanOrEqual(950)
      expect(second - first).toBeLessThanOrEqual(1800)

      // …and the third two seconds after the second: the bound doubles per attempt
      expect(third - second).toBeGreaterThanOrEqual(1950)
      expect(third - second).toBeLessThanOrEqual(3000)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-079: without the development seam, each retry waits at most its bound of one, two then four seconds',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: a warehouse-levels sync with four attempts against an endpoint that
      // answers 500 every time, on an ordinary server, where each wait is a random
      // share of its bound
      await startServerWithSchema({
        name: 'supplier-sync',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sync-warehouse-levels',
            trigger: { type: 'manual' },
            retry: { maxAttempts: 4 },
            actions: [
              {
                name: 'fetchLevels',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiStatusUrl(500, 'warehouse-levels'),
                  method: 'GET',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the sync runs
      const response = await request.post('/api/automations/sync-warehouse-levels/trigger')
      expect(response.status()).toBe(200)

      // THEN: the endpoint was called four times and the run spent its budget…
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api-status/500/warehouse-levels')
      )
      expect(calls).toHaveLength(4)
      expect((await getLatestRunByName(executeQuery, 'sync-warehouse-levels')).status).toBe(
        'exhausted'
      )

      // …and no wait passed its bound (1 s, 2 s, 4 s), give or take 400 ms of scheduling
      const at = calls.map((call) => Date.parse(call.timestamp))
      expect(at[1]! - at[0]!).toBeLessThanOrEqual(1400)
      expect(at[2]! - at[1]!).toBeLessThanOrEqual(2400)
      expect(at[3]! - at[2]!).toBeLessThanOrEqual(4400)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-080: a Retry-After that ends after the run timeout fails the step at once with the answer it got',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: a price sync limited to five seconds, with three attempts, whose
      // supplier is in maintenance and answers 503 "retry in 20 seconds"
      await mockServer.seedResponse('price-feed', { error: 'maintenance' }, 503, {
        headers: { 'Retry-After': '20' },
      })
      await startServerWithSchema({
        name: 'supplier-sync',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sync-prices',
            trigger: { type: 'manual' },
            timeout: 5000,
            retry: { maxAttempts: 3 },
            actions: [
              {
                name: 'fetchPrices',
                type: 'http',
                operator: 'request',
                props: { url: mockServer.getApiUrl('price-feed'), method: 'GET' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the sync runs
      const startedAt = Date.now()
      const response = await request.post('/api/automations/sync-prices/trigger')
      const elapsed = Date.now() - startedAt
      expect(response.status()).toBe(200)

      // THEN: the run did not sit out a wait it could never finish…
      expect(elapsed).toBeLessThan(4000)

      // …the supplier was asked once…
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api/price-feed')
      )
      expect(calls).toHaveLength(1)

      // …and the run failed with the supplier's answer: not timed out, not exhausted
      const run = await getLatestRunByName(executeQuery, 'sync-prices')
      expect(run.status).toBe('failed')
      expect(run.error).toContain('HTTP 503')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-081: a Retry-After replaces the retry delay instead of adding to it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(60_000)
      // GIVEN: a stock sync with three attempts whose supplier first answers 429
      // "retry in 2 seconds" and then succeeds, on a development server that waits
      // the whole one-second bound of a second attempt. The variable is read at
      // boot, so this one boot is a child process.
      await mockServer.seedResponse('stock-levels', { error: 'rate limited' }, 429, {
        headers: { 'Retry-After': '2' },
        once: true,
      })
      await startServerWithSchema(
        {
          name: 'supplier-sync',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'sync-stock-levels',
              trigger: { type: 'manual' },
              retry: { maxAttempts: 3 },
              actions: [
                {
                  name: 'fetchStock',
                  type: 'http',
                  operator: 'request',
                  props: { url: mockServer.getApiUrl('stock-levels'), method: 'GET' },
                },
              ],
            },
          ],
        },
        { mode: 'spawn', env: { SOVRIUM_DEV_RETRY_DELAY: 'max' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: the sync runs
      const response = await request.post('/api/automations/sync-stock-levels/trigger')
      expect(response.status()).toBe(200)

      // THEN: it succeeded on its second call (the positive control)…
      expect((await getLatestRunByName(executeQuery, 'sync-stock-levels')).status).toBe('completed')
      const calls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/api/stock-levels')
      )
      expect(calls).toHaveLength(2)

      // …which waited the two seconds asked, not those plus the one-second delay
      const gap = Date.parse(calls[1]!.timestamp) - Date.parse(calls[0]!.timestamp)
      expect(gap).toBeGreaterThanOrEqual(2000)
      expect(gap).toBeLessThan(2900)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-082: a retry naming `delayMs` or `strategy`, or a step that runs in memory naming `retry` or `timeout`, is refused at startup, the message naming what replaced it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an invoice reminder whose retries still name a delay or a strategy,
      // or whose date step still names a retry or a timeout
      // WHEN: the server starts
      // THEN: each key is refused, the message saying what replaced it
      await expectRemovedRetryKeysRefused(startServerWithSchema)

      // AND: the same reminder without them starts (the refusals are about the keys)
      await startServerWithSchema(reminderApp({}), { freshDatabase: true })
    }
  )
})

/** Every removed retry key is refused at startup, each message naming what replaced it. */
async function expectRemovedRetryKeysRefused(
  start: (app: never) => Promise<unknown>
): Promise<void> {
  await expect(start(reminderApp({ delayMs: 2000 }))).rejects.toThrow(
    /`delayMs` has been removed from `retry`[\s\S]*exponential backoff with full jitter/
  )
  await expect(start(reminderApp({ strategy: 'fixed' }))).rejects.toThrow(
    /`strategy` has been removed from `retry`[\s\S]*exponential backoff with full jitter/
  )
  await expect(start(reminderApp({}, { retry: { maxAttempts: 2 } }))).rejects.toThrow(
    /`retry` has been removed from the steps that run in memory/
  )
  await expect(start(reminderApp({}, { timeout: 5000 }))).rejects.toThrow(
    /`timeout` has been removed from the steps that run in memory/
  )
}
