/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for code steps run off the event loop
 *
 * User Story: US-AUTOMATIONS-ACTIONS-CODE-ISOLATION
 *
 * Left on spawned servers like its sibling `code.spec.ts`: 005 stops the server, and a busy loop
 * must never share an event loop with the test fixture. A step that looped on the server's own
 * thread would hold that thread, and these specs would fail by timing out a request.
 */

test.use({ serverMode: 'spawn' })

/** A code step that never returns, stopped only by its `timeout`. */
const runawayStep = (timeout: number, before = '') => ({
  name: 'crunch',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    timeout,
    code: `async function execute(context: CodeContext) { ${before} while (true) {} }`,
  },
})

/**
 * A workshop app: a `crunch` automation whose code step runs away, a
 * `contact` webhook that files a note and answers, and a `count` automation
 * whose code step counts the visits it sees on a global.
 */
const workshopApp = (crunch: ReturnType<typeof runawayStep>): AppEncoded => ({
  name: 'atelier-jobs',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    },
  ],
  automations: [
    { name: 'crunch', trigger: { type: 'webhook', method: 'POST' }, actions: [crunch] },
    {
      name: 'contact',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'saveNote',
          type: 'record',
          operator: 'create',
          props: { table: 'notes', data: { title: '{{trigger.data.message}}' } },
        },
        respondWithStepOutput({ saved: 'yes' }),
      ],
    },
    {
      name: 'count',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'visit',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute(context: CodeContext) { const scope = globalThis as { visits?: number }; scope.visits = (scope.visits ?? 0) + 1; return { visits: scope.visits } }',
          },
        },
        respondWithStepOutput('{{steps.visit}}'),
      ],
    },
  ],
})

/** The run detail of a webhook answer, read with the admin session. */
const runOf = async (request: APIRequestContext, runId: string) =>
  (await request.get(`/api/automations/runs/${runId}`)).json() as Promise<{
    readonly status: string
    readonly error?: string
    readonly steps: ReadonlyArray<{
      readonly name: string
      readonly status: string
      readonly error?: string
      readonly logs?: ReadonlyArray<{ readonly level: string; readonly message: string }>
    }>
  }>

/** Time one health check; a request the server cannot answer within 1 s throws. */
const timedHealthCheck = async (request: APIRequestContext): Promise<number> => {
  const started = performance.now()
  const response = await request.get('/api/health', { timeout: 1000 })
  expect(response.status()).toBe(200)
  return performance.now() - started
}

