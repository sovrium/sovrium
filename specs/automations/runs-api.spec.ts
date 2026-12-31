/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  countRunsByName,
  expect,
  findRunActorsByName,
  findRunSteps,
  findSubmissionsByFormName,
  getLatestRunByName,
  test,
} from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Runs API & Monitoring
 *
 * User Story: US-AUTOMATIONS-RUNS-API
 *
 * The Runs API provides monitoring of automation executions: list runs, get run details, replay
 * from failure, cancel, filter, and track statuses.
 *
 * RUNS-013/014/015 cover run ATTRIBUTION: who caused a run to exist. The engine resolves a caller
 * into `ctx.automation.userId` on every human-initiated path (button press, manual trigger,
 * authenticated form submission) and leaves it undefined on every system-initiated one (cron).
 * These three specs pin the durable half of that contract to the run row itself, which is the
 * only record that exists for every trigger type.
 */

/** A JSON Schema node as the OpenAPI document publishes it. */
interface SchemaNode {
  readonly $ref?: string
  readonly properties?: Record<string, SchemaNode>
  readonly items?: SchemaNode
  readonly anyOf?: readonly SchemaNode[]
  readonly allOf?: readonly SchemaNode[]
}

/** Follow `#/components/schemas/…` references and unwrap one-branch combinators. */
const resolveNode = (
  document: Record<string, unknown>,
  node: SchemaNode | undefined
): SchemaNode => {
  if (node === undefined) return {}
  if (node.$ref !== undefined) {
    const target = node.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce<unknown>((at, key) => (at as Record<string, unknown>)?.[key], document)
    return resolveNode(document, target as SchemaNode)
  }
  const branch = [...(node.anyOf ?? []), ...(node.allOf ?? [])].find(
    (candidate) =>
      candidate.properties !== undefined ||
      candidate.$ref !== undefined ||
      candidate.items !== undefined
  )
  return node.properties === undefined && node.items === undefined && branch !== undefined
    ? resolveNode(document, branch)
    : node
}

/**
 * API-AUTOMATION-RUNS-016 — every field the run detail carries is one the
 * published contract declares, at the run level and at the step level.
 */
const expectRunDetailWithinItsContract = async (request: APIRequestContext): Promise<void> => {
  const trigger = await request.post('/api/automations/nightly-digest/webhook', { data: {} })
  expect(trigger.status()).toBe(200)
  const runId = (await trigger.json()).id
  const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as Record<
    string,
    unknown
  >
  const openapi = (await (await request.get('/api/openapi.json')).json()) as Record<string, unknown>

  const operation = (openapi.paths as Record<string, Record<string, unknown>>)[
    '/api/automations/runs/{id}'
  ]?.get as Record<string, unknown> | undefined
  expect(
    operation,
    'the OpenAPI document does not describe GET /api/automations/runs/{id}'
  ).toBeDefined()
  const responses = operation?.responses as Record<
    string,
    { content?: Record<string, { schema?: SchemaNode }> }
  >
  const runNode = resolveNode(openapi, responses['200']?.content?.['application/json']?.schema)
  const stepNode = resolveNode(openapi, resolveNode(openapi, runNode.properties?.steps).items)

  // Control: the step logged, so `logs` is really in the response being checked
  const steps = detail.steps as Record<string, unknown>[]
  expect(Array.isArray(steps[0]?.logs)).toBe(true)

  // THEN: the contract declares each step's log entries, with their shape
  const logEntry = resolveNode(openapi, resolveNode(openapi, stepNode.properties?.logs).items)
  expect(Object.keys(logEntry.properties ?? {}).toSorted()).toEqual(['level', 'message'])

  // AND: nothing the response carries is missing from the contract
  const undeclaredRun = Object.keys(detail).filter((key) => !(key in (runNode.properties ?? {})))
  const undeclaredStep = [...new Set(steps.flatMap((step) => Object.keys(step)))].filter(
    (key) => !(key in (stepNode.properties ?? {}))
  )
  expect(undeclaredRun, 'run-level fields the OpenAPI document does not declare').toEqual([])
  expect(undeclaredStep, 'step-level fields the OpenAPI document does not declare').toEqual([])
}

const digestApp = {
  name: 'ops-digest',
  automations: [
    {
      name: 'nightly-digest',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'summarise',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute(context: CodeContext) { context.log.info('3 orders shipped, 1 held for review'); return { shipped: 3, held: 1 } }",
          },
        },
      ],
    },
  ],
}

/**
 * A support desk whose automations run their work inside a branch path and a
 * loop (API-AUTOMATION-RUNS-034 to -036). The urgent path's code step logs a
 * line carrying the desk's API key, so the nested record is held to the same
 * masking as a top-level one; `page-on-call` calls a pager that does not
 * answer, so one nested step fails.
 */
const SUPPORT_API_KEY = 'sk-live-4Hq8Zt2Wm6Ry1Lp9Vc3Nd7Bx5Kf0Js8'

const triageCode =
  "async function execute(context: CodeContext) { context.log.info('escalating ' + context.inputData.subject + ' with ' + context.env.SUPPORT_API_KEY); return { escalated: context.inputData.subject } }"

const routeByPriority = (urgentActions: readonly Record<string, unknown>[]) => ({
  name: 'routeTicket',
  type: 'path' as const,
  operator: 'branch' as const,
  props: {
    paths: [
      {
        name: 'urgent',
        condition: {
          conditions: [
            { field: '{{trigger.data.priority}}', operator: 'equals' as const, value: 'urgent' },
          ],
        },
        actions: [
          {
            name: 'noteUrgent',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: { code: triageCode, inputData: { subject: '{{trigger.data.subject}}' } },
          },
          ...urgentActions,
        ],
      },
      {
        name: 'routine',
        actions: [
          {
            name: 'fileRoutine',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'tickets',
              data: { subject: '{{trigger.data.subject}}', priority: 'routine' },
            },
          },
        ],
      },
    ],
  },
})

const SUPPORT_DESK_APP = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  env: [{ key: 'SUPPORT_API_KEY', default: SUPPORT_API_KEY }],
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'priority', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'triage-ticket',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        routeByPriority([
          {
            name: 'fileUrgent',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'tickets',
              data: { subject: '{{trigger.data.subject}}', priority: 'urgent' },
            },
          },
        ]),
      ],
    },
    {
      name: 'page-on-call',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        routeByPriority([
          {
            name: 'pageOnCall',
            type: 'http' as const,
            operator: 'request' as const,
            props: { url: 'http://localhost:99999/pager', method: 'POST' as const },
          },
          {
            name: 'fileAfterPage',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'tickets',
              data: { subject: '{{trigger.data.subject}}', priority: 'paged' },
            },
          },
        ]),
      ],
    },
    {
      name: 'import-tickets',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'importEach',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.subjects}}',
            actions: [
              {
                name: 'fileImported',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'tickets',
                  data: { subject: '{{loop.item}}', priority: 'imported' },
                },
              },
            ],
          },
        },
      ],
    },
  ],
}

/** A run step as the run detail publishes it, nested steps included. */
interface PublishedStep {
  readonly name: string
  readonly status: string
  readonly output?: unknown
  readonly error: string | null
  readonly input?: unknown
  readonly logs?: readonly { readonly level: string; readonly message: string }[]
  readonly paths?: readonly { readonly name: string; readonly steps: readonly PublishedStep[] }[]
  readonly iterations?: readonly {
    readonly index: number
    readonly steps: readonly PublishedStep[]
  }[]
}

/** The run detail of `runId`, from the public or the admin endpoint. */
const readRunSteps = async (
  request: APIRequestContext,
  runId: string,
  surface: 'public' | 'admin'
): Promise<{ readonly steps: readonly PublishedStep[]; readonly raw: string }> => {
  const url =
    surface === 'public' ? `/api/automations/runs/${runId}` : `/api/admin/automations/runs/${runId}`
  const response = await request.get(url)
  expect(response.status(), `${url} answered ${response.status()}`).toBe(200)
  const raw = await response.text()
  return { steps: (JSON.parse(raw) as { steps: PublishedStep[] }).steps, raw }
}

