/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import {
  ALERT_PASSWORD,
  INTERNAL_SCHEDULER_HEADERS,
  definitionIdOf,
  runRow,
  seedPendingDelayedStep,
  seedRun,
  settledRunCount,
  waitForMail,
} from '@/specs/fixtures/automation-alerts'

/**
 * E2E Tests for Interrupted Runs
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-008
 * Source: docs/user-stories/as-developer/automations/retry-and-failure.md
 *
 * A server that stops mid-run leaves that run `running` (or `queued`) forever:
 * the queues live in memory, so nothing in the next process will ever finish
 * it. The next process closes those rows as `failed`, with the error
 * `Interrupted: the server stopped during this run`, and tells the operators
 * as it would for any failure. Two kinds of row are NOT orphaned and are left
 * alone: a run waiting for a human approval, and a run whose delayed step is
 * still due — both are resumed from the database, not from memory.
 *
 * ─── HOW A "PREVIOUS PROCESS" IS MADE ─────────────────────────────────────────
 *
 * Rows are inserted with `started_at` one hour ago, i.e. before this server
 * booted, which is exactly what a crashed process leaves behind. The sweep is
 * then run one of two ways:
 *
 *   - `APP-AUTOMATION-RETRY-028` REBOOTS the server against the same database —
 *     the real trigger, the boot sweep.
 *   - Every other test calls `POST /api/internal/automations/reap-interrupted`,
 *     the token-gated route that runs the same sweep on demand (404 without the
 *     `X-Internal-Scheduler-Token` header, like `POST /api/account/purge-due`).
 *     It answers `{ interrupted: [runIds] }`, which lets each test name exactly
 *     which rows were closed.
 *
 * -033 is the status contract the runs API encodes with.
 *
 * Every seeded row belongs to an automation that has run once for real, because
 * a run row needs a definition row and definitions are created on first run.
 */

const INTERRUPTED_ERROR = 'Interrupted: the server stopped during this run'

/** One hour ago: a start time that predates the server this test booted. */
const anHourAgo = (): Date => new Date(Date.now() - 60 * 60 * 1000)

/** A webhook automation that always succeeds, so seeding it sends no alert. */
function noopWebhook(name: string) {
  return {
    name,
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'noop',
        type: 'code',
        operator: 'runTypescript',
        props: { code: 'async function execute() { return { ok: true } }' },
      },
    ],
  } as const
}

/** The app every test boots: one automation, email-and-password auth. */
function interruptedApp(name: string) {
  return {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations: [noopWebhook(name)],
  } as const
}

/**
 * An automation whose webhook keeps `minimal` history and whose manual trigger
 * keeps it in full, one tick that keeps `none`, and a contract intake in full.
 * What a run keeps is decided by the trigger that started it, not its automation.
 */
const historyLevelsApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'partner-intake',
      triggers: [
        { type: 'webhook', method: 'POST', history: 'minimal' },
        { type: 'manual', requiredRole: 'admin', history: 'full' },
      ],
      actions: [
        {
          name: 'classify',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { ok: true } }' },
        },
      ],
    },
    {
      name: 'stock-tick',
      trigger: { type: 'webhook', method: 'POST', history: 'none' },
      actions: [
        {
          name: 'count',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { ok: true } }' },
        },
      ],
    },
  ],
} as const

/** What a partner sends, as a run row holds it while the run is under way. */
const PARTNER_EVENT = JSON.stringify({
  method: 'POST',
  body: { partner: 'Harbor Freight', reference: 'PO-77120' },
})

/** A row a previous process left behind, holding the event that started it. */
async function seedRunHolding(
  executeQuery: Parameters<typeof seedRun>[0],
  input: { readonly automationId: string; readonly status: string; readonly triggerName: string }
): Promise<string> {
  const id = await seedRun(executeQuery, {
    automationId: input.automationId,
    status: input.status,
    startedAt: anHourAgo(),
  })
  await executeQuery(
    'UPDATE system.automation_runs SET trigger_name = $1, trigger_data = $2::jsonb WHERE id = $3',
    [input.triggerName, PARTNER_EVENT, id]
  )
  return id
}

/** The step a resumed segment's earlier part wrote before the server stopped. */
async function seedStepOf(executeQuery: Parameters<typeof seedRun>[0], runId: string) {
  await executeQuery(
    `INSERT INTO system.automation_run_steps (run_id, action_name, step_index, status, output)
     VALUES ($1, 'classify', 0, 'success', '{"partner":"Harbor Freight"}'::jsonb)`,
    [runId]
  )
}

/** The trigger data a run row stores, and how many step rows it keeps. */
async function keptBy(executeQuery: Parameters<typeof seedRun>[0], runId: string) {
  const run = await executeQuery(
    'SELECT status, trigger_data FROM system.automation_runs WHERE id = $1',
    [runId]
  )
  const steps = await executeQuery(
    'SELECT count(*)::int AS kept FROM system.automation_run_steps WHERE run_id = $1',
    [runId]
  )
  return {
    status: run.rows[0]?.status as string,
    triggerData: run.rows[0]?.trigger_data as unknown,
    steps: steps.rows[0]?.kept as number,
  }
}

/**
 * A dock's delivery intake: a run files the delivery, waits twenty seconds for
 * the dock to confirm, then books the unloading slot. While it waits its run
 * reads `running`, its first step done.
 */
const dockIntakeApp = {
  name: 'dock-intake',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'deliveries',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'unloading_slots',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
    },
  ],
  automations: [
    {
      name: 'dock-intake',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'fileDelivery',
          type: 'record',
          operator: 'create',
          props: { table: 'deliveries', data: { reference: '{{trigger.data.reference}}' } },
        },
        {
          name: 'waitForDock',
          type: 'delay',
          operator: 'wait',
          props: { duration: '20s' },
        },
        {
          name: 'bookSlot',
          type: 'record',
          operator: 'create',
          props: {
            table: 'unloading_slots',
            data: { reference: '{{trigger.data.reference}}' },
          },
        },
      ],
    },
  ],
} as const

/**
 * The dock intake's automation, named `name`, whose run waits `duration` for
 * the dock, then `duration` again for the crane. Two waits, not one long one:
 * a wait over a minute is parked in the database, not held by a server, and
 * the criteria below need a run a server holds for longer than one hold.
 */
const dockAutomation = (name: string, duration: string) =>
  ({
    name,
    trigger: { type: 'webhook', method: 'POST' },
    ...dockSteps(duration),
  }) as const

/**
 * The same automation answering its caller at once (`respondImmediately`).
 * A synchronous webhook's run writes under its request: once the caller is
 * answered at the request deadline (`504`, 30 s by default), the run's later
 * writes are refused. The criteria whose run must outlive that deadline and
 * still write are about servers, not about a webhook's deadline, so their
 * caller does not wait.
 */
const dockAutomationAnsweredAtOnce = (name: string, duration: string) =>
  ({
    name,
    trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
    ...dockSteps(duration),
  }) as const

/** The dock intake's four steps: file, wait for the dock, wait for the crane, book. */
const dockSteps = (duration: string) =>
  ({
    actions: [
      {
        name: 'fileDelivery',
        type: 'record',
        operator: 'create',
        props: { table: 'deliveries', data: { reference: '{{trigger.data.reference}}' } },
      },
      { name: 'waitForDock', type: 'delay', operator: 'wait', props: { duration } },
      { name: 'waitForCrane', type: 'delay', operator: 'wait', props: { duration } },
      {
        name: 'bookSlot',
        type: 'record',
        operator: 'create',
        props: { table: 'unloading_slots', data: { reference: '{{trigger.data.reference}}' } },
      },
    ],
  }) as const

/**
 * The dock intake whose run waits `duration` twice, in memory, instead of
 * twenty seconds once, its caller answered at once.
 */
const dockIntakeWaiting = (duration: string) =>
  ({
    ...dockIntakeApp,
    automations: [dockAutomationAnsweredAtOnce('dock-intake', duration)],
  }) as const

/** The names of the steps a run's history keeps, in order: those in `status` when given. */
async function stepNamesOf(
  executeQuery: Parameters<typeof seedRun>[0],
  runId: string,
  status?: string
) {
  const result = await executeQuery(
    `SELECT action_name FROM system.automation_run_steps
      WHERE run_id = $1 AND ($2::text IS NULL OR status = $2)
      ORDER BY step_index`,
    [runId, status ?? null]
  )
  return result.rows.map((row) => row.action_name as string)
}

