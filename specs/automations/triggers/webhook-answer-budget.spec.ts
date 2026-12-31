/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, findAutomationRunsByName, test } from '@/specs/fixtures'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for a synchronous webhook's answer budget
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-WEBHOOK-ANSWER-BUDGET
 *
 * A synchronous webhook (no `respondImmediately`) waits for its run's answer
 * only as long as the engine's run answer budget, two seconds before the
 * request deadline. A run still going then is answered `202` with its id and
 * status and goes on to write. A call whose run must wait for a slot waits
 * within the same budget: its run's own answer when the run ends in time, else
 * `202` with its queued run. A run answered `202` stays in the run history,
 * also one that only read and answered, which the history otherwise counts
 * rather than keeps. Every criterion runs on PostgreSQL and SQLite, so
 * every boot is spawned.
 */

/**
 * The dock desk's answer to the carrier, once the arrival is filed: its plate
 * and its door.
 * Read by the carrier's system, which prints the door on the driver's slip.
 */
const answerTheCarrier = {
  name: 'answer',
  type: 'webhook' as const,
  operator: 'response' as const,
  props: {
    status: 200,
    body: {
      filed: '{{trigger.data.body.plate}}',
      door: '{{trigger.data.body.door}}',
    },
  },
}

/**
 * A loading dock's arrival desk: a carrier's system posts each truck that
 * reaches the gate and waits for the answer (no `respondImmediately`). The run
 * waits on the yard sensor (`seconds`), then files the arrival and answers the
 * carrier with it. At most one arrival is filed at a time
 * (`concurrency.limit: 1`).
 */
const dockIntakeApp = (seconds: number) => ({
  name: 'dock-intake',
  tables: [
    {
      id: 1,
      name: 'dock_arrivals',
      fields: [
        { id: 1, name: 'truck_plate', type: 'single-line-text' as const },
        { id: 2, name: 'dock_door', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'register-arrival',
      concurrency: { limit: 1 },
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'yardSensor',
          type: 'delay' as const,
          operator: 'wait' as const,
          props: { duration: `${String(seconds)}s` },
        },
        {
          name: 'file',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'dock_arrivals',
            data: {
              truck_plate: '{{trigger.data.body.plate}}',
              dock_door: '{{trigger.data.body.door}}',
            },
          },
        },
        answerTheCarrier,
      ],
    },
  ],
})

/**
 * The request deadline (`API_TIMEOUT_MS`) the dock desk is booted with, far
 * below its run's wait: the existing operator variable, which the answer
 * budget follows (two seconds before it).
 */
const DOCK_DEADLINE_MS = 4000

/** The answer budget under that deadline: two seconds before it. */
const DOCK_BUDGET_MS = DOCK_DEADLINE_MS - 2000

const DIALECTS = ['postgres', 'sqlite'] as const
type Dialect = (typeof DIALECTS)[number]

interface Scenario {
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
}

/**
 * Boot the dock desk on `dialect`, its run waiting `seconds`, under the 4 s
 * deadline (or the operator defaults, whose budget is 8 s, when `deadline` is
 * `'default'`), on a database of its own: each scenario starts with no arrival
 * and no run, also when the regression replays one after the other.
 */
const bootDockDesk = (
  scenario: Scenario,
  dialect: Dialect,
  seconds: number,
  deadline: 'short' | 'default' = 'short'
) =>
  scenario.startServerWithSchema(dockIntakeApp(seconds), {
    databaseEngine: dialect,
    freshDatabase: true,
    ...(deadline === 'short' ? { env: { API_TIMEOUT_MS: String(DOCK_DEADLINE_MS) } } : {}),
    mode: 'spawn',
  })

/** A carrier's system posting a truck at the gate, waiting for the answer. */
const postArrival = (request: APIRequestContext, plate: string, door: string) =>
  request.post('/api/automations/register-arrival/webhook', {
    data: { plate, door },
    timeout: 30_000,
  })