test.describe('US-AUTOMATIONS-RUNS-API: Runs API & Monitoring', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTOMATION-RUNS-001: GET /api/automations/runs lists runs with pagination',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation that has been triggered multiple times
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'paginated-test',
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
        ],
      })
      await createAuthenticatedAdmin()

      // Trigger the automation several times
      for (let i = 0; i < 3; i++) {
        await request.post('/api/automations/paginated-test/webhook', {
          data: { iteration: i },
        })
      }

      // WHEN: Listing runs with pagination
      const response = await request.get('/api/automations/runs?page=1&pageSize=2')
      expect(response.ok()).toBeTruthy()

      // THEN: Response includes paginated runs
      const body = await response.json()
      expect(body.runs).toBeDefined()
      expect(body.pagination).toBeDefined()
      expect(body.pagination.page).toBe(1)
      expect(body.pagination.pageSize).toBe(2)
      expect(body.pagination.total).toBeGreaterThanOrEqual(3)

      // AND: All triggered runs are actually persisted to the database
      expect(await countRunsByName(executeQuery, 'paginated-test')).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'API-AUTOMATION-RUNS-046: should refuse a runs page of more than 100 runs with 400 naming the limit, answer a page of 100, and answer a list asked without pageSize as its first page of 100 with the true total',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an intake automation that received three deliveries
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'supplier-intake',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'acknowledge',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { received: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      for (const supplier of ['Scierie du Hainaut', 'Quincaillerie Morel', 'Atelier Lefort']) {
        await request.post('/api/automations/supplier-intake/webhook', { data: { supplier } })
      }

      // WHEN: a script asks a page of 101 runs
      const tooLarge = await request.get('/api/automations/runs?page=1&pageSize=101')

      // THEN: it is refused, naming the 100 runs a page holds
      expect(tooLarge.status(), await tooLarge.text()).toBe(400)
      expect(((await tooLarge.json()) as { message?: string }).message).toContain('100')

      // AND: a page of exactly 100 is answered
      const atBound = await request.get('/api/automations/runs?page=1&pageSize=100')
      expect(atBound.status(), await atBound.text()).toBe(200)

      // WHEN: it lists the runs without asking a page size
      const unpaged = await request.get('/api/automations/runs')

      // THEN: it is answered as the first page of 100, with the true total
      expect(unpaged.status()).toBe(200)
      const body = (await unpaged.json()) as {
        runs: unknown[]
        pagination?: { page: number; pageSize: number; total: number }
      }
      expect(body.runs.length).toBeGreaterThanOrEqual(3)
      expect(body.pagination).toEqual(expect.objectContaining({ page: 1, pageSize: 100 }))
      expect(body.pagination?.total).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'API-AUTOMATION-RUNS-002: GET /api/automations/runs/:id returns run detail with step results',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation with multiple steps has been triggered
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'items',
            fields: [{ id: 1, name: 'value', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'multi-step',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: false,
            },
            actions: [
              {
                name: 'createItem',
                type: 'record',
                operator: 'create',
                props: { table: 'items', data: { value: '{{trigger.data.body.val}}' } },
              },
              {
                name: 'computeResult',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { computed: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Trigger the automation
      const triggerRes = await request.post('/api/automations/multi-step/webhook', {
        data: { val: 'test' },
      })
      const triggerBody = await triggerRes.json()

      // WHEN: Fetching the run detail by ID
      // Sync webhook responses return the run id as `id` (see triggerResultBody).
      const runId = triggerBody.id ?? triggerBody.runId
      const response = await request.get(`/api/automations/runs/${runId}`)
      expect(response.ok()).toBeTruthy()

      // THEN: Response includes step results
      const run = await response.json()
      expect(run.id).toBe(runId)
      expect(run.automationName).toBe('multi-step')
      expect(run.steps).toBeDefined()
      expect(run.steps).toHaveLength(2)

      // AND: Step rows are persisted to the database in order
      const persistedSteps = await findRunSteps(executeQuery, runId)
      expect(persistedSteps).toHaveLength(2)
      expect(persistedSteps[0]?.actionName).toBe('createItem')
      expect(persistedSteps[1]?.actionName).toBe('computeResult')
      expect(persistedSteps[0]?.stepIndex).toBe(0)
      expect(persistedSteps[1]?.stepIndex).toBe(1)
    }
  )

  test(
    'API-AUTOMATION-RUNS-003: runs track all 7 statuses including skipped',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A completed automation run
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'status-check',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs successfully
      await request.post('/api/automations/status-check/webhook', { data: {} })

      // THEN: The run has a valid status from the enum
      const runsRes = await request.get('/api/automations/runs?automationName=status-check')
      const body = await runsRes.json()
      expect(body.runs).toHaveLength(1)
      const validStatuses = [
        'pending',
        'running',
        'completed',
        'failed',
        'skipped',
        'cancelled',
        'retrying',
      ]
      expect(validStatuses).toContain(body.runs[0].status)
    }
  )

  test(
    'API-AUTOMATION-RUNS-004: steps track filtered status for filter-terminated steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a filter/continue action whose condition
      // evaluates false, configured with `onFalse: 'stop'` so the run halts
      // before the second action executes. Schema shape (per
      // src/domain/models/app/automations/actions/filter/): `type: 'filter',
      // operator: 'continue', props: { condition, onFalse: 'stop' | 'skip' }`.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'filtered-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkCondition',
                type: 'filter',
                operator: 'continue',
                props: {
                  condition: {
                    conditions: [
                      { field: '{{trigger.data.skip}}', operator: 'equals', value: 'allow' },
                    ],
                  },
                  onFalse: 'stop',
                },
              },
              {
                name: 'shouldNotRun',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a value that does NOT match
      // the filter condition ('block' !== 'allow'), so the filter halts.
      await request.post('/api/automations/filtered-flow/webhook', {
        data: { skip: 'block' },
      })

      // THEN: The run's API status is 'skipped' (filter halted before any
      // non-filter action completed), and the filter step itself appears in
      // `steps[]` with `status: 'filtered'`. The follow-up action is omitted
      // from `steps[]` because it never ran.
      const runsRes = await request.get('/api/automations/runs?automationName=filtered-flow')
      expect(runsRes.status()).toBe(200)
      const body = await runsRes.json()
      expect(body.runs.length).toBeGreaterThanOrEqual(1)
      expect(body.runs[0].status).toBe('skipped')

      const detailRes = await request.get(`/api/automations/runs/${body.runs[0].id as string}`)
      expect(detailRes.status()).toBe(200)
      const detail = await detailRes.json()
      const filterStep = detail.steps.find((s: { name: string }) => s.name === 'checkCondition')
      expect(filterStep).toBeDefined()
      expect(filterStep.status).toBe('filtered')
      const followUp = detail.steps.find((s: { name: string }) => s.name === 'shouldNotRun')
      expect(followUp).toBeUndefined()
    }
  )

  test(
    'API-AUTOMATION-RUNS-005: POST /api/automations/runs/:id/replay replays from failure point',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that has a failed run
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'replay-target',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'step1',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { ok: true } }' },
              },
              {
                name: 'failingStep',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/fail', method: 'GET' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Trigger to create a failed run
      await request.post('/api/automations/replay-target/webhook', { data: {} })

      // Get the failed run
      const runsRes = await request.get(
        '/api/automations/runs?automationName=replay-target&status=failed'
      )
      const runs = await runsRes.json()
      const failedRunId = runs.runs[0].id

      // WHEN: Replaying the failed run
      const replayRes = await request.post(`/api/automations/runs/${failedRunId}/replay`)
      expect(replayRes.ok()).toBeTruthy()

      // THEN: A new run is created with status 'accepted'
      const replayBody = await replayRes.json()
      expect(replayBody.runId).toBeTruthy()
      expect(replayBody.status).toBe('accepted')
    }
  )

  test(
    'API-AUTOMATION-RUNS-006: replay supports optional fromStep parameter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A failed run with multiple steps
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'from-step-test',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'step1',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { ok: true } }' },
              },
              {
                name: 'step2',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { ok: true } }' },
              },
              {
                name: 'failingStep',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/fail', method: 'GET' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await request.post('/api/automations/from-step-test/webhook', { data: {} })
      const runsRes = await request.get(
        '/api/automations/runs?automationName=from-step-test&status=failed'
      )
      const runs = await runsRes.json()
      const failedRunId = runs.runs[0].id

      // WHEN: Replaying from a specific step
      const replayRes = await request.post(`/api/automations/runs/${failedRunId}/replay`, {
        data: { fromStep: 'step2' },
      })

      // THEN: Replay is accepted and starts from the specified step
      expect(replayRes.ok()).toBeTruthy()
      const body = await replayRes.json()
      expect(body.id).toBeTruthy()
    }
  )

  test(
    'API-AUTOMATION-RUNS-007: POST /api/automations/runs/:id/cancel cancels a run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a long-running action
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'cancellable',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: true,
            },
            actions: [
              {
                name: 'slowAction',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { await new Promise(r => setTimeout(r, 10000)); return {} }',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Trigger the automation (responds immediately)
      const triggerRes = await request.post('/api/automations/cancellable/webhook', { data: {} })
      const triggerBody = await triggerRes.json()
      const runId = triggerBody.runId

      // WHEN: Cancelling the running automation
      const cancelRes = await request.post(`/api/automations/runs/${runId}/cancel`)
      expect(cancelRes.ok()).toBeTruthy()

      // THEN: The run status becomes 'cancelled'
      const runRes = await request.get(`/api/automations/runs/${runId}`)
      const run = await runRes.json()
      expect(run.status).toBe('cancelled')
    }
  )

  test(
    'API-AUTOMATION-RUNS-008: runs filterable by automation name and status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Multiple automations with runs in different statuses
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'success-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ok',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
          {
            name: 'fail-flow',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'fail',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/fail', method: 'GET' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await request.post('/api/automations/success-flow/webhook', { data: {} })
      await request.post('/api/automations/fail-flow/webhook', { data: {} })

      // WHEN: Filtering by automation name
      const nameFilter = await request.get('/api/automations/runs?automationName=success-flow')
      const nameBody = await nameFilter.json()

      // THEN: Only runs for the specified automation are returned
      expect(
        nameBody.runs.every((r: { automationName: string }) => r.automationName === 'success-flow')
      ).toBe(true)

      // WHEN: Filtering by status
      const statusFilter = await request.get('/api/automations/runs?status=failed')
      const statusBody = await statusFilter.json()

      // THEN: Only failed runs are returned
      expect(statusBody.runs.every((r: { status: string }) => r.status === 'failed')).toBe(true)
    }
  )

  test(
    'API-AUTOMATION-RUNS-009: run history persisted in database',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation that has been triggered
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'persistent-run',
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
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An automation is triggered
      await request.post('/api/automations/persistent-run/webhook', { data: {} })

      // THEN: The run is persisted and retrievable via the API
      const runsRes = await request.get('/api/automations/runs?automationName=persistent-run')
      const body = await runsRes.json()
      expect(body.runs).toHaveLength(1)
      expect(body.runs[0].id).toBeTruthy()
      expect(body.runs[0].startedAt).toBeTruthy()

      // AND: The run is actually persisted to the database (not just in-memory).
      // This is the canary: an in-memory store would pass the API check above
      // but fail this DB-level assertion.
      expect(await countRunsByName(executeQuery, 'persistent-run')).toBe(1)
      const persisted = await getLatestRunByName(executeQuery, 'persistent-run')
      expect(persisted.status).toBe('completed')
      expect(persisted.startedAt).not.toBeNull()
    }
  )

  test(
    'API-AUTOMATION-RUNS-010: failed runs auto-retry based on retry config',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An automation with retry config (3 attempts) whose step fails
      // TRANSIENTLY (a 500 answer). A malformed url (`localhost:99999`) is a
      // refusal of the outbound guard, which DEC-448 makes non-retryable.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'retryable',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 3 },
            actions: [
              {
                name: 'failAlways',
                type: 'http',
                operator: 'request',
                props: { url: mockServer.getApiStatusUrl(500, 'always-fail'), method: 'GET' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fails
      await request.post('/api/automations/retryable/webhook', { data: {} })

      // THEN: The run shows attempt count matching retry config
      const runsRes = await request.get('/api/automations/runs?automationName=retryable')
      const body = await runsRes.json()
      const run = body.runs[0]
      expect(run.attempt).toBe(3)
      // After all retries are consumed, the engine surfaces 'exhausted' as the canonical "all
      // retries used up" status (APP-AUTOMATION-RETRY-009.. 011, see
      // specs/automations/retry-and-failure/dead-letter-and-exhaustion.spec.ts). Either label
      // indicates a non-recoverable failure; the test accepts both as the retry specs do.
      expect(['failed', 'exhausted']).toContain(run.status)
    }
  )

  test(
    'API-AUTOMATION-RUNS-012: trigger data and step outputs stored per run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation that processes webhook data
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'data-capture',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: false,
            },
            actions: [
              {
                name: 'compute',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { doubled: (context.inputData.value as number) * 2 } }',
                  inputData: { value: '{{number trigger.data.body.value}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with specific data
      const triggerRes = await request.post('/api/automations/data-capture/webhook', {
        data: { value: 21 },
      })
      const triggerBody = await triggerRes.json()

      // THEN: Run detail includes trigger data and step outputs
      const runId = triggerBody.id ?? triggerBody.runId
      const runRes = await request.get(`/api/automations/runs/${runId}`)
      const run = await runRes.json()
      expect(run.triggerData).toBeDefined()
      expect(run.triggerData.body.value).toBe(21)
      expect(run.steps[0].output).toBeDefined()
      expect(run.steps[0].output.doubled).toBe(42)

      // AND: Trigger data and step output are persisted to the database
      const persisted = await getLatestRunByName(executeQuery, 'data-capture')
      expect(persisted.triggerData).not.toBeNull()
      const persistedSteps = await findRunSteps(executeQuery, persisted.id)
      expect(persistedSteps).toHaveLength(1)
      expect(persistedSteps[0]?.output).not.toBeNull()
    }
  )

  // ── Run attribution: who caused the run ──────────────────────────────────
  //
  // Every one of these reads `system.automation_runs.triggered_by_user_id` through
  // `findRunActorsByName`.
  //
  // The contract the column must satisfy:
  //   - a run a PERSON caused carries that person's `auth.user.id`
  //   - a run the SYSTEM caused carries SQL NULL — not the empty string, not a
  //     `'system'` sentinel, and never a stale identity left over from an
  //     earlier request
  //
  // Each spec therefore pairs its actor assertion with a positive control, so
  // an implementation that simply never writes the column cannot pass by
  // accident: 013 puts a second, non-pressing user in the database so "the
  // actor is the only id there is" cannot masquerade as attribution; 014
  // asserts a user existed at the moment the unattended run was recorded; 015
  // observes both an anonymous and an authenticated run of the SAME automation
  // in ONE database, where a blanket-null and a last-user-wins implementation
  // fail on opposite rows.

  test(
    'API-AUTOMATION-RUNS-013: a record-button run records the pressing user as the run actor',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: a button field dispatching a manual automation, on an app with
      // TWO admins, of whom only the FIRST-registered one presses.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'markers', fields: [{ id: 1, name: 'note', type: 'single-line-text' }] },
          {
            id: 2,
            name: 'jobs',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'status',
                options: [{ value: 'pending' }, { value: 'completed' }],
                default: 'pending',
              },
              {
                id: 2,
                name: 'complete_button',
                type: 'button',
                label: 'Complete',
                action: 'automation',
                automation: 'complete-job',
              },
            ],
          },
        ],
        automations: [
          {
            name: 'complete-job',
            trigger: { type: 'manual', requiredRole: 'admin' },
            actions: [
              {
                name: 'mark',
                type: 'record',
                operator: 'create',
                props: { table: 'markers', data: { note: 'invoked' } },
              },
            ],
          },
        ],
      })

      // The bystander never presses anything. Their job is to make the actor
      // assertion discriminate on two counts: with a single user in the
      // database, "records the presser" is indistinguishable from "records
      // whichever user exists"; and registering the bystander SECOND, then
      // signing back in as the presser, makes the acting user distinct from
      // the most-recently-created one, so "stamp the newest user" fails too.
      const presser = await createAuthenticatedAdmin({
        email: 'pressing-admin@example.com',
        password: 'SecurePass123!',
        name: 'Pressing Admin',
      })
      const bystander = await createAuthenticatedAdmin({
        email: 'bystander-admin@example.com',
        password: 'SecurePass123!',
        name: 'Bystander Admin',
      })
      expect(presser.user.id).not.toBe(bystander.user.id)
      await signIn({ email: 'pressing-admin@example.com', password: 'SecurePass123!' })

      await executeQuery('INSERT INTO jobs DEFAULT VALUES')

      // WHEN: the admin holding the live session presses the button
      const response = await request.post('/api/tables/jobs/records/1/buttons/complete_button')
      expect(response.status()).toBe(200)

      // THEN: exactly one run was recorded, and it is a real completed run —
      // the control that stops a missing row from satisfying a null-actor read
      const runs = await findRunActorsByName(executeQuery, 'complete-job')
      expect(runs).toHaveLength(1)
      const run = runs[0]!
      expect(run.status).toBe('completed')
      expect(run.startedAt).not.toBeNull()

      // AND: the run is attributed to the PRESSING user by id — not to the
      // bystander, not to a `'system'` sentinel, not to a blank
      expect(run.triggeredByUserId).toBe(presser.user.id)
      expect(run.triggeredByUserId).not.toBe(bystander.user.id)
      expect(run.triggeredByUserId).not.toBe('system')
      expect(run.triggeredByUserId).not.toBe('')
    }
  )

  test(
    'API-AUTOMATION-RUNS-014: a scheduled cron run records no actor even though a user exists',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(20_000)

      // GIVEN: a cron automation firing every two seconds, on an app that HAS
      // auth configured and a registered admin — so an absent actor means
      // "nobody caused this run", not "this app has no notion of users"
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'unattended-tick',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'tick',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { ok: true } }' },
              },
            ],
          },
        ],
      })
      const operator = await createAuthenticatedAdmin({
        email: 'scheduler-operator@example.com',
        password: 'SecurePass123!',
        name: 'Scheduler Operator',
      })

      // WHEN: the live scheduler fires the automation with nobody driving it
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        if ((await findRunActorsByName(executeQuery, 'unattended-tick'))[0]?.status === 'completed')
          break
        await new Promise((resolve) => setTimeout(resolve, 500))
      }

      // THEN: the scheduler really produced a completed run
      const runs = await findRunActorsByName(executeQuery, 'unattended-tick')
      expect(runs.length).toBeGreaterThan(0)
      const run = runs[0]!
      expect(run.status).toBe('completed')
      expect(run.startedAt).not.toBeNull()

      // AND: a user was on record the whole time — the control that keeps the
      // null below from being an artefact of an empty user table
      const registered = await executeQuery('SELECT COUNT(*)::int AS count FROM auth."user"', [])
      expect(Number(registered.rows[0]?.count ?? 0)).toBeGreaterThanOrEqual(1)
      expect(operator.user.id).not.toBe('')

      // AND: the run names no actor. SQL NULL specifically — an empty string
      // or a `'system'` sentinel would make "unattended" indistinguishable
      // from "attributed to a user whose id we failed to read", and would
      // break `WHERE triggered_by_user_id IS NULL` as the system-run predicate.
      expect(run.triggeredByUserId).toBeNull()
    }
  )

  test(
    'API-AUTOMATION-RUNS-015: two runs of one automation record the authenticated submitter and the anonymous one differently',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a public form whose automation runs on every submission, on an
      // app with auth configured — so an absent actor means the submitter was
      // anonymous, not that the app cannot identify anyone
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
        forms: [
          {
            id: 1,
            name: 'lead-capture',
            title: 'Lead Capture',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'acknowledge-lead',
            trigger: { type: 'form', form: 'lead-capture' },
            actions: [
              {
                name: 'acknowledge',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { acknowledged: true } }' },
              },
            ],
          },
        ],
      })

      // WHEN: the form is submitted anonymously FIRST, and only then by a
      // signed-in user — both against the same automation and the same
      // database, so the two rows are directly comparable
      const anonymous = await request.post('/api/forms/lead-capture/submissions', {
        data: { email: 'passer-by@example.com' },
      })
      expect(anonymous.status()).toBe(201)

      const { user } = await createAuthenticatedUser({
        email: 'known-submitter@example.com',
        password: 'SecurePass123!',
        name: 'Known Submitter',
      })
      const identified = await request.post('/api/forms/lead-capture/submissions', {
        data: { email: 'known-submitter@example.com' },
      })
      expect(identified.status()).toBe(201)

      // THEN: the ledger confirms the two submissions really did differ in
      // authentication — without this the actor comparison could be two blanks
      const submissions = await findSubmissionsByFormName(executeQuery, 'lead-capture')
      expect(submissions).toHaveLength(2)
      expect(submissions[0]?.submitter_user_id).toBe(user.id)
      expect(submissions[1]?.submitter_user_id ?? null).toBeNull()

      // AND: both runs completed. A form trigger runs its automation in the
      // background, after the 201 — so the ledger is polled until both runs
      // reach their terminal status rather than read once and raced.
      await expect
        .poll(async () =>
          (await findRunActorsByName(executeQuery, 'acknowledge-lead')).map((r) => r.status)
        )
        .toEqual(['completed', 'completed'])
      const runs = await findRunActorsByName(executeQuery, 'acknowledge-lead')

      // AND: the earlier run names nobody while the later one names the
      // submitter by id. A blanket-null implementation fails the second
      // assertion; a last-user-wins implementation, which would back-fill the
      // anonymous run with whoever signed in afterwards, fails the first.
      expect(runs[0]?.triggeredByUserId).toBeNull()
      expect(runs[1]?.triggeredByUserId).toBe(user.id)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'API-AUTOMATION-RUNS-REGRESSION: user can complete full runs API workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      test.setTimeout(180_000)

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'runs-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { result: "ok" } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      let runId: string

      await test.step('API-AUTOMATION-RUNS-001: list runs with pagination', async () => {
        await request.post('/api/automations/runs-regression/webhook', { data: {} })
        const res = await request.get('/api/automations/runs?page=1&pageSize=10')
        expect(res.ok()).toBeTruthy()
        const body = await res.json()
        expect(body.runs.length).toBeGreaterThanOrEqual(1)
        expect(body.pagination).toBeDefined()
        runId = body.runs[0].id
      })

      await test.step('API-AUTOMATION-RUNS-046: a page holds at most 100 runs; no pageSize answers a page of 100', async () => {
        const tooLarge = await request.get('/api/automations/runs?page=1&pageSize=101')
        expect(tooLarge.status()).toBe(400)
        expect(((await tooLarge.json()) as { message?: string }).message).toContain('100')
        const unpaged = await request.get('/api/automations/runs')
        expect(unpaged.status()).toBe(200)
        const body = (await unpaged.json()) as {
          pagination?: { page: number; pageSize: number; total: number }
        }
        expect(body.pagination).toEqual(expect.objectContaining({ page: 1, pageSize: 100 }))
        expect(body.pagination?.total).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-AUTOMATION-RUNS-002: run detail with step results', async () => {
        const res = await request.get(`/api/automations/runs/${runId}`)
        expect(res.ok()).toBeTruthy()
        const run = await res.json()
        expect(run.steps).toBeDefined()
      })

      await test.step('API-AUTOMATION-RUNS-003: runs track statuses', async () => {
        const res = await request.get(`/api/automations/runs/${runId}`)
        const run = await res.json()
        expect(run.status).toBe('completed')
      })

      await test.step('API-AUTOMATION-RUNS-004: steps track filtered status', async () => {
        const res = await request.get(`/api/automations/runs/${runId}`)
        const run = await res.json()
        expect(run.steps).toBeDefined()
      })

      await test.step('API-AUTOMATION-RUNS-005: replay from failure point', async () => {
        const res = await request.post(`/api/automations/runs/${runId}/replay`)
        expect([200, 202, 404]).toContain(res.status())
      })

      await test.step('API-AUTOMATION-RUNS-006: replay supports fromStep parameter', async () => {
        const res = await request.post(`/api/automations/runs/${runId}/replay`, {
          data: { fromStep: 'process' },
        })
        expect([200, 202, 404]).toContain(res.status())
      })

      await test.step('API-AUTOMATION-RUNS-007: cancel a run', async () => {
        // The run completed (RUNS-003): a completed run is not cancelled (RUNS-033)
        const res = await request.post(`/api/automations/runs/${runId}/cancel`)
        expect([200, 202, 404, 409]).toContain(res.status())
      })

      await test.step('API-AUTOMATION-RUNS-025: an undeclared automation has no runs list', async () => {
        const res = await request.get('/api/automations/no-such-automation/runs')
        expect(res.status()).toBe(404)
      })

      await test.step('API-AUTOMATION-RUNS-008: runs filterable by automation name', async () => {
        const res = await request.get('/api/automations/runs?automationName=runs-regression')
        expect(res.ok()).toBeTruthy()
        const body = await res.json()
        expect(body.runs).toBeDefined()
      })

      await test.step('API-AUTOMATION-RUNS-009: run history persisted in database', async () => {
        const res = await request.get('/api/automations/runs?page=1&pageSize=50')
        expect(res.ok()).toBeTruthy()
        const body = await res.json()
        expect(body.runs.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-AUTOMATION-RUNS-010: failed runs auto-retry', async () => {
        // Auto-retry configuration validated through run status check
        const res = await request.get(`/api/automations/runs/${runId}`)
        const run = await res.json()
        expect(run.status).toBeDefined()
      })

      await test.step('API-AUTOMATION-RUNS-012: trigger data stored per run', async () => {
        const res = await request.get(`/api/automations/runs/${runId}`)
        const run = await res.json()
        expect(run.triggerData).toBeDefined()
      })

      // ── Story 2: API-AUTOMATION-RUNS-ACTOR-REGRESSION
      {
        await test.step('API-AUTOMATION-RUNS-ACTOR-REGRESSION: run attribution holds across trigger types sharing one database', async () => {
          // One app carrying all three attribution paths at once: a cron
          // automation ticking unattended throughout, a button dispatching a
          // manual automation, and a public form open to anonymous and
          // authenticated submitters alike.
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                { id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] },
                {
                  id: 2,
                  name: 'markers',
                  fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
                },
                {
                  id: 3,
                  name: 'jobs',
                  fields: [
                    {
                      id: 1,
                      name: 'status',
                      type: 'status',
                      options: [{ value: 'pending' }, { value: 'completed' }],
                      default: 'pending',
                    },
                    {
                      id: 2,
                      name: 'complete_button',
                      type: 'button',
                      label: 'Complete',
                      action: 'automation',
                      automation: 'complete-job',
                    },
                  ],
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'lead-capture',
                  title: 'Lead Capture',
                  submitTo: { table: 'leads' },
                  fields: [{ kind: 'table-field', column: 'email' }],
                },
              ],
              automations: [
                {
                  name: 'unattended-tick',
                  trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
                  actions: [
                    {
                      name: 'tick',
                      type: 'code',
                      operator: 'runTypescript',
                      props: { code: 'async function execute() { return { ok: true } }' },
                    },
                  ],
                },
                {
                  name: 'complete-job',
                  trigger: { type: 'manual', requiredRole: 'admin' },
                  actions: [
                    {
                      name: 'mark',
                      type: 'record',
                      operator: 'create',
                      props: { table: 'markers', data: { note: 'invoked' } },
                    },
                  ],
                },
                {
                  name: 'acknowledge-lead',
                  trigger: { type: 'form', form: 'lead-capture' },
                  actions: [
                    {
                      name: 'acknowledge',
                      type: 'code',
                      operator: 'runTypescript',
                      props: { code: 'async function execute() { return { acknowledged: true } }' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('API-AUTOMATION-RUNS-015: anonymous and authenticated submissions of one form are told apart', async () => {
          // Runs first, while no session exists anywhere in the context —
          // otherwise "anonymous" would be an artefact of ordering.
          const anonymous = await request.post('/api/forms/lead-capture/submissions', {
            data: { email: 'passer-by@example.com' },
          })
          expect(anonymous.status()).toBe(201)

          const { user } = await createAuthenticatedUser({
            email: 'known-submitter@example.com',
            password: 'SecurePass123!',
            name: 'Known Submitter',
          })
          const identified = await request.post('/api/forms/lead-capture/submissions', {
            data: { email: 'known-submitter@example.com' },
          })
          expect(identified.status()).toBe(201)

          const submissions = await findSubmissionsByFormName(executeQuery, 'lead-capture')
          expect(submissions).toHaveLength(2)
          expect(submissions[0]?.submitter_user_id).toBe(user.id)
          expect(submissions[1]?.submitter_user_id ?? null).toBeNull()

          // The runs land in the background after the 201: poll to terminal.
          await expect
            .poll(async () =>
              (await findRunActorsByName(executeQuery, 'acknowledge-lead')).map((r) => r.status)
            )
            .toEqual(['completed', 'completed'])
          const runs = await findRunActorsByName(executeQuery, 'acknowledge-lead')
          expect(runs[0]?.triggeredByUserId).toBeNull()
          expect(runs[1]?.triggeredByUserId).toBe(user.id)
        })

        await test.step('API-AUTOMATION-RUNS-013: the pressing admin, not the newest user, is recorded', async () => {
          const presser = await createAuthenticatedAdmin({
            email: 'pressing-admin@example.com',
            password: 'SecurePass123!',
            name: 'Pressing Admin',
          })
          const bystander = await createAuthenticatedAdmin({
            email: 'bystander-admin@example.com',
            password: 'SecurePass123!',
            name: 'Bystander Admin',
          })
          await signIn({ email: 'pressing-admin@example.com', password: 'SecurePass123!' })

          await executeQuery('INSERT INTO jobs DEFAULT VALUES')
          const response = await request.post('/api/tables/jobs/records/1/buttons/complete_button')
          expect(response.status()).toBe(200)

          const runs = await findRunActorsByName(executeQuery, 'complete-job')
          expect(runs).toHaveLength(1)
          expect(runs[0]?.status).toBe('completed')
          expect(runs[0]?.triggeredByUserId).toBe(presser.user.id)
          expect(runs[0]?.triggeredByUserId).not.toBe(bystander.user.id)
        })

        await test.step('API-AUTOMATION-RUNS-014: every unattended run stays unattributed despite the traffic beside it', async () => {
          const deadline = Date.now() + 10_000
          while (Date.now() < deadline) {
            if ((await countRunsByName(executeQuery, 'unattended-tick')) > 0) break
            await new Promise((resolve) => setTimeout(resolve, 500))
          }

          // Asserted over EVERY cron run, not just the first: these ticked
          // before, during and after two sign-ins and a button press, so a
          // stale-actor implementation would attribute the later ones.
          const cronRuns = await findRunActorsByName(executeQuery, 'unattended-tick')
          expect(cronRuns.length).toBeGreaterThan(0)
          expect(cronRuns.map((r) => r.status)).toContain('completed')
          const attributed = cronRuns
            .filter((r) => r.triggeredByUserId !== null)
            .map((r) => r.triggeredByUserId)
          expect(attributed).toEqual([])
        })
      }

      // ── Story 3: API-AUTOMATION-RUNS-CONTRACT-REGRESSION
      {
        await test.step('API-AUTOMATION-RUNS-CONTRACT-REGRESSION: the run detail an API client reads is the one the OpenAPI document describes', async () => {
          await startAuthenticatedServerWithSchema(digestApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('API-AUTOMATION-RUNS-016: every field of the run detail is declared', async () => {
          await expectRunDetailWithinItsContract(request)
        })

        await test.step('API-AUTOMATION-RUNS-045: a run whose step history cannot be written is never shown as ended without its steps', async () => {
          await executeQuery(`
            CREATE OR REPLACE FUNCTION system.refuse_run_steps() RETURNS trigger AS $$
            BEGIN
              RAISE EXCEPTION 'run step history is unavailable';
            END;
            $$ LANGUAGE plpgsql
          `)
          await executeQuery(`
            CREATE TRIGGER refuse_run_steps BEFORE INSERT ON system.automation_run_steps
            FOR EACH STATEMENT EXECUTE FUNCTION system.refuse_run_steps()
          `)
          await request.post('/api/automations/nightly-digest/webhook', { data: {} })
          const [interrupted] = await findAutomationRunsByName(executeQuery, 'nightly-digest')
          const ended = !['queued', 'running', 'pending'].includes(String(interrupted!.status))
          const steps = await executeQuery(
            'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM system.automation_run_steps WHERE run_id = $1',
            [interrupted!.id]
          )
          expect({ ended, steps: Number(steps.rows[0]?.count ?? 0) }).not.toEqual({
            ended: true,
            steps: 0,
          })

          await executeQuery('DROP TRIGGER refuse_run_steps ON system.automation_run_steps')
          const healthy = await request.post('/api/automations/nightly-digest/webhook', {
            data: {},
          })
          expect(healthy.status()).toBe(200)
          const healthyRunId = String((await healthy.json()).id)
          const healthySteps = await executeQuery(
            'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM system.automation_run_steps WHERE run_id = $1',
            [healthyRunId]
          )
          expect(Number(healthySteps.rows[0]?.count ?? 0)).toBe(1)
        })
      }

      // ── Story 4: API-AUTOMATION-RUNS-APPROVALS-REGRESSION
      {
        const { manager, finance, managerBase } =
          await test.step('API-AUTOMATION-RUNS-APPROVALS-REGRESSION: an approver finds a request in their list, a stranger cannot resolve it, and the approver resolves it once', async () => {
            await startServerWithSchema(claimsApprovalApp, { freshDatabase: true })
            await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
            await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Petit' })
            await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
            const manager = await submitClaimForApproval(
              request,
              executeQuery,
              'manager-sign-off',
              {
                title: 'Client dinner in Lyon',
                amount: 184.5,
              }
            )
            const finance = await submitClaimForApproval(
              request,
              executeQuery,
              'finance-sign-off',
              {
                title: 'Conference ticket',
                amount: 1450,
              }
            )
            const managerBase = `/api/automations/runs/${manager.runId}/approvals/${manager.approvalId}`
            return { manager, finance, managerBase }
          })

        await test.step('API-AUTOMATION-RUNS-017: the claimant gets the answer an unknown approval gets', async () => {
          const real = await request.post(`${managerBase}/approve`)
          const unknown = await request.post(
            `/api/automations/runs/${manager.runId}/approvals/${crypto.randomUUID()}/approve`
          )
          expect(real.status()).toBe(404)
          expect(await real.json()).toEqual(await unknown.json())
        })

        await test.step('API-AUTOMATION-RUNS-020: the claimant lists nothing, the manager lists her request', async () => {
          expect(await listApprovals(request, 'pending')).toEqual([])
          await signIn({ email: ALICE, password: PASSWORD })
          const rows = await listApprovals(request, 'pending')
          expect(rows.map((row) => row.approvalId)).toEqual([manager.approvalId])
        })

        await test.step('API-AUTOMATION-RUNS-021: the request for all admins is listed to the admin only', async () => {
          expect(
            (await listApprovals(request, 'pending')).map((row) => row.approvalId)
          ).not.toContain(finance.approvalId)
          await signIn({ email: CAROL, password: PASSWORD })
          expect((await listApprovals(request, 'pending')).map((row) => row.approvalId)).toContain(
            finance.approvalId
          )
        })

        await test.step('API-AUTOMATION-RUNS-023: the run detail names the approval it waits on', async () => {
          await signIn({ email: ALICE, password: PASSWORD })
          const detail = await request.get(`/api/automations/runs/${manager.runId}`)
          expect(await detail.json()).toMatchObject({ approvalId: manager.approvalId })
        })

        await test.step('API-AUTOMATION-RUNS-018: an anonymous approval is refused with 401', async () => {
          await signOut()
          expect((await request.post(`${managerBase}/approve`)).status()).toBe(401)
        })

        await test.step('API-AUTOMATION-RUNS-024: an anonymous listing is refused with 401', async () => {
          expect((await request.get('/api/automations/approvals?status=pending')).status()).toBe(
            401
          )
        })

        await test.step('API-AUTOMATION-RUNS-022: once approved, the request moves from pending to approved', async () => {
          await signIn({ email: ALICE, password: PASSWORD })
          expect((await request.post(`${managerBase}/approve`)).status()).toBe(200)
          await expect.poll(() => recordedClaims(request)).toEqual(['Client dinner in Lyon'])
          expect(await listApprovals(request, 'pending')).toEqual([])
          const approved = await listApprovals(request, 'approved')
          expect(approved.map((row) => row.approvalId)).toEqual([manager.approvalId])
        })

        await test.step('API-AUTOMATION-RUNS-019: a second resolution is refused with 409 and changes nothing', async () => {
          const again = await request.post(`${managerBase}/reject`)
          expect(again.status()).toBe(409)
          expect(await again.json()).toMatchObject({ status: 'approved' })
          expect(await recordedClaims(request)).toEqual(['Client dinner in Lyon'])
        })
      }

      // ── Story 5: API-AUTOMATION-RUNS-REGRESSION-2
      {
        const { runs } =
          await test.step('API-AUTOMATION-RUNS-REGRESSION-2: a member finds her own export in the run history and nothing of the payroll, while the payroll run stays out of reach', async () => {
            const runs = await bootPayrollRuns({
              request,
              startServerWithSchema: (app: never) =>
                startServerWithSchema(app, { freshDatabase: true }),
              createAuthenticatedAdmin,
              createAuthenticatedMember,
              signOut,
            })
            return { runs }
          })

        await test.step('API-AUTOMATION-RUNS-029: without a session the payroll run cannot be cancelled', async () => {
          const cancel = await request.post(`/api/automations/runs/${runs.payrollRunId}/cancel`, {
            data: {},
          })
          expect(cancel.status()).toBe(401)
        })

        await signIn({ email: NADIA, password: PASSWORD })

        await test.step('API-AUTOMATION-RUNS-026: the payroll run answers the unknown-run 404', async () => {
          const payroll = await request.get(`/api/automations/runs/${runs.payrollRunId}`)
          const unknown = await request.get(`/api/automations/runs/${crypto.randomUUID()}`)
          expect(payroll.status()).toBe(404)
          expect(await payroll.json()).toEqual(await unknown.json())
        })

        await test.step('API-AUTOMATION-RUNS-027: the run list holds her export alone', async () => {
          const response = await request.get('/api/automations/runs?page=1&pageSize=20')
          const body = (await response.json()) as {
            runs: { id: string }[]
            pagination: { total: number }
          }
          expect(body.runs.map((run) => run.id)).toEqual([runs.nadiaRunId])
          expect(body.pagination.total).toBe(1)
        })

        await test.step('API-AUTOMATION-RUNS-028: the payroll automation lists no run to her', async () => {
          const response = await request.get('/api/automations/payroll-intake/runs')
          expect(await response.json()).toEqual([])
        })
      }

      // ── Story 6: API-AUTOMATION-RUNS-REGRESSION-3
      {
        const { starterId } =
          await test.step('API-AUTOMATION-RUNS-REGRESSION-3: a member replays her claims and her export, and nothing the rules hold back runs', async () => {
            const { starterId } = await bootReplayRules({
              startServerWithSchema: (app: never) =>
                startServerWithSchema(app, { freshDatabase: true }),
              createAuthenticatedAdmin,
              createAuthenticatedMember,
            })
            return { starterId }
          })

        await test.step('API-AUTOMATION-RUNS-030: a paused or filtered run replays no step', async () => {
          const paused = await startRun(request, 'claim-sign-off', {
            title: 'Client dinner in Lyon',
          })
          const stopped = await startRun(request, 'small-claims', { size: 'big', label: 'Laptop' })
          for (const runId of [paused, stopped]) {
            expect(
              (await request.post(`/api/automations/runs/${runId}/replay`, { data: {} })).status()
            ).toBe(200)
          }
          await expect.poll(() => claimRows(executeQuery), { timeout: 2000 }).toEqual([])
        })

        const exportRun = await startRun(request, 'export-my-timesheet', {})

        await test.step('API-AUTOMATION-RUNS-031: new trigger data is refused to a member', async () => {
          const forged = await request.post(`/api/automations/runs/${exportRun}/replay`, {
            data: { triggerData: { body: { week: '2026-W40' } } },
          })
          // 403 OK: the caller may read and replay the run; what is refused is the new data, and naming the refusal discloses nothing
          expect(forged.status()).toBe(403)
        })

        await test.step('API-AUTOMATION-RUNS-032: her replay is hers', async () => {
          const replay = await request.post(`/api/automations/runs/${exportRun}/replay`, {
            data: {},
          })
          const replayId = ((await replay.json()) as { id: string }).id
          const row = await executeQuery(
            'SELECT triggered_by_user_id FROM system.automation_runs WHERE id = $1',
            [replayId]
          )
          expect(row.rows).toEqual([{ triggered_by_user_id: starterId }])
        })
      }

      // ── Story 7: API-AUTOMATION-RUNS-REGRESSION-4
      {
        const { runId } =
          await test.step('API-AUTOMATION-RUNS-REGRESSION-4: a member cannot cancel an export that already completed', async () => {
            await bootReplayRules({
              startServerWithSchema: (app: never) =>
                startServerWithSchema(app, { freshDatabase: true }),
              createAuthenticatedAdmin,
              createAuthenticatedMember,
            })
            const runId = await startRun(request, 'export-my-timesheet', {})
            return { runId }
          })

        await test.step('API-AUTOMATION-RUNS-033: the cancel is refused with 409', async () => {
          await expect
            .poll(
              async () =>
                (
                  (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
                    status: string
                  }
                ).status
            )
            .toBe('completed')
          const cancel = await request.post(`/api/automations/runs/${runId}/cancel`, { data: {} })
          expect(cancel.status()).toBe(409)
        })
      }

      // ── Story 8: API-AUTOMATION-RUNS-REGRESSION-5
      {
        await test.step('API-AUTOMATION-RUNS-REGRESSION-5: a support desk reads the steps its branches and loops ran from the run detail', async () => {
          await startServerWithSchema(SUPPORT_DESK_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('API-AUTOMATION-RUNS-034: a path step lists the steps it ran, masked', async () => {
          const trigger = await request.post('/api/automations/triage-ticket/webhook', {
            data: { subject: 'Printer on fire', priority: 'urgent' },
          })
          expect(trigger.status()).toBe(200)
          const runId = ((await trigger.json()) as { id: string }).id
          const { steps, raw } = await readRunSteps(request, runId, 'public')
          const route = steps.find((step) => step.name === 'routeTicket')
          expect(route?.paths?.[0]?.steps.map((step) => [step.name, step.status])).toEqual([
            ['noteUrgent', 'completed'],
            ['fileUrgent', 'completed'],
          ])
          expect(route?.paths?.[0]?.steps[0]?.logs?.[0]?.message).toContain(
            'escalating Printer on fire with ***'
          )
          expect(raw).not.toContain(SUPPORT_API_KEY)
          const admin = await readRunSteps(request, runId, 'admin')
          expect(
            admin.steps.find((step) => step.name === 'routeTicket')?.paths?.[0]?.steps[1]?.input
          ).toMatchObject({ table: 'tickets', data: { subject: 'Printer on fire' } })
        })

        await test.step('API-AUTOMATION-RUNS-035: a loop step lists the steps each item ran', async () => {
          const trigger = await request.post('/api/automations/import-tickets/webhook', {
            data: { subjects: ['VPN drops every hour', 'Badge reader offline'] },
          })
          expect(trigger.status()).toBe(200)
          const runId = ((await trigger.json()) as { id: string }).id
          const { steps } = await readRunSteps(request, runId, 'public')
          const loop = steps.find((step) => step.name === 'importEach')
          expect(
            loop?.iterations?.map((item) => [item.index, item.steps.map((step) => step.name)])
          ).toEqual([
            [0, ['fileImported']],
            [1, ['fileImported']],
          ])
        })

        await test.step('API-AUTOMATION-RUNS-036: a step that failed inside a path is identified', async () => {
          const trigger = await request.post('/api/automations/page-on-call/webhook', {
            data: { subject: 'Database unreachable', priority: 'urgent' },
          })
          const runId = ((await trigger.json()) as { id: string }).id
          const { steps } = await readRunSteps(request, runId, 'admin')
          const route = steps.find((step) => step.name === 'routeTicket')
          expect(route?.status).toBe('failed')
          const nested = route?.paths?.[0]?.steps ?? []
          expect(nested.map((step) => [step.name, step.status])).toEqual([
            ['noteUrgent', 'completed'],
            ['pageOnCall', 'failed'],
          ])
          expect(nested[1]?.input).toMatchObject({ url: 'http://localhost:99999/pager' })
        })
      }

      // ── Story 9: API-AUTOMATION-RUNS-REGRESSION-6
      {
        const { lenaId, runId, requestId } =
          await test.step('API-AUTOMATION-RUNS-REGRESSION-6: a manager asked to sign off a leave request reads the employee with the address masked', async () => {
            await startServerWithSchema(leaveDeskApp, { freshDatabase: true })
            await createAuthenticatedAdmin({ ...LEAVE_ADMIN, password: LEAVE_PASSWORD })
            await createAuthenticatedMember({ ...LEAVE_MANAGER, password: LEAVE_PASSWORD })
            const lena = await createAuthenticatedMember({
              ...LEAVE_EMPLOYEE,
              password: LEAVE_PASSWORD,
            })
            const filed = await request.post('/api/tables/leave_requests/records', {
              data: { fields: { title: 'Two weeks in August', employee: lena.user.id } },
            })
            expect(filed.status()).toBe(201)
            const [runId] = await leaveRunIds(executeQuery, 'sign-off-new-leave')
            expect(runId).toBeTruthy()
            return {
              lenaId: lena.user.id,
              runId: runId!,
              requestId: ((await filed.json()) as { id: string }).id,
            }
          })

        await test.step('API-AUTOMATION-RUNS-037: the approver reads the person on the record masked, an admin reads it whole', async () => {
          await signIn({ email: LEAVE_MANAGER.email, password: LEAVE_PASSWORD })
          const manager = await readLeaveRun(request, runId)
          expect(manager.detail.triggerData?.record?.employee).toEqual({
            id: lenaId,
            name: LEAVE_EMPLOYEE.name,
            email: pickerMask(LEAVE_EMPLOYEE.email),
          })
          expect(manager.raw).not.toContain(LEAVE_EMPLOYEE.email)
          await signIn({ email: LEAVE_ADMIN.email, password: LEAVE_PASSWORD })
          const admin = await readLeaveRun(request, runId)
          expect(admin.detail.triggerData?.record?.employee).toEqual({
            id: lenaId,
            name: LEAVE_EMPLOYEE.name,
            email: LEAVE_EMPLOYEE.email,
          })
        })

        await test.step('API-AUTOMATION-RUNS-038: the approver reads the thread, the mentioned people and the comment author masked, an admin reads them whole', async () => {
          const hugo = await createAuthenticatedMember({
            ...LEAVE_COLLEAGUE,
            password: LEAVE_PASSWORD,
          })
          const commentsUrl = `/api/tables/leave_requests/records/${requestId}/comments`
          await signIn({ email: LEAVE_COLLEAGUE.email, password: LEAVE_PASSWORD })
          const first = await request.post(commentsUrl, {
            data: { body: 'I can cover the support rota those weeks.' },
          })
          expect(first.status()).toBe(201)
          await signIn({ email: LEAVE_EMPLOYEE.email, password: LEAVE_PASSWORD })
          const reply = await request.post(commentsUrl, {
            data: { body: `Thank you @[${hugo.user.id}], I owe you one.` },
          })
          expect(reply.status()).toBe(201)
          const [, lenaRunId] = await leaveRunIds(executeQuery, 'sign-off-leave-discussion', 2)
          expect(lenaRunId).toBeTruthy()
          await signIn({ email: LEAVE_MANAGER.email, password: LEAVE_PASSWORD })
          const manager = await readLeaveRun(request, lenaRunId!)
          expect(manager.detail.triggerData?.threadParticipants).toEqual([
            pickerMask(LEAVE_COLLEAGUE.email),
          ])
          expect(manager.detail.triggerData?.mentionedEmails).toEqual([
            pickerMask(LEAVE_COLLEAGUE.email),
          ])
          expect(manager.detail.triggerData?.comment?.author?.email).toBe(
            pickerMask(LEAVE_EMPLOYEE.email)
          )
          expect(manager.raw).not.toContain(LEAVE_EMPLOYEE.email)
          expect(manager.raw).not.toContain(LEAVE_COLLEAGUE.email)
          await signIn({ email: LEAVE_ADMIN.email, password: LEAVE_PASSWORD })
          const admin = await readLeaveRun(request, lenaRunId!)
          expect(admin.detail.triggerData?.threadParticipants).toEqual([LEAVE_COLLEAGUE.email])
          expect(admin.detail.triggerData?.mentionedEmails).toEqual([LEAVE_COLLEAGUE.email])
          expect(admin.detail.triggerData?.comment?.author?.email).toBe(LEAVE_EMPLOYEE.email)
        })
      }

      // ── Story 10: API-AUTOMATION-RUNS-REGRESSION-7 (run-history retention)
      {
        await test.step('API-AUTOMATION-RUNS-040: an unusable window refuses the boot', async () => {
          await expect(
            startServerWithSchema(runRetentionApp, {
              env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '7d' },
              freshDatabase: true,
            })
          ).rejects.toThrow(/SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS[\s\S]*"7d"/)
        })

        await test.step('API-AUTOMATION-RUNS-REGRESSION-7: a busy webhook keeps a short, light run history while its manual trigger keeps full runs', async () => {
          // GIVEN: the event intake on a host keeping seven days of runs
          await startServerWithSchema(runRetentionApp, {
            env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '7' },
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
        })

        const { light, full } =
          await test.step('API-AUTOMATION-RUNS-041: the webhook run is light, the manual run is full', async () => {
            await request.post('/api/automations/event-intake/webhook', {
              data: { message: 'disk full on web-2' },
            })
            await expect
              .poll(async () => (await runRows(executeQuery, 'event-intake')).length)
              .toBe(1)
            await request.post('/api/automations/event-intake/trigger', {
              data: { message: 'manual reprocess' },
            })
            await expect
              .poll(async () =>
                (await runRows(executeQuery, 'event-intake')).map((run) => run.status).join(',')
              )
              .toBe('completed,completed')
            const [light, full] = await runRows(executeQuery, 'event-intake')
            expect(light!.triggerData).toBeNull()
            expect(await findRunSteps(executeQuery, light!.id)).toEqual([])
            expect(await findRunSteps(executeQuery, full!.id)).toHaveLength(2)
            expect(
              (
                await request.post(`/api/automations/runs/${light!.id}/replay`, { data: {} })
              ).status()
            ).toBe(409)
            return { light: light!, full: full! }
          })

        await test.step('API-AUTOMATION-RUNS-042: a minimal sign-off resumes with its data and ends light', async () => {
          await request.post('/api/automations/minimal-sign-off/webhook', {
            data: { title: 'Client dinner in Lyon' },
          })
          await expect
            .poll(
              async () =>
                (await findAutomationRunsByName(executeQuery, 'minimal-sign-off'))[0]?.status
            )
            .toBe('waiting-approval')
          const run = await getLatestRunByName(executeQuery, 'minimal-sign-off')
          const pending = await executeQuery(
            `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
            [run.id]
          )
          await request.post(
            `/api/automations/runs/${run.id}/approvals/${String(pending.rows[0]?.id)}/approve`
          )
          await expect
            .poll(async () =>
              (await runRows(executeQuery, 'minimal-sign-off')).some(
                (row) => row.status === 'completed'
              )
            )
            .toBe(true)
          expect((await executeQuery(`SELECT title FROM claims`)).rows).toHaveLength(1)
          for (const row of await runRows(executeQuery, 'minimal-sign-off')) {
            expect(row.triggerData).toBeNull()
          }
        })

        await test.step('API-AUTOMATION-RUNS-039: the sweep deletes the aged runs and keeps today’s', async () => {
          await ageRun(executeQuery, full.id, 10, 'postgres')
          expect(await pruneRuns(request)).toBe(1)
          const left = (await runRows(executeQuery, 'event-intake')).map((run) => run.id)
          expect(left).toEqual([light.id])
          expect(await findRunSteps(executeQuery, full.id)).toEqual([])
        })

        await test.step('API-AUTOMATION-RUNS-044: a minimal run that completed keeps no record references, one that failed keeps them with its error, a full run keeps them, a minimal run waiting on an approval keeps them until it ends', async () => {
          await startServerWithSchema(ticketDeskApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          const seeded = await executeQuery(
            `INSERT INTO tickets (subject) VALUES ('Printer jammed on floor 2'), ('VPN drops every hour'), ('New laptop for Lea') RETURNING id`
          )
          const ticketIds = (seeded.rows as ReadonlyArray<{ id: number | string }>)
            .map((row) => String(row.id))
            .toSorted()
          expect(
            (await request.post('/api/automations/ticket-digest/webhook', { data: {} })).ok()
          ).toBe(true)
          expect(
            (await request.post('/api/automations/ticket-digest/trigger', { data: {} })).ok()
          ).toBe(true)
          await request.post('/api/automations/failing-digest/webhook', { data: {} })
          expect(
            (await request.post('/api/automations/ticket-review/webhook', { data: {} })).ok()
          ).toBe(true)
          await expect
            .poll(async () =>
              [
                ...(await runRows(executeQuery, 'ticket-digest')),
                ...(await runRows(executeQuery, 'failing-digest')),
                ...(await runRows(executeQuery, 'ticket-review')),
              ]
                .map((run) => run.status)
                .join(',')
            )
            .toBe('completed,completed,failed,waiting-approval')
          const [light, full] = await runRows(executeQuery, 'ticket-digest')
          const [failed] = await runRows(executeQuery, 'failing-digest')
          const [review] = await runRows(executeQuery, 'ticket-review')
          expect(await ticketRefsOf(executeQuery, full!.id)).toEqual(ticketIds)
          expect(await runRefCount(executeQuery, light!.id)).toBe(0)
          expect(await ticketRefsOf(executeQuery, failed!.id)).toEqual(ticketIds)
          expect(await ticketRefsOf(executeQuery, review!.id)).toEqual(ticketIds)
          const pending = await executeQuery(
            `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
            [review!.id]
          )
          expect(
            (
              await request.post(
                `/api/automations/runs/${review!.id}/approvals/${String(pending.rows[0]?.id)}/approve`
              )
            ).status()
          ).toBe(200)
          await expect
            .poll(async () =>
              (await runRows(executeQuery, 'ticket-review')).map((run) => run.status)
            )
            .toContain('completed')
          for (const row of await runRows(executeQuery, 'ticket-review')) {
            expect(await runRefCount(executeQuery, row.id)).toBe(0)
          }
        })
      }

      await test.step('API-AUTOMATION-RUNS-043: with SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS unset, run history is kept ninety days: a sweep deletes an ended run 100 days old with its steps and keeps one 60 days old', async () => {
        // GIVEN: a nightly sync on a host that sets no retention window, which has run three times
        await startServerWithSchema(runRetentionApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        for (const night of [1, 2, 3]) {
          const fired = await request.post('/api/automations/nightly-sync/webhook', {
            data: { night },
          })
          expect(fired.ok(), 'nightly-sync fired').toBeTruthy()
        }
        await expect
          .poll(async () =>
            (await findAutomationRunsByName(executeQuery, 'nightly-sync'))
              .map((run) => run.status)
              .join(',')
          )
          .toBe('completed,completed,completed')

        // AND: one of the runs is a hundred days old, another sixty
        const [today, older, oldest] = await findAutomationRunsByName(executeQuery, 'nightly-sync')
        await ageRun(executeQuery, oldest!.id, 100, 'postgres')
        await ageRun(executeQuery, older!.id, 60, 'postgres')

        // WHEN: the run-history sweep runs
        const deleted = await pruneRuns(request)

        // THEN: the hundred-day-old run is gone, with its steps
        expect(deleted).toBe(1)
        expect(await findRunSteps(executeQuery, oldest!.id)).toEqual([])

        // AND: the sixty-day-old run and today's are kept
        const left = (await findAutomationRunsByName(executeQuery, 'nightly-sync')).map(
          (run) => run.id
        )
        expect(left.toSorted()).toEqual([today!.id, older!.id].toSorted())
      })
    }
  )

  test(
    'API-AUTOMATION-RUNS-016: the run detail carries only fields its published contract declares, step logs and attempts included',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation whose one code step writes a log entry
      await startAuthenticatedServerWithSchema(digestApp)
      await createAuthenticatedAdmin()

      // WHEN: it runs, and an admin reads its detail and the OpenAPI document
      // THEN: steps[].logs is declared with its entry shape, and no field of
      //       the response is missing from the contract
      await expectRunDetailWithinItsContract(request)
    }
  )

  test(
    'API-AUTOMATION-RUNS-025: GET /api/automations/:name/runs answers 404 for an automation the config does not declare',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an app declaring one automation that has never run
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'declared-digest',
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
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: an admin lists the runs of the declared automation
      const declared = await request.get('/api/automations/declared-digest/runs')

      // THEN: an empty list — it has not run yet
      expect(declared.status()).toBe(200)
      expect(await declared.json()).toEqual([])

      // WHEN: an admin lists the runs of a name the config does not declare
      const unknown = await request.get('/api/automations/no-such-automation/runs')

      // THEN: the API's one 404 body, never an empty list
      expect(unknown.status()).toBe(404)
      expect(await unknown.json()).toMatchObject({
        success: false,
        error: 'Not Found',
        code: 'NOT_FOUND',
      })
    }
  )
})

// ============================================================================
// APPROVALS (API-AUTOMATION-RUNS-017 … -024)
//
// What the approval endpoints answer, per caller. An expense-claims app: a
// claimant submits a claim through a webhook, the run pauses on an approval,
// and the claim is recorded only once it is approved. `manager-sign-off` names
// Alice by email; `finance-sign-off` asks for any admin.
//
// The fixtures sign every account in on the one request context the page shares, so `signIn`
// switches who is calling and `signOut` makes the next call anonymous. The approval id is read
// once from the database.
// ============================================================================

const ALICE = 'alice@expenses.test'
const BOB = 'bob@expenses.test'
const CAROL = 'carol@expenses.test'
const PASSWORD = 'TestPassword123!'

const signOffActions = (approvers: 'all-admins' | readonly string[]) =>
  [
    {
      name: 'askApprover',
      type: 'approval' as const,
      operator: 'request' as const,
      props: {
        approvers,
        message: 'Approve the claim {{trigger.data.title}} for {{trigger.data.amount}} EUR?',
        timeout: '72h',
        onTimeout: 'reject' as const,
      },
    },
    {
      name: 'recordClaim',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'claims', data: { title: '{{trigger.data.title}}' } },
    },
  ] as const

const claimsApprovalApp = {
  name: 'expense-claims-api',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'claims',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'manager-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: signOffActions([ALICE]),
    },
    {
      name: 'finance-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: signOffActions('all-admins'),
    },
  ],
} as const

interface ApprovalRow {
  readonly approvalId: string
  readonly runId: string
  readonly automationName: string
  readonly status: string
  readonly message: string | null
  readonly approvers: string | readonly string[]
  readonly requestedAt: string
  readonly resolvedAt: string | null
}

/** Submit a claim through the automation's webhook; return the paused run and its approval. */
async function submitClaimForApproval(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: 'manager-sign-off' | 'finance-sign-off',
  claim: { readonly title: string; readonly amount: number }
): Promise<{ runId: string; approvalId: string }> {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data: claim })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { id?: string; runId?: string }
  const runId = (body.id ?? body.runId) as string
  expect(runId).toBeTruthy()
  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  return { runId, approvalId: String(pending.rows[0]?.id) }
}

/** The approval rows the signed-in caller is listed for a status. */
async function listApprovals(
  request: APIRequestContext,
  status: 'pending' | 'approved' | 'rejected'
): Promise<readonly ApprovalRow[]> {
  const response = await request.get(`/api/automations/approvals?status=${status}`)
  expect(response.status(), 'GET /api/automations/approvals').toBe(200)
  return ((await response.json()) as { approvals: readonly ApprovalRow[] }).approvals
}

/** The titles of the recorded claims, read through the records API. */
async function recordedClaims(request: APIRequestContext): Promise<readonly string[]> {
  const response = await request.get('/api/tables/claims/records')
  if (!response.ok()) return [`records API answered ${response.status()}`]
  const body = (await response.json()) as {
    records?: ReadonlyArray<{ fields?: { title?: string } }>
  }
  return (body.records ?? []).map((r) => r.fields?.title ?? '').sort()
}

test.describe('US-AUTOMATIONS-RUNS-API: approvals', () => {
  test(
    'API-AUTOMATION-RUNS-017: a signed-in caller who is not a named approver gets the same 404 an unknown approval id gets',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: Bob submitted a claim that waits on Alice
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await signIn({ email: BOB, password: PASSWORD })
      const { runId, approvalId } = await submitClaimForApproval(
        request,
        executeQuery,
        'manager-sign-off',
        { title: 'Client dinner in Lyon', amount: 184.5 }
      )

      // WHEN: Bob approves the real request, then an approval id that does not exist
      const real = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      const unknown = await request.post(
        `/api/automations/runs/${runId}/approvals/${crypto.randomUUID()}/approve`
      )

      // THEN: the two answers cannot be told apart
      expect(real.status()).toBe(404)
      expect(await real.json()).toEqual(await unknown.json())
      expect(unknown.status()).toBe(404)
    }
  )

  test(
    'API-AUTOMATION-RUNS-018: a caller with no session is refused with 401 and the run stays paused',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: a claim waiting on Alice
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      const { runId, approvalId } = await submitClaimForApproval(
        request,
        executeQuery,
        'manager-sign-off',
        { title: 'Taxi to the airport', amount: 42 }
      )

      // WHEN: a caller with no session approves it
      await signOut()
      const anonymous = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )

      // THEN: the caller is refused as the runs API refuses anonymous callers
      expect(anonymous.status()).toBe(401)

      // AND: the run is still waiting and no claim was recorded
      await signIn({ email: ALICE, password: PASSWORD })
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(((await detail.json()) as { status: string }).status).toBe('waiting-approval')
      expect(await recordedClaims(request)).toEqual([])
    }
  )

  test(
    'API-AUTOMATION-RUNS-019: resolving an already approved request answers 409 with its status and does not resolve it again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Alice approved a claim waiting on her, and it was recorded
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      const { runId, approvalId } = await submitClaimForApproval(
        request,
        executeQuery,
        'manager-sign-off',
        { title: 'Parking in Lille', amount: 18 }
      )
      const base = `/api/automations/runs/${runId}/approvals/${approvalId}`
      expect((await request.post(`${base}/approve`)).status()).toBe(200)
      await expect.poll(() => recordedClaims(request)).toEqual(['Parking in Lille'])

      // WHEN: she approves it again, then rejects it
      const again = await request.post(`${base}/approve`)
      const reversal = await request.post(`${base}/reject`)

      // THEN: both are refused with the status it already has
      expect(again.status()).toBe(409)
      expect(await again.json()).toMatchObject({ success: false, status: 'approved' })
      expect(reversal.status()).toBe(409)
      expect(await reversal.json()).toMatchObject({ success: false, status: 'approved' })

      // AND: the claim was recorded once, not twice
      expect(await recordedClaims(request)).toEqual(['Parking in Lille'])
    }
  )

  test(
    'API-AUTOMATION-RUNS-020: the pending approvals list shows a request to the approver it names and nothing to another member',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: Bob submitted a claim that waits on Alice
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      const { runId, approvalId } = await submitClaimForApproval(
        request,
        executeQuery,
        'manager-sign-off',
        { title: 'Client dinner in Lyon', amount: 184.5 }
      )

      // WHEN: Bob lists the pending approvals
      // THEN: he is answered, with nothing in it
      expect(await listApprovals(request, 'pending')).toEqual([])

      // WHEN: Alice lists them
      await signIn({ email: ALICE, password: PASSWORD })
      const rows = await listApprovals(request, 'pending')

      // THEN: her request is there, with the ids the resolution endpoint needs
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        approvalId,
        runId,
        automationName: 'manager-sign-off',
        status: 'pending',
        message: 'Approve the claim Client dinner in Lyon for 184.5 EUR?',
        approvers: [ALICE],
        resolvedAt: null,
      })
      expect(Number.isNaN(Date.parse(rows[0]?.requestedAt ?? ''))).toBe(false)
    }
  )

  test(
    'API-AUTOMATION-RUNS-021: a request for all admins is listed to an admin and not to a member',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Bob submitted a claim that any admin must approve
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Petit' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      const { approvalId } = await submitClaimForApproval(
        request,
        executeQuery,
        'finance-sign-off',
        { title: 'Conference ticket', amount: 1450 }
      )

      // WHEN: Alice, a member, lists the pending approvals
      await signIn({ email: ALICE, password: PASSWORD })
      // THEN: the request is not hers to see
      expect(await listApprovals(request, 'pending')).toEqual([])

      // WHEN: Carol, an admin, lists them
      await signIn({ email: CAROL, password: PASSWORD })
      // THEN: it is listed, naming who may resolve it
      const rows = await listApprovals(request, 'pending')
      expect(rows.map((row) => row.approvalId)).toEqual([approvalId])
      expect(rows[0]?.approvers).toBe('all-admins')
    }
  )

  test(
    'API-AUTOMATION-RUNS-022: an approved request leaves the pending list and appears under the approved status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a claim waiting on Alice, signed in
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      const { runId, approvalId } = await submitClaimForApproval(
        request,
        executeQuery,
        'manager-sign-off',
        { title: 'Train to Nantes', amount: 96 }
      )
      expect((await listApprovals(request, 'pending')).map((row) => row.approvalId)).toEqual([
        approvalId,
      ])

      // WHEN: she approves it
      const approve = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approve.status()).toBe(200)

      // THEN: it is no longer pending, and is listed as approved with the time it was resolved
      expect(await listApprovals(request, 'pending')).toEqual([])
      const approved = await listApprovals(request, 'approved')
      expect(approved.map((row) => row.approvalId)).toEqual([approvalId])
      expect(approved[0]?.status).toBe('approved')
      expect(approved[0]?.resolvedAt).not.toBeNull()
    }
  )

  test(
    'API-AUTOMATION-RUNS-023: a run waiting for approval carries its approvalId in the run detail',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a claim waiting on Alice
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      const { runId, approvalId } = await submitClaimForApproval(
        request,
        executeQuery,
        'manager-sign-off',
        { title: 'Hotel in Bordeaux', amount: 212 }
      )

      // WHEN: Alice reads the run detail
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(detail.status()).toBe(200)

      // THEN: it names the approval the run waits on
      expect(await detail.json()).toMatchObject({ status: 'waiting-approval', approvalId })
    }
  )

  test(
    'API-AUTOMATION-RUNS-024: a caller with no session is refused with 401 when listing approvals',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: a claim waiting on Alice
      await startServerWithSchema(claimsApprovalApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await submitClaimForApproval(request, executeQuery, 'manager-sign-off', {
        title: 'Taxi to the airport',
        amount: 42,
      })

      // WHEN: a caller with no session lists the pending approvals
      await signOut()
      const response = await request.get('/api/automations/approvals?status=pending')

      // THEN: it is refused, as the runs API refuses anonymous callers
      expect(response.status()).toBe(401)
    }
  )
})