/**
 * The dock intake beside a customs hold: the same three steps, but an
 * automation whose run that does not end undoes what it wrote
 * (`onFailure: rollback`). Both wait twice forty-five seconds.
 */
const dockAndCustomsApp = {
  ...dockIntakeApp,
  automations: [
    dockAutomation('dock-intake', '45s'),
    { ...dockAutomation('customs-hold', '45s'), onFailure: 'rollback' },
  ],
} as const

/** Start a dock-intake run and wait until it is under way with its delivery filed: its id. */
async function startDockRun(
  request: { post: (url: string, options: object) => Promise<unknown> },
  executeQuery: Parameters<typeof seedRun>[0],
  reference: string,
  automation = 'dock-intake'
): Promise<string> {
  void request
    .post(`/api/automations/${automation}/webhook`, { data: { reference }, timeout: 5000 })
    .catch(() => undefined)
  const underWay = async () =>
    (
      await executeQuery(
        `SELECT r.id FROM system.automation_runs r
         JOIN system.automation_definitions d ON d.id = r.automation_id
         WHERE d.name = $1 AND r.status = 'running'
         ORDER BY r.started_at DESC LIMIT 1`,
        [automation]
      )
    ).rows[0]?.id as string | undefined
  await expect.poll(underWay, { message: 'the dock run never got under way' }).toBeTruthy()
  await expect
    .poll(async () => deliveriesFiled(executeQuery, reference), {
      message: 'the dock run never filed its delivery',
    })
    .toBe(1)
  return (await underWay()) as string
}

/** How many deliveries of `reference` are filed. */
async function deliveriesFiled(executeQuery: Parameters<typeof seedRun>[0], reference: string) {
  const result = await executeQuery(
    'SELECT count(*)::int AS n FROM deliveries WHERE reference = $1',
    [reference]
  )
  return Number(result.rows[0]?.n)
}

/** How many unloading slots of `reference` are booked. */
async function slotsBooked(executeQuery: Parameters<typeof seedRun>[0], reference: string) {
  const result = await executeQuery(
    'SELECT count(*)::int AS n FROM unloading_slots WHERE reference = $1',
    [reference]
  )
  return Number(result.rows[0]?.n)
}

/**
 * The dock intake that tells the carrier before it books the slot: file the
 * delivery, wait thirty seconds for the dock (in memory: under a minute), post
 * the delivery to the carrier at `carrierUrl`, book the slot. Its caller is
 * answered at once. The carrier's request is an effect with no record behind
 * it: nothing in the database can refuse it once it is sent.
 */
const dockCarrierApp = (carrierUrl: string) =>
  ({
    ...dockIntakeApp,
    automations: [
      {
        name: 'dock-carrier',
        trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
        actions: [
          {
            name: 'fileDelivery',
            type: 'record',
            operator: 'create',
            props: { table: 'deliveries', data: { reference: '{{trigger.data.reference}}' } },
          },
          { name: 'waitForDock', type: 'delay', operator: 'wait', props: { duration: '30s' } },
          {
            name: 'notifyCarrier',
            type: 'http',
            operator: 'post',
            props: { url: carrierUrl, body: { reference: '{{trigger.data.reference}}' } },
          },
          {
            name: 'keep',
            type: 'record',
            operator: 'create',
            props: {
              table: 'unloading_slots',
              data: { reference: '{{trigger.data.reference}}' },
            },
          },
        ],
      },
    ],
  }) as const

/** How many requests the carrier received about `reference`. */
async function carrierCallsFor(
  webhook: { getReceivedPayloads: () => Promise<readonly { body: unknown }[]> },
  reference: string
): Promise<number> {
  const payloads = await webhook.getReceivedPayloads()
  return payloads.filter(
    (payload) => (payload.body as { reference?: unknown } | null)?.reference === reference
  ).length
}

/**
 * A parcel desk with two automations that read and write no record, so a
 * run's statements are its bookkeeping alone: `stamp-parcel` has one step,
 * `route-parcel` four (three short waits in memory, then the same end).
 */
const parcelDeskApp = {
  name: 'parcel-desk',
  automations: [
    {
      name: 'stamp-parcel',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [{ name: 'stamped', type: 'flow', operator: 'stop', props: { status: 'success' } }],
    },
    {
      name: 'route-parcel',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        { name: 'weigh', type: 'delay', operator: 'wait', props: { duration: '50ms' } },
        { name: 'sort', type: 'delay', operator: 'wait', props: { duration: '50ms' } },
        { name: 'label', type: 'delay', operator: 'wait', props: { duration: '50ms' } },
        { name: 'routed', type: 'flow', operator: 'stop', props: { status: 'success' } },
      ],
    },
  ],
} as const

/** The metrics endpoint's token on -090's server: a test value on a loopback server. */
const RUN_COST_METRICS_TOKEN = 'run-cost-metrics-token-0123456789abcdef'

type RunCostRequest = {
  get: (
    url: string,
    options: object
  ) => Promise<{ status: () => number; text: () => Promise<string> }>
  post: (url: string, options?: object) => Promise<{ status: () => number }>
}

/** The sum of a metric family's samples, labels included in `labels`. */
async function metricSum(request: RunCostRequest, name: string, label: string): Promise<number> {
  const response = await request.get('/api/metrics', {
    headers: { Authorization: `Bearer ${RUN_COST_METRICS_TOKEN}` },
  })
  expect(response.status(), 'the metrics endpoint answers').toBe(200)
  return (await response.text())
    .split('\n')
    .map((line) => /^([a-z_:]+)(\{[^}]*\})?\s+([0-9.eE+-]+)$/.exec(line.trim()))
    .filter((match) => match !== null && match[1] === name && (match[2] ?? '').includes(label))
    .reduce((sum, match) => sum + Number(match?.[3] ?? 0), 0)
}

/** Fire `count` runs of `automation`, one after another: each answers once its run ended. */
async function fireRuns(request: RunCostRequest, automation: string, count: number) {
  for (let fired = 0; fired < count; fired++) {
    const answer = await request.post(`/api/automations/${automation}/webhook`, { data: {} })
    expect(answer.status(), `${automation} answered`).toBeLessThan(300)
  }
}

/** The completed runs and their statements, as the server's counters read now. */
const readRunCounters = async (request: RunCostRequest) => ({
  runs: await metricSum(request, 'automation_run_count_total', 'status="success"'),
  statements: await metricSum(request, 'automation_runs_db_statements_total', 'status="success"'),
})

/** The run counters once they settle: the last run is written, two reads agree. */
async function settledRunCounters(request: RunCostRequest) {
  let last = await readRunCounters(request)
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    const next = await readRunCounters(request)
    if (next.runs === last.runs && next.statements === last.statements) return next
    last = next
  }
}

/**
 * The statements per completed run of `count` runs of `automation`, read from
 * the server's own counters before and after, each once settled.
 */
