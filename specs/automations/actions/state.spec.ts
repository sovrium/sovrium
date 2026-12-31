/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

/**
 * E2E Tests for State Actions
 *
 * User Story: US-AUTOMATIONS-ACTIONS-STATE
 */

test.describe('US-AUTOMATIONS-ACTIONS-STATE: State Actions', () => {
  test(
    'APP-AUTOMATION-ACTION-STATE-DELETE-001: state:delete action removes a value by key so subsequent reads return null',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that stores a value, deletes it, then attempts to read it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'state-delete-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'storeValue',
                type: 'state',
                operator: 'set',
                props: { key: 'session-token', value: 'abc123' },
              },
              {
                name: 'deleteValue',
                type: 'state',
                operator: 'delete',
                props: { key: 'session-token' },
              },
              {
                name: 'readAfterDelete',
                type: 'state',
                operator: 'get',
                props: { key: 'session-token' },
              },
              respondWithStepOutput('{{steps.readAfterDelete}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation stores, deletes, then reads the same key
      const response = await request.post('/api/automations/state-delete-flow/webhook', {
        data: {},
      })

      // THEN: get returns null AND DB row no longer exists.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.value).toBeNull()

      const rows = await executeQuery(`SELECT key FROM system.automation_state WHERE key = $1`, [
        'session-token',
      ])
      expect(rows.rows).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-STATE-GET-001: state:get action retrieves a previously stored value by key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that first sets a value then retrieves it with state:get
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'state-get-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'storeValue',
                type: 'state',
                operator: 'set',
                props: {
                  key: 'greeting',
                  value: 'Hello, World!',
                },
              },
              {
                name: 'retrieveValue',
                type: 'state',
                operator: 'get',
                props: {
                  key: 'greeting',
                },
              },
              respondWithStepOutput('{{steps.retrieveValue}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/state-get-flow/webhook', {
        data: {},
      })

      // THEN: get returns the stored value AND DB confirms the row source.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.value).toBe('Hello, World!')

      const rows = await executeQuery(`SELECT value FROM system.automation_state WHERE key = $1`, [
        'greeting',
      ])
      expect(rows.rows[0].value).toBe('Hello, World!')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-STATE-INCREMENT-001: state:increment action atomically increments a numeric value by the specified amount',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that initializes a counter then increments it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'increment-counter',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'initCounter',
                type: 'state',
                operator: 'set',
                props: { key: 'page-views', value: '10' },
              },
              {
                name: 'incrementCounter',
                type: 'state',
                operator: 'increment',
                props: {
                  key: 'page-views',
                  amount: 5,
                },
              },
              respondWithStepOutput('{{steps.incrementCounter}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/increment-counter/webhook', {
        data: {},
      })

      // THEN: Counter ended at 15 in the response AND the DB row reflects the new value.
      // Why: a no-op handler returning a fabricated 15 in the body would pass without
      // actually mutating the row — the DB readback proves atomic persistence.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.value).toBe(15)

      const rows = await executeQuery(`SELECT value FROM system.automation_state WHERE key = $1`, [
        'page-views',
      ])
      // jsonb numeric values come back as JS numbers via pg
      expect(Number(rows.rows[0].value)).toBe(15)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-STATE-LIST-001: state:list action returns all keys matching a given prefix pattern',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that stores multiple values under a common prefix then lists them
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'state-list-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'storeA',
                type: 'state',
                operator: 'set',
                props: { key: 'user:1:name', value: 'Alice' },
              },
              {
                name: 'storeB',
                type: 'state',
                operator: 'set',
                props: { key: 'user:2:name', value: 'Bob' },
              },
              {
                name: 'storeOther',
                type: 'state',
                operator: 'set',
                props: { key: 'config:theme', value: 'dark' },
              },
              {
                name: 'listUserKeys',
                type: 'state',
                operator: 'list',
                props: { prefix: 'user:' },
              },
              respondWithStepOutput('{{steps.listUserKeys}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation stores values with different prefixes then lists by prefix
      const response = await request.post('/api/automations/state-list-flow/webhook', {
        data: {},
      })

      // THEN: Listing returns only the user:* keys AND the DB has all 3 rows persisted
      // (proves the prefix filter is real, not just iteration over response shape).
      expect(response.status()).toBe(200)
      const body = await response.json()
      const keys = body.output?.keys
      expect(keys).toHaveLength(2)
      expect(keys).toContain('user:1:name')
      expect(keys).toContain('user:2:name')

      const all = await executeQuery(`SELECT key FROM system.automation_state ORDER BY key`)
      expect(all.rows.map((r: { key: string }) => r.key)).toEqual([
        'config:theme',
        'user:1:name',
        'user:2:name',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-STATE-SET-001: state:set action persists a value under the given key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with a state:set action that stores a counter value
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'state-set-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'storeCounter',
                type: 'state',
                operator: 'set',
                props: {
                  key: 'counter',
                  value: '42',
                },
              },
              {
                name: 'verifyStored',
                type: 'state',
                operator: 'get',
                props: {
                  key: 'counter',
                },
              },
              respondWithStepOutput('{{steps.verifyStored}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/state-set-flow/webhook', {
        data: {},
      })

      // THEN: Value is persisted in system.automation_state AND readable via state:get.
      // Why: a no-op handler returning the input back as-is would pass the body check
      // without ever writing to the DB. The system.automation_state row check proves persistence.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.value).toBe('42')

      const rows = await executeQuery(
        `SELECT key, value FROM system.automation_state WHERE key = $1`,
        ['counter']
      )
      expect(rows.rows).toHaveLength(1)
      // jsonb '42' (a JSON string) — pg returns it as the JS string "42"
      expect(rows.rows[0].value).toBe('42')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-STATE-SET-002: state:set action with TTL automatically expires the value after the specified duration',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with a state:set action that stores a value with a 1-second TTL
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'state-ttl-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'storeTempValue',
                type: 'state',
                operator: 'set',
                props: {
                  key: 'temp-token',
                  value: 'abc123',
                  ttl: '1s',
                },
              },
            ],
          },
          {
            name: 'state-read-after-ttl',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readExpired',
                type: 'state',
                operator: 'get',
                props: {
                  key: 'temp-token',
                },
              },
              respondWithStepOutput('{{steps.readExpired}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The value is stored with a TTL and then read after expiration
      await request.post('/api/automations/state-ttl-flow/webhook', { data: {} })

      // Wait for TTL to expire
      await new Promise((resolve) => setTimeout(resolve, 2000))

      const response = await request.post('/api/automations/state-read-after-ttl/webhook', {
        data: {},
      })

      // THEN: state:get returns null after TTL AND the DB either physically removed
      // the row or marked ttl in the past. (Either is a valid implementation.)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.value).toBeNull()

      const rows = await executeQuery(
        `SELECT key, ttl FROM system.automation_state WHERE key = $1`,
        ['temp-token']
      )
      // Row either doesn't exist (hard delete) OR ttl is in the past (lazy expiration)
      if (rows.rows.length > 0) {
        expect(new Date(rows.rows[0].ttl).getTime()).toBeLessThanOrEqual(Date.now())
      }
    }
  )

  // ============================================================================
  // SQLite-engine parity probe
  //
  // The AutomationStateRepository is explicitly dialect-aware: `encodeJsonbValue`
  // and `increment` carry distinct `isSqliteRuntime()` branches (the PG path uses
  // `::text::jsonb` / `#>> '{}'` casts; the SQLite path passes the raw value
  // through and increments via `CAST(json_extract(value,'$') AS REAL)`). The PG
  // @spec tests above do not reach the SQLite branches. This @spec locks the SQLite branches of
  // set/get/increment so a future edit that breaks the SQLite json round-trip or atomic increment
  // fails CI.
  //
  // Verifies the repository WORKS on SQLite (does not 501 / silently no-op):
  // the readback asserts the stored value survives and increment produces the
  // correct numeric result — both impossible against a stub.
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-STATE-SQLITE-001: state set/get/increment round-trip under the SQLite engine',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A zero-config SQLite app with two webhook automations — one that
      // sets then reads a value back, and one that increments a numeric key
      // twice. These exercise the SQLite branches of `encodeJsonbValue` (set/get)
      // and the `json_extract`/`CAST AS REAL` increment path.
      await startServerWithSchema(
        {
          name: 'sqlite-state-actions',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'set-get-sqlite',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'storeValue',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'session-token', value: 'sqlite-abc123' },
                },
                {
                  name: 'readValue',
                  type: 'state',
                  operator: 'get',
                  props: { key: 'session-token' },
                },
                respondWithStepOutput('{{steps.readValue}}'),
              ],
            },
            {
              name: 'increment-sqlite',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'incrementOnce',
                  type: 'state',
                  operator: 'increment',
                  props: { key: 'visit-count', amount: 5 },
                },
                {
                  name: 'incrementTwice',
                  type: 'state',
                  operator: 'increment',
                  props: { key: 'visit-count', amount: 3 },
                },
                respondWithStepOutput('{{steps.incrementTwice}}'),
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin()

      // WHEN: The set/get automation runs under SQLite
      const setGetResponse = await request.post('/api/automations/set-get-sqlite/webhook', {
        data: {},
      })

      // THEN: state:get reads back the exact value stored — proving the SQLite
      // json pass-through (`encodeJsonbValue` SQLite branch) round-trips and the
      // repository actually persisted (not a 501/no-op stub).
      expect(setGetResponse.status()).toBe(200)
      const setGetBody = await setGetResponse.json()
      expect(setGetBody.output?.value).toBe('sqlite-abc123')

      // WHEN: The increment automation runs twice (first insert, then conflict-update)
      const incrementResponse = await request.post('/api/automations/increment-sqlite/webhook', {
        data: {},
      })

      // THEN: The atomic SQLite increment path returns the running total (5 + 3 = 8),
      // proving the `INSERT ... ON CONFLICT DO UPDATE` SQLite branch
      // (`CAST(json_extract(value,'$') AS REAL) + amount`) computes correctly.
      expect(incrementResponse.status()).toBe(200)
      const incrementBody = await incrementResponse.json()
      expect(incrementBody.output?.value).toBe(8)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 6 @spec tests - covers: state delete, get, increment, list, set, set-ttl
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-STATE-REGRESSION: user can complete full state actions workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await test.step('Setup: Start server with comprehensive configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'state-delete-flow',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'storeValue',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'session-token', value: 'abc123' },
                },
                {
                  name: 'deleteValue',
                  type: 'state',
                  operator: 'delete',
                  props: { key: 'session-token' },
                },
                {
                  name: 'readAfterDelete',
                  type: 'state',
                  operator: 'get',
                  props: { key: 'session-token' },
                },
                respondWithStepOutput('{{steps.readAfterDelete}}'),
              ],
            },
            {
              name: 'state-get-flow',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'storeValue',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'greeting', value: 'Hello, World!' },
                },
                {
                  name: 'retrieveValue',
                  type: 'state',
                  operator: 'get',
                  props: { key: 'greeting' },
                },
                respondWithStepOutput('{{steps.retrieveValue}}'),
              ],
            },
            {
              name: 'increment-counter',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'initCounter',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'page-views', value: '10' },
                },
                {
                  name: 'incrementCounter',
                  type: 'state',
                  operator: 'increment',
                  props: { key: 'page-views', amount: 5 },
                },
                respondWithStepOutput('{{steps.incrementCounter}}'),
              ],
            },
            {
              name: 'state-list-flow',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'storeA',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'user:1:name', value: 'Alice' },
                },
                {
                  name: 'storeB',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'user:2:name', value: 'Bob' },
                },
                {
                  name: 'storeOther',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'config:theme', value: 'dark' },
                },
                {
                  name: 'listUserKeys',
                  type: 'state',
                  operator: 'list',
                  props: { prefix: 'user:' },
                },
                respondWithStepOutput('{{steps.listUserKeys}}'),
              ],
            },
            {
              name: 'state-set-flow',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'storeCounter',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'counter', value: '42' },
                },
                {
                  name: 'verifyStored',
                  type: 'state',
                  operator: 'get',
                  props: { key: 'counter' },
                },
                respondWithStepOutput('{{steps.verifyStored}}'),
              ],
            },
            {
              name: 'state-ttl-flow',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'storeTempValue',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'temp-token', value: 'abc123', ttl: '1s' },
                },
              ],
            },
            {
              name: 'state-read-after-ttl',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'readExpired',
                  type: 'state',
                  operator: 'get',
                  props: { key: 'temp-token' },
                },
                respondWithStepOutput('{{steps.readExpired}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-STATE-DELETE-001: removes value by key so reads return null', async () => {
        const response = await request.post('/api/automations/state-delete-flow/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.value).toBeNull()

        const rows = await executeQuery(`SELECT key FROM system.automation_state WHERE key = $1`, [
          'session-token',
        ])
        expect(rows.rows).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-STATE-GET-001: retrieves stored value by key', async () => {
        const response = await request.post('/api/automations/state-get-flow/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.value).toBe('Hello, World!')

        const rows = await executeQuery(
          `SELECT value FROM system.automation_state WHERE key = $1`,
          ['greeting']
        )
        expect(rows.rows[0].value).toBe('Hello, World!')
      })

      await test.step('APP-AUTOMATION-ACTION-STATE-INCREMENT-001: atomically increments numeric value', async () => {
        const response = await request.post('/api/automations/increment-counter/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.value).toBe(15)

        const rows = await executeQuery(
          `SELECT value FROM system.automation_state WHERE key = $1`,
          ['page-views']
        )
        expect(Number(rows.rows[0].value)).toBe(15)
      })

      await test.step('APP-AUTOMATION-ACTION-STATE-LIST-001: returns keys matching prefix', async () => {
        const response = await request.post('/api/automations/state-list-flow/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const keys = body.output?.keys
        expect(keys).toHaveLength(2)
        expect(keys).toContain('user:1:name')
        expect(keys).toContain('user:2:name')
      })

      await test.step('APP-AUTOMATION-ACTION-STATE-SET-001: persists value under given key', async () => {
        const response = await request.post('/api/automations/state-set-flow/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.value).toBe('42')

        const rows = await executeQuery(
          `SELECT key, value FROM system.automation_state WHERE key = $1`,
          ['counter']
        )
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0].value).toBe('42')
      })

      await test.step('APP-AUTOMATION-ACTION-STATE-SET-002: TTL automatically expires value', async () => {
        await request.post('/api/automations/state-ttl-flow/webhook', { data: {} })
        await new Promise((resolve) => setTimeout(resolve, 2000))

        const response = await request.post('/api/automations/state-read-after-ttl/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.value).toBeNull()

        const rows = await executeQuery(
          `SELECT key, ttl FROM system.automation_state WHERE key = $1`,
          ['temp-token']
        )
        if (rows.rows.length > 0) {
          expect(new Date(rows.rows[0].ttl).getTime()).toBeLessThanOrEqual(Date.now())
        }
      })

      await test.step('APP-AUTOMATION-ACTION-STATE-SQLITE-001: set/get and increment round-trip under SQLite', async () => {
        // Own boot for the SQLite lane. `increment` runs twice so the second
        // call takes the ON CONFLICT DO UPDATE branch — a no-op stub or a
        // non-atomic read-modify-write would not return the running total 8.
        await startServerWithSchema(
          {
            name: 'sqlite-state-actions-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'set-get-sqlite',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'storeValue',
                    type: 'state',
                    operator: 'set',
                    props: { key: 'session-token', value: 'sqlite-abc123' },
                  },
                  {
                    name: 'readValue',
                    type: 'state',
                    operator: 'get',
                    props: { key: 'session-token' },
                  },
                  respondWithStepOutput('{{steps.readValue}}'),
                ],
              },
              {
                name: 'increment-sqlite',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'incrementOnce',
                    type: 'state',
                    operator: 'increment',
                    props: { key: 'visit-count', amount: 5 },
                  },
                  {
                    name: 'incrementTwice',
                    type: 'state',
                    operator: 'increment',
                    props: { key: 'visit-count', amount: 3 },
                  },
                  respondWithStepOutput('{{steps.incrementTwice}}'),
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin({ email: 'sqlite-state-admin@example.com' })

        const setGet = await request.post('/api/automations/set-get-sqlite/webhook', { data: {} })
        expect(setGet.status()).toBe(200)
        expect((await setGet.json()).output?.value).toBe('sqlite-abc123')

        const increment = await request.post('/api/automations/increment-sqlite/webhook', {
          data: {},
        })
        expect(increment.status()).toBe(200)
        expect(Number((await increment.json()).output?.value)).toBe(8)
      })
    }
  )
})