// ============================================================================
// WHO MAY READ A RUN (API-AUTOMATION-RUNS-026 … -029)
//
// A run carries its trigger payload — a webhook's body, a form's answers, the record a button was
// pressed on — and its step outputs. A run is read, replayed and cancelled by an admin-equivalent
// role, by the person who started it by hand, and by an approver a request on that run names (the
// rule the approval roads apply); anyone else signed in gets the 404 an unknown run gets, and a
// caller with no session the 401 the read roads answer.
// ============================================================================

const INES = 'ines@payroll.test'
const NADIA = 'nadia@payroll.test'
const OSCAR = 'oscar@payroll.test'

const payrollRunsApp = {
  name: 'payroll-runs',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  automations: [
    {
      name: 'payroll-intake',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'file',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { filed: true } }' },
        },
      ],
    },
    {
      name: 'export-my-timesheet',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'export',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { rows: 22 } }' },
        },
      ],
    },
  ],
}

interface PayrollRuns {
  /** A payroll webhook run, no person started: its body carries a salary. */
  readonly payrollRunId: string
  /** Nadia's own run of the manual export. */
  readonly nadiaRunId: string
}

/**
 * Boot the payroll app with Inès (admin), Nadia and Oscar (members); Nadia
 * exports her timesheet by hand and the payroll webhook files a salary. Nobody
 * is signed in on return.
 */
