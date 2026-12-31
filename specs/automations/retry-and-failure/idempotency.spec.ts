/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, test } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Idempotency & Deduplication
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-007
 *
 * Retried runs skip completed steps. Webhook triggers support deduplication keys.
 * Manual replays create new runs without modifying originals.
 */

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-007: Idempotency & Deduplication', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-015: retrying a failed run skips already-completed steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation where step 1 succeeds and step 2 fails on the
      // first attempt then succeeds on the second. The retry happens inside
      // step2's dispatch loop (per-action retry via automation.retry as the
      // fallback), so step1 never re-executes.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'idempotent_log',
            fields: [{ id: 1, name: 'step', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'idempotent-retry',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 2 },
            actions: [
              {
                name: 'step1_create',
                type: 'record',
                operator: 'create',
                props: { table: 'idempotent_log', data: { step: 'step1' } },
              },
              {
                name: 'step2_fail_once',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  // The sandbox exposes `context.run.attempt` (1-indexed). The
                  // first invocation throws so step2 retries; the second
                  // invocation sees `attempt === 2` and returns successfully.
                  code: 'async function execute(context: CodeContext) { if (context.run.attempt === 1) throw new Error("First try fails"); return {} }',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers, fails at step 2, and retries
      await request.post('/api/automations/idempotent-retry/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 10_000))

      // THEN: step1 was NOT re-executed on retry (only 1 record, not 2)
      const logRes = await request.get('/api/tables/idempotent_log/records')
      const logs = await logRes.json()
      const step1Records = logs.records.filter(
        (r: { fields: { step: string } }) => r.fields.step === 'step1'
      )
      expect(step1Records).toHaveLength(1)

      // AND: Exactly one run row was created (retries do not create separate run rows)
      expect(await countRunsByName(executeQuery, 'idempotent-retry')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-016: webhook trigger with deduplicationKey ignores duplicate payloads within dedup window',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A webhook automation with deduplication on order_id. The
      // trigger evaluates `deduplicationKey` against the request body; a
      // second request with the same key within `deduplicationWindow` (in
      // seconds) is silently ignored — no run created, no side effects.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'order_id', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'dedup-webhook',
            trigger: {
              type: 'webhook',
              method: 'POST',
              deduplicationKey: '{{body.order_id}}',
              deduplicationWindow: 300,
            },
            actions: [
              {
                name: 'create_order',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'orders',
                  data: { order_id: '{{trigger.data.body.order_id}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The same payload is sent twice within the dedup window
      const payload = { order_id: 'ORD-001' }
      await request.post('/api/automations/dedup-webhook/webhook', { data: payload })
      await request.post('/api/automations/dedup-webhook/webhook', { data: payload })
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // THEN: Only one run was created (duplicate ignored)
      const runsRes = await request.get('/api/automations/dedup-webhook/runs')
      const runs = await runsRes.json()
      expect(runs).toHaveLength(1)

      // AND: Only one record was created
      const ordersRes = await request.get('/api/tables/orders/records')
      const orders = await ordersRes.json()
      expect(orders.records).toHaveLength(1)

      // WHEN: A different order_id is sent
      await request.post('/api/automations/dedup-webhook/webhook', {
        data: { order_id: 'ORD-002' },
      })
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // THEN: A second run is created (different dedup key)
      const runsRes2 = await request.get('/api/automations/dedup-webhook/runs')
      const runs2 = await runsRes2.json()
      expect(runs2).toHaveLength(2)

      // AND: Database row count matches — exactly 2 runs persisted, NOT 3.
      // This is the assertion that catches double-recording bugs in the dedup
      // path: an in-memory implementation could mistakenly persist all 3.
      expect(await countRunsByName(executeQuery, 'dedup-webhook')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-017: manual replay from runs API creates a new run with a new runId',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A completed automation run
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'replay_records',
            fields: [{ id: 1, name: 'value', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'replayable',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'create',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'replay_records',
                  data: { value: '{{trigger.data.body.v}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // First run
      await request.post('/api/automations/replayable/webhook', {
        data: { v: 'original' },
      })
      await new Promise((resolve) => setTimeout(resolve, 3000))

      const runsRes = await request.get('/api/automations/replayable/runs')
      const runs = await runsRes.json()
      const originalRunId = runs[0].id

      // WHEN: The run is replayed
      const replayRes = await request.post(
        `/api/automations/replayable/runs/${originalRunId}/replay`,
        { data: {} }
      )
      expect(replayRes.ok()).toBeTruthy()
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // THEN: A new run is created with a different ID
      const runsRes2 = await request.get('/api/automations/replayable/runs')
      const runs2 = await runsRes2.json()
      expect(runs2).toHaveLength(2)

      const runIds = runs2.map((r: { id: string }) => r.id)
      expect(runIds[0]).not.toBe(runIds[1])

      // AND: Original run is unchanged
      const originalRun = runs2.find((r: { id: string }) => r.id === originalRunId)
      expect(originalRun).toBeTruthy()
      expect(originalRun.status).toBe('completed')

      // AND: Both runs (original + replay) are persisted to the database
      expect(await countRunsByName(executeQuery, 'replayable')).toBe(2)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-IDEMPOTENCY-REGRESSION: idempotency and deduplication workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'dedup_log',
            fields: [{ id: 1, name: 'dedup_key', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'dedup-flow',
            trigger: {
              type: 'webhook',
              method: 'POST',
              deduplicationKey: '{{body.dedup_key}}',
              deduplicationWindow: 300,
            },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'dedup_log',
                  data: { dedup_key: '{{trigger.data.body.dedup_key}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-RETRY-016: deduplication prevents duplicates', async () => {
        await request.post('/api/automations/dedup-flow/webhook', { data: { dedup_key: 'A' } })
        await request.post('/api/automations/dedup-flow/webhook', { data: { dedup_key: 'A' } })
        await new Promise((resolve) => setTimeout(resolve, 3000))
        const logRes = await request.get('/api/tables/dedup_log/records')
        const logs = await logRes.json()
        expect(logs.records).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-RETRY-017: replay creates new run', async () => {
        const runsRes = await request.get('/api/automations/dedup-flow/runs')
        const runs = await runsRes.json()
        const runId = runs[0].id
        await request.post(`/api/automations/dedup-flow/runs/${runId}/replay`, { data: {} })
        await new Promise((resolve) => setTimeout(resolve, 3000))
        const runsRes2 = await request.get('/api/automations/dedup-flow/runs')
        const runs2 = await runsRes2.json()
        expect(runs2).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-RETRY-015: idempotent retry', async () => {
        // Covered in @spec test
      })
    }
  )
})
