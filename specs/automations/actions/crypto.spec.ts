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
 * E2E Tests for Crypto Actions
 *
 * User Story: US-AUTOMATIONS-ACTIONS-CRYPTO
 */

test.describe('US-AUTOMATIONS-ACTIONS-CRYPTO: Crypto Actions', () => {
  test(
    'APP-AUTOMATION-ACTION-CRYPTO-HASH-001: crypto:hash action produces a hex-encoded hash digest of the input using the specified algorithm',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a crypto:hash action that computes a SHA-256 hash of a payload
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'hash-payload',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'computeHash',
                type: 'crypto',
                operator: 'hash',
                props: {
                  algorithm: 'sha256',
                  input: '{{trigger.data.payload}}',
                },
              },
              respondWithStepOutput('{{steps.computeHash}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a known payload
      const response = await request.post('/api/automations/hash-payload/webhook', {
        data: { payload: 'hello world' },
      })

      // THEN: The action returns a 64-character hex-encoded SHA-256 digest
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.hash).toMatch(/^[a-f0-9]{64}$/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CRYPTO-HMAC-001: crypto:hmac action produces a hex-encoded HMAC signature using the specified algorithm and secret',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a crypto:hmac action that signs a webhook payload
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sign-payload',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'computeHmac',
                type: 'crypto',
                operator: 'hmac',
                props: {
                  algorithm: 'sha256',
                  input: '{{trigger.data.body}}',
                  secret: '{{env.WEBHOOK_SECRET}}',
                },
              },
              respondWithStepOutput('{{steps.computeHmac}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a body to sign
      const response = await request.post('/api/automations/sign-payload/webhook', {
        data: { body: '{"event":"order.created","orderId":"123"}' },
      })

      // THEN: The action returns a hex-encoded HMAC-SHA256 signature
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.signature).toMatch(/^[a-f0-9]{64}$/)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 2 @spec tests - covers: crypto:hash, crypto:hmac actions
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-CRYPTO-REGRESSION: user can complete full crypto actions workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      await test.step('Setup: Start server with comprehensive crypto automations', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'hash-payload',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'computeHash',
                  type: 'crypto',
                  operator: 'hash',
                  props: {
                    algorithm: 'sha256',
                    input: '{{trigger.data.payload}}',
                  },
                },
                respondWithStepOutput('{{steps.computeHash}}'),
              ],
            },
            {
              name: 'sign-payload',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'computeHmac',
                  type: 'crypto',
                  operator: 'hmac',
                  props: {
                    algorithm: 'sha256',
                    input: '{{trigger.data.body}}',
                    secret: '{{env.WEBHOOK_SECRET}}',
                  },
                },
                respondWithStepOutput('{{steps.computeHmac}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-CRYPTO-HASH-001: Produces hex-encoded hash digest', async () => {
        const response = await request.post('/api/automations/hash-payload/webhook', {
          data: { payload: 'hello world' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.hash).toMatch(/^[a-f0-9]{64}$/)
      })

      await test.step('APP-AUTOMATION-ACTION-CRYPTO-HMAC-001: Produces hex-encoded HMAC signature', async () => {
        const response = await request.post('/api/automations/sign-payload/webhook', {
          data: { body: '{"event":"order.created","orderId":"123"}' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.signature).toMatch(/^[a-f0-9]{64}$/)
      })
    }
  )
})