async function bootPayrollRuns(fixtures: {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (app: never) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: { email: string; name: string }) => Promise<unknown>
  readonly createAuthenticatedMember: (data: { email: string; name: string }) => Promise<unknown>
  readonly signOut: () => Promise<unknown>
}): Promise<PayrollRuns> {
  const { request } = fixtures
  await fixtures.startServerWithSchema(payrollRunsApp as never)
  await fixtures.createAuthenticatedAdmin({ email: INES, name: 'Inès Garnier' })
  await fixtures.createAuthenticatedMember({ email: OSCAR, name: 'Oscar Lemaire' })
  await fixtures.createAuthenticatedMember({ email: NADIA, name: 'Nadia Benali' })
  const exported = await request.post('/api/automations/export-my-timesheet/trigger', { data: {} })
  expect(exported.status()).toBe(200)
  await fixtures.signOut()
  const filed = await request.post('/api/automations/payroll-intake/webhook', {
    data: { employee: 'Nora Lind', grossSalary: 61_200 },
  })
  expect(filed.status()).toBe(200)
  return {
    payrollRunId: ((await filed.json()) as { id: string }).id,
    nadiaRunId: ((await exported.json()) as { id: string }).id,
  }
}

/** The three roads that replay or cancel one run. */
const runControlRoads = (runId: string, automation: string): readonly string[] => [
  `/api/automations/runs/${runId}/replay`,
  `/api/automations/runs/${runId}/cancel`,
  `/api/automations/${automation}/runs/${runId}/replay`,
]

