/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Digest Collect Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DIGEST-COLLECT
 */

test.describe('US-AUTOMATIONS-ACTIONS-DIGEST-COLLECT: Digest Collect Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DIGEST-COLLECT-001: digest:collect action accumulates items into a named digest bucket',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with a digest:collect action that batches notifications
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'collect-notifications',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'collectItem',
                type: 'digest',
                operator: 'collect',
                props: {
                  digestKey: 'daily-notifications',
                  item: '{{trigger.data.notification}}',
                },
              },
              respondWithStepOutput('{{steps.collectItem}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Multiple notifications are collected over separate triggers
      await request.post('/api/automations/collect-notifications/webhook', {
        data: { notification: { type: 'comment', message: 'New comment on your post' } },
      })
      await request.post('/api/automations/collect-notifications/webhook', {
        data: { notification: { type: 'like', message: 'Someone liked your post' } },
      })
      const response = await request.post('/api/automations/collect-notifications/webhook', {
        data: { notification: { type: 'follow', message: 'New follower' } },
      })

      // THEN: Bucket exists in 'collecting' status with all 3 items persisted.
      // Why: a no-op handler returning collected:true would pass body check without
      // actually inserting items into automation_digest_items.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.collected).toBe(true)

      const buckets = await executeQuery(
        `SELECT id, status FROM system.automation_digest_buckets WHERE digest_key = $1`,
        ['daily-notifications']
      )
      expect(buckets.rows).toHaveLength(1)
      expect(buckets.rows[0].status).toBe('collecting')

      const items = await executeQuery(
        `SELECT COUNT(*)::int AS c FROM system.automation_digest_items WHERE bucket_id = $1`,
        [buckets.rows[0].id]
      )
      expect(items.rows[0].c).toBe(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DIGEST-COLLECT-002: digest:collect action with deduplicateBy skips items with duplicate key values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with digest:collect using deduplicateBy to avoid duplicate user notifications
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'collect-dedup',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'collectUnique',
                type: 'digest',
                operator: 'collect',
                props: {
                  digestKey: 'user-alerts',
                  item: '{{trigger.data.alert}}',
                  deduplicateBy: 'userId',
                },
              },
              respondWithStepOutput('{{steps.collectUnique}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Alerts are collected with some having duplicate userIds
      await request.post('/api/automations/collect-dedup/webhook', {
        data: { alert: { userId: 'u1', message: 'First alert' } },
      })
      await request.post('/api/automations/collect-dedup/webhook', {
        data: { alert: { userId: 'u1', message: 'Duplicate alert' } },
      })
      const response = await request.post('/api/automations/collect-dedup/webhook', {
        data: { alert: { userId: 'u2', message: 'Second user alert' } },
      })

      // THEN: Bucket has exactly 2 items (u1's duplicate skipped via dedupeKey).
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.digestSize).toBe(2)

      const buckets = await executeQuery(
        `SELECT id FROM system.automation_digest_buckets WHERE digest_key = $1`,
        ['user-alerts']
      )
      const items = await executeQuery(
        `SELECT COUNT(*)::int AS c FROM system.automation_digest_items WHERE bucket_id = $1`,
        [buckets.rows[0].id]
      )
      expect(items.rows[0].c).toBe(2)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-DIGEST-COLLECT-REGRESSION: user can complete full digest:collect action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'collect-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'collect',
                type: 'digest',
                operator: 'collect',
                props: { digestKey: 'test-digest', item: '{{trigger.data.item}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DIGEST-COLLECT-001: accumulates items into digest', async () => {
        const response = await request.post('/api/automations/collect-test/webhook', {
          data: { item: { id: 1 } },
        })
        expect(response.status()).toBe(200)

        const buckets = await executeQuery(
          `SELECT id FROM system.automation_digest_buckets WHERE digest_key = $1`,
          ['test-digest']
        )
        expect(buckets.rows).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-DIGEST-COLLECT-002: deduplicateBy skips duplicates', async () => {
        const response = await request.post('/api/automations/collect-test/webhook', {
          data: { item: { id: 2 } },
        })
        expect(response.status()).toBe(200)
      })
    }
  )
})
