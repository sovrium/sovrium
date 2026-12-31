/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { countRunsByName, findRunSteps, respondWithStepOutput } from '@/specs/fixtures/automations'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Delay Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DELAY
 */

// ── Durable waits (APP-AUTOMATION-ACTION-DELAY-WAIT-003..015) ───────────────
//
// DEC-395: a wait longer than one minute PARKS its run as `waiting-delay` with a `resumeAt`, and
// a sweep resumes the same run once that instant has passed.
//
// A day cannot pass in a test, so — exactly like the approval-timeout specs —
// each test parks a run, then moves its stored `resume_at` one hour into the
// past (the row a real wait leaves behind once its time comes) and lets the
// engine find it:
//
//   - `POST /api/internal/automations/resume-delayed-runs`, the token-gated
//     route that runs the sweep on demand and answers `{ resumed: [runIds] }`
//     (404 without `X-Internal-Scheduler-Token`, like its siblings);
//   - a REBOOT against the same database — the boot sweep (-007).
//
// The per-minute scheduled sweep may also pick a due run up between the test
// moving its time and the route running; `expectSweepResumes` accepts that one
// way for an id to be missing from the route's answer.

/** One follow-up a day after the customer asked, written by the resumed tail. */
const FOLLOW_UPS = {
  name: 'follow-ups',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'follow_ups',
      fields: [{ name: 'customer', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'follow-up-tomorrow',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'waitADay',
          type: 'delay' as const,
          operator: 'wait' as const,
          props: { duration: '24h' },
        },
        {
          name: 'logFollowUp',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'follow_ups', data: { customer: '{{trigger.data.customer}}' } },
        },
      ],
    },
  ],
} as const

/** Trigger an automation whose first long wait parks it; answers the run id. */
async function triggerAndPark(
  request: APIRequestContext,
  automation: string,
  data: Readonly<Record<string, unknown>>
): Promise<string> {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly id?: string; readonly status?: string }
  expect(body.status).toBe('waiting-delay')
  expect(typeof body.id).toBe('string')
  return body.id as string
}

/** The run's status and stored resume instant, read from the database. */
async function parkedRunOf(
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<{ readonly status: string | null; readonly resumeAt: number | null }> {
  const { rows } = await executeQuery(
    'SELECT status, resume_at FROM system.automation_runs WHERE id = $1',
    [runId]
  )
  const row = rows[0] as { status?: string; resume_at?: string | Date | null } | undefined
  return {
    status: row?.status ?? null,
    resumeAt:
      row?.resume_at === null || row?.resume_at === undefined
        ? null
        : new Date(row.resume_at).getTime(),
  }
}

/** What a closed run's row still holds: its status and error, its event, its step rows. */
async function keptByRun(executeQuery: ExecuteQueryFn, runId: string) {
  const run = await executeQuery(
    'SELECT status, error, trigger_data FROM system.automation_runs WHERE id = $1',
    [runId]
  )
  const steps = await executeQuery(
    'SELECT count(*)::int AS kept FROM system.automation_run_steps WHERE run_id = $1',
    [runId]
  )
  return {
    status: run.rows[0]?.status as string,
    error: run.rows[0]?.error as string | null,
    holdsEvent: run.rows[0]?.trigger_data !== null,
    steps: steps.rows[0]?.kept as number,
  }
}

/** Move a parked run's resume instant one hour into the past. */
async function makeDue(executeQuery: ExecuteQueryFn, runId: string): Promise<void> {
  await executeQuery('UPDATE system.automation_runs SET resume_at = $1 WHERE id = $2', [
    new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    runId,
  ])
}

/** Run the resume sweep on demand; answers the ids it resumed. */
async function resumeDueRuns(request: APIRequestContext): Promise<readonly string[]> {
  const response = await request.post('/api/internal/automations/resume-delayed-runs', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status()).toBe(200)
  return ((await response.json()) as { resumed: string[] }).resumed
}

/**
 * Run the sweep and check it resumed exactly `ids`, each to its end. A
 * per-minute tick may have taken one of them first; that is the one way an id
 * may be missing from the answer, and only when the database shows the run no
 * longer parked. The route does not wait for a run the tick took, so its end is
 * waited for here. The run leaves its wait at once or not at all: a longer wait
 * for that would let the next tick stand in for a route that resumed nothing.
 */
async function expectSweepResumes(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  ids: readonly string[],
  { runs, p1 }: { readonly runs: string; readonly p1: string } = RUN_SQL.postgres
): Promise<void> {
  const resumed = await resumeDueRuns(request)
  for (const id of resumed) expect(ids).toContain(id)
  for (const id of ids.filter((candidate) => !resumed.includes(candidate))) {
    const statusOf = async () =>
      (await executeQuery(`SELECT status FROM ${runs} WHERE id = ${p1}`, [id])).rows[0]?.status
    await expect.poll(statusOf, { timeout: 2000 }).not.toBe('waiting-delay')
    await expect.poll(statusOf, { timeout: 20_000 }).not.toBe('running')
  }
}

/**
 * Return with at least ten seconds before the server's next per-minute sweep,
 * and the last one over: for a step that checks a due run is left alone.
 */
async function clearOfTheTick(): Promise<void> {
  const intoMinute = Date.now() % 60_000
  const wait = intoMinute < 2000 ? 2000 - intoMinute : intoMinute > 50_000 ? 62_000 - intoMinute : 0
  await new Promise((resolve) => setTimeout(resolve, wait))
}

/** The customers the follow-up tail wrote, in order. */
async function loggedFollowUps(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const { rows } = await executeQuery('SELECT customer FROM follow_ups ORDER BY customer')
  return rows.map((r: { customer: string }) => r.customer)
}

/** The run detail the signed-in admin reads. */
async function runDetailOf(
  request: APIRequestContext,
  runId: string
): Promise<{
  readonly status?: string
  readonly resumeAt?: string | null
  readonly error?: string
}> {
  const detail = await request.get(`/api/automations/runs/${runId}`)
  expect(detail.status()).toBe(200)
  return (await detail.json()) as {
    readonly status?: string
    readonly resumeAt?: string | null
    readonly error?: string
  }
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/**
 * Per-engine spellings of the runs table (SQLite has no schemas and binds `?`)
 * and of a resume instant one hour ago — SQLite stores it as epoch milliseconds,
 * like the approval deadlines (DEC-395).
 */
const RUN_SQL = {
  sqlite: {
    runs: 'system_automation_runs',
    p1: '?',
    p2: '?',
    pastResumeAt: (): number | string => Date.now() - HOUR_MS,
  },
  postgres: {
    runs: 'system.automation_runs',
    p1: '$1',
    p2: '$2',
    pastResumeAt: (): number | string => new Date(Date.now() - HOUR_MS).toISOString(),
  },
} as const

/** A renewal reminder waiting `duration` before flagging the renewal. */
const renewalAfter = (duration: string) => ({
  name: 'renewals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'renewal-reminder',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'waitForRenewal',
          type: 'delay' as const,
          operator: 'wait' as const,
          props: { duration },
        },
        {
          name: 'flagRenewal',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { due: true } }' },
        },
      ],
    },
  ],
})

/** The follow-ups table with the note each call was prepared with, and the drafts each item writes before its wait. */
const CALL_TABLES = [
  {
    name: 'follow_ups',
    fields: [
      { name: 'customer', type: 'single-line-text' as const },
      { name: 'note', type: 'single-line-text' as const },
    ],
    permissions: { read: 'authenticated' as const },
  },
  {
    name: 'drafts',
    fields: [{ name: 'customer', type: 'single-line-text' as const }],
    permissions: { read: 'authenticated' as const },
  },
]

/** Prepare the call note for one customer; the steps after the wait read it. */
const composeNoteFor = (customer: string) => ({
  name: 'composeNote',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    code: "async function execute(context: CodeContext) { return { note: 'Call ' + context.inputData.customer + ' about the renewal' } }",
    inputData: { customer },
  },
})

/**
 * The body of the call campaign's loop, per customer: write a draft, compose
 * the note, wait `wait.duration` under the name `wait.name`, then log the
 * follow-up with the note and confirm. `tail` rewords the logged note.
 */