/** The plates filed by the dock desk, in order. */
const filedPlates = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT truck_plate FROM dock_arrivals ORDER BY truck_plate')).rows.map(
    (row) => String(row.truck_plate)
  )

/** The statuses of the dock desk's runs, newest first. */
const runStatuses = async (
  executeQuery: ExecuteQueryFn,
  dialect: Dialect
): Promise<readonly string[]> =>
  (await findAutomationRunsByName(executeQuery, 'register-arrival', dialect)).map(
    (run) => run.status
  )

interface AcceptedBody {
  readonly id?: unknown
  readonly runId?: unknown
  readonly status?: unknown
}

/**
 * ANSWER-BUDGET-001: a run of 8 s under a 4 s deadline is answered `202`
 * (`running`) before the deadline, then files its arrival and completes.
 */
const expectRunOutlastsBudget = async (scenario: Scenario, dialect: Dialect) => {
  const { request, executeQuery } = scenario
  // GIVEN: the dock's arrival desk, whose run waits 8 s on the yard sensor
  // before filing the arrival, on an instance whose request deadline is 4 s
  await bootDockDesk(scenario, dialect, 8)

  // WHEN: a carrier's system posts a truck at the gate and waits for the answer
  const sentAt = Date.now()
  const answer = await postArrival(request, 'GE-482-KT', 'D4')
  const answeredAfterMs = Date.now() - sentAt

  // THEN: it is told, before the deadline, that its arrival was accepted and
  // is being filed, under the id of the run filing it
  expect(answer.status(), `[${dialect}] status`).toBe(202)
  expect(answeredAfterMs, `[${dialect}] answered after`).toBeLessThan(DOCK_DEADLINE_MS)
  const body = (await answer.json()) as AcceptedBody
  expect(body.status, `[${dialect}] run status`).toBe('running')
  expect(typeof body.id, `[${dialect}] id`).toBe('string')
  expect(body.runId, `[${dialect}] runId`).toBe(body.id)
  const runs = await findAutomationRunsByName(executeQuery, 'register-arrival', dialect)
  expect(
    runs.map((run) => run.id),
    `[${dialect}] the run named`
  ).toEqual([body.id])

  // AND: the run goes on after the answer, files the arrival and completes
  await expect
    .poll(async () => filedPlates(executeQuery), { timeout: 30_000 })
    .toEqual(['GE-482-KT'])
  await expect
    .poll(async () => runStatuses(executeQuery, dialect), { timeout: 15_000 })
    .toEqual(['completed'])
}

/**
 * ANSWER-BUDGET-002: with the only slot held by a run outlasting the budget, a
 * second call waits its budget, is answered `202` (`queued`), its run
 * recorded, then filed in turn.
 */
const expectCallWhileSlotsTaken = async (scenario: Scenario, dialect: Dialect) => {
  const { request, executeQuery } = scenario
  // GIVEN: the dock's arrival desk, filing one arrival at a time, each waiting
  // 6 s on the yard sensor, on an instance whose request deadline is 4 s
  await bootDockDesk(scenario, dialect, 6)

  // AND: a first truck's arrival is being filed, holding the only slot
  const first = postArrival(request, 'AB-120-CD', 'D1')
  await expect
    .poll(async () => runStatuses(executeQuery, dialect), { timeout: 15_000 })
    .toEqual(['running'])

  // WHEN: a second truck reaches the gate while the slot is taken
  const sentAt = Date.now()
  const second = await postArrival(request, 'EF-356-GH', 'D2')
  const answeredAfterMs = Date.now() - sentAt

  // THEN: its caller waits like any synchronous call, up to the 2 s budget
  // (not answered before 1.5 s), and is told before the deadline that its
  // arrival waits its turn
  expect(second.status(), `[${dialect}] status`).toBe(202)
  expect(answeredAfterMs, `[${dialect}] answered after`).toBeGreaterThan(DOCK_BUDGET_MS - 500)
  expect(answeredAfterMs, `[${dialect}] answered before the deadline`).toBeLessThan(
    DOCK_DEADLINE_MS
  )
  const body = (await second.json()) as AcceptedBody
  expect(body.status, `[${dialect}] run status`).toBe('queued')
  expect(body.runId, `[${dialect}] runId`).toBe(body.id)
  // AND: its run is recorded, waiting for the slot, never dropped
  const waiting = (await findAutomationRunsByName(executeQuery, 'register-arrival', dialect)).find(
    (run) => run.id === body.id
  )
  expect(waiting?.status, `[${dialect}] the queued run`).toBe('queued')

  // AND: the first call is answered within its budget too, and once its
  // arrival is filed the second is filed in turn; both runs complete
  expect((await first).status(), `[${dialect}] first answer`).toBe(202)
  await expect
    .poll(async () => filedPlates(executeQuery), { timeout: 40_000 })
    .toEqual(['AB-120-CD', 'EF-356-GH'])
  await expect
    .poll(async () => runStatuses(executeQuery, dialect), { timeout: 15_000 })
    .toEqual(['completed', 'completed'])
}

