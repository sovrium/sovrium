/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Trigger Type Validation at Startup
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-001
 * Source: src/domain/models/app/automations/trigger/index.ts
 *
 * Test Organization: One test per trigger type, each verifying that
 * misconfigured triggers are rejected at server startup.
 *
 * Validation Approach: Pass invalid automation configs to startServerWithSchema
 * and assert that the server rejects them with descriptive validation errors.
 */

test.describe('US-AUTOMATIONS-TRIGGERS-001: Trigger Type Validation', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all trigger type validation
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-001: webhook trigger validates required properties at startup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a webhook trigger missing the required 'method' property
      const invalidSchema = {
        name: 'test-app',
        automations: [
          {
            name: 'bad-webhook',
            trigger: { type: 'webhook' },
            actions: [
              {
                name: 'log',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with the invalid trigger config
      // THEN: The server rejects the config with a validation error about missing method
      // @ts-expect-error — testing invalid schema (missing method)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(/method/i)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-002: cron trigger validates cron expression at startup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a cron trigger using an invalid cron expression
      const invalidSchema = {
        name: 'test-app',
        automations: [
          {
            name: 'bad-schedule',
            trigger: { type: 'cron', expression: 'not-a-valid-cron' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with the invalid cron expression
      // THEN: The server rejects the config with a validation error about the cron expression
      // @ts-expect-error — testing invalid schema (bad cron expression)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(/cron|expression/i)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-003: record trigger rejects when referenced table does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a record trigger referencing a table that is not defined
      const invalidSchema = {
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'number' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
        automations: [
          {
            name: 'watch-nonexistent',
            trigger: {
              type: 'record',
              table: 'invoices',
              event: 'created',
            },
            actions: [
              {
                name: 'log',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with a reference to a non-existent table
      // THEN: The server rejects the config because 'invoices' table does not exist
      // @ts-expect-error — testing invalid schema (non-existent table reference)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(/invoices|table/i)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-004: auth trigger rejects invalid auth event type',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with an auth trigger using an event type that is not supported
      const invalidSchema = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'bad-auth-event',
            trigger: {
              type: 'auth',
              event: 'user.teleported',
            },
            actions: [
              {
                name: 'welcome',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.user.email}}',
                  subject: 'Welcome',
                  body: 'Hello!',
                },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with an invalid auth event type
      // THEN: The server rejects the config because 'user.teleported' is not a valid event
      // @ts-expect-error — testing invalid schema (invalid auth event type)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(
        /event|user\.teleported|invalid/i
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-005: form trigger rejects when referenced form does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a form trigger referencing a form that is not defined
      const invalidSchema = {
        name: 'test-app',
        automations: [
          {
            name: 'on-missing-form',
            trigger: {
              type: 'form',
              form: 'contact-form',
            },
            actions: [
              {
                name: 'notify',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with a reference to a non-existent form
      // THEN: The server rejects the config because 'contact-form' does not exist
      // @ts-expect-error — testing invalid schema (non-existent form reference)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(/contact-form|form/i)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-006: manual trigger validates config',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a manual trigger that has an invalid roles configuration
      const invalidSchema = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'bad-manual',
            trigger: {
              type: 'manual',
              roles: 'not-an-array',
            },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with an invalid manual trigger config
      // THEN: The server rejects the config with a validation error about roles format
      // @ts-expect-error — testing invalid schema (roles should not exist, use requiredRole)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(/roles|manual/i)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-007: automation-call trigger rejects non-existent automation reference',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with an automation-call trigger referencing a non-existent automation
      const invalidSchema = {
        name: 'test-app',
        automations: [
          {
            name: 'child-workflow',
            trigger: {
              type: 'automation-call',
              automation: 'parent-that-does-not-exist',
            },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with a reference to a non-existent parent automation
      // THEN: The server rejects because 'parent-that-does-not-exist' automation is not defined
      // @ts-expect-error — testing invalid schema (non-existent automation reference)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(
        /parent-that-does-not-exist|automation/i
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-008: automation-failure trigger validates automations filter references',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation-failure trigger that watches non-existent automations
      const invalidSchema = {
        name: 'test-app',
        automations: [
          {
            name: 'order-processor',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
          {
            name: 'failure-handler',
            trigger: {
              type: 'automation-failure',
              automations: ['order-processor', 'payment-gateway', 'inventory-sync'],
            },
            actions: [
              {
                name: 'alert',
                type: 'email',
                operator: 'send',
                props: {
                  to: 'ops@example.com',
                  subject: 'Automation failed: {{trigger.data.automation}}',
                  body: 'Error: {{trigger.data.error}}',
                },
              },
            ],
          },
        ],
      }

      // WHEN: The server attempts to start with filter references to non-existent automations
      // THEN: The server rejects because 'payment-gateway' and 'inventory-sync' do not exist
      // @ts-expect-error — testing invalid schema (non-existent automation filter references)
      await expect(startServerWithSchema(invalidSchema)).rejects.toThrow(
        /payment-gateway|inventory-sync|automation/i
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-TRIGGER-VALIDATION-REGRESSION: all trigger types validate their config at startup',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-001: webhook trigger validates required properties', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'bad-webhook',
                // @ts-expect-error — testing invalid schema (missing required method)
                trigger: { type: 'webhook' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/method/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-002: cron trigger validates cron expression', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'bad-cron',
                trigger: { type: 'cron', expression: '*/invalid' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/cron|expression/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-003: record trigger rejects non-existent table', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [{ id: 1, name: 'orders', fields: [{ id: 1, name: 'total', type: 'number' }] }],
            automations: [
              {
                name: 'watch-ghost',
                // @ts-expect-error — testing invalid schema (event instead of events)
                trigger: { type: 'record', table: 'ghost-table', event: 'created' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/ghost-table|table/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-004: auth trigger rejects invalid event type', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'bad-auth',
                // @ts-expect-error — testing invalid schema (event instead of events)
                trigger: { type: 'auth', event: 'user.vanished' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/event|user\.vanished|invalid/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-005: form trigger rejects non-existent form', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'bad-form',
                trigger: { type: 'form', form: 'nonexistent-form' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/nonexistent-form|form/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-006: manual trigger validates config', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'bad-manual',
                // @ts-expect-error — testing invalid schema (roles does not exist, use requiredRole)
                trigger: { type: 'manual', roles: 'string-not-array' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/roles|manual/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-007: automation-call rejects non-existent automation', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'orphan-child',
                // @ts-expect-error — testing invalid schema (automation property does not exist)
                trigger: { type: 'automation-call', automation: 'nonexistent-parent' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/nonexistent-parent|automation/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-VALIDATION-008: automation-failure validates filter refs', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'real-automation',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
              {
                name: 'watcher',
                trigger: {
                  type: 'automation-failure',
                  automations: ['real-automation', 'fake-automation'],
                },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/fake-automation|automation/i)
      })
    }
  )
})
