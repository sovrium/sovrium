/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Analytics Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-ANALYTICS
 */

test.describe('US-AUTOMATIONS-ACTIONS-ANALYTICS: Analytics Action', () => {
  test(
    'APP-AUTOMATION-ACTION-ANALYTICS-TRACK-001: Analytics action tracks custom events',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that tracks an order-completed event when a record is created
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'product', type: 'single-line-text' },
              { id: 2, name: 'total', type: 'number' },
            ],
          },
        ],
        automations: [
          {
            name: 'track-order',
            trigger: { type: 'record', table: 'orders', events: ['create'] },
            actions: [
              {
                name: 'trackEvent',
                type: 'analytics',
                operator: 'track',
                props: {
                  event: 'order-completed',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A new order record is created
      const response = await request.post('/api/tables/orders/records', {
        data: { fields: { product: 'Widget', total: 49.99 } },
      })

      // THEN: The order is created and the analytics event is persisted
      expect(response.status()).toBe(201)
      await expect
        .poll(async () =>
          Number(
            (
              await executeQuery(
                `SELECT COUNT(*) AS n FROM system.analytics_events WHERE event_type = 'track' AND event_name = 'order-completed'`
              )
            ).rows[0]?.n ?? 0
          )
        )
        .toBeGreaterThanOrEqual(1)
      const result = await executeQuery(
        `SELECT event_name, event_type FROM system.analytics_events WHERE event_type = 'track' AND event_name = $1`,
        ['order-completed']
      )
      expect(result.rows.length).toBeGreaterThanOrEqual(1)
      expect(result.rows[0].event_name).toBe('order-completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-ANALYTICS-TRACK-002: Analytics track action supports optional properties object with key-value metadata',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that tracks events with structured metadata properties
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'track-with-props',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'trackEvent',
                type: 'analytics',
                operator: 'track',
                props: {
                  event: 'user-action',
                  properties: {
                    userId: '{{trigger.data.userId}}',
                    action: '{{trigger.data.action}}',
                    source: 'webhook',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the automation with user action data
      const response = await request.post('/api/automations/track-with-props/webhook', {
        data: { userId: 'user-42', action: 'purchase' },
      })

      // THEN: The analytics event is tracked with properties resolved from template vars
      expect(response.status()).toBe(200)
      const result = await executeQuery(
        `SELECT properties FROM system.analytics_events WHERE event_type = 'track' AND event_name = $1`,
        ['user-action']
      )
      expect(result.rows.length).toBeGreaterThanOrEqual(1)
      const props = result.rows[0].properties as Record<string, unknown>
      expect(props.userId).toBe('user-42')
      expect(props.action).toBe('purchase')
      expect(props.source).toBe('webhook')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-ANALYTICS-TRACK-003: Analytics track action requires the event prop to be a non-empty template string',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: An automation with an analytics track action whose event
      // prop is empty — the schema enforces a non-empty template string, so
      // the app config is rejected at decode time.
      // THEN: The server refuses to start with the invalid schema.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          analytics: true,
          automations: [
            {
              name: 'track-missing-event',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'trackEvent',
                  type: 'analytics',
                  operator: 'track',
                  props: {
                    event: '',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-ANALYTICS-TRACK-REGRESSION: user can complete full analytics tracking workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'product', type: 'single-line-text' },
              { id: 2, name: 'total', type: 'number' },
            ],
          },
        ],
        automations: [
          {
            name: 'track-order',
            trigger: { type: 'record', table: 'orders', events: ['create'] },
            actions: [
              {
                name: 'trackEvent',
                type: 'analytics',
                operator: 'track',
                props: {
                  event: 'order-completed',
                  properties: { source: 'api' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-ANALYTICS-TRACK-001: tracks custom events', async () => {
        const response = await request.post('/api/tables/orders/records', {
          data: { fields: { product: 'Widget', total: 49.99 } },
        })
        expect(response.status()).toBe(201)
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT event_name FROM system.analytics_events WHERE event_type = 'track' AND event_name = 'order-completed'`
                )
              ).rows.length
          )
          .toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AUTOMATION-ACTION-ANALYTICS-TRACK-002: supports properties metadata', async () => {
        const response = await request.post('/api/tables/orders/records', {
          data: { fields: { product: 'Gadget', total: 99.99 } },
        })
        expect(response.status()).toBe(201)
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT event_name FROM system.analytics_events WHERE event_type = 'track'`
                )
              ).rows.length
          )
          .toBeGreaterThanOrEqual(2)
        const result = await executeQuery(
          `SELECT properties FROM system.analytics_events WHERE event_type = 'track' ORDER BY timestamp DESC LIMIT 1`
        )
        const props = result.rows[0]?.properties as Record<string, unknown>
        expect(props.source).toBe('api')
      })

      await test.step('APP-AUTOMATION-ACTION-ANALYTICS-TRACK-003: requires non-empty event', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            analytics: true,
            automations: [
              {
                name: 'bad-event',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'track',
                    type: 'analytics',
                    operator: 'track',
                    props: { event: '' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })
    }
  )
})