interface CarrierAnswer {
  readonly filed?: unknown
  readonly door?: unknown
}

/**
 * ANSWER-BUDGET-003: three trucks posted together to the one-at-a-time desk,
 * each run taking 1 s, are each answered `200` with their own arrival once
 * their turn comes, within the 8 s default budget.
 */
const expectBurstAnsweredInTurn = async (scenario: Scenario, dialect: Dialect) => {
  const { request, executeQuery } = scenario
  // GIVEN: the dock's arrival desk, filing one arrival at a time, each waiting
  // 1 s on the yard sensor, on an instance with the default request deadline
  await bootDockDesk(scenario, dialect, 1, 'default')

  // WHEN: three trucks reach the gate together and their carriers' systems
  // each wait for the answer to print the driver's slip
  const trucks = [
    { plate: 'JK-204-LM', door: 'D3' },
    { plate: 'NP-517-QR', door: 'D5' },
    { plate: 'ST-839-UV', door: 'D6' },
  ] as const
  const answers = await Promise.all(
    trucks.map((truck) => postArrival(request, truck.plate, truck.door))
  )

  // THEN: each carrier is answered by its own run, not told to come back:
  // the two that waited for the slot get the same answer as the first
  for (const [index, truck] of trucks.entries()) {
    const answer = answers[index]!
    expect(answer.status(), `[${dialect}] ${truck.plate} status`).toBe(200)
    const body = (await answer.json()) as CarrierAnswer
    expect(body, `[${dialect}] ${truck.plate} answer`).toEqual({
      filed: truck.plate,
      door: truck.door,
    })
  }

  // AND: the three arrivals are filed and the three runs completed
  expect(await filedPlates(executeQuery), `[${dialect}] filed`).toEqual([
    'JK-204-LM',
    'NP-517-QR',
    'ST-839-UV',
  ])
  expect(await runStatuses(executeQuery, dialect), `[${dialect}] runs`).toEqual([
    'completed',
    'completed',
    'completed',
  ])
}

/** The dock's supervisor, an administrator, who reads every run of the desk. */
const SUPERVISOR = {
  name: 'Inès Carvalho',
  email: 'ines.carvalho@dock-intake.example',
  password: 'Dock-Board-2026!',
} as const

/**
 * A read of the dock board: the free doors, a check against the yard sensor
 * (`waitMs`, a code step that calls nothing), then the answer with the first
 * free door. It reads and answers only, and its trigger declares no `history`.
 */
const doorBoardAutomation = (name: string, waitMs: number) => ({
  name,
  trigger: {
    type: 'webhook' as const,
    method: 'GET' as const,
    auth: { type: 'session' as const },
  },
  actions: [
    {
      name: 'freeDoors',
      type: 'record' as const,
      operator: 'list' as const,
      props: { table: 'dock_doors', fields: ['door', 'bay'] },
    },
    {
      name: 'yardSensor',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: {
        code: `async function execute() { await new Promise((resolve) => setTimeout(resolve, ${String(waitMs)})); return { checked: true } }`,
      },
    },
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: {
        status: 200,
        body: {
          door: '{{steps.freeDoors.records.0.fields.door}}',
          bay: '{{steps.freeDoors.records.0.fields.bay}}',
        },
      },
    },
  ],
})

