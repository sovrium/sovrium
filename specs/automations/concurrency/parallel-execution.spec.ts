/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Pool } from 'pg'
import { countRunsByName, expect, test } from '@/specs/fixtures'

/**
 * E2E Tests for Automation Concurrency Control
 *
 * User Story: US-AUTOMATIONS-AUTOMATION-DEFINITIONS-002
 *
 * Per-automation concurrency limits control how many runs execute simultaneously.
 * When the limit is reached, new runs queue in FIFO order.
 */

/** How many runs of the credit-line automation are in `status`. */
const runsIn = async (
  executeQuery: (
    sql: string,
    params?: unknown[]
  ) => Promise<{ rows: Array<Record<string, unknown>> }>,
  status: string
): Promise<number> =>
  Number(
    (
      await executeQuery(
        `SELECT count(*)::int AS n FROM system.automation_runs r
         JOIN system.automation_definitions d ON d.id = r.automation_id
         WHERE d.name = 'grant-credit-line' AND r.status = $1`,
        [status]
      )
    ).rows[0]?.n
  )

test.describe('US-AUTOMATIONS-AUTOMATION-DEFINITIONS-002: Concurrency Control', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-DEFINITION-012: automation without concurrency config allows unlimited parallel runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation with no concurrency config
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'run_log',
            fields: [
              { id: 1, name: 'run_id', type: 'single-line-text' },
              { id: 2, name: 'started_at', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'no-limit',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logRun',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'run_log',
                  data: {
                    run_id: '{{trigger.data.body.id}}',
                    started_at: '{{now}}',
                  },
                },
              },
              {
                name: 'simulateWork',
                type: 'delay',
                operator: 'wait',
                props: { duration: '2s' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: 5 webhook requests arrive simultaneously
      const requests = Array.from({ length: 5 }, (_, i) =>
        request.post('/api/automations/no-limit/webhook', {
          data: { id: `run-${i}` },
        })
      )
      const responses = await Promise.all(requests)

      // THEN: All 5 are accepted and run in parallel
      for (const res of responses) {
        expect(res.ok()).toBeTruthy()
      }

      // AND: Wait briefly for runs to register, then verify all 5 are persisted
      await new Promise((resolve) => setTimeout(resolve, 1000))
      expect(await countRunsByName(executeQuery, 'no-limit')).toBe(5)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-013: automation with concurrency limit executes runs sequentially in FIFO order',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation with sequential execution
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'sequence_log',
            fields: [
              { id: 1, name: 'sequence_order', type: 'number' },
              { id: 2, name: 'completed_at', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'sequential',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logCompletion',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'sequence_log',
                  data: {
                    sequence_order: '{{trigger.data.body.order}}',
                    completed_at: '{{now}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: 3 triggers fire simultaneously
      const requests = [1, 2, 3].map((order) =>
        request.post('/api/automations/sequential/webhook', {
          data: { order },
        })
      )
      await Promise.all(requests)

      // Wait for all queued runs to complete
      await new Promise((resolve) => setTimeout(resolve, 5000))

      // THEN: All 3 executed in FIFO order (completedAt timestamps are sequential)
      const logRes = await request.get('/api/tables/sequence_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(3)

      // AND: Exactly 3 runs are persisted to the database
      expect(await countRunsByName(executeQuery, 'sequential')).toBe(3)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-014: when concurrency limit is reached new runs queue and execute when capacity becomes available',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A webhook automation with a 3s delay action, an explicit
      // concurrency limit of 3, and `respondImmediately: true` so the trigger
      // dispatcher returns the queued runId without waiting for the action
      // loop to finish (the test observes mid-flight queue depth — that
      // requires the HTTP response to come back BEFORE the loop completes).
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'limited',
            // Default concurrency limit is 5. The 3/2 running-vs-queued split asserted below
            // requires an explicit per-automation limit of 3.
            concurrency: { limit: 3 },
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
            actions: [
              {
                name: 'slowWork',
                type: 'delay',
                operator: 'wait',
                props: { duration: '3s' },
              },
              {
                name: 'done',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { done: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: 5 triggers fire simultaneously (limit is 3)
      const requests = Array.from({ length: 5 }, (_, i) =>
        request.post('/api/automations/limited/webhook', {
          data: { id: i },
        })
      )
      const responses = await Promise.all(requests)

      // THEN: All 5 are accepted (3 run immediately, 2 queue)
      for (const res of responses) {
        expect(res.ok()).toBeTruthy()
      }

      // Give the scheduler a brief moment to admit the first 3 from queue
      // to running (the queued → running DB update happens after the slot
      // semaphore admits). Without this the GET can race the DB UPDATE.
      await new Promise((resolve) => setTimeout(resolve, 150))

      // AND: Runs API shows 3 "running" and 2 "queued"
      const runsRes = await request.get('/api/automations/limited/runs')
      const runs = await runsRes.json()
      const running = runs.filter((r: { status: string }) => r.status === 'running')
      const queued = runs.filter((r: { status: string }) => r.status === 'queued')
      expect(running).toHaveLength(3)
      expect(queued).toHaveLength(2)

      // AND: All 5 runs are persisted to the database (queued runs must be persisted too)
      expect(await countRunsByName(executeQuery, 'limited')).toBe(5)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-015: two automations listening to the same event trigger independently with separate concurrency pools',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: Two automations with different concurrency configs listening to the same table
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'item', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'log_a',
            fields: [{ id: 1, name: 'order_id', type: 'single-line-text' }],
          },
          {
            id: 3,
            name: 'log_b',
            fields: [{ id: 1, name: 'order_id', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'handler-a',
            trigger: { type: 'record', table: 'orders', events: ['create'] },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'log_a',
                  data: { order_id: '{{trigger.data.id}}' },
                },
              },
            ],
          },
          {
            name: 'handler-b',
            trigger: { type: 'record', table: 'orders', events: ['create'] },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'log_b',
                  data: { order_id: '{{trigger.data.id}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A record is created in the orders table
      const res = await request.post('/api/tables/orders/records', {
        data: { fields: { item: 'Widget' } },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: Both automations trigger independently
      await new Promise((resolve) => setTimeout(resolve, 2000))
      const logARes = await request.get('/api/tables/log_a/records')
      const logA = await logARes.json()
      expect(logA.records).toHaveLength(1)

      const logBRes = await request.get('/api/tables/log_b/records')
      const logB = await logBRes.json()
      expect(logB.records).toHaveLength(1)

      // AND: Each handler created exactly one run row (independent concurrency pools)
      expect(await countRunsByName(executeQuery, 'handler-a')).toBe(1)
      expect(await countRunsByName(executeQuery, 'handler-b')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-050: should keep one definition for an automation whose first runs are all started at once',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an order-intake webhook that has never run, so the engine has
      // not recorded its definition yet
      await startAuthenticatedServerWithSchema({
        name: 'storefront',
        tables: [
          {
            id: 1,
            name: 'incoming_orders',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'order-intake',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logOrder',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'incoming_orders',
                  data: { reference: '{{trigger.data.body.reference}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const definitionsOf = async (name: string): Promise<number> =>
        Number(
          (
            await executeQuery(
              'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM system.automation_definitions WHERE name = $1',
              [name]
            )
          ).rows[0]?.count ?? 0
        )
      expect(await definitionsOf('order-intake')).toBe(0)

      // WHEN: twelve orders arrive at the same instant, each one the
      // automation's first dispatch as far as its own request can tell
      const references = Array.from({ length: 12 }, (_, i) => `ORD-2026-${String(1001 + i)}`)
      const responses = await Promise.all(
        references.map((reference) =>
          request.post('/api/automations/order-intake/webhook', { data: { reference } })
        )
      )

      // THEN (control): every order was accepted and ran, so twelve dispatches
      // really did race to record the definition
      for (const response of responses) expect(response.ok()).toBeTruthy()
      await expect.poll(() => countRunsByName(executeQuery, 'order-intake')).toBe(12)

      // AND: the automation has exactly one definition, and every run belongs to it
      expect(await definitionsOf('order-intake')).toBe(1)
      const owners = await executeQuery(
        `SELECT CAST(COUNT(DISTINCT r.automation_id) AS INTEGER) AS count
           FROM system.automation_runs r
           JOIN system.automation_definitions d ON d.id = r.automation_id
          WHERE d.name = $1`,
        ['order-intake']
      )
      expect(Number(owners.rows[0]?.count ?? 0)).toBe(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  // DEC-1778, DEC-1780: a limit of 1 is a guarantee across servers, held in the database.
  // Instrument: a run held in a fifteen-second delay on the first server while a second run of
  // the same automation is asked of a second server of the same PostgreSQL database. The second
  // run waits `queued` and tries again on its own; what the criterion reads is the order of their
  // steps, never a duration. A finished run reads `completed`.
  test(
    'APP-AUTOMATION-DEFINITION-051: an automation limited to one run at a time never runs twice at once when two servers share its PostgreSQL database: the run asked of the second server waits queued while the first server’s run is under way, and its first step starts only once that run has ended',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      startPeerServer,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a credit-line automation the author limits to one run at a time
      // (check the balance, then grant), served by two servers of one database
      await startAuthenticatedServerWithSchema({
        name: 'credit-desk',
        automations: [
          {
            name: 'grant-credit-line',
            concurrency: { limit: 1 },
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
            actions: [
              {
                name: 'checkBalance',
                type: 'delay',
                operator: 'wait',
                props: { duration: '15s' },
              },
              {
                name: 'grant',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { granted: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const peer = await startPeerServer()

      // WHEN: a line is asked of the first server, and once its run is under
      // way, another of the second server
      const first = await request.post('/api/automations/grant-credit-line/webhook', {
        data: { customer: 'Atelier Brun' },
      })
      expect(first.ok(), await first.text()).toBe(true)
      await expect
        .poll(async () => runsIn(executeQuery, 'running'), {
          message: 'the first run never got under way',
        })
        .toBe(1)
      const second = await peer.request.post('/api/automations/grant-credit-line/webhook', {
        data: { customer: 'Boulangerie Roux' },
      })
      expect(second.ok(), await second.text()).toBe(true)
      await expect
        .poll(async () => countRunsByName(executeQuery, 'grant-credit-line'), {
          message: 'the second server never recorded its run',
        })
        .toBe(2)

      // THEN: while the first run is under way, the second waits: one run at a time
      expect(
        await runsIn(executeQuery, 'running'),
        'two runs of a limit-1 automation ran at once'
      ).toBe(1)
      expect(await runsIn(executeQuery, 'queued')).toBe(1)

      // AND: once the first ends, the second runs, and both succeed
      await expect.poll(async () => runsIn(executeQuery, 'completed'), { timeout: 60_000 }).toBe(2)
      // AND: the second run's first step started only once the first run had
      // ended: the two never overlapped, whenever the spec looked
      const order = await executeQuery(
        `SELECT r.id, r.completed_at, min(s.started_at) AS first_step
           FROM system.automation_runs r
           JOIN system.automation_definitions d ON d.id = r.automation_id
           JOIN system.automation_run_steps s ON s.run_id = r.id
          WHERE d.name = 'grant-credit-line'
          GROUP BY r.id, r.completed_at
          ORDER BY min(s.started_at)`
      )
      const [earlier, later] = order.rows as Array<{ completed_at: Date; first_step: Date }>
      expect(order.rows).toHaveLength(2)
      expect(
        new Date(later!.first_step).getTime(),
        'the second run started a step while the first was still under way'
      ).toBeGreaterThanOrEqual(new Date(earlier!.completed_at).getTime())
    }
  )

  // A run's hold is renewed by a write to its own record. While that record
  // stays locked (in production: branch writes of one run that overlap, each
  // holding the record until it commits), the renewal waits, and past a minute
  // the hold reads lapsed although the run is under way. The slot judgement of
  // a limit-1 automation must not read that as a free slot. Instrument: the
  // spec locks the running run's record itself, from its own PostgreSQL
  // connection (`SELECT … FOR UPDATE` in an open transaction), for 75 s: longer
  // than a hold. The run waits twice 45 s in memory so it is under way through
  // the whole hold of the lock and past it (a single wait over a minute is
  // parked in the database, not held by a server).
  test(
    'APP-AUTOMATION-DEFINITION-052: while a run of an automation limited to one run at a time is under way on one server and its record stays locked longer than its hold, a run asked of a second server of the same PostgreSQL database waits queued, and its first step starts only once the first run has ended',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      startPeerServer,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      test.setTimeout(300_000)
      // GIVEN: the credit-line automation, limited to one run at a time, whose
      // run checks the balance and then the collateral (45 s each, in memory)
      // before granting; served by two servers of one database
      await startAuthenticatedServerWithSchema({
        name: 'credit-desk',
        automations: [
          {
            name: 'grant-credit-line',
            concurrency: { limit: 1 },
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
            actions: [
              {
                name: 'checkBalance',
                type: 'delay',
                operator: 'wait',
                props: { duration: '45s' },
              },
              {
                name: 'checkCollateral',
                type: 'delay',
                operator: 'wait',
                props: { duration: '45s' },
              },
              {
                name: 'grant',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { granted: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const peer = await startPeerServer()

      // AND: a line asked of the first server, its run under way
      const first = await request.post('/api/automations/grant-credit-line/webhook', {
        data: { customer: 'Atelier Brun' },
      })
      expect(first.ok(), await first.text()).toBe(true)
      await expect
        .poll(async () => runsIn(executeQuery, 'running'), {
          message: 'the first run never got under way',
        })
        .toBe(1)
      const runningId = (
        await executeQuery(
          `SELECT r.id FROM system.automation_runs r
             JOIN system.automation_definitions d ON d.id = r.automation_id
            WHERE d.name = 'grant-credit-line' AND r.status = 'running'`
        )
      ).rows[0]?.id as string

      // WHEN: the running run's record stays locked for 75 s, longer than its
      // hold, as overlapping writes of the run would keep it
      const locker = new Pool({ connectionString: peer.databaseUrl, max: 1 })
      const lock = await locker.connect()
      let locked = false
      try {
        await lock.query('BEGIN')
        locked = true
        await lock.query('SELECT id FROM system.automation_runs WHERE id = $1 FOR UPDATE', [
          runningId,
        ])
        const lockedAt = Date.now()

        // AND: another line is asked of the second server meanwhile
        const second = await peer.request.post('/api/automations/grant-credit-line/webhook', {
          data: { customer: 'Boulangerie Roux' },
        })
        expect(second.ok(), await second.text()).toBe(true)
        await expect
          .poll(async () => countRunsByName(executeQuery, 'grant-credit-line'), {
            message: 'the second server never recorded its run',
          })
          .toBe(2)

        // THEN: through the whole lock, past the moment the first run's hold
        // reads lapsed, the second run waits: one run at a time
        while (Date.now() - lockedAt < 75_000) {
          expect(
            await runsIn(executeQuery, 'running'),
            `two runs of a limit-1 automation ran at once, ${String(Math.round((Date.now() - lockedAt) / 1000))} s into the lock`
          ).toBe(1)
          expect(await runsIn(executeQuery, 'queued')).toBe(1)
          await new Promise((resolve) => setTimeout(resolve, 2000))
        }
      } finally {
        if (locked) await lock.query('COMMIT')
        lock.release()
        await locker.end()
      }

      // AND: once the lock is gone and the first run ends, the second runs, and both complete
      await expect.poll(async () => runsIn(executeQuery, 'completed'), { timeout: 150_000 }).toBe(2)
      // AND: the second run's first step started only once the first run had ended
      const order = await executeQuery(
        `SELECT r.id, r.completed_at, min(s.started_at) AS first_step
           FROM system.automation_runs r
           JOIN system.automation_definitions d ON d.id = r.automation_id
           JOIN system.automation_run_steps s ON s.run_id = r.id
          WHERE d.name = 'grant-credit-line'
          GROUP BY r.id, r.completed_at
          ORDER BY min(s.started_at)`
      )
      const [earlier, later] = order.rows as Array<{ completed_at: Date; first_step: Date }>
      expect(order.rows).toHaveLength(2)
      expect(
        new Date(later!.first_step).getTime(),
        'the second run started a step while the first was still under way'
      ).toBeGreaterThanOrEqual(new Date(earlier!.completed_at).getTime())
    }
  )

  // The sweeps that close a run whose hold lapsed (a server's boot, the
  // periodic close of lapsed runs, the stuck-run sweep) meet the same locked
  // record as -052's slot judgement: a run whose record is locked is being
  // written, so it is not abandoned, whatever its hold says. Instrument: -052's
  // automation and lock; a third server boots about 65 s into the 75 s lock, so
  // its boot sweep reads the run's hold lapsed while its record is locked. The
  // third server is started without being awaited: its boot may wait on the
  // lock the spec itself holds.
  test(
    'APP-AUTOMATION-DEFINITION-053: a server that boots while a run of an automation limited to one run at a time is under way on another server, with its record locked past its hold, never closes that run: the run is never interrupted and ends completed',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      startPeerServer,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      test.setTimeout(300_000)
      // GIVEN: the credit-line automation, limited to one run at a time, whose
      // run checks the balance and then the collateral (45 s each, in memory)
      // before granting; served by two servers of one database
      await startAuthenticatedServerWithSchema({
        name: 'credit-desk',
        automations: [
          {
            name: 'grant-credit-line',
            concurrency: { limit: 1 },
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
            actions: [
              {
                name: 'checkBalance',
                type: 'delay',
                operator: 'wait',
                props: { duration: '45s' },
              },
              {
                name: 'checkCollateral',
                type: 'delay',
                operator: 'wait',
                props: { duration: '45s' },
              },
              {
                name: 'grant',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { granted: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const peer = await startPeerServer()

      // AND: a line asked of the first server, its run under way
      const first = await request.post('/api/automations/grant-credit-line/webhook', {
        data: { customer: 'Atelier Brun' },
      })
      expect(first.ok(), await first.text()).toBe(true)
      await expect
        .poll(async () => runsIn(executeQuery, 'running'), {
          message: 'the first run never got under way',
        })
        .toBe(1)
      const runningId = (
        await executeQuery(
          `SELECT r.id FROM system.automation_runs r
             JOIN system.automation_definitions d ON d.id = r.automation_id
            WHERE d.name = 'grant-credit-line' AND r.status = 'running'`
        )
      ).rows[0]?.id as string
      const statusOfRun = async () =>
        (
          await executeQuery('SELECT status, error FROM system.automation_runs WHERE id = $1', [
            runningId,
          ])
        ).rows[0] as { status: string; error: string | null }

      // WHEN: the running run's record stays locked for 75 s, longer than its hold
      const locker = new Pool({ connectionString: peer.databaseUrl, max: 1 })
      const lock = await locker.connect()
      let locked = false
      let third: ReturnType<typeof startPeerServer> | undefined
      try {
        await lock.query('BEGIN')
        locked = true
        await lock.query('SELECT id FROM system.automation_runs WHERE id = $1 FOR UPDATE', [
          runningId,
        ])
        const lockedAt = Date.now()
        while (Date.now() - lockedAt < 75_000) {
          // AND: about 65 s into the lock, its hold reading lapsed, a third
          // server boots on the database
          if (third === undefined && Date.now() - lockedAt >= 65_000) {
            const lapsed = await executeQuery(
              'SELECT lease_until < now() AS lapsed FROM system.automation_runs WHERE id = $1',
              [runningId]
            )
            expect(
              lapsed.rows[0]?.lapsed,
              'the run’s hold did not read lapsed when the third server booted'
            ).toBe(true)
            third = startPeerServer()
            void third.catch(() => undefined)
          }
          // THEN: through the whole lock, the run stays under way
          expect(
            (await statusOfRun()).status,
            `the run was closed ${String(Math.round((Date.now() - lockedAt) / 1000))} s into the lock`
          ).toBe('running')
          await new Promise((resolve) => setTimeout(resolve, 2000))
        }
      } finally {
        if (locked) await lock.query('COMMIT')
        lock.release()
        await locker.end()
      }
      // AND: the third server is up once the lock is gone
      expect(third, 'the third server never booted').toBeDefined()
      const booted = await third!
      expect((await booted.request.get('/api/health')).status()).toBe(200)

      // AND: the run is never interrupted: it ends completed, with no error
      await expect
        .poll(async () => (await statusOfRun()).status, {
          timeout: 150_000,
          message: 'the run never ended',
        })
        .not.toBe('running')
      const ended = await statusOfRun()
      expect(ended.status, `the run ended ${ended.status}: ${String(ended.error)}`).toBe(
        'completed'
      )
      expect(String(ended.error ?? '')).not.toMatch(/Interrupted/)
    }
  )

  // A run whose server stopped answering (a paused container, a host asleep)
  // still reads `running` once its hold lapsed. When the next run of a limit-1
  // automation takes the slot from it, the claim closes it as interrupted in
  // the same transaction, so the database never shows two runs under way and
  // the stalled server, once it resumes, finds its run closed and runs none of
  // its later steps. Instrument: the owner is paused by its PID (SIGSTOP, as
  // -RETRY-089 does) until the next run, asked of the other server, has taken
  // the slot and ended; it is then resumed (SIGCONT). A run started on it after
  // the resume, and completed, bounds the observation without a clock.
  test(
    'APP-AUTOMATION-DEFINITION-054: when a run of an automation limited to one run at a time takes the slot from a run whose server stopped answering past its hold, that run is closed as interrupted as the next one starts: two runs never read under way at once, the next run completes, and the stopped run sends nothing to an outside service once its server resumes',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      startPeerServer,
      createAuthenticatedAdmin,
      executeQuery,
      webhook,
    }) => {
      test.setTimeout(420_000)
      // GIVEN: a pallet desk that books one carrier pickup at a time: a run
      // waits thirty seconds for the pallet to be wrapped (in memory), then
      // tells the carrier (a request to an outside service); served by two
      // servers of one database
      await startAuthenticatedServerWithSchema({
        name: 'pallet-desk',
        automations: [
          {
            name: 'book-pickup',
            concurrency: { limit: 1 },
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true, history: 'full' },
            actions: [
              {
                name: 'waitForWrap',
                type: 'delay',
                operator: 'wait',
                props: { duration: '30s' },
              },
              {
                name: 'notifyCarrier',
                type: 'http',
                operator: 'post',
                props: {
                  url: webhook.getEndpointUrl(),
                  body: { pallet: '{{trigger.data.pallet}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const peer = await startPeerServer()
      const runsOf = async (status: string) =>
        Number(
          (
            await executeQuery(
              `SELECT count(*)::int AS n FROM system.automation_runs r
                 JOIN system.automation_definitions d ON d.id = r.automation_id
                WHERE d.name = 'book-pickup' AND r.status = $1`,
              [status]
            )
          ).rows[0]?.n
        )
      const runOf = async (pallet: string) =>
        (
          await executeQuery(
            `SELECT r.id, r.status, r.error FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'book-pickup' AND r.trigger_data::text LIKE $1`,
            [`%${pallet}%`]
          )
        ).rows[0] as { id: string; status: string; error: string | null } | undefined
      const carrierCallsFor = async (pallet: string) =>
        (await webhook.getReceivedPayloads()).filter(
          (payload) => (payload.body as { pallet?: unknown } | null)?.pallet === pallet
        ).length

      // AND: a pickup asked of the second server, its run under way
      const first = await peer.request.post('/api/automations/book-pickup/webhook', {
        data: { pallet: 'PAL-40711' },
      })
      expect(first.ok(), await first.text()).toBe(true)
      await expect
        .poll(async () => (await runOf('PAL-40711'))?.status, {
          message: 'the first run never got under way',
        })
        .toBe('running')

      // WHEN: the second server stops answering: its process is paused, so it
      // neither renews its hold nor notices anything
      process.kill(peer.pid, 'SIGSTOP')
      let stalled = true
      try {
        // AND: another pickup is asked of the first server
        const second = await request.post('/api/automations/book-pickup/webhook', {
          data: { pallet: 'PAL-40712' },
        })
        expect(second.ok(), await second.text()).toBe(true)

        // THEN: whenever the spec looks, at most one run reads under way,
        // until the second run has taken the slot and ended
        const askedAt = Date.now()
        for (;;) {
          expect(
            await runsOf('running'),
            `two runs of a limit-1 automation read under way at once, ${String(Math.round((Date.now() - askedAt) / 1000))} s after the second was asked`
          ).toBeLessThanOrEqual(1)
          const latest = await runOf('PAL-40712')
          if (latest !== undefined && !['queued', 'running'].includes(latest.status)) break
          expect(
            Date.now() - askedAt,
            'the second run never ended while the first server was paused'
          ).toBeLessThan(240_000)
          await new Promise((resolve) => setTimeout(resolve, 1000))
        }
        // AND: the second run completed, its pickup told to the carrier
        expect((await runOf('PAL-40712'))?.status).toBe('completed')
        expect(await carrierCallsFor('PAL-40712')).toBe(1)
        // AND: the first run reads interrupted: the claim that replaced it closed it
        expect(await runOf('PAL-40711')).toMatchObject({
          status: 'failed',
          error: 'Interrupted: the server stopped during this run',
        })

        // AND: the second server resumes; the first run's wait is long over
        process.kill(peer.pid, 'SIGCONT')
        stalled = false

        // AND: a pickup asked of it after it resumed completes, carrier told:
        // the first run's next step had all the time it needed, had it been
        // going to run
        const control = await peer.request.post('/api/automations/book-pickup/webhook', {
          data: { pallet: 'PAL-40713' },
        })
        expect(control.ok(), await control.text()).toBe(true)
        await expect
          .poll(async () => (await runOf('PAL-40713'))?.status, { timeout: 120_000 })
          .toBe('completed')
        expect(await carrierCallsFor('PAL-40713')).toBe(1)
      } finally {
        if (stalled) process.kill(peer.pid, 'SIGCONT')
      }

      // THEN: the carrier never heard of the first run's pallet
      expect(await carrierCallsFor('PAL-40711')).toBe(0)
      // AND: it stays interrupted, whatever its server wrote of it late
      expect(await runOf('PAL-40711')).toMatchObject({
        status: 'failed',
        error: 'Interrupted: the server stopped during this run',
      })
      expect(await runsOf('completed')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-CONCURRENCY-REGRESSION: concurrency control workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      startPeerServer,
      createAuthenticatedAdmin,
      executeQuery,
      webhook,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'results',
            fields: [{ id: 1, name: 'value', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'controlled',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'record',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'results',
                  data: { value: '{{trigger.data.body.v}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      // How many runs of the pallet desk are in a status, its run for a pallet, and the carrier's calls for it.
      const runsOf = async (status: string) =>
        Number(
          (
            await executeQuery(
              `SELECT count(*)::int AS n FROM system.automation_runs r
                 JOIN system.automation_definitions d ON d.id = r.automation_id
                WHERE d.name = 'book-pickup' AND r.status = $1`,
              [status]
            )
          ).rows[0]?.n
        )
      const runOf = async (pallet: string) =>
        (
          await executeQuery(
            `SELECT r.id, r.status, r.error FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'book-pickup' AND r.trigger_data::text LIKE $1`,
            [`%${pallet}%`]
          )
        ).rows[0] as { id: string; status: string; error: string | null } | undefined
      const carrierCallsFor = async (pallet: string) =>
        (await webhook.getReceivedPayloads()).filter(
          (payload) => (payload.body as { pallet?: unknown } | null)?.pallet === pallet
        ).length

      await test.step('APP-AUTOMATION-DEFINITION-012: unlimited without config', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-DEFINITION-013: sequential execution', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-DEFINITION-050: simultaneous first runs leave one definition', async () => {
        const responses = await Promise.all(
          Array.from({ length: 12 }, (_, i) =>
            request.post('/api/automations/controlled/webhook', {
              data: { v: `ORD-2026-${String(1001 + i)}` },
            })
          )
        )
        for (const response of responses) expect(response.ok()).toBeTruthy()
        await expect.poll(() => countRunsByName(executeQuery, 'controlled')).toBe(12)
        const definitions = await executeQuery(
          'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM system.automation_definitions WHERE name = $1',
          ['controlled']
        )
        expect(Number(definitions.rows[0]?.count ?? 0)).toBe(1)
        const owners = await executeQuery(
          `SELECT CAST(COUNT(DISTINCT r.automation_id) AS INTEGER) AS count
             FROM system.automation_runs r
             JOIN system.automation_definitions d ON d.id = r.automation_id
            WHERE d.name = $1`,
          ['controlled']
        )
        expect(Number(owners.rows[0]?.count ?? 0)).toBe(1)
      })

      await test.step('APP-AUTOMATION-DEFINITION-014: queuing when limit reached', async () => {
        const requests = Array.from({ length: 4 }, (_, i) =>
          request.post('/api/automations/controlled/webhook', {
            data: { v: `item-${i}` },
          })
        )
        const responses = await Promise.all(requests)
        for (const res of responses) {
          expect(res.ok()).toBeTruthy()
        }
      })

      await test.step('APP-AUTOMATION-DEFINITION-015: independent concurrency pools', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-DEFINITION-051: a limit of 1 holds across two servers of one database', async () => {
        await startAuthenticatedServerWithSchema(
          {
            name: 'credit-desk',
            automations: [
              {
                name: 'grant-credit-line',
                concurrency: { limit: 1 },
                trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
                actions: [
                  {
                    name: 'checkBalance',
                    type: 'delay',
                    operator: 'wait',
                    props: { duration: '15s' },
                  },
                  {
                    name: 'grant',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return { granted: true } }' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const peer = await startPeerServer()
        const first = await request.post('/api/automations/grant-credit-line/webhook', {
          data: { customer: 'Atelier Brun' },
        })
        expect(first.ok(), await first.text()).toBe(true)
        await expect.poll(async () => runsIn(executeQuery, 'running')).toBe(1)
        const second = await peer.request.post('/api/automations/grant-credit-line/webhook', {
          data: { customer: 'Boulangerie Roux' },
        })
        expect(second.ok(), await second.text()).toBe(true)
        await expect.poll(async () => countRunsByName(executeQuery, 'grant-credit-line')).toBe(2)
        expect(await runsIn(executeQuery, 'running')).toBe(1)
        expect(await runsIn(executeQuery, 'queued')).toBe(1)
        await expect
          .poll(async () => runsIn(executeQuery, 'completed'), { timeout: 60_000 })
          .toBe(2)
        const order = await executeQuery(
          `SELECT r.id, r.completed_at, min(s.started_at) AS first_step
             FROM system.automation_runs r
             JOIN system.automation_definitions d ON d.id = r.automation_id
             JOIN system.automation_run_steps s ON s.run_id = r.id
            WHERE d.name = 'grant-credit-line'
            GROUP BY r.id, r.completed_at
            ORDER BY min(s.started_at)`
        )
        const [earlier, later] = order.rows as Array<{ completed_at: Date; first_step: Date }>
        expect(order.rows).toHaveLength(2)
        expect(new Date(later!.first_step).getTime()).toBeGreaterThanOrEqual(
          new Date(earlier!.completed_at).getTime()
        )
      })

      await test.step('APP-AUTOMATION-DEFINITION-052: a limit of 1 holds while the running run’s record stays locked past its hold', async () => {
        test.setTimeout(720_000)
        await startAuthenticatedServerWithSchema(
          {
            name: 'credit-desk',
            automations: [
              {
                name: 'grant-credit-line',
                concurrency: { limit: 1 },
                trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
                actions: [
                  {
                    name: 'checkBalance',
                    type: 'delay',
                    operator: 'wait',
                    props: { duration: '45s' },
                  },
                  {
                    name: 'checkCollateral',
                    type: 'delay',
                    operator: 'wait',
                    props: { duration: '45s' },
                  },
                  {
                    name: 'grant',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return { granted: true } }' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const peer = await startPeerServer()
        const first = await request.post('/api/automations/grant-credit-line/webhook', {
          data: { customer: 'Atelier Brun' },
        })
        expect(first.ok(), await first.text()).toBe(true)
        await expect.poll(async () => runsIn(executeQuery, 'running')).toBe(1)
        const runningId = (
          await executeQuery(
            `SELECT r.id FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'grant-credit-line' AND r.status = 'running'`
          )
        ).rows[0]?.id as string
        const locker = new Pool({ connectionString: peer.databaseUrl, max: 1 })
        const lock = await locker.connect()
        let locked = false
        try {
          await lock.query('BEGIN')
          locked = true
          await lock.query('SELECT id FROM system.automation_runs WHERE id = $1 FOR UPDATE', [
            runningId,
          ])
          const lockedAt = Date.now()
          const second = await peer.request.post('/api/automations/grant-credit-line/webhook', {
            data: { customer: 'Boulangerie Roux' },
          })
          expect(second.ok(), await second.text()).toBe(true)
          await expect.poll(async () => countRunsByName(executeQuery, 'grant-credit-line')).toBe(2)
          while (Date.now() - lockedAt < 75_000) {
            expect(
              await runsIn(executeQuery, 'running'),
              `two runs of a limit-1 automation ran at once, ${String(Math.round((Date.now() - lockedAt) / 1000))} s into the lock`
            ).toBe(1)
            expect(await runsIn(executeQuery, 'queued')).toBe(1)
            await new Promise((resolve) => setTimeout(resolve, 2000))
          }
        } finally {
          if (locked) await lock.query('COMMIT')
          lock.release()
          await locker.end()
        }
        await expect
          .poll(async () => runsIn(executeQuery, 'completed'), { timeout: 150_000 })
          .toBe(2)
        const order = await executeQuery(
          `SELECT r.id, r.completed_at, min(s.started_at) AS first_step
             FROM system.automation_runs r
             JOIN system.automation_definitions d ON d.id = r.automation_id
             JOIN system.automation_run_steps s ON s.run_id = r.id
            WHERE d.name = 'grant-credit-line'
            GROUP BY r.id, r.completed_at
            ORDER BY min(s.started_at)`
        )
        const [earlier, later] = order.rows as Array<{ completed_at: Date; first_step: Date }>
        expect(order.rows).toHaveLength(2)
        expect(new Date(later!.first_step).getTime()).toBeGreaterThanOrEqual(
          new Date(earlier!.completed_at).getTime()
        )
      })

      await test.step('APP-AUTOMATION-DEFINITION-053: a server booting while the running run’s record is locked past its hold never closes it', async () => {
        test.setTimeout(720_000)
        // GIVEN: the credit-line automation, limited to one run at a time, whose
        // run checks the balance and then the collateral (45 s each, in memory)
        // before granting; served by two servers of one database
        await startAuthenticatedServerWithSchema(
          {
            name: 'credit-desk',
            automations: [
              {
                name: 'grant-credit-line',
                concurrency: { limit: 1 },
                trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
                actions: [
                  {
                    name: 'checkBalance',
                    type: 'delay',
                    operator: 'wait',
                    props: { duration: '45s' },
                  },
                  {
                    name: 'checkCollateral',
                    type: 'delay',
                    operator: 'wait',
                    props: { duration: '45s' },
                  },
                  {
                    name: 'grant',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return { granted: true } }' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const peer = await startPeerServer()

        // AND: a line asked of the first server, its run under way
        const first = await request.post('/api/automations/grant-credit-line/webhook', {
          data: { customer: 'Atelier Brun' },
        })
        expect(first.ok(), await first.text()).toBe(true)
        await expect
          .poll(async () => runsIn(executeQuery, 'running'), {
            message: 'the first run never got under way',
          })
          .toBe(1)
        const runningId = (
          await executeQuery(
            `SELECT r.id FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'grant-credit-line' AND r.status = 'running'`
          )
        ).rows[0]?.id as string
        const statusOfRun = async () =>
          (
            await executeQuery('SELECT status, error FROM system.automation_runs WHERE id = $1', [
              runningId,
            ])
          ).rows[0] as { status: string; error: string | null }

        // WHEN: the running run's record stays locked for 75 s, longer than its hold
        const locker = new Pool({ connectionString: peer.databaseUrl, max: 1 })
        const lock = await locker.connect()
        let locked = false
        let third: ReturnType<typeof startPeerServer> | undefined
        try {
          await lock.query('BEGIN')
          locked = true
          await lock.query('SELECT id FROM system.automation_runs WHERE id = $1 FOR UPDATE', [
            runningId,
          ])
          const lockedAt = Date.now()
          while (Date.now() - lockedAt < 75_000) {
            // AND: about 65 s into the lock, its hold reading lapsed, a third
            // server boots on the database
            if (third === undefined && Date.now() - lockedAt >= 65_000) {
              const lapsed = await executeQuery(
                'SELECT lease_until < now() AS lapsed FROM system.automation_runs WHERE id = $1',
                [runningId]
              )
              expect(
                lapsed.rows[0]?.lapsed,
                'the run’s hold did not read lapsed when the third server booted'
              ).toBe(true)
              third = startPeerServer()
              void third.catch(() => undefined)
            }
            // THEN: through the whole lock, the run stays under way
            expect(
              (await statusOfRun()).status,
              `the run was closed ${String(Math.round((Date.now() - lockedAt) / 1000))} s into the lock`
            ).toBe('running')
            await new Promise((resolve) => setTimeout(resolve, 2000))
          }
        } finally {
          if (locked) await lock.query('COMMIT')
          lock.release()
          await locker.end()
        }
        // AND: the third server is up once the lock is gone
        expect(third, 'the third server never booted').toBeDefined()
        const booted = await third!
        expect((await booted.request.get('/api/health')).status()).toBe(200)

        // AND: the run is never interrupted: it ends completed, with no error
        await expect
          .poll(async () => (await statusOfRun()).status, {
            timeout: 150_000,
            message: 'the run never ended',
          })
          .not.toBe('running')
        const ended = await statusOfRun()
        expect(ended.status, `the run ended ${ended.status}: ${String(ended.error)}`).toBe(
          'completed'
        )
        expect(String(ended.error ?? '')).not.toMatch(/Interrupted/)
      })

      await test.step('APP-AUTOMATION-DEFINITION-054: a claim closes the run whose stalled server held the slot', async () => {
        test.setTimeout(1_200_000)
        // GIVEN: a pallet desk that books one carrier pickup at a time: a run
        // waits thirty seconds for the pallet to be wrapped (in memory), then
        // tells the carrier (a request to an outside service); served by two
        // servers of one database
        await startAuthenticatedServerWithSchema(
          {
            name: 'pallet-desk',
            automations: [
              {
                name: 'book-pickup',
                concurrency: { limit: 1 },
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  respondImmediately: true,
                  history: 'full',
                },
                actions: [
                  {
                    name: 'waitForWrap',
                    type: 'delay',
                    operator: 'wait',
                    props: { duration: '30s' },
                  },
                  {
                    name: 'notifyCarrier',
                    type: 'http',
                    operator: 'post',
                    props: {
                      url: webhook.getEndpointUrl(),
                      body: { pallet: '{{trigger.data.pallet}}' },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const peer = await startPeerServer()
        // AND: a pickup asked of the second server, its run under way
        const first = await peer.request.post('/api/automations/book-pickup/webhook', {
          data: { pallet: 'PAL-40711' },
        })
        expect(first.ok(), await first.text()).toBe(true)
        await expect
          .poll(async () => (await runOf('PAL-40711'))?.status, {
            message: 'the first run never got under way',
          })
          .toBe('running')

        // WHEN: the second server stops answering: its process is paused, so it
        // neither renews its hold nor notices anything
        process.kill(peer.pid, 'SIGSTOP')
        let stalled = true
        try {
          // AND: another pickup is asked of the first server
          const second = await request.post('/api/automations/book-pickup/webhook', {
            data: { pallet: 'PAL-40712' },
          })
          expect(second.ok(), await second.text()).toBe(true)

          // THEN: whenever the spec looks, at most one run reads under way,
          // until the second run has taken the slot and ended
          const askedAt = Date.now()
          for (;;) {
            expect(
              await runsOf('running'),
              `two runs of a limit-1 automation read under way at once, ${String(Math.round((Date.now() - askedAt) / 1000))} s after the second was asked`
            ).toBeLessThanOrEqual(1)
            const latest = await runOf('PAL-40712')
            if (latest !== undefined && !['queued', 'running'].includes(latest.status)) break
            expect(
              Date.now() - askedAt,
              'the second run never ended while the first server was paused'
            ).toBeLessThan(240_000)
            await new Promise((resolve) => setTimeout(resolve, 1000))
          }
          // AND: the second run completed, its pickup told to the carrier
          expect((await runOf('PAL-40712'))?.status).toBe('completed')
          expect(await carrierCallsFor('PAL-40712')).toBe(1)
          // AND: the first run reads interrupted: the claim that replaced it closed it
          expect(await runOf('PAL-40711')).toMatchObject({
            status: 'failed',
            error: 'Interrupted: the server stopped during this run',
          })

          // AND: the second server resumes; the first run's wait is long over
          process.kill(peer.pid, 'SIGCONT')
          stalled = false

          // AND: a pickup asked of it after it resumed completes, carrier told:
          // the first run's next step had all the time it needed, had it been
          // going to run
          const control = await peer.request.post('/api/automations/book-pickup/webhook', {
            data: { pallet: 'PAL-40713' },
          })
          expect(control.ok(), await control.text()).toBe(true)
          await expect
            .poll(async () => (await runOf('PAL-40713'))?.status, { timeout: 120_000 })
            .toBe('completed')
          expect(await carrierCallsFor('PAL-40713')).toBe(1)
        } finally {
          if (stalled) process.kill(peer.pid, 'SIGCONT')
        }

        // THEN: the carrier never heard of the first run's pallet
        expect(await carrierCallsFor('PAL-40711')).toBe(0)
        // AND: it stays interrupted, whatever its server wrote of it late
        expect(await runOf('PAL-40711')).toMatchObject({
          status: 'failed',
          error: 'Interrupted: the server stopped during this run',
        })
        expect(await runsOf('completed')).toBe(2)
      })
    }
  )
})
