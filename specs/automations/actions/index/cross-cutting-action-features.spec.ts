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
 * E2E Tests for Cross-Cutting Action Features
 *
 * User Story: US-AUTOMATIONS-ACTIONS-001
 * Source: src/domain/models/app/automations/actions/base.ts
 *
 * Test Organization: One test per acceptance criterion covering retry config,
 * continueOnError, template variable resolution, and template type helpers.
 *
 * Validation Approach: Trigger automations via webhook and inspect action
 * outputs to verify retry overrides, error continuation, and template resolution.
 */

test.describe('US-AUTOMATIONS-ACTIONS-001: Cross-Cutting Action Features', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-ACTION-COMMON-001: Per-action retry config overrides automation-level',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a global retry of 3 and an action that overrides retry to 1
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'retry-override',
            retry: { maxAttempts: 3 },
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'failOnce',
                type: 'http',
                operator: 'get',
                retry: { maxAttempts: 1 },
                // An IPv4 literal, never `localhost`: the closed port must REFUSE at
                // once. Where the IPv6 loopback is filtered (the CI runner allows
                // 127.0.0.0/8 only), `localhost` dials `::1` first and hangs to the
                // 15 s request timeout. Same for every :9999 target in this file.
                props: {
                  url: 'http://127.0.0.1:9999/will-fail',
                },
              },
              {
                name: 'afterRetry',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reached: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered and the HTTP action fails
      const response = await request.post('/api/automations/retry-override/webhook', {
        data: { test: 'retry-override' },
      })

      // THEN: The action retries only 1 time (per-action override) instead of 3 (automation-level)
      // afterRetry runs last so `body.output` belongs to it; the failOnce retry
      // metadata is read from the runs detail endpoint (DEC-021).
      const body = await response.json()
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const failOnceStep = detail.steps.find((s: { name: string }) => s.name === 'failOnce')
      expect(failOnceStep?.output?.retryCount).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMON-002: continueOnError allows workflow to proceed after failure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation where the first action fails but has continueOnError: true
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'continue-on-error',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'failingStep',
                type: 'http',
                operator: 'get',
                continueOnError: true,
                props: {
                  url: 'http://127.0.0.1:9999/nonexistent-endpoint',
                },
              },
              {
                name: 'shouldStillRun',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { continuedAfterError: true } }',
                },
              },
              respondWithStepOutput('{{steps.shouldStillRun}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered and the first action fails
      const response = await request.post('/api/automations/continue-on-error/webhook', {
        data: { scenario: 'error-continuation' },
      })

      // THEN: The second action still runs despite the first one failing
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.continuedAfterError).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMON-003: Template variables {{stepName.property}} resolve between steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation where the second action references output from the first
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'template-resolution',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchData',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { orderId: "ORD-42", total: 150.75 } }',
                },
              },
              {
                name: 'useData',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(ctx: CodeContext) { return { received: ctx.inputData } }',
                  inputData: {
                    ref: '{{fetchData.orderId}}',
                    amount: '{{fetchData.total}}',
                    source: '{{trigger.data.body.channel}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.useData}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with data that flows between steps
      const response = await request.post('/api/automations/template-resolution/webhook', {
        data: { channel: 'web-app' },
      })

      // THEN: The second action receives resolved values from the first action and trigger
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.received?.ref).toBe('ORD-42')
      expect(body.output?.received?.source).toBe('web-app')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMON-004: Template type helpers (json/number/boolean/now/regex) coerce values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that uses template type helpers to coerce values
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'type-helpers',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'produceData',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { price: "49.99", active: "true", meta: { region: "eu" }, ref: "INV-2025-0078" } }',
                },
              },
              {
                name: 'coerceValues',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(ctx: CodeContext) { return { types: { price: typeof ctx.inputData.price, active: typeof ctx.inputData.active, meta: typeof ctx.inputData.meta, invoiceNum: ctx.inputData.invoiceNum, hasTimestamp: !!ctx.inputData.timestamp } } }',
                  inputData: {
                    price: '{{number produceData.price}}',
                    active: '{{boolean produceData.active}}',
                    meta: '{{json produceData.meta}}',
                    invoiceNum: '{{regex produceData.ref "INV-\\d{4}-(\\d+)"}}',
                    timestamp: '{{now}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.coerceValues}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered and type helpers process the data
      const response = await request.post('/api/automations/type-helpers/webhook', {
        data: { test: 'coercion' },
      })

      // THEN: Values are coerced to their correct types
      expect(response.status()).toBe(200)
      const body = await response.json()
      const types = body.output?.types
      expect(types?.price).toBe('number')
      expect(types?.active).toBe('boolean')
      expect(types?.meta).toBe('object')
      expect(types?.invoiceNum).toBe('0078')
      expect(types?.hasTimestamp).toBe(true)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-COMMON-REGRESSION: user can complete full cross-cutting action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Consolidated configuration covering retry, continueOnError, and templates
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'cross-cutting-test',
            retry: { maxAttempts: 3 },
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'failGracefully',
                type: 'http',
                operator: 'get',
                retry: { maxAttempts: 1 },
                continueOnError: true,
                props: { url: 'http://127.0.0.1:9999/nonexistent' },
              },
              {
                name: 'produceOutput',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { amount: "99.50", active: "true", order: { id: "ORD-100" } } }',
                },
              },
              {
                name: 'consumeWithTemplates',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(ctx: CodeContext) { return ctx.inputData }',
                  inputData: {
                    total: '{{number produceOutput.amount}}',
                    isActive: '{{boolean produceOutput.active}}',
                    orderData: '{{json produceOutput.order}}',
                    now: '{{now}}',
                    channel: '{{trigger.data.body.src}}',
                  },
                },
              },
              respondWithStepOutput({
                retryCount: '{{steps.failGracefully.retryCount}}',
                total: '{{steps.consumeWithTemplates.total}}',
                isActive: '{{steps.consumeWithTemplates.isActive}}',
                orderData: '{{steps.consumeWithTemplates.orderData}}',
                now: '{{steps.consumeWithTemplates.now}}',
                channel: '{{steps.consumeWithTemplates.channel}}',
              }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-COMMON-001: per-action retry overrides automation-level', async () => {
        const response = await request.post('/api/automations/cross-cutting-test/webhook', {
          data: { src: 'regression' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // failGracefully should have retried at most 1 time (not 3)
        expect(body.output?.retryCount).toBeLessThanOrEqual(1)
      })

      await test.step('APP-AUTOMATION-ACTION-COMMON-002: continueOnError allows subsequent actions to run', async () => {
        const response = await request.post('/api/automations/cross-cutting-test/webhook', {
          data: { src: 'regression' },
        })
        const body = await response.json()
        expect(body.output).toBeDefined()
        expect(body.output).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-COMMON-003: template variables resolve between steps', async () => {
        const response = await request.post('/api/automations/cross-cutting-test/webhook', {
          data: { src: 'regression' },
        })
        const body = await response.json()
        expect(body.output?.channel).toBe('regression')
      })

      await test.step('APP-AUTOMATION-ACTION-COMMON-004: template type helpers coerce values', async () => {
        const response = await request.post('/api/automations/cross-cutting-test/webhook', {
          data: { src: 'regression' },
        })
        const body = await response.json()
        const result = body.output
        expect(typeof result?.total).toBe('number')
        expect(typeof result?.isActive).toBe('boolean')
        expect(typeof result?.orderData).toBe('object')
        expect(result?.now).toBeTruthy()
      })
    }
  )
})
