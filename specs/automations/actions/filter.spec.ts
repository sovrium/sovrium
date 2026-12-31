/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput, webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures'

/**
 * E2E Tests for Filter Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILTER
 */

/**
 * The reminder shape (APP-AUTOMATION-ACTION-FILTER-CONTINUE-005): a
 * `record/list` step collects the tasks in the status the webhook names, a
 * filter lets the run go on only when that list has rows, and the step after
 * it logs the reminder it would send. The filter reads `{{dueTasks.records}}`,
 * the list itself — not the whole step output `{ record, records }`, which is
 * an object with keys and so a value by the one empty rule even when the list
 * inside it is empty. A reminder sent for an empty list is a logged row.
 */
const reminderThrough = (name: string, reference: string) =>
  ({
    name,
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'dueTasks',
        type: 'record',
        operator: 'list',
        props: {
          table: 'tasks',
          filter: {
            conditions: [{ field: 'status', operator: 'equals', value: '{{trigger.data.status}}' }],
          },
        },
      },
      {
        name: 'onlyWithRows',
        type: 'filter',
        operator: 'continue',
        props: {
          condition: { conditions: [{ field: reference, operator: 'isNotEmpty' }] },
          onFalse: 'stop',
        },
      },
      {
        name: 'logReminder',
        type: 'record',
        operator: 'create',
        props: {
          table: 'reminders_sent',
          data: { automation: name, status: '{{trigger.data.status}}' },
        },
      },
    ],
  }) as const

const REMINDER_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'reminders_sent',
      fields: [
        { id: 1, name: 'automation', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [reminderThrough('remind-by-records', '{{dueTasks.records}}')],
}

/**
 * The plan gate (APP-AUTOMATION-ACTION-FILTER-CONTINUE-006): a signup goes on
 * to be admitted only when its plan is in the list the caller sends — a list
 * that is ONE whole `{{template}}`, so it reaches the filter as a list, not as
 * the text its members join into — and a second gate admits a signup only when
 * its plan is in none of the blocked plans the caller sends. Each admission is
 * a logged row naming the gate and the plan.
 */
const planGate = (name: string, operator: 'in' | 'notIn', listKey: string) =>
  ({
    name,
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'checkPlan',
        type: 'filter',
        operator: 'continue',
        props: {
          condition: {
            conditions: [
              { field: '{{trigger.data.plan}}', operator, value: `{{trigger.data.${listKey}}}` },
            ],
          },
          onFalse: 'stop',
        },
      },
      {
        name: 'admit',
        type: 'record',
        operator: 'create',
        props: { table: 'admissions', data: { gate: name, plan: '{{trigger.data.plan}}' } },
      },
    ],
  }) as const

const PLAN_GATE_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'admissions',
      fields: [
        { id: 1, name: 'gate', type: 'single-line-text' as const },
        { id: 2, name: 'plan', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    planGate('admit-allowed', 'in', 'allowed'),
    planGate('admit-unblocked', 'notIn', 'blocked'),
  ],
}

/** The admissions logged so far, as `gate:plan`, in a stable order. */
const admissionsLogged = async (executeQuery: ExecuteQueryFn): Promise<string[]> => {
  const result = await executeQuery(`SELECT gate, plan FROM admissions ORDER BY gate, plan`)
  return (result.rows as { gate: string; plan: string }[]).map((r) => `${r.gate}:${r.plan}`)
}

/** The plan gate's three signups and the block-list gate's two, in order. */
const ADMISSIONS_EXPECTED = ['admit-allowed:enterprise', 'admit-unblocked:team']

/** The reminders logged so far, as `automation:status`, in a stable order. */
const remindersSent = async (executeQuery: ExecuteQueryFn): Promise<string[]> => {
  const result = await executeQuery(
    `SELECT automation, status FROM reminders_sent ORDER BY automation, status`
  )
  return (result.rows as { automation: string; status: string }[]).map(
    (r) => `${r.automation}:${r.status}`
  )
}