const callBody = (
  wait: { readonly name: string; readonly duration: string },
  tail = '{{steps.composeNote.note}}'
) => [
  {
    name: 'draftCall',
    type: 'record' as const,
    operator: 'create' as const,
    props: { table: 'drafts', data: { customer: '{{loop.item}}' } },
  },
  composeNoteFor('{{loop.item}}'),
  {
    name: wait.name,
    type: 'delay' as const,
    operator: 'wait' as const,
    props: { duration: wait.duration },
  },
  {
    name: 'logFollowUp',
    type: 'record' as const,
    operator: 'create' as const,
    props: { table: 'follow_ups', data: { customer: '{{loop.item}}', note: tail } },
  },
  {
    name: 'confirm',
    type: 'code' as const,
    operator: 'runTypescript' as const,
    props: {
      code: 'async function execute(context: CodeContext) { return { customer: context.inputData.customer, note: context.inputData.note } }',
      inputData: { customer: '{{loop.item}}', note: tail },
    },
  },
]

type CallWait = { readonly name: string; readonly duration: string }
const SPACE_OUT: CallWait = { name: 'spaceOut', duration: '2h' }

/** One call campaign automation: a follow-up per customer, spaced by a wait inside the loop body. */
const campaignAutomation = (name: string, wait: CallWait = SPACE_OUT, tail?: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'eachCustomer',
      type: 'loop' as const,
      operator: 'each' as const,
      props: { items: '{{trigger.data.customers}}', actions: callBody(wait, tail) },
    },
  ],
})

/** The call-campaign app, holding the given campaign automations. */
const callCampaignApp = (automations: readonly ReturnType<typeof campaignAutomation>[]) => ({
  name: 'call-campaign',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: CALL_TABLES,
  automations,
})

/** The call-campaign app with its one campaign, `follow-up-each-customer`. */
const callCampaign = (wait: CallWait = SPACE_OUT, tail?: string) =>
  callCampaignApp([campaignAutomation('follow-up-each-customer', wait, tail)])

/**
 * An onboarding that routes customers on `enterprisePlan` to a welcome call
 * three days after signing up, and everyone else to an immediate note.
 */
const onboarding = (enterprisePlan: string) => ({
  name: 'onboarding',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: CALL_TABLES,
  automations: [
    {
      name: 'onboard-customer',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeByPlan',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'enterprise',
                condition: {
                  conditions: [
                    {
                      field: '{{trigger.data.plan}}',
                      operator: 'equals' as const,
                      value: enterprisePlan,
                    },
                  ],
                },
                actions: [
                  composeNoteFor('{{trigger.data.customer}}'),
                  {
                    name: 'waitForKickoff',
                    type: 'delay' as const,
                    operator: 'wait' as const,
                    props: { duration: '3d' },
                  },
                  {
                    name: 'logWelcomeCall',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'follow_ups',
                      data: {
                        customer: '{{trigger.data.customer}}',
                        note: '{{steps.composeNote.note}}',
                      },
                    },
                  },
                ],
              },
              {
                name: 'standard',
                actions: [
                  {
                    name: 'logWelcomeNote',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'follow_ups',
                      data: { customer: '{{trigger.data.customer}}', note: 'Welcome note' },
                    },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'closeOnboarding',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { closed: true } }' },
        },
      ],
    },
  ],
})

/** A help desk that follows up on each request a day after it is filed. */
const HELP_DESK = {
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'requests',
      fields: [
        { name: 'subject', type: 'single-line-text' as const, required: true },
        { name: 'created_by', type: 'created-by' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      name: 'follow_ups',
      fields: [{ name: 'customer', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'follow-up-request',
      trigger: { type: 'record' as const, table: 'requests', events: ['create' as const] },
      actions: [
        {
          name: 'waitADay',
          type: 'delay' as const,
          operator: 'wait' as const,
          props: { duration: '24h' },
        },
        {
          name: 'logFollowUp',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'follow_ups',
            data: { customer: '{{trigger.data.record.subject}}' },
          },
        },
      ],
    },
  ],
}

/** The help desk whose follow-up waits on an admin's sign-off instead of a day (WAIT-023). */
const SIGNED_OFF_HELP_DESK = {
  ...HELP_DESK,
  automations: [
    {
      name: 'follow-up-request',
      trigger: { type: 'record' as const, table: 'requests', events: ['create' as const] },
      actions: [
        {
          name: 'askSignOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Follow up on {{trigger.data.record.subject}}?',
          },
        },
        {
          name: 'logFollowUp',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'follow_ups',
            data: { customer: '{{trigger.data.record.subject}}' },
          },
        },
      ],
    },
  ],
}

/** Mia's account is erased: she asks, the grace window is collapsed, the purge runs; Inès signs back in. */
async function eraseMia(input: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: (credentials: { email: string; password: string }) => Promise<unknown>
  readonly miaId: string
}): Promise<void> {
  await input.signIn({ email: 'mia@desk.example', password: 'DeletePassword123!' })
  const scheduled = await input.request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status()).toBe(202)
  await input.executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [input.miaId]
  )
  const purged = await input.request.post('/api/account/purge-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(purged.status()).toBe(200)
  await input.signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
}