/**
 * The dock board: the doors free for the next truck, read by the supervisor's
 * screen. `door-board` checks the yard sensor for 3 s, longer than the 2 s
 * budget; `door-board-quick` answers from the board alone.
 */
const DOOR_BOARD_APP = {
  name: 'dock-intake',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'dock_doors',
      fields: [
        { id: 1, name: 'door', type: 'single-line-text' as const },
        { id: 2, name: 'bay', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    doorBoardAutomation('door-board', 3000),
    doorBoardAutomation('door-board-quick', 0),
  ],
}

/** One run as the runs API lists or opens it. */
interface ReadRun {
  readonly id: string
  readonly status: string
}

/** The runs the history keeps for one automation, as the supervisor lists them. */
const keptRuns = async (
  request: APIRequestContext,
  automationName: string
): Promise<readonly ReadRun[]> => {
  const response = await request.get(
    `/api/automations/runs?${new URLSearchParams({ automationName }).toString()}`
  )
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly runs: readonly ReadRun[] }).runs
}

/**
 * ANSWER-BUDGET-004: a run that only reads and answers, still going when the
 * budget runs out, is answered `202` and kept: its id opens it in the run
 * history, with the answer it computed. Control: the same read answered within
 * the budget is counted, not kept, so what keeps the slow one is the `202`.
 */
const expectReadOnlyRunAnswered202IsKept = async (
  scenario: Scenario & {
    readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  },
  dialect: Dialect
) => {
  const { request, executeQuery, startServerWithSchema, createAuthenticatedAdmin } = scenario
  // GIVEN: the dock board, one free door, and its supervisor signed in, on an
  // instance whose request deadline is 4 s (a 2 s budget)
  await startServerWithSchema(DOOR_BOARD_APP, {
    databaseEngine: dialect,
    freshDatabase: true,
    env: { API_TIMEOUT_MS: String(DOCK_DEADLINE_MS) },
    mode: 'spawn',
  })
  await executeQuery(`INSERT INTO dock_doors (door, bay) VALUES ('D7', 'reefer bay')`)
  await createAuthenticatedAdmin(SUPERVISOR)

  // WHEN: her screen asks for the next free door, and the read checks the yard
  // sensor for longer than the budget
  const answer = await request.get('/api/automations/door-board/webhook', { timeout: 30_000 })

  // THEN: she is answered 202 before the deadline, under the run's id
  expect(answer.status(), `[${dialect}] status`).toBe(202)
  const body = (await answer.json()) as AcceptedBody
  expect(body.status, `[${dialect}] run status`).toBe('running')
  expect(typeof body.id, `[${dialect}] id`).toBe('string')
  const runId = String(body.id)

  // AND: once the read ends, the id still opens its run, completed, with the
  // door it read and answered
  await expect
    .poll(
      async () => {
        const detail = await request.get(`/api/automations/runs/${runId}`)
        return detail.status() === 200 ? ((await detail.json()) as ReadRun).status : detail.status()
      },
      { timeout: 20_000 }
    )
    .toBe('completed')
  const detail = await request.get(`/api/automations/runs/${runId}`)
  expect(detail.status(), `[${dialect}] the run reopened`).toBe(200)
  expect(await detail.text(), `[${dialect}] the answer it computed`).toContain('reefer bay')
  expect(
    (await keptRuns(request, 'door-board')).map((run) => run.id),
    `[${dialect}] the run listed`
  ).toEqual([runId])

  // AND (control): the same read answered within the budget is counted, not kept
  const quick = await request.get('/api/automations/door-board-quick/webhook')
  expect(quick.status(), `[${dialect}] quick status`).toBe(200)
  expect(await quick.json(), `[${dialect}] quick answer`).toEqual({
    door: 'D7',
    bay: 'reefer bay',
  })
  expect(await keptRuns(request, 'door-board-quick'), `[${dialect}] quick kept`).toEqual([])
}