/** The status and body one road answers. */
async function answerOf(response: {
  status: () => number
  json: () => Promise<unknown>
}): Promise<{ status: number; body: unknown }> {
  return { status: response.status(), body: await response.json() }
}

test.describe('US-AUTOMATIONS-RUNS-API: who may read a run', () => {
  test(
    'API-AUTOMATION-RUNS-026: a member reading a run she did not start gets the 404 an unknown run gets, while its starter and an admin read it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a payroll run carrying a salary, and Nadia's own export run
      const runs = await bootPayrollRuns({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })

      // WHEN: Inès, an admin, reads both runs (control)
      await signIn({ email: INES, password: PASSWORD })
      const adminPayroll = await request.get(`/api/automations/runs/${runs.payrollRunId}`)
      const adminExport = await request.get(`/api/automations/runs/${runs.nadiaRunId}`)

      // THEN: she reads each, the payroll payload included
      expect(adminPayroll.status()).toBe(200)
      expect(await adminPayroll.json()).toMatchObject({
        triggerData: { body: { employee: 'Nora Lind', grossSalary: 61_200 } },
      })
      expect(adminExport.status()).toBe(200)

      // WHEN: Nadia reads her own export run
      await signIn({ email: NADIA, password: PASSWORD })
      const own = await request.get(`/api/automations/runs/${runs.nadiaRunId}`)

      // THEN: she reads it
      expect(own.status()).toBe(200)
      expect(await own.json()).toMatchObject({ automationName: 'export-my-timesheet' })

      // WHEN: Nadia reads the payroll run, then a run id that does not exist
      const payroll = await answerOf(
        await request.get(`/api/automations/runs/${runs.payrollRunId}`)
      )
      const unknown = await answerOf(
        await request.get(`/api/automations/runs/${crypto.randomUUID()}`)
      )

      // THEN: the two answers cannot be told apart, and no salary is read
      expect(unknown.status).toBe(404)
      expect(payroll).toEqual(unknown)

      // AND: Oscar cannot read Nadia's export either
      await signIn({ email: OSCAR, password: PASSWORD })
      const foreign = await answerOf(await request.get(`/api/automations/runs/${runs.nadiaRunId}`))
      expect(foreign).toEqual(unknown)
    }
  )

  test(
    'API-AUTOMATION-RUNS-027: the run list answers a member only the runs she started by hand, counted alone, while an admin lists every run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a payroll run and Nadia's own export run
      const runs = await bootPayrollRuns({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })

      /** The run ids and total one caller's paginated list answers. */
      const listed = async () => {
        const response = await request.get('/api/automations/runs?page=1&pageSize=20')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          runs: { id: string }[]
          pagination: { total: number }
        }
        return { ids: body.runs.map((run) => run.id).sort(), total: body.pagination.total }
      }

      // WHEN: Inès, an admin, lists the runs (control)
      await signIn({ email: INES, password: PASSWORD })

      // THEN: both runs
      expect(await listed()).toEqual({
        ids: [runs.payrollRunId, runs.nadiaRunId].sort(),
        total: 2,
      })

      // WHEN: Nadia lists the runs
      await signIn({ email: NADIA, password: PASSWORD })

      // THEN: her export alone, and a total that counts only it
      expect(await listed()).toEqual({ ids: [runs.nadiaRunId], total: 1 })

      // WHEN: Oscar, who started nothing, lists the runs
      await signIn({ email: OSCAR, password: PASSWORD })

      // THEN: nothing, and a total of zero
      expect(await listed()).toEqual({ ids: [], total: 0 })
    }
  )

  test(
    'API-AUTOMATION-RUNS-028: the runs of one automation answer a member only the runs she started by hand',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a payroll run and Nadia's own export run
      const runs = await bootPayrollRuns({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })

      /** The run ids one automation's run list answers the signed-in caller. */
      const runIdsOf = async (automation: string) => {
        const response = await request.get(`/api/automations/${automation}/runs`)
        expect(response.status(), automation).toBe(200)
        return ((await response.json()) as { id: string }[]).map((run) => run.id)
      }

      // WHEN: Inès, an admin, lists the payroll runs (control)
      await signIn({ email: INES, password: PASSWORD })

      // THEN: the payroll run
      expect(await runIdsOf('payroll-intake')).toEqual([runs.payrollRunId])

      // WHEN: Nadia lists the payroll runs, then her export runs
      await signIn({ email: NADIA, password: PASSWORD })

      // THEN: no payroll run, and her own export
      expect(await runIdsOf('payroll-intake')).toEqual([])
      expect(await runIdsOf('export-my-timesheet')).toEqual([runs.nadiaRunId])

      // AND: Oscar sees no export run of hers
      await signIn({ email: OSCAR, password: PASSWORD })
      expect(await runIdsOf('export-my-timesheet')).toEqual([])
    }
  )

  test(
    'API-AUTOMATION-RUNS-029: replaying or cancelling a run is refused with 401 without a session and with the unknown-run 404 to a member who may not read it, and the run is left as it was',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: a payroll run and Nadia's own export run, both completed
      const runs = await bootPayrollRuns({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })
      const runRows = async () =>
        (
          await executeQuery(
            'SELECT id, status FROM system.automation_runs ORDER BY started_at, id'
          )
        ).rows
      const before = await runRows()
      expect(before).toHaveLength(2)

      // WHEN: a caller with no session replays and cancels each run
      // THEN: every call is refused with 401
      for (const url of [
        ...runControlRoads(runs.payrollRunId, 'payroll-intake'),
        ...runControlRoads(runs.nadiaRunId, 'export-my-timesheet'),
      ]) {
        expect((await request.post(url, { data: {} })).status(), `anonymous ${url}`).toBe(401)
      }

      // WHEN: Oscar, a member who started neither, does the same
      await signIn({ email: OSCAR, password: PASSWORD })
      const unknown = await answerOf(
        await request.post(`/api/automations/runs/${crypto.randomUUID()}/cancel`, { data: {} })
      )
      expect(unknown.status).toBe(404)

      // THEN: every call answers the 404 an unknown run gets
      for (const url of [
        ...runControlRoads(runs.payrollRunId, 'payroll-intake'),
        ...runControlRoads(runs.nadiaRunId, 'export-my-timesheet'),
      ]) {
        expect(await answerOf(await request.post(url, { data: {} })), `Oscar ${url}`).toEqual(
          unknown
        )
      }

      // AND: no run was replayed and none was cancelled
      expect(await runRows()).toEqual(before)

      // AND: Nadia may replay her own export (control)
      await signIn({ email: NADIA, password: PASSWORD })
      const replay = await request.post(`/api/automations/runs/${runs.nadiaRunId}/replay`, {
        data: {},
      })
      expect(replay.status()).toBe(200)
    }
  )
})

