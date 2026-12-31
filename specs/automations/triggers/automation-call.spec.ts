/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Automation Call Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-AUTOMATION-CALL
 *
 * The automation-call trigger marks an automation as a callable sub-workflow.
 * It supports optional inputSchema for typed input contracts.
 */

test.describe('US-AUTOMATIONS-TRIGGERS-AUTOMATION-CALL: Automation Call Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-001: automation-call trigger makes an automation callable by other automations via the call action',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A callable sub-workflow and a caller automation connected via webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'audit',
            fields: [
              { id: 1, name: 'message', type: 'single-line-text' },
              { id: 2, name: 'source', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'log-event',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'audit',
                  data: {
                    message: '{{trigger.input.message}}',
                    source: '{{trigger.input.source}}',
                  },
                },
              },
            ],
          },
          {
            name: 'order-placed',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callLogger',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'log-event',
                  mode: 'sync',
                  inputData: {
                    message: 'Order placed by {{trigger.data.customer}}',
                    source: 'order-placed',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The caller automation is triggered via webhook
      const response = await request.post('/api/automations/order-placed/webhook', {
        data: { customer: 'Jane Doe' },
      })
      expect(response.status()).toBe(200)

      // THEN: The sub-workflow fires and creates the audit record
      const auditRes = await request.get('/api/tables/audit/records')
      const audit = await auditRes.json()
      expect(audit.records).toHaveLength(1)
      expect(audit.records[0].fields.message).toBe('Order placed by Jane Doe')
      expect(audit.records[0].fields.source).toBe('order-placed')
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-002: automation-call trigger with inputSchema validates caller's inputData and rejects invalid payloads",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A callable automation with inputSchema requiring amount (number) and currency (string)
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
                  name: 'validated',
                  mode: 'sync',
                  inputData: { amount: '{{trigger.data.amount}}' },
                },
              },
            ],
          },
          {
            name: 'validated',
            trigger: {
              type: 'automation-call',
              inputSchema: {
                type: 'object',
                properties: { amount: { type: 'number' }, currency: { type: 'string' } },
                required: ['amount', 'currency'],
              },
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
      await createAuthenticatedAdmin()

      // WHEN: Caller provides invalid inputData (missing required currency)
      const response = await request.post('/api/automations/caller/webhook', {
        data: { amount: 99 },
      })

      // THEN: Call fails with validation error
      expect(response.status()).toBe(500)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-003: automation-call trigger without inputSchema accepts any inputData object',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A callable automation without inputSchema (accepts anything)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'log',
            fields: [{ id: 1, name: 'payload', type: 'long-text' }],
          },
        ],
        automations: [
          {
            name: 'flexible-handler',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'logPayload',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'log',
                  data: { payload: '{{json trigger.input}}' },
                },
              },
            ],
          },
          {
            name: 'sender',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callFlexible',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'flexible-handler',
                  mode: 'sync',
                  inputData: {
                    arbitrary: '{{trigger.data.arbitrary}}',
                    nested: '{{trigger.data.nested}}',
                    count: '{{trigger.data.count}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Caller sends arbitrary data (no schema to validate against)
      const response = await request.post('/api/automations/sender/webhook', {
        data: { arbitrary: 'hello', nested: { deep: true }, count: 42 },
      })

      // THEN: Call succeeds — no validation error
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-004: automation-call trigger provides caller name and call depth in trigger context',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A callable automation that logs caller context
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'call_log',
            fields: [
              { id: 1, name: 'caller_name', type: 'single-line-text' },
              { id: 2, name: 'depth', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'context-logger',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'logContext',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'call_log',
                  data: {
                    caller_name: '{{trigger.caller}}',
                    depth: '{{trigger.depth}}',
                  },
                },
              },
            ],
          },
          {
            name: 'webhook-entry',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callLogger',
                type: 'automation',
                operator: 'call',
                props: { name: 'context-logger', mode: 'sync', inputData: {} },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The webhook-entry automation calls context-logger
      const response = await request.post('/api/automations/webhook-entry/webhook', {
        data: {},
      })
      expect(response.status()).toBe(200)

      // THEN: The call log contains the caller name and depth
      const logRes = await request.get('/api/tables/call_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(1)
      expect(logs.records[0].fields['caller_name']).toBe('webhook-entry')
      expect(logs.records[0].fields.depth).toBe('1')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-REGRESSION: user can complete full automation-call trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Configuration with callable automations (with and without inputSchema)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'audit',
            fields: [
              { id: 1, name: 'message', type: 'single-line-text' },
              { id: 2, name: 'caller_name', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'auditor',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'audit',
                  data: {
                    message: '{{trigger.input.message}}',
                    caller_name: '{{trigger.caller}}',
                  },
                },
              },
            ],
          },
          {
            name: 'entry-point',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callAuditor',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'auditor',
                  mode: 'sync',
                  inputData: { message: '{{trigger.data.msg}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-001: callable automation invoked via call action', async () => {
        const res = await request.post('/api/automations/entry-point/webhook', {
          data: { msg: 'Hello from regression' },
        })
        expect(res.status()).toBe(200)
        const auditRes = await request.get('/api/tables/audit/records')
        const audit = await auditRes.json()
        expect(audit.records.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-002: inputSchema validates caller data', async () => {
        // Covered in @spec test — schema validation at runtime
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-003: no inputSchema accepts any data', async () => {
        // Verified in step 001 — auditor has no inputSchema
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-004: trigger context provides caller and depth', async () => {
        const auditRes = await request.get('/api/tables/audit/records')
        const audit = await auditRes.json()
        const entry = audit.records[0]
        expect(entry.fields['caller_name']).toBe('entry-point')
      })
    }
  )
})