test.describe('US-AUTOMATIONS-TRIGGERS-WEBHOOK-ANSWER-BUDGET: a synchronous webhook answers within its budget', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-001: a synchronous webhook whose run outlasts its answer budget is answered 202 with the run id and status before the request deadline, and the run goes on to write its record, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the dock's arrival desk, whose run waits 8 s before filing, under a 4 s deadline
      // WHEN: a carrier's system posts a truck and waits for the answer
      // THEN: it is answered 202 (running) with the run's id before the deadline,
      // and the run files the arrival and completes (expectRunOutlastsBudget, both engines)
      for (const dialect of DIALECTS) {
        await expectRunOutlastsBudget({ request, startServerWithSchema, executeQuery }, dialect)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-002: a synchronous webhook called while every slot of its automation is taken by a run outlasting the budget waits its budget, then is answered 202 with its queued run, and the run is filed once the slot frees, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the dock's arrival desk at one arrival at a time, a first arrival holding the slot
      // WHEN: a second truck is posted while the slot is taken
      // THEN: it waits its 2 s budget, is answered 202 (queued), its run recorded queued,
      // and both arrivals are filed in turn (expectCallWhileSlotsTaken, both engines)
      for (const dialect of DIALECTS) {
        await expectCallWhileSlotsTaken({ request, startServerWithSchema, executeQuery }, dialect)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-003: calls sent together to a synchronous webhook above its concurrency limit, whose runs end within the budget, are each answered with their own run response once a slot frees, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the dock's arrival desk at one arrival at a time, each run taking 1 s
      // WHEN: three trucks are posted together, each caller waiting for its answer
      // THEN: each is answered 200 with its own arrival, the three filed and
      // completed (expectBurstAnsweredInTurn, both engines)
      for (const dialect of DIALECTS) {
        await expectBurstAnsweredInTurn({ request, startServerWithSchema, executeQuery }, dialect)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-004: a synchronous webhook run that only reads and answers, still going when its budget runs out, is answered 202 and kept in the run history, where its id opens it once it completes, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      test.setTimeout(120_000)
      // GIVEN: the dock board, whose read checks the yard sensor for 3 s, under a 4 s deadline
      // WHEN: the supervisor's screen asks for the next free door
      // THEN: it is answered 202 with the run's id, and the id opens the run once
      // completed, with its answer; the same read within the budget is not kept
      // (expectReadOnlyRunAnswered202IsKept, both engines)
      for (const dialect of DIALECTS) {
        await expectReadOnlyRunAnswered202IsKept(
          { request, startServerWithSchema, executeQuery, createAuthenticatedAdmin },
          dialect
        )
      }
    }
  )

  // ============================================================================
  // @regression test - the arrival desk's day, both engines
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-REGRESSION: a slow synchronous webhook is answered within its budget and its arrivals are filed, on PostgreSQL and SQLite',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      test.setTimeout(360_000)
      const scenario = { request, startServerWithSchema, executeQuery }

      for (const dialect of DIALECTS) {
        await test.step(`APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-001: [${dialect}] a run outlasting the budget is answered 202 and still files its arrival`, async () => {
          await expectRunOutlastsBudget(scenario, dialect)
        })

        await test.step(`APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-002: [${dialect}] a call while the slot is taken waits its budget, is answered 202 queued and filed in turn`, async () => {
          await expectCallWhileSlotsTaken(scenario, dialect)
        })

        await test.step(`APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-003: [${dialect}] trucks posted together above the limit are each answered by their own run`, async () => {
          await expectBurstAnsweredInTurn(scenario, dialect)
        })

        await test.step(`APP-AUTOMATION-TRIGGER-WEBHOOK-ANSWER-BUDGET-004: [${dialect}] a read answered 202 past the budget stays in the run history under its id`, async () => {
          await expectReadOnlyRunAnswered202IsKept(
            { ...scenario, createAuthenticatedAdmin },
            dialect
          )
        })
      }
    }
  )
})