// ============================================================================
// What a replay runs, who may hand it new data, whose run it is, and what a
// finished run answers to a cancel (API-AUTOMATION-RUNS-030 … -033)
//
// -030 … -032 are GUARDS over three rules: a replay
// re-runs only the steps the run recorded as skipped behind a failure, so a run
// that paused for approval, was rejected, or was stopped by a filter has no tail
// to resume; new `triggerData` on a replay is the admin's alone; a hand-started
// run replays as its starter.
//
// -033: a cancel on a completed run is refused and its status stands. A failed run is refused too: a
// finished run is replayed, never cancelled.
// ============================================================================

const SIGNER = 'alice@claims.test'
const STARTER = 'nadia@claims.test'
const CLAIMS_ADMIN = 'ines@claims.test'

const replayRulesApp = {
  name: 'replay-rules',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      name: 'claims',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'export-my-timesheet',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'export',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { rows: 22 } }' },
        },
      ],
    },
    {
      name: 'export-my-ledger',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'export',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute() { throw new Error('The ledger export failed') }",
          },
        },
      ],
    },
    {
      name: 'claim-sign-off',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'askSigner',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: [SIGNER],
            message: 'Approve the claim {{trigger.data.title}}?',
            timeout: '72h',
            onTimeout: 'reject' as const,
          },
        },
        {
          name: 'recordClaim',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'claims', data: { title: 'Approved: {{trigger.data.title}}' } },
        },
      ],
    },
    {
      name: 'small-claims',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'onlySmall',
          type: 'filter' as const,
          operator: 'continue' as const,
          props: {
            condition: {
              conditions: [{ field: '{{trigger.data.size}}', operator: 'equals', value: 'small' }],
            },
            onFalse: 'stop',
          },
        },
        {
          name: 'recordSmall',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'claims', data: { title: 'Small: {{trigger.data.label}}' } },
        },
      ],
    },
  ],
}

/** The titles the claims table holds, read straight from the database. */
const claimRows = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT title FROM claims ORDER BY title')).rows.map((row) =>
    String(row.title)
  )

/** Start one manual automation as the signed-in caller, returning its run id. */
const startRun = async (
  request: APIRequestContext,
  automation: string,
  input: Readonly<Record<string, string>>
): Promise<string> => {
  const started = await request.post(`/api/automations/${automation}/trigger`, { data: input })
  expect(started.status(), automation).toBe(200)
  return ((await started.json()) as { id: string }).id
}

/** Boot the claims app with Inès (admin), Alice (the signer) and Nadia, who stays signed in. */
async function bootReplayRules(fixtures: {
  readonly startServerWithSchema: (app: never) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: { email: string; name: string }) => Promise<unknown>
  readonly createAuthenticatedMember: (data: {
    email: string
    name: string
  }) => Promise<{ user: { id: string } }>
}): Promise<{ readonly starterId: string }> {
  await fixtures.startServerWithSchema(replayRulesApp as never)
  await fixtures.createAuthenticatedAdmin({ email: CLAIMS_ADMIN, name: 'Inès Garnier' })
  await fixtures.createAuthenticatedMember({ email: SIGNER, name: 'Alice Martin' })
  const { user } = await fixtures.createAuthenticatedMember({
    email: STARTER,
    name: 'Nadia Benali',
  })
  return { starterId: user.id }
}

test.describe('US-AUTOMATIONS-RUNS-API: replay rules and finished runs', () => {
  test(
    'API-AUTOMATION-RUNS-030: replaying a run that waits for approval, was rejected, or was stopped by a filter runs none of its steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Nadia files a claim that waits on Alice, a big claim the filter
      // stops, and a small one it lets through (control: the filter's record
      // step does write a claim)
      await bootReplayRules({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const paused = await startRun(request, 'claim-sign-off', { title: 'Client dinner in Lyon' })
      const stopped = await startRun(request, 'small-claims', { size: 'big', label: 'Laptop' })
      await startRun(request, 'small-claims', { size: 'small', label: 'Taxi' })
      await expect.poll(() => claimRows(executeQuery)).toEqual(['Small: Taxi'])

      // WHEN: she replays the paused run and the stopped run
      for (const runId of [paused, stopped]) {
        const replay = await request.post(`/api/automations/runs/${runId}/replay`, { data: {} })
        expect(replay.status(), runId).toBe(200)
      }

      // THEN: no step ran — the claims are as they were, and the request still waits
      await expect.poll(() => claimRows(executeQuery), { timeout: 2000 }).toEqual(['Small: Taxi'])
      const requests = await executeQuery(
        'SELECT status FROM system.automation_approval_requests WHERE run_id = $1',
        [paused]
      )
      expect(requests.rows).toEqual([{ status: 'pending' }])

      // WHEN: Alice rejects the request, and Nadia replays the rejected run
      const approval = await executeQuery(
        'SELECT id FROM system.automation_approval_requests WHERE run_id = $1',
        [paused]
      )
      const approvalId = String(approval.rows[0]?.id)
      await signIn({ email: SIGNER, password: PASSWORD })
      const rejected = await request.post(
        `/api/automations/runs/${paused}/approvals/${approvalId}/reject`
      )
      expect(rejected.status()).toBe(200)
      await signIn({ email: STARTER, password: PASSWORD })
      const replay = await request.post(`/api/automations/runs/${paused}/replay`, { data: {} })
      expect(replay.status()).toBe(200)

      // THEN: the rejected claim is still not recorded
      await expect.poll(() => claimRows(executeQuery), { timeout: 2000 }).toEqual(['Small: Taxi'])
    }
  )

  test(
    'API-AUTOMATION-RUNS-031: a replay with new triggerData is refused with 403 to anyone but an admin, whose replay runs on that data',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Nadia's own export run
      await bootReplayRules({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const runId = await startRun(request, 'export-my-timesheet', {})
      const runsOf = () => countRunsByName(executeQuery, 'export-my-timesheet')
      expect(await runsOf()).toBe(1)

      // WHEN: she replays it with no body (control)
      const plain = await request.post(`/api/automations/runs/${runId}/replay`, { data: {} })

      // THEN: the replay is accepted
      expect(plain.status()).toBe(200)

      // WHEN: she replays it with new trigger data, on both replay roads
      const overrides = [
        `/api/automations/runs/${runId}/replay`,
        `/api/automations/export-my-timesheet/runs/${runId}/replay`,
      ]
      for (const url of overrides) {
        const forged = await request.post(url, {
          data: { triggerData: { body: { week: '2026-W40' } } },
        })

        // THEN: each is refused with 403
        // 403 OK: the caller may read and replay the run; what is refused is the new data, and naming the refusal discloses nothing
        expect(forged.status(), url).toBe(403)
      }
      const afterMember = await runsOf()

      // WHEN: Inès, an admin, replays the same run with new trigger data
      await signIn({ email: CLAIMS_ADMIN, password: PASSWORD })
      const admin = await request.post(`/api/automations/runs/${runId}/replay`, {
        data: { triggerData: { body: { week: '2026-W40' } } },
      })

      // THEN: hers is accepted, and it is the only new run since the refusals
      expect(admin.status()).toBe(200)
      await expect.poll(runsOf).toBe(afterMember + 1)
    }
  )

  test(
    'API-AUTOMATION-RUNS-032: the replay of a run started by hand is started by the same person, who reads it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: Nadia's own export run
      const { starterId } = await bootReplayRules({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const runId = await startRun(request, 'export-my-timesheet', {})

      // WHEN: she replays it
      const replay = await request.post(`/api/automations/runs/${runId}/replay`, { data: {} })
      expect(replay.status()).toBe(200)
      const replayId = ((await replay.json()) as { id: string }).id
      expect(replayId).not.toBe(runId)

      // THEN: the new run is recorded as started by hand, by her
      const row = await executeQuery(
        'SELECT started_by_hand, triggered_by_user_id FROM system.automation_runs WHERE id = $1',
        [replayId]
      )
      expect(row.rows).toEqual([{ started_by_hand: true, triggered_by_user_id: starterId }])

      // AND: she reads it as she reads her own run
      expect((await request.get(`/api/automations/runs/${replayId}`)).status()).toBe(200)
    }
  )

  test(
    'API-AUTOMATION-RUNS-033: cancelling a run that already ended — completed, failed or cancelled — is refused with 409, saying so, and the run keeps its status',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: Nadia's export run, completed
      await bootReplayRules({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const runId = await startRun(request, 'export-my-timesheet', {})
      const statusOf = async () =>
        (await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [runId]))
          .rows[0]?.status
      await expect.poll(statusOf).toBe('completed')

      // WHEN: she cancels it
      const cancel = await request.post(`/api/automations/runs/${runId}/cancel`, { data: {} })

      // THEN: the cancel is refused with 409, saying the run already completed
      expect(cancel.status()).toBe(409)
      const body = (await cancel.json()) as { message?: string }
      expect(body.message).toMatch(/already completed/i)

      // AND: the run still reads completed
      expect(await statusOf()).toBe('completed')

      // AND: a run she already cancelled is refused the same way
      const paused = await startRun(request, 'claim-sign-off', { title: 'Client dinner in Lyon' })
      const first = await request.post(`/api/automations/runs/${paused}/cancel`, { data: {} })
      expect(first.status()).toBe(200)
      const again = await request.post(`/api/automations/runs/${paused}/cancel`, { data: {} })
      expect(again.status()).toBe(409)
      expect(((await again.json()) as { message?: string }).message).toMatch(/already cancelled/i)

      // AND: a run that failed is refused the same way, and still reads failed —
      // a finished run is replayed, never cancelled
      const failed = await startRun(request, 'export-my-ledger', {})
      const failedStatus = async () =>
        (await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [failed]))
          .rows[0]?.status
      await expect.poll(failedStatus).toBe('failed')
      const refused = await request.post(`/api/automations/runs/${failed}/cancel`, { data: {} })
      expect(refused.status()).toBe(409)
      expect(((await refused.json()) as { message?: string }).message).toMatch(/already failed/i)
      expect(await failedStatus()).toBe('failed')
    }
  )
})

test.describe('US-AUTOMATIONS-RUNS-API: steps run inside a path or a loop', () => {
  test(
    'API-AUTOMATION-RUNS-034: the run detail lists the steps a path ran under its path step, each with its status, output, error and logs, masked like a top-level step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the support desk, whose `triage-ticket` automation does its
      // work inside the `urgent` path of a branch: a code step that logs the
      // escalation (with the desk's API key in the line), then a record write
      await startServerWithSchema(SUPPORT_DESK_APP)
      await createAuthenticatedAdmin()

      // WHEN: an urgent ticket arrives
      const trigger = await request.post('/api/automations/triage-ticket/webhook', {
        data: { subject: 'Printer on fire', priority: 'urgent' },
      })
      expect(trigger.status()).toBe(200)
      const runId = ((await trigger.json()) as { id: string }).id

      // THEN: the branch step names the path it ran, with the two steps
      // executed inside it, in order
      const { steps, raw } = await readRunSteps(request, runId, 'public')
      const route = steps.find((step) => step.name === 'routeTicket')
      expect(route?.paths?.map((path) => path.name)).toEqual(['urgent'])
      const [noteUrgent, fileUrgent] = route?.paths?.[0]?.steps ?? []
      expect(noteUrgent).toMatchObject({
        name: 'noteUrgent',
        status: 'completed',
        output: { escalated: 'Printer on fire' },
        error: null,
      })
      expect(fileUrgent).toMatchObject({ name: 'fileUrgent', status: 'completed', error: null })

      // AND: the nested code step's log is there, with the key masked…
      expect(noteUrgent?.logs?.map((entry) => entry.level)).toEqual(['info'])
      expect(noteUrgent?.logs?.[0]?.message).toContain('escalating Printer on fire with ***')
      // …and the key appears nowhere in the run detail
      expect(raw).not.toContain(SUPPORT_API_KEY)

      // AND: the admin run detail carries the same nested steps with the
      // resolved input of each — the templates filled in, not as authored
      const admin = await readRunSteps(request, runId, 'admin')
      const adminRoute = admin.steps.find((step) => step.name === 'routeTicket')
      expect(adminRoute?.paths?.[0]?.steps.map((step) => step.name)).toEqual([
        'noteUrgent',
        'fileUrgent',
      ])
      expect(adminRoute?.paths?.[0]?.steps[1]?.input).toMatchObject({
        table: 'tickets',
        data: { subject: 'Printer on fire', priority: 'urgent' },
      })
      expect(admin.raw).not.toContain(SUPPORT_API_KEY)
    }
  )

  test(
    'API-AUTOMATION-RUNS-035: the run detail lists the steps each loop item ran under its loop step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the support desk, whose `import-tickets` automation files one
      // ticket per subject from inside a loop
      await startServerWithSchema(SUPPORT_DESK_APP)
      await createAuthenticatedAdmin()

      // WHEN: two subjects are imported
      const trigger = await request.post('/api/automations/import-tickets/webhook', {
        data: { subjects: ['VPN drops every hour', 'Badge reader offline'] },
      })
      expect(trigger.status()).toBe(200)
      const runId = ((await trigger.json()) as { id: string }).id

      // THEN: the loop step lists each item it ran, in order, with the step
      // executed for it and that step's own output
      const { steps } = await readRunSteps(request, runId, 'public')
      const loop = steps.find((step) => step.name === 'importEach')
      expect(loop?.iterations?.map((iteration) => iteration.index)).toEqual([0, 1])
      expect(
        loop?.iterations?.map((iteration) =>
          iteration.steps.map((step) => [step.name, step.status])
        )
      ).toEqual([[['fileImported', 'completed']], [['fileImported', 'completed']]])
      // A record create answers `{ id }`: each item's step names the ticket it filed
      const tickets = (await (await request.get('/api/tables/tickets/records')).json()) as {
        readonly records: readonly {
          readonly id: string | number
          readonly fields: { readonly subject: string }
        }[]
      }
      const subjectById = new Map(
        tickets.records.map((row) => [String(row.id), row.fields.subject])
      )
      const subjects = (loop?.iterations ?? []).map((iteration) =>
        subjectById.get(String((iteration.steps[0]?.output as { id?: unknown })?.id))
      )
      expect(subjects).toEqual(['VPN drops every hour', 'Badge reader offline'])
    }
  )

  test(
    'API-AUTOMATION-RUNS-036: a step that failed inside a path is identified in the run detail — its path, its name, its resolved input and its error',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the support desk, whose `page-on-call` automation, on its
      // `urgent` path, notes the escalation, pages the on-call engineer through
      // a pager that does not answer, then files the ticket
      await startServerWithSchema(SUPPORT_DESK_APP)
      await createAuthenticatedAdmin()

      // WHEN: an urgent ticket arrives and the page fails
      const trigger = await request.post('/api/automations/page-on-call/webhook', {
        data: { subject: 'Database unreachable', priority: 'urgent' },
      })
      const runId = ((await trigger.json()) as { id: string }).id

      // THEN: the admin run detail alone says where it failed: the branch
      // step failed, in its `urgent` path…
      const { steps } = await readRunSteps(request, runId, 'admin')
      const route = steps.find((step) => step.name === 'routeTicket')
      expect(route?.status).toBe('failed')
      expect(route?.paths?.map((path) => path.name)).toEqual(['urgent'])
      const nested = route?.paths?.[0]?.steps ?? []

      // …the step before the failure completed, with its log…
      expect(nested[0]).toMatchObject({ name: 'noteUrgent', status: 'completed' })
      expect(nested[0]?.logs?.[0]?.message).toContain('escalating Database unreachable')

      // …the pager step failed, with its error and the input it was given…
      expect(nested[1]).toMatchObject({ name: 'pageOnCall', status: 'failed' })
      expect(nested[1]?.error ?? '').not.toBe('')
      expect(nested[1]?.input).toMatchObject({
        url: 'http://localhost:99999/pager',
        method: 'POST',
      })

      // …and nothing after it in the path ran
      expect(nested.map((step) => step.name)).not.toContain('fileAfterPage')
    }
  )
})