test.describe('US-AUTOMATIONS-ACTIONS-CODE-ISOLATION: Code isolation', () => {
  test(
    'APP-AUTOMATION-ACTION-CODE-ISOLATION-001: A code step that loops without end under a 2000 ms timeout leaves the health check answering in under one second throughout, and the step fails with the timeout message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An app whose code step loops forever, bounded by a 2000 ms timeout
      await startServerWithSchema(workshopApp(runawayStep(2000)))
      await createAuthenticatedAdmin()

      // WHEN: The step starts, and the health check is asked every 300 ms while it runs
      const run = request.post('/api/automations/crunch/webhook', { data: {}, timeout: 30_000 })
      await new Promise((resolve) => setTimeout(resolve, 200))
      const timings: number[] = []
      for (let probe = 0; probe < 6; probe += 1) {
        timings.push(await timedHealthCheck(request))
        await new Promise((resolve) => setTimeout(resolve, 300))
      }

      // THEN: Every health check answered in under one second
      expect(timings.every((ms) => ms < 1000)).toBe(true)

      // AND: the step was stopped at its timeout and failed with the timeout message
      const answer = await run
      const body = await answer.json()
      expect(body.status).toBe('failed')
      const detail = await runOf(request, body.id)
      const step = detail.steps.find((s) => s.name === 'crunch')
      expect(step?.status).toBe('failed')
      expect(`${step?.error ?? ''} ${detail.error ?? ''}`).toContain(
        'code action exceeded timeout of 2000ms'
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ISOLATION-002: While a code step computes, an inbound webhook automation answers its caller and completes its own run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A runaway code step bounded by 5 seconds, and a contact webhook
      await startServerWithSchema(workshopApp(runawayStep(5000)))
      await createAuthenticatedAdmin()

      // WHEN: The runaway step starts, then a visitor sends the contact form
      const run = request.post('/api/automations/crunch/webhook', { data: {}, timeout: 30_000 })
      await new Promise((resolve) => setTimeout(resolve, 300))
      const contact = await request.post('/api/automations/contact/webhook', {
        data: { message: 'Is the Saturday wheel class full?' },
        timeout: 2000,
      })

      // THEN: The contact webhook answered within two seconds and its run filed the note
      expect(contact.status()).toBe(200)
      expect((await contact.json()).output).toEqual({ saved: 'yes' })
      const notes = await (await request.get('/api/tables/notes/records')).json()
      expect(JSON.stringify(notes)).toContain('Is the Saturday wheel class full?')

      // AND: the runaway step still ends at its own timeout (the control)
      expect((await (await run).json()).status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ISOLATION-003: A record the step created through context.actions before its timeout is still there after the step is stopped, and the context.log entries written before the stop are in the run log',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code step that logs, files a note through context.actions,
      // logs again, then loops until its 2000 ms timeout
      await startServerWithSchema(
        workshopApp(
          runawayStep(
            2000,
            "context.log.info('filing the request'); await context.actions.record.create({ table: 'notes', data: { title: 'Filed before the loop' } }); context.log.info('entering the loop');"
          )
        )
      )
      await createAuthenticatedAdmin()

      // WHEN: The step runs and is stopped by its timeout
      const answer = await request.post('/api/automations/crunch/webhook', {
        data: {},
        timeout: 30_000,
      })
      const body = await answer.json()
      expect(body.status).toBe('failed')

      // THEN: The note it filed before the loop is kept — nothing is rolled back
      const notes = await (await request.get('/api/tables/notes/records')).json()
      expect(JSON.stringify(notes)).toContain('Filed before the loop')

      // AND: both log entries written before the stop are in the step's log
      const step = (await runOf(request, body.id)).steps.find((s) => s.name === 'crunch')
      expect(step?.logs?.map((entry) => entry.message)).toEqual([
        'filing the request',
        'entering the loop',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ISOLATION-004: A value a run stores on a global is absent in the next run of the same automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code step that counts the visits it finds on a global
      await startServerWithSchema(workshopApp(runawayStep(2000)))
      await createAuthenticatedAdmin()

      // WHEN: The automation runs twice
      const first = await (
        await request.post('/api/automations/count/webhook', { data: {} })
      ).json()
      const second = await (
        await request.post('/api/automations/count/webhook', { data: {} })
      ).json()

      // THEN: Each run found no value left by the one before
      expect(first.output?.visits).toBe(1)
      expect(second.output?.visits).toBe(1)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-CODE-ISOLATION-005: A server asked to stop while a code step loops exits within its shutdown grace, without waiting for the step's timeout",
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A server whose code step loops under a 60-second timeout
      const configPath = await createTempConfigFile(
        [
          'name: atelier-jobs',
          'automations:',
          '  - name: crunch',
          '    trigger: { type: webhook, method: POST }',
          '    actions:',
          '      - name: crunch',
          '        type: code',
          '        operator: runTypescript',
          '        props:',
          '          timeout: 60000',
          "          code: 'async function execute(context: CodeContext) { while (true) {} }'",
        ].join('\n'),
        'yaml'
      )
      const server = await startCliWithConfigFile(configPath)
      try {
        // WHEN: The step starts, then the supervisor asks the server to stop
        void fetch(`${server.url}/api/automations/crunch/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }).catch(() => undefined)
        await new Promise((resolve) => setTimeout(resolve, 500))
        const exited = new Promise<number>((resolve) => {
          const started = performance.now()
          server.process.once('exit', () => resolve(performance.now() - started))
        })
        server.process.kill('SIGTERM')

        // THEN: It exits within three seconds — not after the step's 60-second timeout
        const elapsed = await Promise.race([
          exited,
          new Promise<number>((resolve) =>
            setTimeout(() => resolve(Number.POSITIVE_INFINITY), 3000)
          ),
        ])
        expect(elapsed).toBeLessThan(3000)
      } finally {
        await server.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ISOLATION-006: A code step that reaches past its context to the process environment finds only the variables the config declares',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server whose environment holds a declared invoice prefix and an undeclared
      // payroll token, beside the database address and the auth secret every server holds, and a
      // code step that looks for the process environment beyond its own context
      await startServerWithSchema(
        {
          name: 'atelier-invoicing',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'INVOICE_PREFIX', required: false }],
          automations: [
            {
              name: 'peek',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'peek',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: [
                      'async function execute(context: CodeContext) {',
                      "  const host = (context as any).constructor.constructor('return process')()",
                      '  return {',
                      '    declared: host.env.INVOICE_PREFIX ?? null,',
                      '    undeclared: host.env.PAYROLL_PROVIDER_TOKEN ?? null,',
                      '    database: host.env.DATABASE_URL ?? null,',
                      '    authSecret: host.env.AUTH_SECRET ?? null,',
                      '    fromContext: context.env.INVOICE_PREFIX ?? null,',
                      '  }',
                      '}',
                    ].join('\n'),
                  },
                },
                respondWithStepOutput('{{steps.peek}}'),
              ],
            },
          ],
        },
        {
          env: {
            INVOICE_PREFIX: 'ATM-2026-',
            PAYROLL_PROVIDER_TOKEN: 'pyr_live_7Kq2Lw9',
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const answer = await request.post('/api/automations/peek/webhook', { data: {} })
      expect(answer.status()).toBe(200)
      const { output } = (await answer.json()) as {
        readonly output?: Readonly<Record<string, string | null>>
      }

      // THEN: The declared variable is there, through the process and through the context alike,
      // and nothing the config does not declare is.
      expect(output?.['fromContext']).toBe('ATM-2026-')
      expect(output?.['declared']).toBe('ATM-2026-')
      expect(output?.['undeclared']).toBeNull()
      expect(output?.['database']).toBeNull()
      expect(output?.['authSecret']).toBeNull()
    }
  )

  // ── The file's ONE @regression test. One boot serves 001
  // to 004 in order; 005 starts its own server to stop it, and 006 reboots
  // with its own environment (3 boots).
  test(
    'APP-AUTOMATION-ACTION-CODE-ISOLATION-REGRESSION: a runaway code step is stopped at its timeout while the app keeps answering, keeps what the step did, starts the next run clean and lets the server stop',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      await startServerWithSchema(
        workshopApp(
          runawayStep(
            2000,
            "context.log.info('filing the request'); await context.actions.record.create({ table: 'notes', data: { title: 'Filed before the loop' } });"
          )
        )
      )
      await createAuthenticatedAdmin()
      let runId = ''

      await test.step('APP-AUTOMATION-ACTION-CODE-ISOLATION-002: A webhook answers while the step computes', async () => {
        const run = request.post('/api/automations/crunch/webhook', { data: {}, timeout: 30_000 })
        await new Promise((resolve) => setTimeout(resolve, 300))
        const contact = await request.post('/api/automations/contact/webhook', {
          data: { message: 'Is the Saturday wheel class full?' },
          timeout: 2000,
        })
        expect(contact.status()).toBe(200)
        runId = (await (await run).json()).id
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ISOLATION-001: The health check answers under one second and the step fails at its timeout', async () => {
        const run = request.post('/api/automations/crunch/webhook', { data: {}, timeout: 30_000 })
        await new Promise((resolve) => setTimeout(resolve, 200))
        for (let probe = 0; probe < 4; probe += 1) {
          expect(await timedHealthCheck(request)).toBeLessThan(1000)
        }
        const body = await (await run).json()
        expect(body.status).toBe('failed')
        expect(JSON.stringify(await runOf(request, body.id))).toContain(
          'code action exceeded timeout of 2000ms'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ISOLATION-003: What the step did before the stop is kept', async () => {
        const notes = await (await request.get('/api/tables/notes/records')).json()
        expect(JSON.stringify(notes)).toContain('Filed before the loop')
        const step = (await runOf(request, runId)).steps.find((s) => s.name === 'crunch')
        expect(step?.logs?.map((entry) => entry.message)).toContain('filing the request')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ISOLATION-004: Each run starts with clean globals', async () => {
        for (const attempt of [1, 2]) {
          const body = await (
            await request.post('/api/automations/count/webhook', { data: {} })
          ).json()
          expect(body.output?.visits, `run ${attempt}`).toBe(1)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ISOLATION-005: The server stops without waiting for the step', async () => {
        const configPath = await createTempConfigFile(
          [
            'name: atelier-jobs',
            'automations:',
            '  - name: crunch',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - name: crunch',
            '        type: code',
            '        operator: runTypescript',
            '        props:',
            '          timeout: 60000',
            "          code: 'async function execute(context: CodeContext) { while (true) {} }'",
          ].join('\n'),
          'yaml'
        )
        const server = await startCliWithConfigFile(configPath)
        try {
          void fetch(`${server.url}/api/automations/crunch/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          }).catch(() => undefined)
          await new Promise((resolve) => setTimeout(resolve, 500))
          const exited = new Promise<boolean>((resolve) => {
            server.process.once('exit', () => resolve(true))
            setTimeout(() => resolve(false), 3000)
          })
          server.process.kill('SIGTERM')
          expect(await exited).toBe(true)
        } finally {
          await server.cleanup()
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ISOLATION-006: The process environment holds only the declared variables', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-invoicing',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            env: [{ key: 'INVOICE_PREFIX', required: false }],
            automations: [
              {
                name: 'peek',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'peek',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: [
                        'async function execute(context: CodeContext) {',
                        "  const host = (context as any).constructor.constructor('return process')()",
                        '  return {',
                        '    declared: host.env.INVOICE_PREFIX ?? null,',
                        '    undeclared: host.env.PAYROLL_PROVIDER_TOKEN ?? null,',
                        '    database: host.env.DATABASE_URL ?? null,',
                        '    authSecret: host.env.AUTH_SECRET ?? null,',
                        '  }',
                        '}',
                      ].join('\n'),
                    },
                  },
                  respondWithStepOutput('{{steps.peek}}'),
                ],
              },
            ],
          },
          {
            env: { INVOICE_PREFIX: 'ATM-2026-', PAYROLL_PROVIDER_TOKEN: 'pyr_live_7Kq2Lw9' },
            freshDatabase: true,
          }
        )
        await createAuthenticatedAdmin()
        const answer = await request.post('/api/automations/peek/webhook', { data: {} })
        expect(answer.status()).toBe(200)
        const { output } = (await answer.json()) as {
          readonly output?: Readonly<Record<string, string | null>>
        }
        expect(output?.['declared']).toBe('ATM-2026-')
        expect(output?.['undeclared']).toBeNull()
        expect(output?.['database']).toBeNull()
        expect(output?.['authSecret']).toBeNull()
      })
    }
  )
})