/** The help desk's people: Inès, its admin, and Mia, a member who files a request first. */
async function filedRequests(fixtures: {
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (data: {
    email: string
    password: string
    name: string
  }) => Promise<unknown>
  readonly createAuthenticatedUser: (data: {
    email: string
    password: string
    name: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly signIn: (credentials: { email: string; password: string }) => Promise<unknown>
}): Promise<{ readonly miaId: string; readonly miasRun: string; readonly inesRun: string }> {
  const { request, signIn } = fixtures
  await fixtures.createAuthenticatedAdmin({
    email: 'ines@desk.example',
    password: 'DeletePassword123!',
    name: 'Ines Duval',
  })
  const mia = await fixtures.createAuthenticatedUser({
    email: 'mia@desk.example',
    password: 'DeletePassword123!',
    name: 'Mia Keller',
  })
  const filed = await request.post('/api/tables/requests/records', {
    data: { fields: { subject: 'Call Mia back on 07700 900461' } },
  })
  expect(filed.status()).toBe(201)
  await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
  const own = await request.post('/api/tables/requests/records', {
    data: { fields: { subject: 'Replace the front door badge' } },
  })
  expect(own.status()).toBe(201)
  const waitingRuns = async () =>
    (
      (await (await request.get('/api/automations/runs?status=waiting-delay')).json()) as {
        readonly runs: readonly { readonly id: string }[]
      }
    ).runs
  await expect.poll(async () => (await waitingRuns()).length).toBe(2)
  const runs = await waitingRuns()
  return {
    miaId: mia.user.id,
    miasRun: runs.find((run) => JSON.stringify(run).includes('07700'))!.id,
    inesRun: runs.find((run) => JSON.stringify(run).includes('front door'))!.id,
  }
}

/** The follow-ups logged, as `[customer, note]`, in the order they were written. */
async function loggedCalls(executeQuery: ExecuteQueryFn): Promise<readonly string[][]> {
  const { rows } = await executeQuery('SELECT customer, note FROM follow_ups ORDER BY id')
  return rows.map((r: { customer: string; note: string }) => [r.customer, r.note])
}

/** How many drafts were written for each customer, sorted by customer. */
async function draftCounts(executeQuery: ExecuteQueryFn): Promise<readonly unknown[][]> {
  const { rows } = await executeQuery(
    'SELECT customer, COUNT(*) AS n FROM drafts GROUP BY customer ORDER BY customer'
  )
  return rows.map((r: { customer: string; n: unknown }) => [r.customer, Number(r.n)])
}

/** The note a call to `customer` is prepared with. */
const noteFor = (customer: string) => `Call ${customer} about the renewal`

/**
 * Resume a parked run whose time has come and check it parked AGAIN on its
 * next long wait — a loop parks once per item — with a fresh resume time.
 *
 * A per-minute tick may have claimed the run first: the route then answers
 * while the run still runs, so both are read until they hold together. The
 * status alone would also match the wait the run has not left yet.
 */
async function resumeAndExpectParkedAgain(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<void> {
  await makeDue(executeQuery, runId)
  const before = Date.now()
  await resumeDueRuns(request)
  await expect(async () => {
    const parked = await parkedRunOf(executeQuery, runId)
    expect(parked.status).toBe('waiting-delay')
    expect(parked.resumeAt).toBeGreaterThanOrEqual(before + 2 * HOUR_MS - 60_000)
  }).toPass({ timeout: 20_000 })
}

test.describe('US-AUTOMATIONS-ACTIONS-DELAY-001: Delay Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-001: Delay action pauses execution for a specified duration (e.g., "24h", "30m")',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a short delay between two actions
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'delayed-workflow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'waitBriefly',
                type: 'delay',
                operator: 'wait',
                props: { duration: '2s' },
              },
              {
                name: 'afterDelay',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { delayed: true } }' },
              },
              respondWithStepOutput('{{steps.afterDelay}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/delayed-workflow/webhook', {
        data: { message: 'test delay' },
      })

      // THEN: The automation completes after the delay period
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.delayed).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-002: Delay action supports waiting until a specific datetime',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a delay until a specific datetime (in the near past for testing)
      const pastDate = new Date(Date.now() - 1000).toISOString()
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'scheduled-workflow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'waitUntil',
                type: 'delay',
                operator: 'wait',
                props: { until: pastDate },
              },
              {
                name: 'afterWait',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { scheduled: true } }' },
              },
              respondWithStepOutput('{{steps.afterWait}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered (datetime is in the past, so it proceeds immediately)
      const response = await request.post('/api/automations/scheduled-workflow/webhook', {
        data: {},
      })

      // THEN: The automation proceeds since the target datetime has passed
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.scheduled).toBe(true)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-DELAY-WAIT-020: a waiting run that is cancelled keeps what its trigger's history level keeps: minimal and none keep the row with its error and neither trigger data nor steps, while full keeps both",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same follow-up parked on its wait at each history level
      const followUp = FOLLOW_UPS.automations[0]
      const atLevel = (name: string, history: 'minimal' | 'none' | 'full') => ({
        ...followUp,
        name,
        trigger: { ...followUp.trigger, history },
      })
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [
          atLevel('follow-up-minimal', 'minimal'),
          atLevel('follow-up-none', 'none'),
          atLevel('follow-up-full', 'full'),
        ],
      })
      await createAuthenticatedAdmin()
      const minimal = await triggerAndPark(request, 'follow-up-minimal', { customer: 'Acme Corp' })
      const none = await triggerAndPark(request, 'follow-up-none', { customer: 'Brightline Ltd' })
      const full = await triggerAndPark(request, 'follow-up-full', { customer: 'Globex' })

      // WHEN: an admin cancels all three
      for (const id of [minimal, none, full]) {
        expect((await request.post(`/api/automations/runs/${id}/cancel`)).status()).toBe(200)
      }

      // THEN: minimal and none keep the closed row alone
      const rowAlone = { status: 'cancelled', error: 'Run cancelled', holdsEvent: false, steps: 0 }
      expect(await keptByRun(executeQuery, minimal)).toEqual(rowAlone)
      expect(await keptByRun(executeQuery, none)).toEqual(rowAlone)

      // AND: full keeps the event and the wait step
      expect(await keptByRun(executeQuery, full)).toEqual({
        ...rowAlone,
        holdsEvent: true,
        steps: 1,
      })
    }
  )

  test(
    "APP-AUTOMATION-ACTION-DELAY-WAIT-021: a waiting run cancelled because its wait step left the configuration keeps what its trigger's history level keeps",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a minimal and a full follow-up, each parked on its wait
      const followUp = FOLLOW_UPS.automations[0]
      const atLevel = (
        name: string,
        history: 'minimal' | 'full',
        waitName: string = 'waitADay'
      ) => ({
        ...followUp,
        name,
        trigger: { ...followUp.trigger, history },
        actions: [{ ...followUp.actions[0], name: waitName }, followUp.actions[1]],
      })
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [atLevel('nudge-minimal', 'minimal'), atLevel('nudge-full', 'full')],
      })
      await createAuthenticatedAdmin()
      const minimal = await triggerAndPark(request, 'nudge-minimal', { customer: 'Acme Corp' })
      const full = await triggerAndPark(request, 'nudge-full', { customer: 'Globex' })

      // WHEN: both wait steps are renamed while they wait, and both come due
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [
          atLevel('nudge-minimal', 'minimal', 'waitUntilMonday'),
          atLevel('nudge-full', 'full', 'waitUntilMonday'),
        ],
      })
      await makeDue(executeQuery, minimal)
      await makeDue(executeQuery, full)
      await expectSweepResumes(request, executeQuery, [minimal, full])

      // THEN: both are cancelled; the minimal one keeps the row alone (what it
      // does not keep is dropped just after it is cancelled)
      await expect
        .poll(() => keptByRun(executeQuery, minimal))
        .toMatchObject({ status: 'cancelled', holdsEvent: false, steps: 0 })

      // AND: the full one keeps the event and the wait step
      expect(await keptByRun(executeQuery, full)).toMatchObject({
        status: 'cancelled',
        holdsEvent: true,
        steps: 1,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-022: a waiting run cancelled because its automation left the configuration keeps its row alone, since the level it was started under can no longer be read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a follow-up keeping its history in full, parked on its wait
      await startServerWithSchema(FOLLOW_UPS)
      await createAuthenticatedAdmin()
      const runId = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })

      // WHEN: the automation leaves the configuration, and the run comes due
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [
          {
            name: 'renewal-reminder',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'waitAWeek',
                type: 'delay' as const,
                operator: 'wait' as const,
                props: { duration: '7d' },
              },
            ],
          },
        ],
      })
      await makeDue(executeQuery, runId)
      await expectSweepResumes(request, executeQuery, [runId])

      // THEN: the run is cancelled, saying why, with its row alone
      await expect
        .poll(() => keptByRun(executeQuery, runId))
        .toMatchObject({ status: 'cancelled', holdsEvent: false, steps: 0 })
      expect((await keptByRun(executeQuery, runId)).error).toMatch(/no longer exists/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-REGRESSION: user can complete full delay action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'delay-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              { name: 'wait', type: 'delay', operator: 'wait', props: { duration: '1s' } },
              {
                name: 'done',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { done: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-001: pauses for duration', async () => {
        const response = await request.post('/api/automations/delay-test/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-002: supports until datetime', async () => {
        // Verify server accepts an automation with until datetime config
        await expect(
          startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'until-test',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'wait',
                    type: 'delay',
                    operator: 'wait',
                    props: { until: '2030-01-01T00:00:00Z' },
                  },
                ],
              },
            ],
          })
        ).resolves.not.toThrow()
      })

      const contractReminder = {
        name: 'contract-reminder',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'waitForExpiry',
            type: 'delay' as const,
            operator: 'wait' as const,
            props: { until: '{{trigger.data.expiresAt}}' },
          },
          FOLLOW_UPS.automations[0].actions[1],
        ],
      }
      const followUpApp = (tail: string) => ({
        ...FOLLOW_UPS,
        automations: [
          {
            ...FOLLOW_UPS.automations[0],
            timeout: 5000,
            actions: [
              FOLLOW_UPS.automations[0].actions[0],
              {
                ...FOLLOW_UPS.automations[0].actions[1],
                props: { table: 'follow_ups', data: { customer: tail } },
              },
            ],
          },
          contractReminder,
        ],
      })
      await startServerWithSchema(followUpApp('{{trigger.data.customer}}'), {
        env: { SOVRIUM_TIMEZONE: 'Asia/Tokyo' },
      })
      await createAuthenticatedAdmin()

      let acme = ''
      let brightline = ''
      let globex = ''

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-REGRESSION-2 + APP-AUTOMATION-ACTION-DELAY-WAIT-003: a long wait parks the run with its resume time', async () => {
        const before = Date.now()
        acme = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })
        const detail = await runDetailOf(request, acme)
        expect(detail.status).toBe('waiting-delay')
        expect(Date.parse(String(detail.resumeAt))).toBeGreaterThanOrEqual(before + DAY_MS - 5000)
        expect(await loggedFollowUps(executeQuery)).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-006: an until without an offset is read in the operator time zone', async () => {
        const day = new Date(Date.now() + 30 * DAY_MS).toISOString().slice(0, 10)
        globex = await triggerAndPark(request, 'contract-reminder', {
          customer: 'Globex',
          expiresAt: `${day}T09:00`,
        })
        expect((await runDetailOf(request, globex)).resumeAt).toBe(`${day}T00:00:00.000Z`)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-011: an until beyond 90 days fails the step instead of parking', async () => {
        const response = await request.post('/api/automations/contract-reminder/webhook', {
          data: {
            customer: 'Initech',
            expiresAt: new Date(Date.now() + 120 * DAY_MS).toISOString(),
          },
        })
        const { id } = (await response.json()) as { id: string }
        const detail = await runDetailOf(request, id)
        expect(detail.status).toBe('failed')
        expect(detail.error).toMatch(/90 days/)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-013: the runs list filters waiting runs', async () => {
        brightline = await triggerAndPark(request, 'follow-up-tomorrow', {
          customer: 'Brightline Ltd',
        })
        const list = await request.get('/api/automations/runs?status=waiting-delay')
        const { runs } = (await list.json()) as { readonly runs: readonly { id: string }[] }
        expect(runs.map((run) => run.id).sort()).toEqual([acme, brightline, globex].sort())
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-008: a cancelled waiting run never resumes', async () => {
        const cancel = await request.post(`/api/automations/runs/${globex}/cancel`)
        expect(cancel.status()).toBe(200)
        await makeDue(executeQuery, globex)
        expect(await resumeDueRuns(request)).not.toContain(globex)
        expect((await parkedRunOf(executeQuery, globex)).status).toBe('cancelled')
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-007: a waiting run survives a restart and is resumed at boot once due', async () => {
        await makeDue(executeQuery, brightline)
        // Re-boot: the waiting run is resumed at boot
        await startServerWithSchema(followUpApp('{{trigger.data.customer}}'), {
          env: { SOVRIUM_TIMEZONE: 'Asia/Tokyo' },
        })
        await expect
          .poll(async () => (await parkedRunOf(executeQuery, brightline)).status, {
            timeout: 20_000,
          })
          .toBe('completed')
        expect((await parkedRunOf(executeQuery, acme)).status).toBe('waiting-delay')
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-009: a resumed run runs the current tail', async () => {
        await startServerWithSchema(followUpApp('{{trigger.data.customer}} (priority)'), {
          env: { SOVRIUM_TIMEZONE: 'Asia/Tokyo' },
        })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-014: waiting time does not count against the timeout', async () => {
        await executeQuery('UPDATE system.automation_runs SET started_at = $1 WHERE id = $2', [
          new Date(Date.now() - DAY_MS - HOUR_MS).toISOString(),
          acme,
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-004: the token-gated sweep resumes a due run once, in the same run', async () => {
        expect((await request.post('/api/internal/automations/resume-delayed-runs')).status()).toBe(
          404
        )
        await makeDue(executeQuery, acme)
        await expectSweepResumes(request, executeQuery, [acme])
        expect(await resumeDueRuns(request)).toEqual([])
        expect(await loggedFollowUps(executeQuery)).toEqual([
          'Acme Corp (priority)',
          'Brightline Ltd',
        ])
        expect(await countRunsByName(executeQuery, 'follow-up-tomorrow')).toBe(2)
        expect((await runDetailOf(request, acme)).status).toBe('completed')
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-005: steps before the wait are recorded once', async () => {
        const steps = await findRunSteps(executeQuery, acme)
        expect(steps.map((step) => step.actionName)).toEqual(['waitADay', 'logFollowUp'])
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-012: a long wait inside a loop resumes on the item it paused on', async () => {
        await startServerWithSchema(callCampaign(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const runId = await triggerAndPark(request, 'follow-up-each-customer', {
          customers: ['Acme Corp', 'Brightline Ltd'],
        })
        await resumeAndExpectParkedAgain(request, executeQuery, runId)
        expect(await loggedCalls(executeQuery)).toEqual([['Acme Corp', noteFor('Acme Corp')]])
        await makeDue(executeQuery, runId)
        await expectSweepResumes(request, executeQuery, [runId])
        expect(await loggedCalls(executeQuery)).toEqual([
          ['Acme Corp', noteFor('Acme Corp')],
          ['Brightline Ltd', noteFor('Brightline Ltd')],
        ])
        expect(await draftCounts(executeQuery)).toEqual([
          ['Acme Corp', 1],
          ['Brightline Ltd', 1],
        ])
        const steps = await findRunSteps(executeQuery, runId)
        expect(steps.map((step) => step.actionName)).toEqual(['eachCustomer'])
        expect(steps[0]?.output).toMatchObject({ iterations: 2, failed: 0 })
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-017: a paused loop whose body lost its wait step is cancelled', async () => {
        const runId = await triggerAndPark(request, 'follow-up-each-customer', {
          customers: ['Globex'],
        })
        await startServerWithSchema(callCampaign({ name: 'pauseBetweenCalls', duration: '2h' }))
        await createAuthenticatedAdmin()
        await makeDue(executeQuery, runId)
        await expectSweepResumes(request, executeQuery, [runId])
        const cancelled = await runDetailOf(request, runId)
        expect(cancelled.status).toBe('cancelled')
        expect(cancelled.error).toMatch(/changed while (it|the run) (was )?wait/i)
        expect((await loggedCalls(executeQuery)).map(([customer]) => customer)).not.toContain(
          'Globex'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-016: a long wait inside a path branch resumes in that branch', async () => {
        await startServerWithSchema(onboarding('enterprise'), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const runId = await triggerAndPark(request, 'onboard-customer', {
          customer: 'Acme Corp',
          plan: 'enterprise',
        })
        await startServerWithSchema(onboarding('enterprise-plus'))
        await createAuthenticatedAdmin()
        await makeDue(executeQuery, runId)
        await expectSweepResumes(request, executeQuery, [runId])
        expect(await loggedCalls(executeQuery)).toEqual([['Acme Corp', noteFor('Acme Corp')]])
        const steps = await findRunSteps(executeQuery, runId)
        expect(steps.map((step) => step.actionName)).toEqual(['routeByPlan', 'closeOnboarding'])
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-018: erasing an account cancels the waiting runs that captured its values', async () => {
        await startServerWithSchema(HELP_DESK, { freshDatabase: true })
        const { miaId, miasRun, inesRun } = await filedRequests({
          request,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          signIn,
        })
        await eraseMia({ request, executeQuery, signIn, miaId })
        expect((await runDetailOf(request, miasRun)).status).toBe('cancelled')
        await makeDue(executeQuery, miasRun)
        await makeDue(executeQuery, inesRun)
        await expectSweepResumes(request, executeQuery, [inesRun])
        expect(await loggedFollowUps(executeQuery)).toEqual(['Replace the front door badge'])
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-023: erasing an account cancels the runs waiting on an approval that captured its values, and their request answers 409', async () => {
        await startServerWithSchema(SIGNED_OFF_HELP_DESK, { freshDatabase: true })
        await createAuthenticatedAdmin({
          email: 'ines@desk.example',
          password: 'DeletePassword123!',
          name: 'Ines Duval',
        })
        const mia = await createAuthenticatedUser({
          email: 'mia@desk.example',
          password: 'DeletePassword123!',
          name: 'Mia Keller',
        })
        await request.post('/api/tables/requests/records', {
          data: { fields: { subject: 'Call Mia back on 07700 900461' } },
        })
        await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
        const pending = async () =>
          (
            await executeQuery(
              `SELECT id, run_id AS "runId" FROM system.automation_approval_requests
                WHERE status = 'pending' ORDER BY created_at ASC`
            )
          ).rows as readonly { readonly id: string; readonly runId: string }[]
        await expect.poll(async () => (await pending()).length).toBe(1)
        const [miasRequest] = await pending()
        await eraseMia({ request, executeQuery, signIn, miaId: mia.user.id })
        expect((await runDetailOf(request, miasRequest!.runId)).status).toBe('cancelled')
        const late = await request.post(
          `/api/automations/runs/${miasRequest!.runId}/approvals/${miasRequest!.id}/approve`
        )
        expect(late.status()).toBe(409)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-019: a run parked under a config that dropped every long wait is still swept, and cancelled', async () => {
        await startServerWithSchema(FOLLOW_UPS, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const runId = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Soylent' })
        const followUpAtOnce = {
          ...FOLLOW_UPS,
          automations: [
            { ...FOLLOW_UPS.automations[0], actions: [FOLLOW_UPS.automations[0].actions[1]] },
          ],
        }
        // Due only once the server that still declares the wait is stopped: its
        // own sweep, every minute, would complete the run.
        await startServerWithSchema(followUpAtOnce)
        await makeDue(executeQuery, runId)
        await startServerWithSchema(followUpAtOnce)
        await expect
          .poll(async () => (await parkedRunOf(executeQuery, runId)).status, { timeout: 20_000 })
          .toBe('cancelled')
        await createAuthenticatedAdmin()
        expect((await runDetailOf(request, runId)).error).toContain('waitADay')
        expect(await loggedFollowUps(executeQuery)).toEqual([])
      })

      const followUp = FOLLOW_UPS.automations[0]
      const atLevel = (
        name: string,
        history: 'minimal' | 'none' | 'full',
        waitName: string = 'waitADay'
      ) => ({
        ...followUp,
        name,
        trigger: { ...followUp.trigger, history },
        actions: [{ ...followUp.actions[0], name: waitName }, followUp.actions[1]],
      })

      await test.step("APP-AUTOMATION-ACTION-DELAY-WAIT-020: a waiting run that is cancelled keeps what its trigger's history level keeps", async () => {
        await startServerWithSchema(
          {
            ...FOLLOW_UPS,
            automations: [
              followUp,
              atLevel('follow-up-minimal', 'minimal'),
              atLevel('follow-up-none', 'none'),
              atLevel('follow-up-full', 'full'),
              atLevel('nudge-minimal', 'minimal'),
              atLevel('nudge-full', 'full'),
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const minimal = await triggerAndPark(request, 'follow-up-minimal', {
          customer: 'Acme Corp',
        })
        const none = await triggerAndPark(request, 'follow-up-none', { customer: 'Brightline Ltd' })
        const full = await triggerAndPark(request, 'follow-up-full', { customer: 'Globex' })
        for (const id of [minimal, none, full]) {
          expect((await request.post(`/api/automations/runs/${id}/cancel`)).status()).toBe(200)
        }
        const rowAlone = {
          status: 'cancelled',
          error: 'Run cancelled',
          holdsEvent: false,
          steps: 0,
        }
        expect(await keptByRun(executeQuery, minimal)).toEqual(rowAlone)
        expect(await keptByRun(executeQuery, none)).toEqual(rowAlone)
        expect(await keptByRun(executeQuery, full)).toEqual({
          ...rowAlone,
          holdsEvent: true,
          steps: 1,
        })
      })

      const departed =
        await test.step("APP-AUTOMATION-ACTION-DELAY-WAIT-021: a waiting run cancelled because its wait step left the configuration keeps what its trigger's history level keeps", async () => {
          const minimal = await triggerAndPark(request, 'nudge-minimal', { customer: 'Acme Corp' })
          const full = await triggerAndPark(request, 'nudge-full', { customer: 'Globex' })
          const tomorrow = await triggerAndPark(request, 'follow-up-tomorrow', {
            customer: 'Soylent',
          })
          await startServerWithSchema({
            ...FOLLOW_UPS,
            automations: [
              atLevel('nudge-minimal', 'minimal', 'waitUntilMonday'),
              atLevel('nudge-full', 'full', 'waitUntilMonday'),
            ],
          })
          await makeDue(executeQuery, minimal)
          await makeDue(executeQuery, full)
          await makeDue(executeQuery, tomorrow)
          await expectSweepResumes(request, executeQuery, [minimal, full, tomorrow])
          await expect
            .poll(() => keptByRun(executeQuery, minimal))
            .toMatchObject({ status: 'cancelled', holdsEvent: false, steps: 0 })
          expect(await keptByRun(executeQuery, full)).toMatchObject({
            status: 'cancelled',
            holdsEvent: true,
            steps: 1,
          })
          return tomorrow
        })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-022: a waiting run cancelled because its automation left the configuration keeps its row alone', async () => {
        await expect
          .poll(() => keptByRun(executeQuery, departed))
          .toMatchObject({ status: 'cancelled', holdsEvent: false, steps: 0 })
        expect((await keptByRun(executeQuery, departed)).error).toMatch(/no longer exists/)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-010: a duration beyond 90 days is refused at validation', async () => {
        await expect(
          startServerWithSchema({
            ...FOLLOW_UPS,
            automations: [
              {
                ...FOLLOW_UPS.automations[0],
                actions: [
                  { ...FOLLOW_UPS.automations[0].actions[0], props: { duration: '91d' } },
                  FOLLOW_UPS.automations[0].actions[1],
                ],
              },
            ],
          })
        ).rejects.toThrow(/90 days/)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WAIT-015: the same contract holds on SQLite', async () => {
        const { runs, p1, p2, pastResumeAt } = RUN_SQL.sqlite
        await startServerWithSchema(FOLLOW_UPS, { databaseEngine: 'sqlite', freshDatabase: true })
        await createAuthenticatedAdmin()
        const runId = await triggerAndPark(request, 'follow-up-tomorrow', {
          customer: 'Umbrella',
        })
        await executeQuery(`UPDATE ${runs} SET resume_at = ${p1} WHERE id = ${p2}`, [
          pastResumeAt(),
          runId,
        ])
        await expectSweepResumes(request, executeQuery, [runId], RUN_SQL.sqlite)
        const done = await executeQuery(`SELECT status FROM ${runs} WHERE id = ${p1}`, [runId])
        expect(done.rows[0]?.status).toBe('completed')
      })
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-DELAY-001: Delay Action — waits longer than one minute', () => {
  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-003: a wait longer than one minute parks the run as waiting-delay with its resume time, instead of being shortened',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation that logs a follow-up one day after a customer asks
      await startServerWithSchema(FOLLOW_UPS)
      await createAuthenticatedAdmin()

      // WHEN: a customer asks
      const before = Date.now()
      const runId = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })
      const after = Date.now()

      // THEN: the trigger is answered at once, not after a clamped minute
      expect(after - before).toBeLessThan(15_000)
      // AND: the run waits, resuming a full day after the wait started
      const detail = await runDetailOf(request, runId)
      expect(detail.status).toBe('waiting-delay')
      const resumeAt = instantOf(detail.resumeAt).getTime()
      expect(resumeAt).toBeGreaterThanOrEqual(before + DAY_MS - 5000)
      expect(resumeAt).toBeLessThanOrEqual(after + DAY_MS + 5000)
      expect((await parkedRunOf(executeQuery, runId)).resumeAt).toBe(resumeAt)
      // AND: nothing after the wait has run
      expect(await loggedFollowUps(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-004: once its resume time has passed the sweep resumes the same run exactly once, and the route is token-gated',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a follow-up run parked on its one-day wait, whose day has passed
      await startServerWithSchema(FOLLOW_UPS)
      await createAuthenticatedAdmin()
      const runId = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })
      await clearOfTheTick()
      await makeDue(executeQuery, runId)

      // WHEN: the sweep is called without its token
      const anonymous = await request.post('/api/internal/automations/resume-delayed-runs')

      // THEN: the route does not exist for that caller, and the run still waits
      expect(anonymous.status()).toBe(404)
      expect((await parkedRunOf(executeQuery, runId)).status).toBe('waiting-delay')

      // WHEN: the sweep runs, twice
      await expectSweepResumes(request, executeQuery, [runId])
      expect(await resumeDueRuns(request)).toEqual([])

      // THEN: the step after the wait ran once, in the same run, which completed
      expect(await loggedFollowUps(executeQuery)).toEqual(['Acme Corp'])
      expect(await countRunsByName(executeQuery, 'follow-up-tomorrow')).toBe(1)
      const detail = await runDetailOf(request, runId)
      expect(detail.status).toBe('completed')
      expect(detail.resumeAt ?? null).toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-005: a run waiting until the day before resumes with the outputs of the steps that ran before the wait, without running them again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a workshop reminder computed as "the day before" the session,
      // with a message composed before the wait and read after it
      await startServerWithSchema({
        name: 'workshops',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'reminders',
            fields: [
              { name: 'attendee', type: 'single-line-text' },
              { name: 'subject', type: 'single-line-text' },
              { name: 'reminded_for', type: 'single-line-text' },
            ],
            permissions: { read: 'authenticated' },
          },
        ],
        automations: [
          {
            name: 'remind-attendee',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'dayBefore',
                type: 'date',
                operator: 'subtract',
                props: { input: '{{trigger.data.startsAt}}', days: 1 },
              },
              {
                name: 'composeMessage',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute() { return { subject: 'Your workshop is tomorrow' } }",
                },
              },
              {
                name: 'waitUntilDayBefore',
                type: 'delay',
                operator: 'wait',
                props: { until: '{{steps.dayBefore.instant}}' },
              },
              {
                name: 'recordReminder',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'reminders',
                  data: {
                    attendee: '{{trigger.data.email}}',
                    subject: '{{steps.composeMessage.subject}}',
                    reminded_for: '{{steps.dayBefore.instant}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const startsAt = new Date(Date.now() + 3 * DAY_MS)
      startsAt.setUTCHours(14, 0, 0, 0)
      const dayBefore = new Date(startsAt.getTime() - DAY_MS).toISOString()

      // WHEN: an attendee registers, and the day before her session comes
      const runId = await triggerAndPark(request, 'remind-attendee', {
        email: 'ines.moreau@workshop.test',
        startsAt: startsAt.toISOString(),
      })
      expect((await runDetailOf(request, runId)).resumeAt).toBe(dayBefore)
      await makeDue(executeQuery, runId)
      await expectSweepResumes(request, executeQuery, [runId])

      // THEN: the reminder reads the trigger, the composed subject and the computed instant
      const { rows } = await executeQuery(
        'SELECT attendee, subject, reminded_for FROM reminders ORDER BY id'
      )
      expect(rows).toEqual([
        {
          attendee: 'ines.moreau@workshop.test',
          subject: 'Your workshop is tomorrow',
          reminded_for: dayBefore,
        },
      ])
      // AND: every step was recorded once, the ones before the wait never re-run
      const steps = await findRunSteps(executeQuery, runId)
      expect(steps.map((step) => step.actionName)).toEqual([
        'dayBefore',
        'composeMessage',
        'waitUntilDayBefore',
        'recordReminder',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-006: an until without an offset, or a bare date, is read in the operator time zone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an operator in Tokyo (UTC+9 all year, no daylight saving) and an
      // automation waiting until a date-time typed without an offset
      await startServerWithSchema(
        {
          name: 'tokyo-office',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'open-the-office',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'waitForOpening',
                  type: 'delay',
                  operator: 'wait',
                  props: { until: '{{trigger.data.opensAt}}' },
                },
                {
                  name: 'announce',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { announced: true } }' },
                },
              ],
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Asia/Tokyo' } }
      )
      await createAuthenticatedAdmin()
      const day = new Date(Date.now() + 30 * DAY_MS).toISOString().slice(0, 10)
      const dayBefore = new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)

      // WHEN: one run waits until 09:00 on that day, another until the bare date
      const atNine = await triggerAndPark(request, 'open-the-office', { opensAt: `${day}T09:00` })
      const atMidnight = await triggerAndPark(request, 'open-the-office', { opensAt: day })

      // THEN: 09:00 in Tokyo is 00:00 UTC, and the bare date is Tokyo's midnight
      expect((await runDetailOf(request, atNine)).resumeAt).toBe(`${day}T00:00:00.000Z`)
      expect((await runDetailOf(request, atMidnight)).resumeAt).toBe(`${dayBefore}T15:00:00.000Z`)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-007: a waiting run survives a restart, and a run whose time passed while the server was stopped resumes when it starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two follow-ups parked on their one-day wait
      await startServerWithSchema(FOLLOW_UPS)
      await createAuthenticatedAdmin()
      const stillWaiting = await triggerAndPark(request, 'follow-up-tomorrow', {
        customer: 'Brightline Ltd',
      })
      const dueWhileStopped = await triggerAndPark(request, 'follow-up-tomorrow', {
        customer: 'Acme Corp',
      })

      // WHEN: the server restarts against the same database, and the
      // interrupted-run reaper runs
      await startServerWithSchema(FOLLOW_UPS)
      const reap = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(reap.status()).toBe(200)

      // THEN: neither run was treated as interrupted — both still wait
      expect((await parkedRunOf(executeQuery, stillWaiting)).status).toBe('waiting-delay')
      expect((await parkedRunOf(executeQuery, dueWhileStopped)).status).toBe('waiting-delay')

      // WHEN: one run's time passes while the server is stopped, and it starts again
      await makeDue(executeQuery, dueWhileStopped)
      await startServerWithSchema(FOLLOW_UPS)

      // THEN: the boot sweep resumes that run, without anyone calling the route
      await expect
        .poll(async () => (await parkedRunOf(executeQuery, dueWhileStopped)).status, {
          timeout: 20_000,
        })
        .toBe('completed')
      expect(await loggedFollowUps(executeQuery)).toEqual(['Acme Corp'])
      // AND: the run not yet due keeps waiting
      expect((await parkedRunOf(executeQuery, stillWaiting)).status).toBe('waiting-delay')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-008: a waiting run can be cancelled, and is never resumed afterwards',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a follow-up parked on its one-day wait
      await startServerWithSchema(FOLLOW_UPS)
      await createAuthenticatedAdmin()
      const runId = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })

      // WHEN: an admin cancels it, and its time later passes
      const cancel = await request.post(`/api/automations/runs/${runId}/cancel`)
      expect(cancel.status()).toBe(200)
      expect(await cancel.json()).toEqual({ id: runId, status: 'cancelled' })
      await makeDue(executeQuery, runId)
      const resumed = await resumeDueRuns(request)

      // THEN: the sweep leaves it alone, and the follow-up is never logged
      expect(resumed).not.toContain(runId)
      expect((await parkedRunOf(executeQuery, runId)).status).toBe('cancelled')
      expect(await loggedFollowUps(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-009: a run resumes against the current configuration, and is cancelled when its wait step no longer exists',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two automations, each with a run parked on its wait
      const nudgeLater = {
        name: 'nudge-next-week',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'waitAWeek',
            type: 'delay' as const,
            operator: 'wait' as const,
            props: { duration: '7d' },
          },
          FOLLOW_UPS.automations[0].actions[1],
        ],
      }
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [FOLLOW_UPS.automations[0], nudgeLater],
      })
      await createAuthenticatedAdmin()
      const keptStep = await triggerAndPark(request, 'follow-up-tomorrow', {
        customer: 'Acme Corp',
      })
      const renamedStep = await triggerAndPark(request, 'nudge-next-week', {
        customer: 'Brightline Ltd',
      })

      // WHEN: the configuration is edited while they wait — the follow-up's
      // tail is reworded, the nudge's wait step is renamed — and both come due
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [
          {
            ...FOLLOW_UPS.automations[0],
            actions: [
              FOLLOW_UPS.automations[0].actions[0],
              {
                ...FOLLOW_UPS.automations[0].actions[1],
                props: {
                  table: 'follow_ups',
                  data: { customer: '{{trigger.data.customer}} (priority)' },
                },
              },
            ],
          },
          {
            ...nudgeLater,
            actions: [{ ...nudgeLater.actions[0], name: 'waitTenDays' }, nudgeLater.actions[1]],
          },
        ],
      })
      await makeDue(executeQuery, keptStep)
      await makeDue(executeQuery, renamedStep)
      await expectSweepResumes(request, executeQuery, [keptStep, renamedStep])

      // THEN: the run whose wait step still exists ran the CURRENT tail
      expect(await loggedFollowUps(executeQuery)).toEqual(['Acme Corp (priority)'])
      expect((await parkedRunOf(executeQuery, keptStep)).status).toBe('completed')
      // AND: the run whose wait step is gone was cancelled, saying why, and ran nothing
      const cancelled = await runDetailOf(request, renamedStep)
      expect(cancelled.status).toBe('cancelled')
      expect(cancelled.error).toMatch(/changed while (it|the run) (was )?wait/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-010: a duration longer than 90 days is refused when the configuration is validated',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a renewal reminder that would wait 91 days
      // WHEN: the server starts with it
      // THEN: the configuration is refused, naming the ceiling
      await expect(startServerWithSchema(renewalAfter('91d'))).rejects.toThrow(/90 days/)

      // WHEN: the same reminder waits exactly 90 days
      // THEN: the configuration is accepted
      await expect(startServerWithSchema(renewalAfter('90d'))).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-011: an until that resolves more than 90 days ahead fails the wait step, naming the ceiling, and never parks',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a contract reminder waiting until a date the trigger supplies
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [
          {
            name: 'contract-reminder',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'waitForExpiry',
                type: 'delay',
                operator: 'wait',
                props: { until: '{{trigger.data.expiresAt}}' },
              },
              FOLLOW_UPS.automations[0].actions[1],
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: a contract expiring in 120 days is submitted
      const response = await request.post('/api/automations/contract-reminder/webhook', {
        data: {
          customer: 'Acme Corp',
          expiresAt: new Date(Date.now() + 120 * DAY_MS).toISOString(),
        },
      })

      // THEN: the run fails at the wait, saying why, instead of waiting or being
      // shortened — and the webhook answers 500, as it does for any failed run
      expect(response.status()).toBe(500)
      const { id } = (await response.json()) as { id: string }
      const detail = await runDetailOf(request, id)
      expect(detail.status).toBe('failed')
      expect(detail.error).toMatch(/90 days/)
      expect(detail.resumeAt ?? null).toBeNull()
      expect(await loggedFollowUps(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-012: a long wait inside a loop parks the run and resumes it on the item it paused on, with the outputs of earlier items and earlier steps intact',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a call campaign spacing its follow-ups two hours apart, the wait
      // inside the loop body between composing the note and logging the call
      await startServerWithSchema(callCampaign())
      await createAuthenticatedAdmin()

      // WHEN: a campaign over three customers starts
      const runId = await triggerAndPark(request, 'follow-up-each-customer', {
        customers: ['Acme Corp', 'Brightline Ltd', 'Globex'],
      })

      // THEN: it parked on the first customer, after drafting and composing,
      // before logging anything
      expect(await draftCounts(executeQuery)).toEqual([['Acme Corp', 1]])
      expect(await loggedCalls(executeQuery)).toEqual([])

      // WHEN: the first wait comes due
      await resumeAndExpectParkedAgain(request, executeQuery, runId)

      // THEN: the first customer's call was logged with the note composed
      // BEFORE the wait, and the run parked again on the second customer
      expect(await loggedCalls(executeQuery)).toEqual([['Acme Corp', noteFor('Acme Corp')]])
      expect(await draftCounts(executeQuery)).toEqual([
        ['Acme Corp', 1],
        ['Brightline Ltd', 1],
      ])

      // WHEN: the second and third waits come due
      await resumeAndExpectParkedAgain(request, executeQuery, runId)
      await makeDue(executeQuery, runId)
      await expectSweepResumes(request, executeQuery, [runId])

      // THEN: every customer was called once, in order, each with its own note
      expect(await loggedCalls(executeQuery)).toEqual([
        ['Acme Corp', noteFor('Acme Corp')],
        ['Brightline Ltd', noteFor('Brightline Ltd')],
        ['Globex', noteFor('Globex')],
      ])
      // AND: no step that ran before a park ran again
      expect(await draftCounts(executeQuery)).toEqual([
        ['Acme Corp', 1],
        ['Brightline Ltd', 1],
        ['Globex', 1],
      ])
      // AND: the same run completed, with the loop recorded once and its output
      // holding every item's result in order, the earlier items' included
      expect((await runDetailOf(request, runId)).status).toBe('completed')
      expect(await countRunsByName(executeQuery, 'follow-up-each-customer')).toBe(1)
      const steps = await findRunSteps(executeQuery, runId)
      expect(steps.map((step) => step.actionName)).toEqual(['eachCustomer'])
      expect(steps[0]?.output).toMatchObject({
        iterations: 3,
        failed: 0,
        results: [
          { customer: 'Acme Corp', note: noteFor('Acme Corp') },
          { customer: 'Brightline Ltd', note: noteFor('Brightline Ltd') },
          { customer: 'Globex', note: noteFor('Globex') },
        ],
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-013: the runs list filters waiting runs and shows when each resumes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: two parked follow-ups and one quick run that finished
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [
          FOLLOW_UPS.automations[0],
          {
            name: 'quick-acknowledgement',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              { name: 'pause', type: 'delay', operator: 'wait', props: { duration: '1s' } },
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
      await createAuthenticatedAdmin()
      const acme = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })
      const brightline = await triggerAndPark(request, 'follow-up-tomorrow', {
        customer: 'Brightline Ltd',
      })
      const quick = await request.post('/api/automations/quick-acknowledgement/webhook', {
        data: {},
      })
      const quickId = ((await quick.json()) as { id: string }).id

      // WHEN: an admin lists the runs that are waiting
      const list = await request.get('/api/automations/runs?status=waiting-delay')

      // THEN: exactly the two parked runs are listed, each with its resume time
      expect(list.status()).toBe(200)
      const { runs } = (await list.json()) as {
        readonly runs: readonly { id: string; status: string; resumeAt?: string | null }[]
      }
      expect(runs.map((run) => run.id).sort()).toEqual([acme, brightline].sort())
      expect(runs.map((run) => run.id)).not.toContain(quickId)
      for (const run of runs) {
        expect(run.status).toBe('waiting-delay')
        expect(Date.parse(String(run.resumeAt))).toBeGreaterThan(Date.now() + DAY_MS - HOUR_MS)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-014: time spent waiting does not count against the automation timeout',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a follow-up whose automation allows five seconds of execution
      await startServerWithSchema({
        ...FOLLOW_UPS,
        automations: [{ ...FOLLOW_UPS.automations[0], timeout: 5000 }],
      })
      await createAuthenticatedAdmin()
      const runId = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })

      // WHEN: the run started a day ago, as a real one-day wait would have, and resumes
      await executeQuery('UPDATE system.automation_runs SET started_at = $1 WHERE id = $2', [
        new Date(Date.now() - DAY_MS - HOUR_MS).toISOString(),
        runId,
      ])
      await makeDue(executeQuery, runId)
      await expectSweepResumes(request, executeQuery, [runId])

      // THEN: the run completes; the day it spent waiting was not execution time
      expect((await runDetailOf(request, runId)).status).toBe('completed')
      expect(await loggedFollowUps(executeQuery)).toEqual(['Acme Corp'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-015: a long wait parks and resumes the same way on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        const { runs, p1, p2, pastResumeAt } = RUN_SQL[dialect]

        // GIVEN: the follow-up app on this engine
        await startServerWithSchema(FOLLOW_UPS, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedAdmin()

        // WHEN: a customer asks, the day passes, and the sweep runs
        const runId = await triggerAndPark(request, 'follow-up-tomorrow', {
          customer: `Acme Corp on ${dialect}`,
        })
        const parked = await executeQuery(`SELECT status FROM ${runs} WHERE id = ${p1}`, [runId])
        expect(parked.rows[0]?.status, `parked on ${dialect}`).toBe('waiting-delay')
        await executeQuery(`UPDATE ${runs} SET resume_at = ${p1} WHERE id = ${p2}`, [
          pastResumeAt(),
          runId,
        ])
        await expectSweepResumes(request, executeQuery, [runId], RUN_SQL[dialect])

        // THEN: the run resumed and completed, and the follow-up was logged once
        const done = await executeQuery(`SELECT status FROM ${runs} WHERE id = ${p1}`, [runId])
        expect(done.rows[0]?.status, `completed on ${dialect}`).toBe('completed')
        const logged = await executeQuery('SELECT customer FROM follow_ups')
        expect(logged.rows, `logged on ${dialect}`).toEqual([
          { customer: `Acme Corp on ${dialect}` },
        ])
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-016: a long wait inside a path branch resumes in that branch, even when the branch would no longer be chosen',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an onboarding that routes enterprise customers to a welcome call
      // three days after signing up, and everyone else to an immediate note
      await startServerWithSchema(onboarding('enterprise'))
      await createAuthenticatedAdmin()

      // WHEN: an enterprise customer signs up
      const runId = await triggerAndPark(request, 'onboard-customer', {
        customer: 'Acme Corp',
        plan: 'enterprise',
      })

      // THEN: the run waits inside the enterprise branch, nothing logged yet
      expect(await loggedCalls(executeQuery)).toEqual([])

      // WHEN: while it waits, the enterprise branch is re-targeted to another
      // plan (its name and steps unchanged), and the three days pass
      await startServerWithSchema(onboarding('enterprise-plus'))
      await createAuthenticatedAdmin()
      await makeDue(executeQuery, runId)
      await expectSweepResumes(request, executeQuery, [runId])

      // THEN: the run finished the branch it was in, with the note composed
      // before the wait — the branch was chosen once, and the fallback never ran
      expect(await loggedCalls(executeQuery)).toEqual([['Acme Corp', noteFor('Acme Corp')]])
      // AND: the path and the step after it were each recorded once, the path
      // reporting the branch it took
      expect((await runDetailOf(request, runId)).status).toBe('completed')
      const steps = await findRunSteps(executeQuery, runId)
      expect(steps.map((step) => step.actionName)).toEqual(['routeByPlan', 'closeOnboarding'])
      expect(steps[0]?.output).toMatchObject({ matched: ['enterprise'] })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-017: a run paused inside a loop is cancelled, saying why, when the loop body no longer holds its wait step, and resumes against the current body when it does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two call campaigns, each with a run paused on its first customer
      const reworded = '{{steps.composeNote.note}} (priority)'
      await startServerWithSchema(
        callCampaignApp([
          campaignAutomation('follow-up-each-customer'),
          campaignAutomation('follow-up-key-accounts'),
        ])
      )
      await createAuthenticatedAdmin()
      const renamedWait = await triggerAndPark(request, 'follow-up-each-customer', {
        customers: ['Acme Corp', 'Brightline Ltd'],
      })
      const rewordedTail = await triggerAndPark(request, 'follow-up-key-accounts', {
        customers: ['Globex'],
      })

      // WHEN: while they wait, the first campaign's wait step is renamed inside
      // its loop, and the second's note is reworded after the wait; both come due
      await startServerWithSchema(
        callCampaignApp([
          campaignAutomation('follow-up-each-customer', {
            name: 'pauseBetweenCalls',
            duration: '2h',
          }),
          campaignAutomation('follow-up-key-accounts', SPACE_OUT, reworded),
        ])
      )
      await createAuthenticatedAdmin()
      await makeDue(executeQuery, renamedWait)
      await makeDue(executeQuery, rewordedTail)
      await expectSweepResumes(request, executeQuery, [renamedWait, rewordedTail])

      // THEN: the run whose wait step is gone from the loop body was cancelled,
      // saying the automation changed while it waited, and called nobody
      const cancelled = await runDetailOf(request, renamedWait)
      expect(cancelled.status).toBe('cancelled')
      expect(cancelled.error).toMatch(/changed while (it|the run) (was )?wait/i)
      expect(cancelled.error).toContain('spaceOut')
      // AND: the run whose wait step is still in its loop body ran the CURRENT tail
      expect(await loggedCalls(executeQuery)).toEqual([
        ['Globex', `${noteFor('Globex')} (priority)`],
      ])
      expect((await parkedRunOf(executeQuery, rewordedTail)).status).toBe('completed')
      // AND: neither run drafted any customer twice, and the cancelled one never
      // reached its second customer
      expect(await draftCounts(executeQuery)).toEqual([
        ['Acme Corp', 1],
        ['Globex', 1],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-018: erasing an account cancels the waiting runs that captured its values, so the step after the wait never acts for an erased person',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a help desk that follows up on each request a day after it is filed
      await startServerWithSchema(HELP_DESK)

      // AND: Mia files a request, then Inès files one; each run waits a day
      const { miaId, miasRun, inesRun } = await filedRequests({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      })

      // WHEN: Mia's account is erased
      await eraseMia({ request, executeQuery, signIn, miaId })

      // THEN: the run that captured her request no longer waits — the erasure
      // cancelled it
      const afterErasure = await runDetailOf(request, miasRun)
      expect(afterErasure.status).toBe('cancelled')
      expect(afterErasure.resumeAt ?? null).toBeNull()

      // WHEN: the day passes for both runs
      await makeDue(executeQuery, miasRun)
      await makeDue(executeQuery, inesRun)
      await expectSweepResumes(request, executeQuery, [inesRun])

      // THEN: only Inès's request was followed up; nothing ran for Mia
      expect(await loggedFollowUps(executeQuery)).toEqual(['Replace the front door badge'])
      expect((await parkedRunOf(executeQuery, miasRun)).status).toBe('cancelled')
      expect((await parkedRunOf(executeQuery, inesRun)).status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-019: a run parked before a restart onto a configuration that declares no long wait is still swept, and is cancelled saying the automation changed while it waited',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a follow-up parked on its one-day wait, under a configuration
      // that declares that wait
      await startServerWithSchema(FOLLOW_UPS)
      await createAuthenticatedAdmin()
      const runId = await triggerAndPark(request, 'follow-up-tomorrow', { customer: 'Acme Corp' })

      // WHEN: the server restarts against the same database with a configuration
      // whose follow-up no longer waits — no automation declares a long delay
      // any more — then the run's day passes and the server starts again, and
      // nobody calls the on-demand sweep route. The run comes due only once the
      // server that still declares the wait is stopped: its own sweep, every
      // minute, would complete the run.
      const followUpAtOnce = {
        ...FOLLOW_UPS,
        automations: [
          {
            ...FOLLOW_UPS.automations[0],
            actions: [FOLLOW_UPS.automations[0].actions[1]],
          },
        ],
      }
      await startServerWithSchema(followUpAtOnce)
      await makeDue(executeQuery, runId)
      await startServerWithSchema(followUpAtOnce)
      await createAuthenticatedAdmin()

      // THEN: the sweep still runs for the run already parked, and cancels it,
      // naming the wait step that is gone
      await expect
        .poll(async () => (await parkedRunOf(executeQuery, runId)).status, { timeout: 20_000 })
        .toBe('cancelled')
      const cancelled = await runDetailOf(request, runId)
      expect(cancelled.error).toMatch(/changed while (it|the run) (was )?wait/i)
      expect(cancelled.error).toContain('waitADay')
      expect(cancelled.resumeAt ?? null).toBeNull()

      // AND: the step after the old wait never ran for the parked run
      expect(await loggedFollowUps(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WAIT-023: erasing an account cancels the runs waiting on an approval that captured its values, as it cancels those waiting on a delay, and an answer to their request is answered 409 and resumes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a help desk whose follow-up waits on an admin's sign-off
      await startServerWithSchema(SIGNED_OFF_HELP_DESK)

      // AND: Mia files a request, then Inès files one; each run waits on the sign-off
      await createAuthenticatedAdmin({
        email: 'ines@desk.example',
        password: 'DeletePassword123!',
        name: 'Ines Duval',
      })
      const mia = await createAuthenticatedUser({
        email: 'mia@desk.example',
        password: 'DeletePassword123!',
        name: 'Mia Keller',
      })
      await request.post('/api/tables/requests/records', {
        data: { fields: { subject: 'Call Mia back on 07700 900461' } },
      })
      await signIn({ email: 'ines@desk.example', password: 'DeletePassword123!' })
      await request.post('/api/tables/requests/records', {
        data: { fields: { subject: 'Replace the front door badge' } },
      })
      const waiting = async () =>
        (
          await executeQuery(
            `SELECT a.id, a.run_id AS "runId", a.message FROM system.automation_approval_requests a
              WHERE a.status = 'pending' ORDER BY a.created_at ASC`
          )
        ).rows as readonly {
          readonly id: string
          readonly runId: string
          readonly message: string
        }[]
      await expect.poll(async () => (await waiting()).length).toBe(2)
      const [miasRequest, inesRequest] = await waiting()
      expect(miasRequest!.message).toContain('07700')

      // WHEN: Mia's account is erased
      await eraseMia({ request, executeQuery, signIn, miaId: mia.user.id })

      // THEN: the run that captured her request no longer waits: the erasure
      // cancelled it, saying why without naming her
      const afterErasure = await runDetailOf(request, miasRequest!.runId)
      expect(afterErasure.status).toBe('cancelled')
      expect(afterErasure.error).toContain('erased with an account')
      expect(afterErasure.error).not.toContain('Mia')

      // WHEN: the admin approves the request it waited on
      const late = await request.post(
        `/api/automations/runs/${miasRequest!.runId}/approvals/${miasRequest!.id}/approve`
      )

      // THEN: it is answered as a request already closed, and nothing resumes
      expect(late.status()).toBe(409)
      expect((await runDetailOf(request, miasRequest!.runId)).status).toBe('cancelled')

      // WHEN: the admin approves Inès's request
      const approved = await request.post(
        `/api/automations/runs/${inesRequest!.runId}/approvals/${inesRequest!.id}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: only Inès's request was followed up; nothing ran for Mia
      // (the control: the erasure cancelled only the run that held her values)
      await expect
        .poll(() => loggedFollowUps(executeQuery))
        .toEqual(['Replace the front door badge'])
      expect((await runDetailOf(request, inesRequest!.runId)).status).toBe('completed')
    }
  )
})