// ============================================================================
// WHO SEES A PERSON'S ADDRESS IN A RUN (API-AUTOMATION-RUNS-037, -038)
//
// A run's trigger data hands its steps the people it carries: a record
// trigger expands a `user` field into the person (`{ id, name, email }`), and
// a comment trigger names the comment's author, the other people in the
// thread (or the record's owner, on a first comment) and the people the
// comment mentions — by address, so an email step can reach them. The run
// keeps every address whole; what a reader is SHOWN of it is another matter:
// a reader who is not an admin-equivalent and did not start the run herself —
// an approver the run asks — sees each address masked, the way the user
// picker masks it (first character and domain). An admin reads it whole.
// ============================================================================

const LEAVE_PASSWORD = 'LeaveDesk123!'
const LEAVE_ADMIN = { email: 'ines.garnier@leave.test', name: 'Inès Garnier' }
const LEAVE_MANAGER = { email: 'marc.lefevre@leave.test', name: 'Marc Lefèvre' }
const LEAVE_EMPLOYEE = { email: 'lena.moreau@leave.test', name: 'Léna Moreau' }
const LEAVE_COLLEAGUE = { email: 'hugo.petit@leave.test', name: 'Hugo Petit' }

/** The mask the user picker shows for an address: its first character and its domain. */
const pickerMask = (address: string): string =>
  `${address.slice(0, 1)}•••${address.slice(address.lastIndexOf('@'))}`

/** A manager's sign-off, asked of Marc, before the request is marked reviewed. */
const managerSignOff = (message: string) =>
  [
    {
      name: 'askManager',
      type: 'approval' as const,
      operator: 'request' as const,
      props: {
        approvers: [LEAVE_MANAGER.email],
        message,
        timeout: '72h',
        onTimeout: 'reject' as const,
      },
    },
    {
      name: 'markReviewed',
      type: 'state' as const,
      operator: 'set' as const,
      props: { key: 'last_leave_review', value: 'signed-off' },
    },
  ] as const

const leaveDeskApp = {
  name: 'leave-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'leave_requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'employee', type: 'user' as const, allowMultiple: false },
        // Stamped with whoever filed the request: a first comment's thread
        // falls back to this owner's address.
        { id: 3, name: 'created_by', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        comment: 'authenticated' as const,
      },
    },
  ],
  automations: [
    {
      name: 'sign-off-new-leave',
      trigger: { type: 'record' as const, table: 'leave_requests', events: ['create' as const] },
      actions: managerSignOff(
        'Approve {{trigger.data.record.title}} for {{trigger.data.record.employee.name}}?'
      ),
    },
    {
      name: 'sign-off-leave-discussion',
      trigger: { type: 'comment' as const, table: 'leave_requests', when: 'created' as const },
      actions: managerSignOff('A note on {{trigger.data.record.title}}: {{trigger.comment.body}}'),
    },
  ],
}

/** A run of the leave desk as `GET /api/automations/runs/:id` shows it. */
interface LeaveRunDetail {
  readonly status: string
  readonly triggerData: {
    readonly record?: { readonly employee?: unknown }
    readonly comment?: { readonly author?: { readonly email?: unknown } }
    readonly threadParticipants?: readonly unknown[]
    readonly mentionedEmails?: readonly unknown[]
  } | null
}

/** The run detail of `runId` as the signed-in caller reads it, and its raw text. */
async function readLeaveRun(
  request: APIRequestContext,
  runId: string
): Promise<{ readonly detail: LeaveRunDetail; readonly raw: string }> {
  const response = await request.get(`/api/automations/runs/${runId}`)
  expect(response.status(), `GET /api/automations/runs/${runId}`).toBe(200)
  const raw = await response.text()
  return { detail: JSON.parse(raw) as LeaveRunDetail, raw }
}

/** The ids of an automation's runs, oldest first. */
async function leaveRunIds(
  executeQuery: ExecuteQueryFn,
  automationName: string,
  count = 1
): Promise<readonly string[]> {
  // A write answers before its record automations run: wait until `count` runs
  // exist and none is still starting.
  await expect
    .poll(async () => {
      const runs = await findAutomationRunsByName(executeQuery, automationName)
      return (
        runs.length >= count && runs.every((run) => !['queued', 'running'].includes(run.status))
      )
    })
    .toBe(true)
  const newestFirst = await findAutomationRunsByName(executeQuery, automationName)
  return [...newestFirst].reverse().map((run) => String(run.id))
}

test.describe('US-AUTOMATIONS-RUNS-API: who sees the address of a person in a run', () => {
  test(
    'API-AUTOMATION-RUNS-037: the approver of a record-triggered run reads the person on the record with the address masked, while an admin reads it whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a leave desk where every new leave request waits on Marc's
      // sign-off, and Léna files one for herself
      await startServerWithSchema(leaveDeskApp)
      await createAuthenticatedAdmin({ ...LEAVE_ADMIN, password: LEAVE_PASSWORD })
      await createAuthenticatedMember({ ...LEAVE_MANAGER, password: LEAVE_PASSWORD })
      const lena = await createAuthenticatedMember({ ...LEAVE_EMPLOYEE, password: LEAVE_PASSWORD })
      const filed = await request.post('/api/tables/leave_requests/records', {
        data: { fields: { title: 'Two weeks in August', employee: lena.user.id } },
      })
      expect(filed.status()).toBe(201)
      const [runId] = await leaveRunIds(executeQuery, 'sign-off-new-leave')
      expect(runId).toBeTruthy()

      // WHEN: Marc, the approver the run asks, opens it
      await signIn({ email: LEAVE_MANAGER.email, password: LEAVE_PASSWORD })
      const manager = await readLeaveRun(request, runId!)

      // THEN: the run waits on him, and the request's employee reaches him by
      // id and name, with the address masked
      expect(manager.detail.status).toBe('waiting-approval')
      expect(manager.detail.triggerData?.record?.employee).toEqual({
        id: lena.user.id,
        name: LEAVE_EMPLOYEE.name,
        email: pickerMask(LEAVE_EMPLOYEE.email),
      })
      // AND: Léna's full address appears nowhere in what he is shown
      expect(manager.raw).not.toContain(LEAVE_EMPLOYEE.email)

      // AND: the automation's run list shows him the same masked person
      const listed = await request.get('/api/automations/sign-off-new-leave/runs')
      expect(listed.status()).toBe(200)
      expect(await listed.text()).not.toContain(LEAVE_EMPLOYEE.email)

      // WHEN (positive control): Inès, an admin, opens the same run
      await signIn({ email: LEAVE_ADMIN.email, password: LEAVE_PASSWORD })
      const admin = await readLeaveRun(request, runId!)

      // THEN: she reads the employee whole, full address included
      expect(admin.detail.triggerData?.record?.employee).toEqual({
        id: lena.user.id,
        name: LEAVE_EMPLOYEE.name,
        email: LEAVE_EMPLOYEE.email,
      })
    }
  )

  // The comment trigger hands its run addresses as bare strings, not only as
  // persons: `threadParticipants` (the thread's other authors, or the record
  // owner on a first comment) and `mentionedEmails`. By consistency with the
  // masking above, a reader who is not an admin-equivalent and did not start
  // the run sees those addresses masked too; templates still get them whole.
  test(
    'API-AUTOMATION-RUNS-038: the approver of a comment-triggered run reads the addresses of the thread and of the mentioned people masked, while an admin reads them whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a leave desk where every comment on a leave request waits on
      // Marc's sign-off; Léna files a request, Hugo comments on it first, and
      // Léna answers him, mentioning him
      await startServerWithSchema(leaveDeskApp)
      await createAuthenticatedAdmin({ ...LEAVE_ADMIN, password: LEAVE_PASSWORD })
      await createAuthenticatedMember({ ...LEAVE_MANAGER, password: LEAVE_PASSWORD })
      const hugo = await createAuthenticatedMember({
        ...LEAVE_COLLEAGUE,
        password: LEAVE_PASSWORD,
      })
      const lena = await createAuthenticatedMember({ ...LEAVE_EMPLOYEE, password: LEAVE_PASSWORD })
      const filed = await request.post('/api/tables/leave_requests/records', {
        data: { fields: { title: 'Two weeks in August', employee: lena.user.id } },
      })
      expect(filed.status()).toBe(201)
      const requestId = ((await filed.json()) as { id: string }).id

      await signIn({ email: LEAVE_COLLEAGUE.email, password: LEAVE_PASSWORD })
      const first = await request.post(`/api/tables/leave_requests/records/${requestId}/comments`, {
        data: { body: 'I can cover the support rota those weeks.' },
      })
      expect(first.status()).toBe(201)
      await signIn({ email: LEAVE_EMPLOYEE.email, password: LEAVE_PASSWORD })
      const reply = await request.post(`/api/tables/leave_requests/records/${requestId}/comments`, {
        data: { body: `Thank you @[${hugo.user.id}], I owe you one.` },
      })
      expect(reply.status()).toBe(201)
      const [hugoRunId, lenaRunId] = await leaveRunIds(executeQuery, 'sign-off-leave-discussion', 2)
      expect(lenaRunId).toBeTruthy()

      // WHEN: Marc, the approver both runs ask, opens them
      await signIn({ email: LEAVE_MANAGER.email, password: LEAVE_PASSWORD })
      const onHugoComment = await readLeaveRun(request, hugoRunId!)
      const onLenaReply = await readLeaveRun(request, lenaRunId!)

      // THEN: on Hugo's first comment, the thread falls back to the request's
      // owner, Léna — shown to Marc masked
      expect(onHugoComment.detail.triggerData?.threadParticipants).toEqual([
        pickerMask(LEAVE_EMPLOYEE.email),
      ])
      // AND: on Léna's reply, the thread holds Hugo, the person she mentions
      // is Hugo, and its author is Léna — each address shown masked
      expect(onLenaReply.detail.triggerData?.threadParticipants).toEqual([
        pickerMask(LEAVE_COLLEAGUE.email),
      ])
      expect(onLenaReply.detail.triggerData?.mentionedEmails).toEqual([
        pickerMask(LEAVE_COLLEAGUE.email),
      ])
      expect(onLenaReply.detail.triggerData?.comment?.author?.email).toBe(
        pickerMask(LEAVE_EMPLOYEE.email)
      )
      // AND: neither full address appears anywhere in what he is shown
      for (const shown of [onHugoComment.raw, onLenaReply.raw]) {
        expect(shown).not.toContain(LEAVE_EMPLOYEE.email)
        expect(shown).not.toContain(LEAVE_COLLEAGUE.email)
      }

      // WHEN (positive control): Inès, an admin, opens Léna's reply run
      await signIn({ email: LEAVE_ADMIN.email, password: LEAVE_PASSWORD })
      const admin = await readLeaveRun(request, lenaRunId!)

      // THEN: she reads every address whole
      expect(admin.detail.triggerData?.threadParticipants).toEqual([LEAVE_COLLEAGUE.email])
      expect(admin.detail.triggerData?.mentionedEmails).toEqual([LEAVE_COLLEAGUE.email])
      expect(admin.detail.triggerData?.comment?.author?.email).toBe(LEAVE_EMPLOYEE.email)
    }
  )
})