async function statementsPerRun(
  request: RunCostRequest,
  automation: string,
  count: number
): Promise<number> {
  const settled = () => settledRunCounters(request)
  const before = await settled()
  await fireRuns(request, automation, count)
  await expect
    .poll(async () => (await settled()).runs - before.runs, { timeout: 30_000 })
    .toBeGreaterThanOrEqual(count)
  const after = await settled()
  return (after.statements - before.statements) / (after.runs - before.runs)
}

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-008: Interrupted Runs', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-028: a run left running by a previous process is marked failed as interrupted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an automation that has run once, and a run of it that a previous
      // process started an hour ago and never finished
      const app = interruptedApp('invoice-export')
      await startServerWithSchema(app)
      await request.post('/api/automations/invoice-export/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'invoice-export')).toBe(1)
      const orphan = await seedRun(executeQuery, {
        automationId: await definitionIdOf(executeQuery, 'invoice-export'),
        status: 'running',
        startedAt: anHourAgo(),
      })

      // WHEN: the server restarts against the same database — the boot sweep,
      // not the on-demand route
      await startServerWithSchema(app)

      // THEN: the orphaned run is closed as failed, with the interrupted error.
      await expect
        .poll(async () => runRow(executeQuery, orphan), { timeout: 20_000 })
        .toEqual({ status: 'failed', error: INTERRUPTED_ERROR })

      // AND: the restarted server has a working webhook path — the sweep did not
      // take the automation itself down with the orphan
      await request.post('/api/automations/invoice-export/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'invoice-export')).toBe(3)
      expect(await runRow(executeQuery, orphan)).toEqual({
        status: 'failed',
        error: INTERRUPTED_ERROR,
      })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-029: a queued run from a previous process is marked failed as interrupted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a run a previous process queued for a concurrency slot and never
      // started — the queue it waited in died with that process
      await startServerWithSchema(interruptedApp('crm-import'))
      await request.post('/api/automations/crm-import/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'crm-import')).toBe(1)
      const queued = await seedRun(executeQuery, {
        automationId: await definitionIdOf(executeQuery, 'crm-import'),
        status: 'queued',
        startedAt: anHourAgo(),
      })

      // WHEN: the sweep runs
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })

      // THEN: the route names the queued run as interrupted.
      expect(response.status()).toBe(200)
      expect(((await response.json()) as { interrupted: string[] }).interrupted).toEqual([queued])

      // AND: the row itself is closed as failed with the interrupted error
      expect(await runRow(executeQuery, queued)).toEqual({
        status: 'failed',
        error: INTERRUPTED_ERROR,
      })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-030: a run waiting for approval is left untouched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: two old rows of the same automation — one waiting for a human
      // approval, which survives a restart by design, and one orphaned
      // `running` row, the control proving the sweep ran on this call
      await startServerWithSchema(interruptedApp('expense-approval'))
      await request.post('/api/automations/expense-approval/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'expense-approval')).toBe(1)
      const automationId = await definitionIdOf(executeQuery, 'expense-approval')
      const awaiting = await seedRun(executeQuery, {
        automationId,
        status: 'waiting-approval',
        startedAt: anHourAgo(),
      })
      const orphan = await seedRun(executeQuery, {
        automationId,
        status: 'running',
        startedAt: anHourAgo(),
      })

      // WHEN: the sweep runs
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })

      // THEN (control): the sweep closed the orphan — so the row below was considered and spared,
      // not missed because nothing ran.
      expect(response.status()).toBe(200)
      expect(((await response.json()) as { interrupted: string[] }).interrupted).toEqual([orphan])
      expect((await runRow(executeQuery, orphan)).status).toBe('failed')

      // AND: the run waiting for approval is exactly as it was
      expect(await runRow(executeQuery, awaiting)).toEqual({
        status: 'waiting-approval',
        error: null,
      })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-031: a run with a pending delayed step is left untouched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: two old `running` rows. One has a delayed step still due in an
      // hour — the delay scheduler resumes it from the database, so it is not
      // orphaned. The other has none: the control.
      await startServerWithSchema(interruptedApp('follow-up-sequence'))
      await request.post('/api/automations/follow-up-sequence/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'follow-up-sequence')).toBe(1)
      const automationId = await definitionIdOf(executeQuery, 'follow-up-sequence')
      const delayed = await seedRun(executeQuery, {
        automationId,
        status: 'running',
        startedAt: anHourAgo(),
      })
      await seedPendingDelayedStep(executeQuery, delayed)
      const orphan = await seedRun(executeQuery, {
        automationId,
        status: 'running',
        startedAt: anHourAgo(),
      })

      // WHEN: the sweep runs
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })

      // THEN (control): only the run with nothing left to resume is closed.
      expect(response.status()).toBe(200)
      expect(((await response.json()) as { interrupted: string[] }).interrupted).toEqual([orphan])

      // AND: the run whose delayed step is still due keeps running
      expect(await runRow(executeQuery, delayed)).toEqual({ status: 'running', error: null })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-032: each interrupted run notifies admins',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: an admin, and a run of their automation left running by a
      // previous process
      await startServerWithSchema(interruptedApp('stock-reconcile'))
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin User' })
      await request.post('/api/automations/stock-reconcile/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'stock-reconcile')).toBe(1)
      await seedRun(executeQuery, {
        automationId: await definitionIdOf(executeQuery, 'stock-reconcile'),
        status: 'running',
        startedAt: anHourAgo(),
      })

      // WHEN: the sweep closes it
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(response.status()).toBe(200)

      // THEN: the admin is told, as for any failure, and the email says why: the server stopped,
      // not the automation erring.
      const [email] = await waitForMail(mailpit, admin, 'stock-reconcile')
      expect(email!.Text).toContain('stock-reconcile')
      expect(email!.Text).toContain(INTERRUPTED_ERROR)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-033: the runs API lists queued and waiting-approval runs without error',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation with one finished run, one run queued for a slot
      // and one waiting for approval — both statuses the engine writes
      await startServerWithSchema(interruptedApp('payroll-batch'))
      await createAuthenticatedAdmin()
      await request.post('/api/automations/payroll-batch/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'payroll-batch')).toBe(1)
      const automationId = await definitionIdOf(executeQuery, 'payroll-batch')
      const startedAt = new Date()
      await seedRun(executeQuery, { automationId, status: 'queued', startedAt })
      await seedRun(executeQuery, { automationId, status: 'waiting-approval', startedAt })

      // WHEN: an admin lists that automation's runs, through the public runs API
      const response = await request.get('/api/automations/runs?automationName=payroll-batch')

      // THEN: the list answers, and carries both statuses verbatim
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { runs: ReadonlyArray<{ status: string }> }
      expect(body.runs.map((run) => run.status).toSorted()).toEqual([
        'completed',
        'queued',
        'waiting-approval',
      ])

      // AND: the console's runs list answers too. This endpoint encodes each row against the run
      // status list, so a status missing from it would answer 500 for the whole page. (The public
      // list above does not encode against it.)
      const adminResponse = await request.get(
        '/api/admin/automations/runs?automationName=payroll-batch'
      )
      expect(adminResponse.status()).toBe(200)
      const adminBody = (await adminResponse.json()) as {
        items: ReadonlyArray<{ status: string }>
      }
      expect(adminBody.items.map((run) => run.status).toSorted()).toEqual([
        'completed',
        'queued',
        'waiting-approval',
      ])
    }
  )

  test(
    'APP-AUTOMATION-RETRY-050: a restart that interrupts several runs sends one email counting them per automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: an admin, and two automations that each ran once; a previous
      // process then left three runs of the first and one of the second in flight
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [noopWebhook('order-fulfilment'), noopWebhook('loyalty-points')],
      } as const
      await startServerWithSchema(app)
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin User' })
      for (const name of ['order-fulfilment', 'loyalty-points']) {
        await request.post(`/api/automations/${name}/webhook`, { data: {} })
        await expect.poll(async () => settledRunCount(executeQuery, name)).toBe(1)
      }
      const fulfilment = await definitionIdOf(executeQuery, 'order-fulfilment')
      for (const status of ['running', 'running', 'queued']) {
        await seedRun(executeQuery, { automationId: fulfilment, status, startedAt: anHourAgo() })
      }
      await seedRun(executeQuery, {
        automationId: await definitionIdOf(executeQuery, 'loyalty-points'),
        status: 'running',
        startedAt: anHourAgo(),
      })

      // WHEN: the server restarts against the same database — the boot sweep
      // closes all four runs
      await startServerWithSchema(app)

      // THEN: the restart is told as ONE event: one email, whose subject names
      // both automations and whose body gives each its own line with how many of
      // its runs were interrupted — not one email per run.
      const [email] = await waitForMail(mailpit, admin, 'order-fulfilment')
      await new Promise((resolve) => setTimeout(resolve, 3000))
      expect(await mailpit.searchMessages(`to:${admin}`)).toHaveLength(1)
      expect(email!.Subject).toContain('loyalty-points')
      const lines = email!.Text.split('\n')
      expect(lines.some((line) => line.includes('order-fulfilment') && /\b3\b/.test(line))).toBe(
        true
      )
      expect(lines.some((line) => line.includes('loyalty-points') && /\b1\b/.test(line))).toBe(true)
      expect(email!.Text).toContain(INTERRUPTED_ERROR)
    }
  )

  test(
    "APP-AUTOMATION-RETRY-051: an interrupted run keeps what its trigger's history level keeps: minimal and none keep the row with its error and neither trigger data nor steps, while full keeps both and a waiting run keeps both",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: both automations have run once, so their definitions exist
      await startServerWithSchema(historyLevelsApp)
      await request.post('/api/automations/partner-intake/webhook', { data: {} })
      await request.post('/api/automations/stock-tick/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'partner-intake')).toBe(1)
      const partnerIntake = await definitionIdOf(executeQuery, 'partner-intake')
      await expect
        .poll(async () => definitionIdOf(executeQuery, 'stock-tick').catch(() => undefined))
        .toBeTruthy()
      const stockTick = await definitionIdOf(executeQuery, 'stock-tick')

      // AND: runs a previous process left unfinished, each holding its event
      const minimal = await seedRunHolding(executeQuery, {
        automationId: partnerIntake,
        status: 'running',
        triggerName: 'webhook',
      })
      await seedStepOf(executeQuery, minimal)
      const minimalQueued = await seedRunHolding(executeQuery, {
        automationId: partnerIntake,
        status: 'queued',
        triggerName: 'webhook',
      })
      const none = await seedRunHolding(executeQuery, {
        automationId: stockTick,
        status: 'running',
        triggerName: 'webhook',
      })
      // AND (controls): the same automation's full trigger, and a minimal run
      // waiting on an approval, whose resume still reads what it holds
      const full = await seedRunHolding(executeQuery, {
        automationId: partnerIntake,
        status: 'running',
        triggerName: 'manual',
      })
      await seedStepOf(executeQuery, full)
      const waiting = await seedRunHolding(executeQuery, {
        automationId: partnerIntake,
        status: 'waiting-approval',
        triggerName: 'webhook',
      })

      // WHEN: the sweep runs
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })

      // THEN: the sweep closed the four unfinished runs, the waiting one spared
      expect(response.status()).toBe(200)
      const { interrupted } = (await response.json()) as { interrupted: string[] }
      expect([...interrupted].sort()).toEqual([minimal, minimalQueued, none, full].sort())

      // AND: minimal and none runs keep their row, closed, and nothing else
      const ended = { status: 'failed', triggerData: null, steps: 0 }
      expect(await keptBy(executeQuery, minimal)).toEqual(ended)
      expect(await keptBy(executeQuery, minimalQueued)).toEqual(ended)
      expect(await keptBy(executeQuery, none)).toEqual(ended)
      expect(await runRow(executeQuery, none)).toEqual({
        status: 'failed',
        error: INTERRUPTED_ERROR,
      })

      // AND: the full run keeps its event and its step
      expect(await keptBy(executeQuery, full)).toEqual({
        status: 'failed',
        triggerData: JSON.parse(PARTNER_EVENT),
        steps: 1,
      })

      // AND: the waiting run keeps what its resume reads
      expect(await keptBy(executeQuery, waiting)).toEqual({
        status: 'waiting-approval',
        triggerData: JSON.parse(PARTNER_EVENT),
        steps: 0,
      })

      // WHEN: another minimal run is left behind and the server boots again:
      // the boot sweep, not the on-demand route
      const atBoot = await seedRunHolding(executeQuery, {
        automationId: partnerIntake,
        status: 'running',
        triggerName: 'webhook',
      })
      await startServerWithSchema(historyLevelsApp)

      // THEN: the boot sweep leaves it the same way
      await expect
        .poll(async () => keptBy(executeQuery, atBoot), { timeout: 20_000 })
        .toEqual(ended)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-052: a minimal run under way when the server stops ends with its row alone, whether the stop closes it or the next boot does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a minimal webhook whose run is still waiting out a short delay
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'partner-relay',
            trigger: { type: 'webhook', method: 'POST', history: 'minimal' },
            actions: [
              {
                name: 'holdForPartner',
                type: 'delay',
                operator: 'wait',
                props: { duration: '50s' },
              },
            ],
          },
        ],
      } as const
      await startServerWithSchema(app)
      void request
        .post('/api/automations/partner-relay/webhook', {
          data: { partner: 'Harbor Freight', reference: 'PO-77120' },
          timeout: 5000,
        })
        .catch(() => undefined)
      const underWay = async () =>
        (
          await executeQuery(
            `SELECT r.id FROM system.automation_runs r
             JOIN system.automation_definitions d ON d.id = r.automation_id
             WHERE d.name = 'partner-relay' AND r.status = 'running'`
          )
        ).rows[0]?.id as string | undefined
      await expect.poll(underWay).toBeTruthy()
      const runId = (await underWay()) as string

      // WHEN: the server stops and starts again against the same database
      await startServerWithSchema(app)

      // THEN: the run is closed, and keeps neither the event nor any step
      await expect
        .poll(async () => keptBy(executeQuery, runId), { timeout: 30_000 })
        .toEqual({ status: 'failed', triggerData: null, steps: 0 })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-054: a run closed by either sweep after its automation left the configuration keeps its row alone, since the level it was started under can no longer be read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an automation that has run once, and a run a previous process left
      await startServerWithSchema(historyLevelsApp)
      await request.post('/api/automations/partner-intake/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'partner-intake')).toBe(1)
      const automationId = await definitionIdOf(executeQuery, 'partner-intake')
      const orphan = await seedRunHolding(executeQuery, {
        automationId,
        status: 'running',
        triggerName: 'manual',
      })

      // WHEN: the server boots on a configuration without that automation
      const without = { ...historyLevelsApp, automations: [historyLevelsApp.automations[1]] }
      await startServerWithSchema(without)

      // THEN: the boot sweep closes the run with its row alone
      await expect
        .poll(async () => keptBy(executeQuery, orphan), { timeout: 20_000 })
        .toEqual({ status: 'failed', triggerData: null, steps: 0 })

      // WHEN: this server loses track of a run of the same departed automation
      const stuck = await seedRun(executeQuery, {
        automationId,
        status: 'running',
        startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        createdAt: new Date(),
      })
      await executeQuery(
        'UPDATE system.automation_runs SET trigger_name = $1, trigger_data = $2::jsonb WHERE id = $3',
        ['manual', PARTNER_EVENT, stuck]
      )
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(response.status()).toBe(200)

      // THEN: the stuck-run sweep closes it the same way
      expect(await keptBy(executeQuery, stuck)).toEqual({
        status: 'timed-out',
        triggerData: null,
        steps: 0,
      })
    }
  )

  // ─── Runs and the servers of one database (DEC-1779, DEC-1780) ──
  // Two servers of one PostgreSQL database share its runs table. A server
  // holds each run it works on for a minute and renews the hold every fifteen
  // seconds; a run is closed by another server only once its hold lapsed. The
  // instrument for "a run a server is still working on": a run whose first
  // step has written its record and whose second step waits out a delay in
  // that server's memory, so it reads `running` for as long as the spec looks.
  // 084 and 085 guard the single-server half: a run no server holds is closed
  // at the next boot, and a graceful stop keeps what a run completed. A run's
  // steps are recorded when it ends (or when a graceful stop closes it), so a
  // run under way, or one whose server crashed, has none in its history. The hold's
  // minute is the engine's, not a setting: the criteria that need it to lapse
  // poll a state for longer than it, they never read a clock.

  test(
    'APP-AUTOMATION-RETRY-083: a second server that boots on the same PostgreSQL database leaves alone a run the first server is working on, past the moment its hold would have lapsed had it not been renewed: it is never failed, rolled back or announced as interrupted, and the first server completes it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      startPeerServer,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      mailpit,
    }) => {
      test.setTimeout(240_000)
      // GIVEN: a delivery intake whose run files the delivery, waits twice
      // forty-five seconds (longer than one hold), then books the slot; its
      // run is under way on the first server, its first step done, and an
      // admin who would be told of an interrupted run
      await startServerWithSchema(dockIntakeWaiting('45s'))
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin User' })
      const runId = await startDockRun(request, executeQuery, 'PO-88341')

      // WHEN: a second server boots on the same database, as a rolling deploy
      // does: its boot looks at the runs other servers hold
      const peer = await startPeerServer()
      expect((await peer.request.get('/api/health')).status()).toBe(200)

      // THEN: the run is still under way, never closed as interrupted, and the
      // record its first step wrote is still there (a run's steps are recorded
      // when it ends, so its history has none yet)
      expect(await runRow(executeQuery, runId)).toEqual({ status: 'running', error: null })
      expect(await deliveriesFiled(executeQuery, 'PO-88341')).toBe(1)

      // WHEN: the delay ends, more than a hold after the second server booted
      // THEN: the first server completes the run, every step of it, once: a
      // close the second server's boot had scheduled for a lapsed hold would
      // have ended it failed, and a run never leaves `failed`
      await expect
        .poll(async () => (await runRow(executeQuery, runId)).status, { timeout: 180_000 })
        .toBe('completed')
      expect(await stepNamesOf(executeQuery, runId)).toEqual([
        'fileDelivery',
        'waitForDock',
        'waitForCrane',
        'bookSlot',
      ])
      expect(await slotsBooked(executeQuery, 'PO-88341')).toBe(1)
      expect(await deliveriesFiled(executeQuery, 'PO-88341')).toBe(1)
      // AND: nobody was told of an interrupted run
      expect(await mailpit.searchMessages(`to:${admin}`)).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-084: a run left running moments before its server stopped, with no server holding it, is closed as interrupted by the next boot, without waiting',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an automation that has run once, and a run of it that a
      // previous process of this same server started five seconds ago and
      // never finished (it stopped with nobody else on the database)
      const app = interruptedApp('pallet-label')
      await startServerWithSchema(app)
      await request.post('/api/automations/pallet-label/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'pallet-label')).toBe(1)
      const orphan = await seedRun(executeQuery, {
        automationId: await definitionIdOf(executeQuery, 'pallet-label'),
        status: 'running',
        startedAt: new Date(Date.now() - 5000),
      })

      // WHEN: the server restarts against the same database, alone on it
      await startServerWithSchema(app)

      // THEN: its boot closes the run as interrupted at once: no server holds it.
      // A run a crashed server still held is the other case: on PostgreSQL it
      // waits for its hold to lapse (-086, and CONFIG-APPLIED-013 end to end)
      await expect
        .poll(async () => runRow(executeQuery, orphan), { timeout: 20_000 })
        .toEqual({ status: 'failed', error: INTERRUPTED_ERROR })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-085: a run under way when its server stops gracefully keeps the steps it completed, and the record its completed step wrote',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the delivery intake, its run under way, its first step done
      await startServerWithSchema(dockIntakeApp)
      const runId = await startDockRun(request, executeQuery, 'PO-88342')
      const completed = (await keptBy(executeQuery, runId)).steps

      // WHEN: the server is stopped gracefully and started again
      await startServerWithSchema(dockIntakeApp, { stopPreviousFirst: true })

      // THEN: the run is closed as interrupted, its slot never booked
      await expect
        .poll(async () => (await runRow(executeQuery, runId)).status, { timeout: 20_000 })
        .toBe('failed')
      expect(await slotsBooked(executeQuery, 'PO-88342')).toBe(0)
      // AND: it keeps the step it completed, and the delivery that step filed
      expect((await keptBy(executeQuery, runId)).steps).toBeGreaterThanOrEqual(completed)
      expect(await deliveriesFiled(executeQuery, 'PO-88342')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-086: a run whose server died is closed as interrupted by the first sweep after its hold lapses, never earlier and never as timed out, and the operators are told once',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      startPeerServer,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      mailpit,
    }) => {
      test.setTimeout(240_000)
      // GIVEN: the delivery intake on two servers of one database, an admin
      // who is told of interrupted runs, and a run under way on the second
      // server, its first step done
      await startServerWithSchema(dockIntakeWaiting('45s'))
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin User' })
      const peer = await startPeerServer()
      const runId = await startDockRun(peer.request, executeQuery, 'PO-88361')

      // WHEN: the second server dies: no shutdown runs, its hold is not given back
      await peer.crash()

      // THEN: a sweep at once leaves the run alone: its hold has not lapsed
      const sweep = async (): Promise<readonly string[]> => {
        const answer = await request.post('/api/internal/automations/reap-interrupted', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(answer.status()).toBe(200)
        return ((await answer.json()) as { interrupted: string[] }).interrupted
      }
      expect(await sweep()).not.toContain(runId)
      expect((await runRow(executeQuery, runId)).status).toBe('running')

      // WHEN: sweeps run until one closes it
      // THEN: the sweep that closes it closes it as interrupted, once its
      // hold lapsed, never as a run that took too long
      await expect
        .poll(async () => (await sweep()).includes(runId), { timeout: 150_000, intervals: [5000] })
        .toBe(true)
      expect(await runRow(executeQuery, runId)).toEqual({
        status: 'failed',
        error: INTERRUPTED_ERROR,
      })
      // AND: it keeps the event that started it, and the delivery its first
      // step filed stays. Its steps are not promised: a run's steps are
      // recorded when it ends, and a crash ends nothing (a graceful stop does)
      expect((await keptBy(executeQuery, runId)).triggerData).toMatchObject({
        body: { reference: 'PO-88361' },
      })
      expect(await deliveriesFiled(executeQuery, 'PO-88361')).toBe(1)
      expect(await slotsBooked(executeQuery, 'PO-88361')).toBe(0)
      // AND: the operators are told once
      await waitForMail(mailpit, admin, 'dock-intake')
      expect(await mailpit.searchMessages(`to:${admin}`)).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-087: a server whose run another server cancelled stops it: the run stays cancelled, none of its later steps runs and the record they would write is never written, and a run of the same automation started after it completes',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      startPeerServer,
      request,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(180_000)
      // GIVEN: the delivery intake, whose run waits twice twenty seconds
      // (longer than two renewals of its hold), its caller answered at once
      // (the run outlives the request deadline), on two servers of one
      // database, an admin signed in, and two runs under way on the first
      // server, the second started after the first
      await startServerWithSchema(dockIntakeWaiting('20s'))
      await createAuthenticatedAdmin()
      const peer = await startPeerServer()
      const cancelled = await startDockRun(request, executeQuery, 'PO-88371')
      const control = await startDockRun(request, executeQuery, 'PO-88372')
      expect(control).not.toBe(cancelled)

      // WHEN: the admin cancels the first run on the second server
      const atPeer = await peer.requestAs(page)
      const cancel = await atPeer.post(`/api/automations/runs/${cancelled}/cancel`)
      expect(cancel.ok(), await cancel.text()).toBe(true)
      expect((await runRow(executeQuery, cancelled)).status).toBe('cancelled')

      // AND: the run started after it completes on the first server, so the
      // cancelled run's delay is over too
      await expect
        .poll(async () => (await runRow(executeQuery, control)).status, { timeout: 120_000 })
        .toBe('completed')
      expect(await slotsBooked(executeQuery, 'PO-88372')).toBe(1)

      // THEN: the first server stopped the run it lost: it stays cancelled,
      // its slot is never booked, and no step after the wait it was in when
      // cancelled ever ran (its history lists them, skipped)
      expect((await runRow(executeQuery, cancelled)).status).toBe('cancelled')
      expect(await slotsBooked(executeQuery, 'PO-88371')).toBe(0)
      expect(await stepNamesOf(executeQuery, cancelled, 'completed')).toEqual(['fileDelivery'])
    }
  )

  test(
    'APP-AUTOMATION-RETRY-088: a server stopped gracefully closes its own runs as interrupted before it exits: each keeps the steps it completed, a rollback automation’s writes are undone, the operators are told once, and the next boot tells them nothing more',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      startPeerServer,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      mailpit,
    }) => {
      test.setTimeout(180_000)
      // GIVEN: the dock intake (keeps what it wrote) and the customs hold
      // (undoes what it wrote) on two servers of one database, an admin told
      // of interrupted runs, and a run of each under way on the second server
      await startServerWithSchema(dockAndCustomsApp)
      const admin = mailpit.email('admin')
      await createAuthenticatedAdmin({ email: admin, password: ALERT_PASSWORD, name: 'Admin User' })
      const peer = await startPeerServer()
      const kept = await startDockRun(peer.request, executeQuery, 'PO-88381')
      const undone = await startDockRun(peer.request, executeQuery, 'PO-88382', 'customs-hold')

      // WHEN: the second server is stopped gracefully, and no server boots after it
      await peer.stop()

      // THEN: both runs are closed as interrupted by the stop itself
      for (const runId of [kept, undone]) {
        expect(await runRow(executeQuery, runId)).toEqual({
          status: 'failed',
          error: INTERRUPTED_ERROR,
        })
        // AND: each keeps the step it completed
        expect((await keptBy(executeQuery, runId)).steps).toBeGreaterThanOrEqual(1)
      }
      // AND: the dock intake's delivery stays; the customs hold's is undone
      expect(await deliveriesFiled(executeQuery, 'PO-88381')).toBe(1)
      expect(await deliveriesFiled(executeQuery, 'PO-88382')).toBe(0)
      // AND: the operators are told once, for the stop
      await waitForMail(mailpit, admin, 'dock-intake')
      expect(await mailpit.searchMessages(`to:${admin}`)).toHaveLength(1)

      // WHEN: a server boots on the database again, and a sweep runs
      const next = await startPeerServer()
      expect((await next.request.get('/api/health')).status()).toBe(200)
      const sweep = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      const { interrupted } = (await sweep.json()) as { interrupted: string[] }

      // THEN: nothing of the stopped server's runs is closed or told again
      expect(interrupted).not.toContain(kept)
      expect(interrupted).not.toContain(undone)
      expect(await mailpit.searchMessages(`to:${admin}`)).toHaveLength(1)
    }
  )

  // A server can stall without dying: a paused container, a host that slept, an
  // event loop blocked longer than a hold. Its peer then closes its run, and on
  // waking the stalled server must not carry on with that run: a step with no
  // record write (a request to an outside service) has nothing in the database
  // to refuse it, so only the server's own check stands between it and a second
  // effect someone already counted as interrupted. -089 stalls the second server
  // by its PID (SIGSTOP, then SIGCONT): no fixture option is needed. -090 is the
  // other half: the check costs nothing while the server's renewals are current.

  test(
    'APP-AUTOMATION-RETRY-089: a server that stalled past its hold, whose run a peer closed as interrupted meanwhile, runs none of that run’s later steps once it resumes: no request leaves for the step after the one under way, its record is never written, and the run stays interrupted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, startPeerServer, request, executeQuery, webhook }) => {
      test.setTimeout(300_000)
      // GIVEN: a delivery intake that files the delivery, waits thirty seconds
      // for the dock, tells the carrier (a request to an outside service), then
      // books the unloading slot; on two servers of one database, a run under
      // way on the second server, its first step done, its wait under way
      await startServerWithSchema(dockCarrierApp(webhook.getEndpointUrl()))
      const peer = await startPeerServer()
      const runId = await startDockRun(peer.request, executeQuery, 'PO-88391', 'dock-carrier')

      // WHEN: the second server stalls, longer than its hold: its process is
      // paused, so it neither renews its hold nor notices anything
      process.kill(peer.pid, 'SIGSTOP')
      let stalled = true
      try {
        // AND: the first server closes the run as interrupted once its hold lapsed
        const sweep = async (): Promise<readonly string[]> => {
          const answer = await request.post('/api/internal/automations/reap-interrupted', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          expect(answer.status()).toBe(200)
          return ((await answer.json()) as { interrupted: string[] }).interrupted
        }
        await expect
          .poll(async () => (await sweep()).includes(runId), {
            timeout: 150_000,
            intervals: [5000],
          })
          .toBe(true)
        expect(await runRow(executeQuery, runId)).toEqual({
          status: 'failed',
          error: INTERRUPTED_ERROR,
        })
        // (the carrier was not told before the stall: the wait outlasts it)
        expect(await carrierCallsFor(webhook, 'PO-88391')).toBe(0)

        // AND: the second server resumes; its wait for the dock is long over
        process.kill(peer.pid, 'SIGCONT')
        stalled = false

        // AND: a run of the same automation started on it after it resumed
        // completes, carrier told and slot booked: the stalled run's next
        // steps had all the time they needed to run, had they been going to
        const control = await startDockRun(peer.request, executeQuery, 'PO-88392', 'dock-carrier')
        await expect
          .poll(async () => (await runRow(executeQuery, control)).status, { timeout: 120_000 })
          .toBe('completed')
        expect(await carrierCallsFor(webhook, 'PO-88392')).toBe(1)
        expect(await slotsBooked(executeQuery, 'PO-88392')).toBe(1)
      } finally {
        if (stalled) process.kill(peer.pid, 'SIGCONT')
      }

      // THEN: no request ever left for the carrier for the closed run
      expect(await carrierCallsFor(webhook, 'PO-88391')).toBe(0)
      // AND: its slot is never booked; the delivery its first step filed stays
      expect(await slotsBooked(executeQuery, 'PO-88391')).toBe(0)
      expect(await deliveriesFiled(executeQuery, 'PO-88391')).toBe(1)
      // AND: it stays interrupted: what the stalled server writes of it late
      // never overwrites the peer's close
      expect(await runRow(executeQuery, runId)).toEqual({
        status: 'failed',
        error: INTERRUPTED_ERROR,
      })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-090: a run on a server whose holds are renewed on time pays no statement to check it still holds the run: a run of four steps costs what a run of one step costs, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request }) => {
      test.setTimeout(180_000)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        // GIVEN: a parcel desk whose `stamp-parcel` run has one step and whose
        // `route-parcel` run has four, none of which reads or writes a record,
        // on a server whose renewals are current; both have run before (warm)
        await startServerWithSchema(parcelDeskApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_METRICS_TOKEN: RUN_COST_METRICS_TOKEN },
        })
        for (const automation of ['stamp-parcel', 'route-parcel']) {
          await fireRuns(request, automation, 2)
        }

        // WHEN: five runs of each complete, one after another
        const oneStep = await statementsPerRun(request, 'stamp-parcel', 5)
        const fourSteps = await statementsPerRun(request, 'route-parcel', 5)

        // THEN: the three steps more cost less than one statement more a run,
        // all three included: moving from one step to the next asks the
        // database nothing while the server's hold is current
        expect(
          fourSteps - oneStep,
          `[${dialect}] a one-step run costs ${String(oneStep)} statements, a four-step run ${String(fourSteps)}`
        ).toBeLessThan(1)
        // AND: a run stays within the bookkeeping bar of a run admitted at once
        expect(oneStep, `[${dialect}] statements of a one-step run`).toBeLessThanOrEqual(4)
      }
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration, both dialects
  // ============================================================================

  eachDialect('Interrupted runs workflow', (dialect) => {
    test(
      'APP-AUTOMATION-RETRY-INTERRUPTED-REGRESSION: a sweep closes orphaned runs, spares resumable ones, and alerts',
      { tag: ['@regression', '@domain:automations'] },
      async ({
        page,
        startServerWithSchema,
        startPeerServer,
        request,
        createAuthenticatedAdmin,
        executeQuery,
        mailpit,
        webhook,
      }) => {
        const name = 'nightly-ledger'
        const app = interruptedApp(name)
        await startServerWithSchema(app, { databaseEngine: dialect })
        const admin = mailpit.email('admin')
        await createAuthenticatedAdmin({
          email: admin,
          password: ALERT_PASSWORD,
          name: 'Admin User',
        })
        await request.post(`/api/automations/${name}/webhook`, { data: {} })
        await expect.poll(async () => settledRunCount(executeQuery, name, dialect)).toBe(1)
        const automationId = await definitionIdOf(executeQuery, name, dialect)
        const seed = (status: string) =>
          seedRun(executeQuery, { automationId, status, startedAt: anHourAgo(), dialect })
        const running = await seed('running')
        const queued = await seed('queued')
        const awaiting = await seed('waiting-approval')
        const delayed = await seed('running')
        await seedPendingDelayedStep(executeQuery, delayed, dialect)

        await test.step('APP-AUTOMATION-RETRY-033: the runs API lists queued and waiting-approval runs', async () => {
          const response = await request.get(`/api/automations/runs?automationName=${name}`)
          expect(response.status()).toBe(200)
          const body = (await response.json()) as { runs: ReadonlyArray<{ status: string }> }
          const statuses = body.runs.map((run) => run.status)
          expect(statuses).toContain('queued')
          expect(statuses).toContain('waiting-approval')
          const admin = await request.get(`/api/admin/automations/runs?automationName=${name}`)
          expect(admin.status()).toBe(200)
        })

        const response = await request.post('/api/internal/automations/reap-interrupted', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(response.status()).toBe(200)
        const { interrupted } = (await response.json()) as { interrupted: string[] }

        await test.step('APP-AUTOMATION-RETRY-028: a running run from a previous process is failed as interrupted', async () => {
          expect(interrupted).toContain(running)
          expect(await runRow(executeQuery, running, dialect)).toEqual({
            status: 'failed',
            error: INTERRUPTED_ERROR,
          })
        })

        await test.step('APP-AUTOMATION-RETRY-029: a queued run from a previous process is failed as interrupted', async () => {
          expect(interrupted).toContain(queued)
          expect((await runRow(executeQuery, queued, dialect)).status).toBe('failed')
        })

        await test.step('APP-AUTOMATION-RETRY-030: a run waiting for approval is left untouched', async () => {
          expect(interrupted).not.toContain(awaiting)
          expect((await runRow(executeQuery, awaiting, dialect)).status).toBe('waiting-approval')
        })

        await test.step('APP-AUTOMATION-RETRY-031: a run with a pending delayed step is left untouched', async () => {
          expect(interrupted).not.toContain(delayed)
          expect((await runRow(executeQuery, delayed, dialect)).status).toBe('running')
        })

        await test.step('APP-AUTOMATION-RETRY-032: each interrupted run notifies admins', async () => {
          const [email] = await waitForMail(mailpit, admin, name)
          expect(email!.Text).toContain(INTERRUPTED_ERROR)
        })

        await test.step('APP-AUTOMATION-RETRY-050: the sweep sends one email counting the runs per automation', async () => {
          await new Promise((resolve) => setTimeout(resolve, 2000))
          const emails = await mailpit.searchMessages(`to:${admin}`)
          expect(emails).toHaveLength(1)
          const [email] = await waitForMail(mailpit, admin, name)
          const lines = email!.Text.split('\n')
          expect(lines.some((line) => line.includes(name) && /\b2\b/.test(line))).toBe(true)
        })

        // What a closed run keeps does not depend on the dialect; its helpers write PostgreSQL.
        if (dialect !== 'postgres') return
        // The servers-of-one-database steps wait out holds and delays: minutes, not seconds
        test.setTimeout(900_000)

        const closedAlone = { status: 'failed', triggerData: null, steps: 0 }
        const relayUnderWay = async () =>
          (
            await executeQuery(
              `SELECT r.id FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
               WHERE d.name = 'partner-relay' AND r.status = 'running'`
            )
          ).rows[0]?.id as string | undefined

        const intakeId =
          await test.step("APP-AUTOMATION-RETRY-051: an interrupted run keeps what its trigger's history level keeps, on demand and at boot", async () => {
            await startServerWithSchema(historyLevelsApp, { freshDatabase: true })
            await request.post('/api/automations/partner-intake/webhook', { data: {} })
            await expect.poll(async () => settledRunCount(executeQuery, 'partner-intake')).toBe(1)
            const automationId = await definitionIdOf(executeQuery, 'partner-intake')
            const holding = (status: string, triggerName: string) =>
              seedRunHolding(executeQuery, { automationId, status, triggerName })
            const minimal = await holding('running', 'webhook')
            await seedStepOf(executeQuery, minimal)
            const full = await holding('running', 'manual')
            await seedStepOf(executeQuery, full)
            const waiting = await holding('waiting-approval', 'webhook')

            const swept = await request.post('/api/internal/automations/reap-interrupted', {
              headers: INTERNAL_SCHEDULER_HEADERS,
            })
            expect(swept.status()).toBe(200)
            expect(await keptBy(executeQuery, minimal)).toEqual(closedAlone)
            expect(await keptBy(executeQuery, full)).toEqual({
              status: 'failed',
              triggerData: JSON.parse(PARTNER_EVENT),
              steps: 1,
            })
            expect(await keptBy(executeQuery, waiting)).toEqual({
              status: 'waiting-approval',
              triggerData: JSON.parse(PARTNER_EVENT),
              steps: 0,
            })

            const atBoot = await holding('running', 'webhook')
            await startServerWithSchema(historyLevelsApp)
            await expect
              .poll(async () => keptBy(executeQuery, atBoot), { timeout: 20_000 })
              .toEqual(closedAlone)
            return automationId
          })

        await test.step('APP-AUTOMATION-RETRY-054: a run closed by either sweep after its automation left the configuration keeps its row alone', async () => {
          const orphan = await seedRunHolding(executeQuery, {
            automationId: intakeId,
            status: 'running',
            triggerName: 'manual',
          })
          await startServerWithSchema({
            ...historyLevelsApp,
            automations: [historyLevelsApp.automations[1]],
          })
          await expect
            .poll(async () => keptBy(executeQuery, orphan), { timeout: 20_000 })
            .toEqual(closedAlone)

          const stuck = await seedRun(executeQuery, {
            automationId: intakeId,
            status: 'running',
            startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
            createdAt: new Date(),
          })
          await executeQuery(
            'UPDATE system.automation_runs SET trigger_name = $1, trigger_data = $2::jsonb WHERE id = $3',
            ['manual', PARTNER_EVENT, stuck]
          )
          const swept = await request.post('/api/internal/automations/reap-interrupted', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          expect(swept.status()).toBe(200)
          expect(await keptBy(executeQuery, stuck)).toEqual({ ...closedAlone, status: 'timed-out' })
        })

        await test.step('APP-AUTOMATION-RETRY-052: a minimal run under way when the server stops ends with its row alone', async () => {
          const relay = {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'partner-relay',
                trigger: { type: 'webhook', method: 'POST', history: 'minimal' },
                actions: [
                  {
                    name: 'holdForPartner',
                    type: 'delay',
                    operator: 'wait',
                    props: { duration: '50s' },
                  },
                ],
              },
            ],
          } as const
          await startServerWithSchema(relay, { freshDatabase: true })
          void request
            .post('/api/automations/partner-relay/webhook', {
              data: { partner: 'Harbor Freight', reference: 'PO-77120' },
              timeout: 5000,
            })
            .catch(() => undefined)
          await expect.poll(relayUnderWay).toBeTruthy()
          const runId = (await relayUnderWay()) as string
          await startServerWithSchema(relay)
          await expect
            .poll(async () => keptBy(executeQuery, runId), { timeout: 30_000 })
            .toEqual(closedAlone)
        })

        await test.step('APP-AUTOMATION-RETRY-084: a run left running with no server holding it is closed by the next boot', async () => {
          const labels = interruptedApp('pallet-label')
          await startServerWithSchema(labels, { databaseEngine: dialect, freshDatabase: true })
          await request.post('/api/automations/pallet-label/webhook', { data: {} })
          await expect
            .poll(async () => settledRunCount(executeQuery, 'pallet-label', dialect))
            .toBe(1)
          const orphan = await seedRun(executeQuery, {
            automationId: await definitionIdOf(executeQuery, 'pallet-label', dialect),
            status: 'running',
            startedAt: new Date(Date.now() - 5000),
            dialect,
          })
          await startServerWithSchema(labels, { databaseEngine: dialect })
          await expect
            .poll(async () => runRow(executeQuery, orphan, dialect), { timeout: 20_000 })
            .toEqual({ status: 'failed', error: INTERRUPTED_ERROR })
        })

        await test.step('APP-AUTOMATION-RETRY-085: a graceful stop keeps the steps a run completed', async () => {
          await startServerWithSchema(dockIntakeApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          const runId = await startDockRun(request, executeQuery, 'PO-88342')
          const completed = (await keptBy(executeQuery, runId)).steps
          await startServerWithSchema(dockIntakeApp, {
            databaseEngine: dialect,
            stopPreviousFirst: true,
          })
          await expect
            .poll(async () => (await runRow(executeQuery, runId, dialect)).status, {
              timeout: 20_000,
            })
            .toBe('failed')
          expect(await slotsBooked(executeQuery, 'PO-88342')).toBe(0)
          expect((await keptBy(executeQuery, runId)).steps).toBeGreaterThanOrEqual(completed)
          expect(await deliveriesFiled(executeQuery, 'PO-88342')).toBe(1)
        })

        await test.step('APP-AUTOMATION-RETRY-088: a graceful stop closes its own runs, undoes a rollback automation, and tells the operators once', async () => {
          await startServerWithSchema(dockAndCustomsApp, { freshDatabase: true })
          const operator = mailpit.email('operator')
          await createAuthenticatedAdmin({
            email: operator,
            password: ALERT_PASSWORD,
            name: 'Admin User',
          })
          const peer = await startPeerServer()
          const kept = await startDockRun(peer.request, executeQuery, 'PO-88381')
          const undone = await startDockRun(peer.request, executeQuery, 'PO-88382', 'customs-hold')
          await peer.stop()
          for (const runId of [kept, undone]) {
            expect(await runRow(executeQuery, runId)).toEqual({
              status: 'failed',
              error: INTERRUPTED_ERROR,
            })
            expect((await keptBy(executeQuery, runId)).steps).toBeGreaterThanOrEqual(1)
          }
          expect(await deliveriesFiled(executeQuery, 'PO-88381')).toBe(1)
          expect(await deliveriesFiled(executeQuery, 'PO-88382')).toBe(0)
          await waitForMail(mailpit, operator, 'dock-intake')
          expect(await mailpit.searchMessages(`to:${operator}`)).toHaveLength(1)
          const next = await startPeerServer()
          expect((await next.request.get('/api/health')).status()).toBe(200)
          const sweep = await request.post('/api/internal/automations/reap-interrupted', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          const { interrupted } = (await sweep.json()) as { interrupted: string[] }
          expect(interrupted).not.toContain(kept)
          expect(interrupted).not.toContain(undone)
          expect(await mailpit.searchMessages(`to:${operator}`)).toHaveLength(1)
        })

        await test.step("APP-AUTOMATION-RETRY-083: a second server that boots leaves a peer's run alone, and it completes", async () => {
          await startServerWithSchema(dockIntakeWaiting('45s'), { freshDatabase: true })
          const deployer = mailpit.email('deployer')
          await createAuthenticatedAdmin({
            email: deployer,
            password: ALERT_PASSWORD,
            name: 'Admin User',
          })
          const runId = await startDockRun(request, executeQuery, 'PO-88341')
          const peer = await startPeerServer()
          expect((await peer.request.get('/api/health')).status()).toBe(200)
          expect(await runRow(executeQuery, runId)).toEqual({ status: 'running', error: null })
          expect(await deliveriesFiled(executeQuery, 'PO-88341')).toBe(1)
          await expect
            .poll(async () => (await runRow(executeQuery, runId)).status, { timeout: 180_000 })
            .toBe('completed')
          expect(await stepNamesOf(executeQuery, runId)).toEqual([
            'fileDelivery',
            'waitForDock',
            'waitForCrane',
            'bookSlot',
          ])
          expect(await slotsBooked(executeQuery, 'PO-88341')).toBe(1)
          expect(await deliveriesFiled(executeQuery, 'PO-88341')).toBe(1)
          expect(await mailpit.searchMessages(`to:${deployer}`)).toHaveLength(0)
        })

        await test.step("APP-AUTOMATION-RETRY-086: a dead server's run is closed once its hold lapses, told once", async () => {
          await startServerWithSchema(dockIntakeWaiting('45s'), { freshDatabase: true })
          const onCall = mailpit.email('on-call')
          await createAuthenticatedAdmin({
            email: onCall,
            password: ALERT_PASSWORD,
            name: 'Admin User',
          })
          const peer = await startPeerServer()
          const runId = await startDockRun(peer.request, executeQuery, 'PO-88361')
          await peer.crash()
          const sweep = async (): Promise<readonly string[]> => {
            const answer = await request.post('/api/internal/automations/reap-interrupted', {
              headers: INTERNAL_SCHEDULER_HEADERS,
            })
            expect(answer.status()).toBe(200)
            return ((await answer.json()) as { interrupted: string[] }).interrupted
          }
          expect(await sweep()).not.toContain(runId)
          expect((await runRow(executeQuery, runId)).status).toBe('running')
          await expect
            .poll(async () => (await sweep()).includes(runId), {
              timeout: 150_000,
              intervals: [5000],
            })
            .toBe(true)
          expect(await runRow(executeQuery, runId)).toEqual({
            status: 'failed',
            error: INTERRUPTED_ERROR,
          })
          expect((await keptBy(executeQuery, runId)).triggerData).toMatchObject({
            body: { reference: 'PO-88361' },
          })
          expect(await deliveriesFiled(executeQuery, 'PO-88361')).toBe(1)
          expect(await slotsBooked(executeQuery, 'PO-88361')).toBe(0)
          await waitForMail(mailpit, onCall, 'dock-intake')
          expect(await mailpit.searchMessages(`to:${onCall}`)).toHaveLength(1)
        })

        await test.step('APP-AUTOMATION-RETRY-087: a run another server cancelled stops, its later steps never run', async () => {
          await startServerWithSchema(dockIntakeWaiting('20s'), { freshDatabase: true })
          await createAuthenticatedAdmin()
          const peer = await startPeerServer()
          const cancelled = await startDockRun(request, executeQuery, 'PO-88371')
          const control = await startDockRun(request, executeQuery, 'PO-88372')
          expect(control).not.toBe(cancelled)
          const atPeer = await peer.requestAs(page)
          const cancel = await atPeer.post(`/api/automations/runs/${cancelled}/cancel`)
          expect(cancel.ok(), await cancel.text()).toBe(true)
          expect((await runRow(executeQuery, cancelled)).status).toBe('cancelled')
          await expect
            .poll(async () => (await runRow(executeQuery, control)).status, { timeout: 120_000 })
            .toBe('completed')
          expect(await slotsBooked(executeQuery, 'PO-88372')).toBe(1)
          expect((await runRow(executeQuery, cancelled)).status).toBe('cancelled')
          expect(await slotsBooked(executeQuery, 'PO-88371')).toBe(0)
          expect(await stepNamesOf(executeQuery, cancelled, 'completed')).toEqual(['fileDelivery'])
        })

        await test.step('APP-AUTOMATION-RETRY-089: a server that stalled past its hold runs none of a run its peer closed', async () => {
          await startServerWithSchema(dockCarrierApp(webhook.getEndpointUrl()), {
            freshDatabase: true,
          })
          const peer = await startPeerServer()
          const runId = await startDockRun(peer.request, executeQuery, 'PO-88391', 'dock-carrier')
          process.kill(peer.pid, 'SIGSTOP')
          let stalled = true
          try {
            const sweep = async (): Promise<readonly string[]> => {
              const answer = await request.post('/api/internal/automations/reap-interrupted', {
                headers: INTERNAL_SCHEDULER_HEADERS,
              })
              expect(answer.status()).toBe(200)
              return ((await answer.json()) as { interrupted: string[] }).interrupted
            }
            await expect
              .poll(async () => (await sweep()).includes(runId), {
                timeout: 150_000,
                intervals: [5000],
              })
              .toBe(true)
            expect(await runRow(executeQuery, runId)).toEqual({
              status: 'failed',
              error: INTERRUPTED_ERROR,
            })
            expect(await carrierCallsFor(webhook, 'PO-88391')).toBe(0)
            process.kill(peer.pid, 'SIGCONT')
            stalled = false
            const control = await startDockRun(
              peer.request,
              executeQuery,
              'PO-88392',
              'dock-carrier'
            )
            await expect
              .poll(async () => (await runRow(executeQuery, control)).status, { timeout: 120_000 })
              .toBe('completed')
            expect(await carrierCallsFor(webhook, 'PO-88392')).toBe(1)
            expect(await slotsBooked(executeQuery, 'PO-88392')).toBe(1)
          } finally {
            if (stalled) process.kill(peer.pid, 'SIGCONT')
          }
          expect(await carrierCallsFor(webhook, 'PO-88391')).toBe(0)
          expect(await slotsBooked(executeQuery, 'PO-88391')).toBe(0)
          expect(await deliveriesFiled(executeQuery, 'PO-88391')).toBe(1)
          expect(await runRow(executeQuery, runId)).toEqual({
            status: 'failed',
            error: INTERRUPTED_ERROR,
          })
        })

        await test.step('APP-AUTOMATION-RETRY-090: moving to a run’s next step costs no statement while the hold is current', async () => {
          await startServerWithSchema(parcelDeskApp, {
            databaseEngine: dialect,
            freshDatabase: true,
            env: { SOVRIUM_METRICS_TOKEN: RUN_COST_METRICS_TOKEN },
          })
          for (const automation of ['stamp-parcel', 'route-parcel']) {
            await fireRuns(request, automation, 2)
          }
          const oneStep = await statementsPerRun(request, 'stamp-parcel', 5)
          const fourSteps = await statementsPerRun(request, 'route-parcel', 5)
          expect(fourSteps - oneStep).toBeLessThan(1)
          expect(oneStep).toBeLessThanOrEqual(4)
        })
      }
    )
  })
})