test.describe('US-AUTOMATIONS-ACTIONS-FILTER: Filter Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILTER-CONTINUE-001: Filter action stops or skips based on conditions (run status: skipped)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a filter that stops when the user plan is not premium
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'premium-only-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkPremium',
                type: 'filter',
                operator: 'continue',
                props: {
                  condition: {
                    conditions: [
                      { field: '{{trigger.data.plan}}', operator: 'equals', value: 'premium' },
                    ],
                  },
                  onFalse: 'stop',
                },
              },
              {
                name: 'premiumAction',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { premium: true } }' },
              },
              respondWithStepOutput('{{steps.premiumAction}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A non-premium user triggers the automation
      const response = await request.post('/api/automations/premium-only-flow/webhook', {
        data: { plan: 'free', userId: 'user-123' },
      })

      // THEN: The filter stops the automation and the premium action is not executed.
      // The final response step that would return its output never runs either,
      // so the caller gets the default `{ id, status }` and `body.output` is absent. The skip is verified explicitly via the runs
      // detail endpoint (DEC-021): the premium step's status is 'filtered' (or it
      // doesn't appear in steps[] when execution halts before recording it).
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output).toBeUndefined()
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const premiumStep = detail.steps.find((s: { name: string }) => s.name === 'premiumAction')
      // Either the step is recorded as filtered/skipped, or it never reached the
      // step list because the filter halted before dispatch — both signal a skip.
      expect(
        premiumStep === undefined ||
          premiumStep.status === 'filtered' ||
          premiumStep.status === 'skipped'
      ).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILTER-CONTINUE-002: Filter action evaluates AND/OR condition groups correctly',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a filter using AND condition group
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'and-filter',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkBoth',
                type: 'filter',
                operator: 'continue',
                props: {
                  condition: {
                    logic: 'and',
                    conditions: [
                      { field: '{{trigger.data.status}}', operator: 'equals', value: 'active' },
                      { field: '{{trigger.data.role}}', operator: 'equals', value: 'admin' },
                    ],
                  },
                  onFalse: 'stop',
                },
              },
              {
                name: 'afterFilter',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { passed: true } }' },
              },
              respondWithStepOutput('{{steps.afterFilter}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Only one of the AND conditions is met (status=active, but role=viewer)
      const response = await request.post('/api/automations/and-filter/webhook', {
        data: { status: 'active', role: 'viewer' },
      })

      // THEN: The filter stops because the AND group requires both conditions.
      // afterFilter and the response step after it never run → `body.output` is
      // undefined; verify via runs detail.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output).toBeUndefined()
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const afterFilterStep = detail.steps.find((s: { name: string }) => s.name === 'afterFilter')
      expect(
        afterFilterStep === undefined ||
          afterFilterStep.status === 'filtered' ||
          afterFilterStep.status === 'skipped'
      ).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILTER-CONTINUE-003: Filter logic:or passes when ANY single condition matches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation whose filter uses a condition group declaring
      // `logic: 'or'` over two MUTUALLY-EXCLUSIVE conditions. The condition-group
      // schema (src/domain/models/app/automations/conditions.ts) exposes the
      // combinator as the `logic` key — NOT `operator`. An OR group must pass
      // when EITHER condition matches.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'or-filter',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkEither',
                type: 'filter',
                operator: 'continue',
                props: {
                  condition: {
                    logic: 'or',
                    conditions: [
                      { field: '{{trigger.data.plan}}', operator: 'equals', value: 'premium' },
                      { field: '{{trigger.data.role}}', operator: 'equals', value: 'admin' },
                    ],
                  },
                  onFalse: 'stop',
                },
              },
              {
                name: 'afterFilter',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { passed: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A row matches ONLY the second OR condition (plan=free, role=admin)
      const response = await request.post('/api/automations/or-filter/webhook', {
        data: { plan: 'free', role: 'admin' },
      })

      // THEN: The OR group passes (one condition matched), so the filter does NOT
      // stop — `afterFilter` runs and its output is recorded on the run.
      //
      // The evaluator reads the schema's `logic` key; read as an AND, the group would need both
      // conditions and the run would be skipped.
      expect([200, 202]).toContain(response.status())
      const body = await webhookAnswerWithRunOutput(request, response)
      expect(body.output?.passed).toBe(true)
      expect(body.status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILTER-CONTINUE-004: Filter logic:or stops only when NO condition matches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The same `logic: 'or'` filter. An OR group must STOP only when
      // NEITHER condition matches (the complement of CONTINUE-003).
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'or-filter-stop',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkEither',
                type: 'filter',
                operator: 'continue',
                props: {
                  condition: {
                    logic: 'or',
                    conditions: [
                      { field: '{{trigger.data.plan}}', operator: 'equals', value: 'premium' },
                      { field: '{{trigger.data.role}}', operator: 'equals', value: 'admin' },
                    ],
                  },
                  onFalse: 'stop',
                },
              },
              {
                name: 'afterFilter',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { passed: true } }' },
              },
              respondWithStepOutput('{{steps.afterFilter}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A row matches NEITHER OR condition (plan=free, role=viewer)
      const response = await request.post('/api/automations/or-filter-stop/webhook', {
        data: { plan: 'free', role: 'viewer' },
      })

      // THEN: The OR group is false (no condition matched) → the filter stops → `afterFilter` and
      // the response step never run → output is undefined and the step is filtered. This pins the
      // negative case: an OR group does not always pass.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output).toBeUndefined()
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const afterStep = detail.steps.find((s: { name: string }) => s.name === 'afterFilter')
      expect(
        afterStep === undefined || afterStep.status === 'filtered' || afterStep.status === 'skipped'
      ).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILTER-CONTINUE-005: a filter on a record list stops the run when the list is empty and lets it continue when it has rows, through {{step.records}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: two tasks due today and none overdue, and the reminder of
      // REMINDER_APP, whose filter reads the list
      await startAuthenticatedServerWithSchema(REMINDER_APP)
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tasks (title, status) VALUES ('Send the Dupont quote', 'due'), ('Call the Martin office', 'due')`
      )

      // WHEN: the reminder runs for the overdue tasks, of which there are none
      const emptyRun = await request.post('/api/automations/remind-by-records/webhook', {
        data: { status: 'overdue' },
      })
      expect(emptyRun.status()).toBe(200)

      // THEN: no reminder is logged: the empty list stops the run
      expect(await remindersSent(executeQuery)).toEqual([])

      // WHEN: the reminder runs for the tasks due today
      const fullRun = await request.post('/api/automations/remind-by-records/webhook', {
        data: { status: 'due' },
      })
      expect(fullRun.status()).toBe(200)

      // THEN: exactly one reminder is logged — the positive control that proves
      // the list reached the filter with its rows and the log step can write
      expect(await remindersSent(executeQuery)).toEqual(['remind-by-records:due'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILTER-CONTINUE-006: a filter with operator in or notIn reads a list the request fills through one whole template as a list, and a list holding an object fails the run naming the operator',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the two plan gates of PLAN_GATE_APP, whose lists arrive with
      // the request through one whole `{{template}}` each
      await startAuthenticatedServerWithSchema(PLAN_GATE_APP)
      await createAuthenticatedAdmin()
      const allowed = ['team', 'enterprise']

      // WHEN: three signups reach the allow-list gate: a plan in the list, a
      // plan outside it, and a plan spelt as the text the list's members join
      // into — which is in the list only if the list was turned into text
      for (const plan of ['enterprise', 'free', 'team,enterprise']) {
        const response = await request.post('/api/automations/admit-allowed/webhook', {
          data: { plan, allowed },
        })
        expect(response.status(), plan).toBe(200)
      }

      // AND: two signups reach the block-list gate: a blocked plan and one
      // that is not
      for (const plan of ['free', 'team']) {
        const response = await request.post('/api/automations/admit-unblocked/webhook', {
          data: { plan, blocked: ['free'] },
        })
        expect(response.status(), plan).toBe(200)
      }

      // THEN: only the plan in the allow list and the plan outside the block
      // list were admitted — the list stayed a list
      expect(await admissionsLogged(executeQuery)).toEqual(ADMISSIONS_EXPECTED)

      // WHEN: a caller sends an allow list holding an object instead of values
      const refused = await request.post('/api/automations/admit-allowed/webhook', {
        data: { plan: 'team', allowed: [{ plan: 'team' }, 'enterprise'] },
      })

      // THEN: the run fails rather than guessing, its error names `in` and
      // says the list holds something that is not a plain value, and nobody
      // more is admitted
      expect(refused.status()).toBe(500)
      const body = (await refused.json()) as { id?: string }
      const run = (await (
        await request.get(`/api/automations/runs/${String(body.id)}`)
      ).json()) as { readonly error?: string }
      expect(run.error).toMatch(/\bin\b/)
      expect(run.error).toMatch(/plain values/i)
      expect(await admissionsLogged(executeQuery)).toEqual(ADMISSIONS_EXPECTED)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILTER-CONTINUE-REGRESSION: user can complete full filter action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      test.setTimeout(120_000)

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'filter-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkCondition',
                type: 'filter',
                operator: 'continue',
                props: {
                  condition: {
                    conditions: [
                      { field: '{{trigger.data.allow}}', operator: 'equals', value: 'yes' },
                    ],
                  },
                  onFalse: 'stop',
                },
              },
              {
                name: 'result',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { ok: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILTER-CONTINUE-001: stops on false condition', async () => {
        const response = await request.post('/api/automations/filter-test/webhook', {
          data: { allow: 'no' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-FILTER-CONTINUE-002: evaluates condition groups', async () => {
        const response = await request.post('/api/automations/filter-test/webhook', {
          data: { allow: 'yes' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-FILTER-CONTINUE-003: logic:or passes on any single match', async () => {
        await startAuthenticatedServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'or-filter',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'checkEither',
                  type: 'filter',
                  operator: 'continue',
                  props: {
                    condition: {
                      logic: 'or',
                      conditions: [
                        { field: '{{trigger.data.plan}}', operator: 'equals', value: 'premium' },
                        { field: '{{trigger.data.role}}', operator: 'equals', value: 'admin' },
                      ],
                    },
                    onFalse: 'stop',
                  },
                },
                {
                  name: 'afterFilter',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { passed: true } }' },
                },
                respondWithStepOutput('{{steps.afterFilter}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/or-filter/webhook', {
          data: { plan: 'free', role: 'admin' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.passed).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-FILTER-CONTINUE-004: logic:or stops when none match', async () => {
        const response = await request.post('/api/automations/or-filter/webhook', {
          data: { plan: 'free', role: 'viewer' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toBeUndefined()
      })

      // ── Story 2: APP-AUTOMATION-ACTION-FILTER-CONTINUE-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-FILTER-CONTINUE-REGRESSION-2: a reminder is logged only when its task list has rows', async () => {
          await startAuthenticatedServerWithSchema(REMINDER_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(
            `INSERT INTO tasks (title, status) VALUES ('Send the Dupont quote', 'due'), ('Call the Martin office', 'due')`
          )
        })

        await test.step('APP-AUTOMATION-ACTION-FILTER-CONTINUE-005: an empty list stops the reminder, a full one lets it through', async () => {
          for (const status of ['overdue', 'due']) {
            const response = await request.post('/api/automations/remind-by-records/webhook', {
              data: { status },
            })
            expect(response.status()).toBe(200)
          }
          expect(await remindersSent(executeQuery)).toEqual(['remind-by-records:due'])
        })
      }

      await test.step('APP-AUTOMATION-ACTION-FILTER-CONTINUE-006: in and notIn read a list filled through one whole template as a list, and a list holding an object fails the run', async () => {
        await startAuthenticatedServerWithSchema(PLAN_GATE_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        for (const plan of ['enterprise', 'free', 'team,enterprise']) {
          const response = await request.post('/api/automations/admit-allowed/webhook', {
            data: { plan, allowed: ['team', 'enterprise'] },
          })
          expect(response.status(), plan).toBe(200)
        }
        for (const plan of ['free', 'team']) {
          const response = await request.post('/api/automations/admit-unblocked/webhook', {
            data: { plan, blocked: ['free'] },
          })
          expect(response.status(), plan).toBe(200)
        }
        expect(await admissionsLogged(executeQuery)).toEqual(ADMISSIONS_EXPECTED)
        const refused = await request.post('/api/automations/admit-allowed/webhook', {
          data: { plan: 'team', allowed: [{ plan: 'team' }, 'enterprise'] },
        })
        expect(refused.status()).toBe(500)
        expect(await admissionsLogged(executeQuery)).toEqual(ADMISSIONS_EXPECTED)
      })
    }
  )
})