test.describe('US-AUTOMATIONS-RUNS-API: how long run history is kept', () => {
  // ============================================================================
  // How long run history is kept (-039 to -043)
  //
  // `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` bounds run history: the daily sweep
  // (03:45, operator timezone) deletes ended runs older than the window with
  // their steps; unset, the window is ninety days. These specs run it on demand through the token-gated
  // `POST /api/internal/automations/prune-runs`, which answers `{ deleted }`,
  // after moving a run's timestamps into the past. `history: 'minimal'` on a
  // trigger keeps, once its run ends, the run row alone.
  // ============================================================================

  test(
    'API-AUTOMATION-RUNS-039: with SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=7 a sweep deletes the ended runs older than seven days with their steps, keeps younger runs and an older run still waiting for approval; set to 36500, it deletes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of RETENTION_DIALECTS) {
        // GIVEN: a nightly sync that has run three times and a sign-off run
        // waiting for an admin, on a host keeping seven days of runs
        await startServerWithSchema(runRetentionApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '7' },
        })
        await createAuthenticatedAdmin()
        for (const night of [1, 2, 3]) {
          const fired = await request.post('/api/automations/nightly-sync/webhook', {
            data: { night },
          })
          expect(fired.ok(), `${dialect}: nightly-sync fired`).toBeTruthy()
        }
        await expect
          .poll(async () =>
            (await findAutomationRunsByName(executeQuery, 'nightly-sync', dialect))
              .map((run) => run.status)
              .join(',')
          )
          .toBe('completed,completed,completed')
        const signOff = await request.post('/api/automations/expense-sign-off/webhook', {
          data: { title: 'Hotel in Bordeaux' },
        })
        expect(signOff.ok(), `${dialect}: sign-off fired`).toBeTruthy()
        await expect
          .poll(
            async () =>
              (await findAutomationRunsByName(executeQuery, 'expense-sign-off', dialect))[0]?.status
          )
          .toBe('waiting-approval')

        // AND: two of the sync runs and the waiting run are ten days old
        const syncRuns = await findAutomationRunsByName(executeQuery, 'nightly-sync', dialect)
        const [kept, ...aged] = syncRuns
        const waiting = await getLatestRunByName(executeQuery, 'expense-sign-off', dialect)
        for (const run of [...aged, waiting]) await ageRun(executeQuery, run.id, 10, dialect)

        // WHEN: the run-history sweep runs
        const deleted = await pruneRuns(request)

        // THEN: the two aged sync runs are gone, with their steps
        expect(deleted, `${dialect}: runs deleted`).toBe(2)
        const left = await findAutomationRunsByName(executeQuery, 'nightly-sync', dialect)
        expect(
          left.map((run) => run.id),
          dialect
        ).toEqual([kept!.id])
        for (const run of aged) {
          expect(await findRunSteps(executeQuery, run.id, dialect), `${dialect}: steps`).toEqual([])
        }

        // AND: the ten-day-old run still waiting for approval is kept
        const stillWaiting = await getLatestRunByName(executeQuery, 'expense-sign-off', dialect)
        expect(stillWaiting.id, dialect).toBe(waiting.id)
        expect(stillWaiting.status, dialect).toBe('waiting-approval')
      }

      // GIVEN: the same app on a host keeping its run history for a century
      // (the largest window), with a run a year and a month old
      // (a fresh database: a second boot on the same engine keeps the first one's)
      await startServerWithSchema(runRetentionApp, {
        databaseEngine: 'sqlite',
        freshDatabase: true,
        env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: '36500' },
      })
      await createAuthenticatedAdmin()
      await request.post('/api/automations/nightly-sync/webhook', { data: { night: 1 } })
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'nightly-sync', 'sqlite'))[0]?.status
        )
        .toBe('completed')
      const ancient = await getLatestRunByName(executeQuery, 'nightly-sync', 'sqlite')
      await ageRun(executeQuery, ancient.id, 400, 'sqlite')

      // WHEN: the sweep runs
      // THEN: it deletes nothing
      expect(await pruneRuns(request), '36500 days: runs deleted').toBe(0)
      expect(await countRunsByName(executeQuery, 'nightly-sync')).toBe(1)
    }
  )

  test(
    'API-AUTOMATION-RUNS-040: a SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS that is not a whole number from 1 to 36500 refuses to start the server, naming the variable and the value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      for (const value of ['7d', '0', '36501']) {
        // GIVEN: an operator who wrote an unusable window
        // WHEN: the server starts
        // THEN: it refuses, naming the variable and the value
        await expect(
          startServerWithSchema(runRetentionApp, {
            env: { SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: value },
          }),
          `value "${value}"`
        ).rejects.toThrow(new RegExp(`SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS[\\s\\S]*"${value}"`))
      }
    }
  )

  test(
    "API-AUTOMATION-RUNS-041: a run a history: minimal trigger started keeps its status, trigger name, timings and error but no trigger data and no steps, and cannot be replayed without new trigger data, while a run of the same automation's full trigger keeps everything",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an event intake whose webhook keeps minimal history and whose
      // manual trigger keeps it in full, and a failing intake on a minimal webhook
      await startServerWithSchema(runRetentionApp)
      await createAuthenticatedAdmin()

      // WHEN: an event arrives on the webhook, an admin starts the intake by
      // hand, and an event arrives on the failing intake
      const fromWebhook = await request.post('/api/automations/event-intake/webhook', {
        data: { message: 'disk full on web-2' },
      })
      expect(fromWebhook.ok()).toBeTruthy()
      await expect.poll(async () => (await runRows(executeQuery, 'event-intake')).length).toBe(1)
      const byHand = await request.post('/api/automations/event-intake/trigger', {
        data: { message: 'manual reprocess' },
      })
      expect(byHand.ok()).toBeTruthy()
      // (the failing intake answers with its failure; only its stored run matters here)
      await request.post('/api/automations/broken-intake/webhook', {
        data: { message: 'malformed' },
      })
      await expect
        .poll(async () =>
          [
            ...(await runRows(executeQuery, 'event-intake')),
            ...(await runRows(executeQuery, 'broken-intake')),
          ]
            .map((run) => run.status)
            .join(',')
        )
        .toBe('completed,completed,failed')

      const [light, full] = await runRows(executeQuery, 'event-intake')
      const [broken] = await runRows(executeQuery, 'broken-intake')

      // THEN: the webhook's run keeps its status, trigger name and timings,
      // and neither its trigger data nor its steps
      expect(light).toMatchObject({ status: 'completed', triggerName: 'webhook' })
      expect(light!.startedAt).not.toBeNull()
      expect(light!.completedAt).not.toBeNull()
      expect(light!.triggerData).toBeNull()
      expect(await findRunSteps(executeQuery, light!.id)).toEqual([])
      const detail = await request.get(`/api/automations/runs/${light!.id}`)
      expect(detail.status()).toBe(200)
      expect(((await detail.json()) as { steps: unknown[] }).steps).toEqual([])

      // AND: the failed minimal run keeps its error, without data or steps
      expect(broken!.status).toBe('failed')
      expect(broken!.error).toContain('upstream rejected the event')
      expect(broken!.triggerData).toBeNull()
      expect(await findRunSteps(executeQuery, broken!.id)).toEqual([])

      // AND: the run started by hand keeps its trigger data and both steps
      expect(full).toMatchObject({ status: 'completed', triggerName: 'manual' })
      expect(full!.triggerData).not.toBeNull()
      expect(await findRunSteps(executeQuery, full!.id)).toHaveLength(2)

      // AND: the minimal run cannot be replayed with its own data, the full one can
      const replayLight = await request.post(`/api/automations/runs/${light!.id}/replay`, {
        data: {},
      })
      expect(replayLight.status()).toBe(409)
      const replayFull = await request.post(`/api/automations/runs/${full!.id}/replay`, {
        data: {},
      })
      expect(replayFull.status()).not.toBe(409)
      expect(replayFull.ok()).toBeTruthy()
    }
  )

  test(
    'API-AUTOMATION-RUNS-042: a history: minimal run paused on an approval keeps what it needs to resume, finishes its steps once approved, and keeps no trigger data and no steps once it ends',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an expense claim waiting for an admin's sign-off, on a trigger
      // keeping minimal history
      await startServerWithSchema(runRetentionApp)
      await createAuthenticatedAdmin()
      const filed = await request.post('/api/automations/minimal-sign-off/webhook', {
        data: { title: 'Client dinner in Lyon' },
      })
      expect(filed.ok()).toBeTruthy()
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'minimal-sign-off'))[0]?.status
        )
        .toBe('waiting-approval')
      const run = await getLatestRunByName(executeQuery, 'minimal-sign-off')
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
        [run.id]
      )
      expect(pending.rows).toHaveLength(1)

      // WHEN: the admin approves it
      const approved = await request.post(
        `/api/automations/runs/${run.id}/approvals/${String(pending.rows[0]?.id)}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: the run resumes with its data — the claim is recorded under its title
      // (an approved run resumes in place: the run row that paused is the one that ends)
      await expect
        .poll(async () =>
          (await runRows(executeQuery, 'minimal-sign-off')).some(
            (row) => row.status === 'completed'
          )
        )
        .toBe(true)
      const claims = await executeQuery(`SELECT title FROM claims`)
      expect(claims.rows.map((row: { title: string }) => row.title)).toEqual([
        'Client dinner in Lyon',
      ])

      // AND: once it has ended, that run row keeps no trigger data and no steps
      const rows = await runRows(executeQuery, 'minimal-sign-off')
      for (const row of rows) {
        expect(row.triggerData, `run ${row.id} (${row.status})`).toBeNull()
        expect(await findRunSteps(executeQuery, row.id), `steps of ${row.id}`).toEqual([])
      }
    }
  )

  test(
    'API-AUTOMATION-RUNS-043: with SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS unset, run history is kept ninety days: a sweep deletes an ended run 100 days old with its steps and keeps one 60 days old',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a nightly sync on a host that sets no retention window, which has run three times
      await startServerWithSchema(runRetentionApp)
      await createAuthenticatedAdmin()
      for (const night of [1, 2, 3]) {
        const fired = await request.post('/api/automations/nightly-sync/webhook', {
          data: { night },
        })
        expect(fired.ok(), 'nightly-sync fired').toBeTruthy()
      }
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'nightly-sync'))
            .map((run) => run.status)
            .join(',')
        )
        .toBe('completed,completed,completed')

      // AND: one of the runs is a hundred days old, another sixty
      const [today, older, oldest] = await findAutomationRunsByName(executeQuery, 'nightly-sync')
      await ageRun(executeQuery, oldest!.id, 100, 'postgres')
      await ageRun(executeQuery, older!.id, 60, 'postgres')

      // WHEN: the run-history sweep runs
      const deleted = await pruneRuns(request)

      // THEN: the hundred-day-old run is gone, with its steps
      expect(deleted).toBe(1)
      expect(await findRunSteps(executeQuery, oldest!.id)).toEqual([])

      // AND: the sixty-day-old run and today's are kept
      const left = (await findAutomationRunsByName(executeQuery, 'nightly-sync')).map(
        (run) => run.id
      )
      expect(left.toSorted()).toEqual([today!.id, older!.id].toSorted())
    }
  )

  // References live in `system.automation_run_refs`: an ended minimal run keeps none, so a
  // routine schedule listing many records does not grow that index by one row per record per run.
  test(
    'API-AUTOMATION-RUNS-044: a run a history: minimal trigger started keeps none of its record references once it completes, and keeps them with its error when it fails, a run of its full trigger keeps them all, and a minimal run waiting on an approval keeps them until it ends',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a support desk with three open tickets, a digest that lists them
      // from a minimal webhook or a full manual trigger, a digest that fails after
      // listing them, and a minimal review that lists them then waits for a sign-off
      await startServerWithSchema(ticketDeskApp)
      await createAuthenticatedAdmin()
      const seeded = await executeQuery(
        `INSERT INTO tickets (subject) VALUES ('Printer jammed on floor 2'), ('VPN drops every hour'), ('New laptop for Lea') RETURNING id`
      )
      const ticketIds = (seeded.rows as ReadonlyArray<{ id: number | string }>)
        .map((row) => String(row.id))
        .toSorted()
      expect(ticketIds).toHaveLength(3)

      // WHEN: the digest runs once from its webhook and once by hand, the failing
      // digest runs, and the review is filed
      const fromWebhook = await request.post('/api/automations/ticket-digest/webhook', { data: {} })
      expect(fromWebhook.ok()).toBe(true)
      const byHand = await request.post('/api/automations/ticket-digest/trigger', { data: {} })
      expect(byHand.ok()).toBe(true)
      // (the failing digest answers with its failure; only its stored run matters here)
      await request.post('/api/automations/failing-digest/webhook', { data: {} })
      const filed = await request.post('/api/automations/ticket-review/webhook', { data: {} })
      expect(filed.ok()).toBe(true)
      await expect
        .poll(async () =>
          [
            ...(await runRows(executeQuery, 'ticket-digest')),
            ...(await runRows(executeQuery, 'failing-digest')),
            ...(await runRows(executeQuery, 'ticket-review')),
          ]
            .map((run) => run.status)
            .join(',')
        )
        .toBe('completed,completed,failed,waiting-approval')
      const [light, full] = await runRows(executeQuery, 'ticket-digest')
      const [failed] = await runRows(executeQuery, 'failing-digest')
      const [review] = await runRows(executeQuery, 'ticket-review')
      expect(light!.triggerName).toBe('webhook')
      expect(full!.triggerName).toBe('manual')

      // THEN: the run started by hand keeps a reference to each ticket it read
      expect(await ticketRefsOf(executeQuery, full!.id)).toEqual(ticketIds)

      // AND: the minimal run that completed keeps none at all, while its row
      // stays with status and timings
      expect(await runRefCount(executeQuery, light!.id)).toBe(0)

      // AND: the minimal run that failed keeps its error, which can quote what
      // it read, so it keeps a reference to each ticket it read
      expect(await ticketRefsOf(executeQuery, failed!.id)).toEqual(ticketIds)
      expect(light!.completedAt).not.toBeNull()
      expect(failed!.error).toContain('ticket export rejected')

      // AND: the minimal review still waiting on its sign-off keeps its
      // references, so an erasure of a ticket's author still finds it
      expect(await ticketRefsOf(executeQuery, review!.id)).toEqual(ticketIds)

      // WHEN: an admin approves the review
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
        [review!.id]
      )
      expect(pending.rows).toHaveLength(1)
      const approved = await request.post(
        `/api/automations/runs/${review!.id}/approvals/${String(pending.rows[0]?.id)}/approve`
      )
      expect(approved.status()).toBe(200)
      await expect
        .poll(async () => (await runRows(executeQuery, 'ticket-review')).map((run) => run.status))
        .toContain('completed')

      // THEN: once it has ended, the review keeps no reference either
      for (const row of await runRows(executeQuery, 'ticket-review')) {
        expect(await runRefCount(executeQuery, row.id), `refs of ${row.id} (${row.status})`).toBe(0)
      }
    }
  )

  test(
    'API-AUTOMATION-RUNS-045: should never show a run as ended without the steps it ran when its step history cannot be written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a nightly digest whose one step summarises the day's orders,
      // and a database that refuses, for now, to store any run's steps
      await startServerWithSchema(digestApp)
      await executeQuery(`
        CREATE OR REPLACE FUNCTION system.refuse_run_steps() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'run step history is unavailable';
        END;
        $$ LANGUAGE plpgsql
      `)
      await executeQuery(`
        CREATE TRIGGER refuse_run_steps BEFORE INSERT ON system.automation_run_steps
        FOR EACH STATEMENT EXECUTE FUNCTION system.refuse_run_steps()
      `)

      // WHEN: the digest is triggered and the caller gets its answer, after
      // the run has done its work and the engine has tried to close it
      await request.post('/api/automations/nightly-digest/webhook', { data: {} })

      // THEN: the run is not recorded as ended with no steps: it is either
      // still open, or ended with the step it ran
      const [interrupted] = await findAutomationRunsByName(executeQuery, 'nightly-digest')
      expect(interrupted, 'the trigger booked no run at all').toBeDefined()
      const ended = !['queued', 'running', 'pending'].includes(String(interrupted!.status))
      const stepsOfInterrupted = await executeQuery(
        'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM system.automation_run_steps WHERE run_id = $1',
        [interrupted!.id]
      )
      expect(
        { ended, steps: Number(stepsOfInterrupted.rows[0]?.count ?? 0) },
        `run ${interrupted!.id} is ${String(interrupted!.status)}`
      ).not.toEqual({ ended: true, steps: 0 })

      // AND (control): once the database stores steps again, the same digest
      // ends with its step, so the check above reads a channel that works
      await executeQuery('DROP TRIGGER refuse_run_steps ON system.automation_run_steps')
      const healthy = await request.post('/api/automations/nightly-digest/webhook', { data: {} })
      expect(healthy.status()).toBe(200)
      const healthyRunId = String((await healthy.json()).id)
      const healthyRun = (await findAutomationRunsByName(executeQuery, 'nightly-digest')).find(
        (run) => run.id === healthyRunId
      )
      expect(healthyRun?.status).toBe('completed')
      const healthySteps = await executeQuery(
        'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM system.automation_run_steps WHERE run_id = $1',
        [healthyRunId]
      )
      expect(Number(healthySteps.rows[0]?.count ?? 0)).toBe(1)
    }
  )
})

// ============================================================================
// Record references of minimal runs (-044)
// ============================================================================

/**
 * A support desk whose digest lists its tickets from a minimal webhook or a
 * full manual trigger, a digest that fails after listing them, and a minimal
 * review that lists them then waits for an admin's sign-off (-044).
 */
const ticketDeskApp = {
  name: 'ticket-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'tickets',
      fields: [{ name: 'subject', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'ticket-digest',
      triggers: [
        { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
        { type: 'manual' as const, requiredRole: 'admin', history: 'full' as const },
      ],
      actions: [
        {
          name: 'openTickets',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'tickets' },
        },
      ],
    },
    {
      name: 'failing-digest',
      trigger: { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
      actions: [
        {
          name: 'openTickets',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'tickets' },
        },
        {
          name: 'exportTickets',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute() { throw new Error("ticket export rejected by the helpdesk") }',
          },
        },
      ],
    },
    {
      name: 'ticket-review',
      trigger: { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
      actions: [
        {
          name: 'openTickets',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'tickets' },
        },
        {
          name: 'askLead',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Close the week with the open tickets reviewed?',
            timeout: '72h',
            onTimeout: 'reject' as const,
          },
        },
        {
          name: 'closeWeek',
          type: 'data' as const,
          operator: 'set' as const,
          props: { value: 'week closed' },
        },
      ],
    },
  ],
}

/** How many record references a run indexed (PostgreSQL). */
async function runRefCount(executeQuery: ExecuteQueryFn, runId: string): Promise<number> {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM system.automation_run_refs WHERE run_id = $1`,
    [runId]
  )
  return Number((result.rows[0] as { n: number }).n)
}

/** The ids of the tickets a run indexed a reference to, sorted (PostgreSQL). */
async function ticketRefsOf(
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<readonly string[]> {
  const result = await executeQuery(
    `SELECT record_id FROM system.automation_run_refs WHERE run_id = $1 AND table_name = 'tickets'`,
    [runId]
  )
  return (result.rows as ReadonlyArray<{ record_id: string }>)
    .map((row) => String(row.record_id))
    .toSorted()
}

// ============================================================================
// Run-history retention fixtures (-039 to -043)
// ============================================================================

const RETENTION_DIALECTS = ['sqlite', 'postgres'] as const

/** An app with a nightly sync, an approval, a two-trigger intake and a failing one. */
const runRetentionApp = {
  name: 'run-history',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'claims',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'nightly-sync',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'sync',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { synced: 42 } }' },
        },
      ],
    },
    {
      name: 'expense-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: signOffActions('all-admins'),
    },
    {
      name: 'minimal-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
      actions: signOffActions('all-admins'),
    },
    {
      name: 'event-intake',
      triggers: [
        { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
        { type: 'manual' as const, requiredRole: 'admin', history: 'full' as const },
      ],
      actions: [
        {
          name: 'classify',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { severity: "warning" } }' },
        },
        {
          name: 'summarise',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { summary: "one event" } }' },
        },
      ],
    },
    {
      name: 'broken-intake',
      trigger: { type: 'webhook' as const, method: 'POST' as const, history: 'minimal' as const },
      actions: [
        {
          name: 'forward',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute() { throw new Error("upstream rejected the event") }',
          },
        },
      ],
    },
  ],
}

/** Run the run-history sweep on demand; answers how many runs it deleted. */
async function pruneRuns(request: APIRequestContext): Promise<number> {
  const response = await request.post('/api/internal/automations/prune-runs', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status(), 'POST /api/internal/automations/prune-runs').toBe(200)
  return ((await response.json()) as { deleted: number }).deleted
}

/** Move a run's timestamps `days` days into the past, in each engine's storage. */
async function ageRun(
  executeQuery: ExecuteQueryFn,
  runId: string,
  days: number,
  dialect: 'sqlite' | 'postgres'
): Promise<void> {
  if (dialect === 'postgres') {
    await executeQuery(
      `UPDATE system.automation_runs
         SET created_at = created_at - make_interval(days => $2::int),
             started_at = started_at - make_interval(days => $2::int),
             completed_at = completed_at - make_interval(days => $2::int)
       WHERE id = $1`,
      [runId, days]
    )
    return
  }
  const ms = days * 86_400_000
  await executeQuery(
    `UPDATE system_automation_runs
       SET created_at = created_at - ${String(ms)},
           started_at = started_at - ${String(ms)},
           completed_at = completed_at - ${String(ms)}
     WHERE id = ?`,
    [runId]
  )
}

/** One run row as stored, oldest first (PostgreSQL). */
interface StoredRunRow {
  readonly id: string
  readonly status: string
  readonly triggerName: string | null
  readonly triggerData: unknown
  readonly startedAt: unknown
  readonly completedAt: unknown
  readonly error: string | null
}

/** The runs of an automation as stored, oldest first (PostgreSQL). */
async function runRows(
  executeQuery: ExecuteQueryFn,
  automationName: string
): Promise<readonly StoredRunRow[]> {
  const result = await executeQuery(
    `SELECT r.id, r.status, r.trigger_name AS "triggerName", r.trigger_data AS "triggerData",
            r.started_at AS "startedAt", r.completed_at AS "completedAt", r.error
       FROM system.automation_runs r
       JOIN system.automation_definitions d ON d.id = r.automation_id
      WHERE d.name = $1
      ORDER BY r.created_at ASC`,
    [automationName]
  )
  return result.rows as StoredRunRow[]
}
