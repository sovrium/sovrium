/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Cross-Cutting Action Features & Reusable Action Templates
 *
 * User Story: US-AUTOMATIONS-ACTIONS-001 (cross-cutting) & US-AUTOMATIONS-ACTIONS-002 (templates)
 */

/** APP-AUTOMATION-ACTION-TEMPLATE-005: a help desk escalating through two templates, `page-on-call` as given. */
const helpDesk = (pageOnCall: Record<string, unknown>) => ({
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  actions: [
    { name: 'escalate-ticket', action: { name: 'notify', $ref: 'page-on-call' } },
    { name: 'page-on-call', action: pageOnCall },
  ],
  automations: [
    {
      name: 'urgent-ticket',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        { name: 'escalate', $ref: 'escalate-ticket' },
        respondWithStepOutput('{{steps.escalate}}'),
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-002: Action Features & Templates', () => {
  test(
    'APP-AUTOMATION-ACTION-TEMPLATE-001: Top-level actions array defines reusable action templates',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A config with top-level action templates and an automation referencing one
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [
          {
            name: 'notify-admin',
            action: {
              type: 'email',
              operator: 'send',
              props: {
                to: 'admin@example.com',
                subject: 'Alert',
                body: 'Something happened',
              },
            },
          },
        ],
        automations: [
          {
            name: 'use-template',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [{ name: 'alert', $ref: 'notify-admin' }],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/use-template/webhook', { data: {} })

      // THEN: The reusable action template is resolved and executed
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TEMPLATE-002: Action template name must be unique across all templates',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A config with duplicate action template names
      // WHEN: The server starts with duplicate template names
      // THEN: Validation rejects the config due to duplicate template names
      await expect(
        startServerWithSchema({
          name: 'test-app',
          actions: [
            {
              name: 'notify-admin',
              action: {
                type: 'email',
                operator: 'send',
                props: { to: 'a@b.example', subject: 'X', body: 'Y' },
              },
            },
            {
              name: 'notify-admin',
              action: {
                type: 'email',
                operator: 'send',
                props: { to: 'c@d.example', subject: 'Z', body: 'W' },
              },
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TEMPLATE-003: Action template embeds a full action configuration',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A config with an action template that has a complete action definition
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [
          {
            name: 'log-event',
            action: {
              type: 'analytics',
              operator: 'track',
              props: {
                event: 'system-event',
                properties: { source: 'automation' },
              },
            },
          },
        ],
        automations: [
          {
            name: 'track-workflow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [{ name: 'track', $ref: 'log-event' }],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation references the template
      const response = await request.post('/api/automations/track-workflow/webhook', { data: {} })

      // THEN: The full action configuration from the template is used
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TEMPLATE-004: Action templates can be referenced in automations via $ref',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Multiple automations referencing the same action template
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [
          {
            name: 'shared-notification',
            action: {
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return { notified: true } }' },
            },
          },
        ],
        automations: [
          {
            name: 'workflow-a',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [{ name: 'notify', $ref: 'shared-notification' }],
          },
          {
            name: 'workflow-b',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [{ name: 'notify', $ref: 'shared-notification' }],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both automations are triggered
      const responseA = await request.post('/api/automations/workflow-a/webhook', { data: {} })
      const responseB = await request.post('/api/automations/workflow-b/webhook', { data: {} })

      // THEN: Both resolve the $ref to the same template
      expect(responseA.status()).toBe(200)
      expect(responseB.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-TEMPLATE-005: should refuse action templates that reach each other through $ref, at validate and at start, naming the templates and the step to remove, and start once the cycle is broken',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a help desk whose `escalate-ticket` template pages the on-call
      // through `page-on-call`, which in turn calls `escalate-ticket` back
      const cyclic = helpDesk({ name: 'retry', $ref: 'escalate-ticket' })
      const configPath = await createTempConfigFile(JSON.stringify(cyclic), 'json')
      try {
        // WHEN: the config is checked with `sovrium validate`
        const result = await captureCliCommand('validate', [configPath])
        const output = `${result.stdout}\n${result.stderr}`

        // THEN: it is refused, naming both templates of the cycle and asking
        // for one of the $ref steps to be removed, with no warning left over
        expect(result.exitCode, output).not.toBe(0)
        expect(output).toContain("'escalate-ticket' -> 'page-on-call' -> 'escalate-ticket'")
        expect(output).toContain('Remove one of these $ref steps')
        expect(output).not.toMatch(/Warning:.*reach each other/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // WHEN: the same config is started
      // THEN: the start is refused with the same sentence
      await expect(startServerWithSchema(cyclic)).rejects.toThrow(
        /'escalate-ticket' -> 'page-on-call' -> 'escalate-ticket'[\s\S]*Remove one of these \$ref steps/
      )

      // AND (control): with `page-on-call` running its own step, the app starts
      // and the urgent-ticket automation runs through both templates
      await startServerWithSchema(
        helpDesk({
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { paged: true } }' },
        })
      )
      await createAuthenticatedAdmin()
      const response = await request.post('/api/automations/urgent-ticket/webhook', { data: {} })
      expect(response.status()).toBe(200)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-TEMPLATE-REGRESSION: user can complete full action template workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [
          {
            name: 'shared-action',
            action: {
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return { ok: true } }' },
            },
          },
        ],
        automations: [
          {
            name: 'template-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              { name: 'use', $ref: 'shared-action' },
              respondWithStepOutput('{{steps.use}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-TEMPLATE-001: defines reusable templates', async () => {
        const response = await request.post('/api/automations/template-test/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-TEMPLATE-002: unique names enforced', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            actions: [
              {
                name: 'dup-action',
                action: {
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              },
              {
                name: 'dup-action',
                action: {
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              },
            ],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-ACTION-TEMPLATE-003: embeds full action config', async () => {
        // The template-test automation above already resolves a full action config via $ref
        // Re-trigger to confirm the embedded action executes correctly
        const response = await request.post('/api/automations/template-test/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-TEMPLATE-004: referenced via $ref', async () => {
        // Triggering the automation again validates $ref resolution works
        const response = await request.post('/api/automations/template-test/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-TEMPLATE-005: templates reaching each other through $ref are refused at start', async () => {
        await expect(
          startServerWithSchema(helpDesk({ name: 'retry', $ref: 'escalate-ticket' }))
        ).rejects.toThrow(
          /'escalate-ticket' -> 'page-on-call' -> 'escalate-ticket'[\s\S]*Remove one of these \$ref steps/
        )
      })
    }
  )
})
