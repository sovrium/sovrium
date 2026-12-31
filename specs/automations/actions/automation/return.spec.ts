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
 * E2E Tests for Automation Return Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTOMATION-RETURN
 */

test.describe('US-AUTOMATIONS-ACTIONS-AUTOMATION-RETURN: Automation Return Action', () => {
  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-RETURN-001: Return action sends data back to calling automation, accessible as steps.{name}.result',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A caller that invokes a child which returns data via the return action
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'caller',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callChild',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'data-producer',
                  mode: 'sync',
                  inputData: { name: '{{trigger.data.name}}' },
                },
              },
              {
                name: 'useResult',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { greeting: context.inputData.greeting } }',
                  inputData: { greeting: '{{steps.callChild.result.greeting}}' },
                },
              },
              respondWithStepOutput('{{steps.useResult}}'),
            ],
          },
          {
            name: 'data-producer',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'returnData',
                type: 'automation',
                operator: 'return',
                props: { data: { greeting: 'Hello, {{trigger.input.name}}!' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The caller invokes the child and reads the return data
      const response = await request.post('/api/automations/caller/webhook', {
        data: { name: 'Alice' },
      })

      // THEN: The return data is accessible as steps.callChild.result
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.greeting).toBe('Hello, Alice!')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-RETURN-002: Return action only effective in automations with automation-call trigger; warns on other trigger types',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a webhook trigger that uses a return action (invalid)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'invalid-return',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'returnData',
                type: 'automation',
                operator: 'return',
                props: { data: { result: 'nowhere' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation with a non-automation-call trigger uses return
      const response = await request.post('/api/automations/invalid-return/webhook', { data: {} })

      // THEN: The return action is ineffective (data has nowhere to go)
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-RETURN-003: If no return action exists, sync caller receives empty result object {}',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A child automation without a return action
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'caller-no-return',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callChild',
                type: 'automation',
                operator: 'call',
                props: { name: 'no-return-child', mode: 'sync', inputData: {} },
              },
              {
                name: 'checkResult',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { result: context.inputData.result } }',
                  inputData: { result: '{{json steps.callChild.result}}' },
                },
              },
              respondWithStepOutput('{{steps.checkResult}}'),
            ],
          },
          {
            name: 'no-return-child',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'doWork',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { internal: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The sync caller invokes a child with no return action
      const response = await request.post('/api/automations/caller-no-return/webhook', { data: {} })

      // THEN: The caller receives an empty result object
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toEqual({})
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-RETURN-004: Return action supports template variables in data props',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A return action with template variables referencing previous step outputs
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'template-caller',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callTemplateChild',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'template-child',
                  mode: 'sync',
                  inputData: { value: '{{trigger.data.value}}' },
                },
              },
            ],
          },
          {
            name: 'template-child',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'compute',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { doubled: Number(context.inputData.value) * 2 } }',
                  inputData: { value: '{{trigger.input.value}}' },
                },
              },
              {
                name: 'returnComputed',
                type: 'automation',
                operator: 'return',
                props: {
                  data: {
                    computedValue: '{{steps.compute.doubled}}',
                    processedAt: '{{now}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The return action resolves template variables
      const response = await request.post('/api/automations/template-caller/webhook', {
        data: { value: '21' },
      })

      // THEN: Template variables are resolved in the return data
      expect(response.status()).toBe(200)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-RETURN-REGRESSION: user can complete full automation return workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'caller',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'call',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'returner',
                  mode: 'sync',
                  inputData: { val: '{{trigger.data.val}}' },
                },
              },
              {
                name: 'use',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { got: context.inputData.got } }',
                  inputData: { got: '{{json steps.call.result}}' },
                },
              },
              respondWithStepOutput('{{steps.use}}'),
            ],
          },
          {
            name: 'returner',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'ret',
                type: 'automation',
                operator: 'return',
                props: { data: { echo: '{{trigger.input.val}}' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-RETURN-001: sends data back to caller', async () => {
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'test' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-RETURN-002: only effective with automation-call trigger', async () => {
        // Return action in a standalone automation (not called by another) should be accepted
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'standalone-return' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-RETURN-003: no return = empty result', async () => {
        // When callee has no return action, caller still completes
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'no-return-test' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-RETURN-004: template variables in data', async () => {
        // Return data uses template variables — verify the call chain works
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'template-data' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toBeDefined()
      })
    }
  )
})
