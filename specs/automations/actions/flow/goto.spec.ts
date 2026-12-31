/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the Flow Go-To Action (type: flow, operator: goto)
 *
 * Source: src/domain/models/app/automations/actions/flow/goto.ts
 * User Story: US-AUTOMATIONS-ACTIONS-FLOW-GOTO (docs/user-stories/as-developer/automations/actions/flow/goto.md)
 *
 * A carrier prints a parcel label asynchronously, so the workflow asks again
 * until it is ready. Each pass bumps a counter kept in automation state (one
 * key per parcel, so tests sharing a database never read each other's count)
 * and logs the pass in `checks`; the rows of `checks`, in order, are what an
 * operator would read to see how many times the run went back.
 */

test.use({ serverMode: 'inprocess' })

/** The step a pass starts at: bump this parcel's poll counter. */
const countPass = (key: string) => ({
  name: 'countPass',
  type: 'state' as const,
  operator: 'increment' as const,
  props: { key },
})

/** Log the pass the counter has reached, for the parcel being polled. */
const logPass = (parcel: string) => ({
  name: 'logPass',
  type: 'record' as const,
  operator: 'create' as const,
  props: { table: 'checks', data: { parcel, pass: '{{countPass.value}}' } },
})

/** Go back to `countPass` while the counter is below `until`. */
const checkAgain = (until: number, extra: Record<string, unknown> = {}) => ({
  name: 'checkAgain',
  type: 'flow' as const,
  operator: 'goto' as const,
  props: {
    step: 'countPass',
    condition: {
      conditions: [{ field: '{{countPass.value}}', operator: 'lessThan' as const, value: until }],
    },
    ...extra,
  },
})

/** The step after the jump: store that the label is ready. */
const storeLabel = {
  name: 'storeLabel',
  type: 'record' as const,
  operator: 'create' as const,
  props: { table: 'checks', data: { parcel: '{{trigger.data.body.parcel}}', pass: 'done' } },
}

const checksTable = {
  id: 1,
  name: 'checks',
  fields: [
    { id: 1, name: 'parcel', type: 'single-line-text' as const },
    { id: 2, name: 'pass', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all' as const, create: 'all' as const },
}

/** A label poll that goes back until the third pass, at most `maxJumps` times. */
const labelPollApp = (until: number, maxJumps?: number) => ({
  name: 'parcel-desk',
  tables: [checksTable],
  automations: [
    {
      name: 'wait-for-label',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        countPass('polls:{{trigger.data.body.parcel}}'),
        logPass('{{trigger.data.body.parcel}}'),
        checkAgain(until, maxJumps === undefined ? {} : { maxJumps }),
        storeLabel,
      ],
    },
  ],
})

/** Every logged pass, in the order the run wrote them, as `parcel:pass`. */
async function loggedPasses(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const result = await executeQuery(`SELECT parcel, pass FROM checks ORDER BY id ASC`)
  return result.rows.map((row: { parcel: string; pass: string }) => `${row.parcel}:${row.pass}`)
}

/** Validate a JSON config; answers the exit code and everything printed. */
async function validateConfig(config: unknown): Promise<{ exitCode: number | null; out: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, out: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** A one-automation app whose steps are `actions`, for the validation criteria. */
const jumpApp = (actions: readonly unknown[]) => ({
  name: 'parcel-desk',
  tables: [checksTable],
  automations: [
    {
      name: 'wait-for-label',
      trigger: { type: 'webhook', method: 'POST' },
      actions,
    },
  ],
})

/**
 * A label fetch that succeeds on the first pass and fails on the second, under
 * `continueOnError` (GOTO-007): a later step logs what it reads of the fetch.
 */
const flakyLabelApp = {
  name: 'parcel-desk',
  tables: [
    checksTable,
    {
      id: 2,
      name: 'fetches',
      fields: [
        { id: 1, name: 'pass', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'label', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'fetch-label-twice',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        countPass('fetches:{{trigger.data.body.parcel}}'),
        {
          name: 'fetchLabel',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          continueOnError: true,
          props: {
            code: "async function execute(context: CodeContext) { if (Number(context.inputData.pass) > 1) { throw new Error('carrier timed out on pass ' + context.inputData.pass) } return { label: 'LBL-PX9-1' } }",
            inputData: { pass: '{{countPass.value}}' },
          },
        },
        {
          name: 'logFetch',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'fetches',
            data: {
              pass: '{{countPass.value}}',
              status: '{{steps.fetchLabel.status}}',
              label: '{{fetchLabel.result.label}}',
            },
          },
        },
        checkAgain(2),
      ],
    },
  ],
}

/**
 * A supervised label poll (GOTO-005, -006): each pass asks an admin whether the
 * label is ready, and the run goes back while the answer is a rejection.
 */
const supervisedPollApp = {
  name: 'parcel-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [checksTable],
  automations: [
    {
      name: 'supervised-label',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        countPass('supervised:{{trigger.data.body.parcel}}'),
        logPass('{{trigger.data.body.parcel}}'),
        {
          name: 'confirmLabel',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Is the label of {{trigger.data.body.parcel}} ready?',
            onReject: 'continue' as const,
          },
        },
        {
          name: 'checkAgain',
          type: 'flow' as const,
          operator: 'goto' as const,
          props: {
            step: 'countPass',
            maxJumps: 3,
            condition: {
              conditions: [
                {
                  field: '{{confirmLabel.result.decision}}',
                  operator: 'equals' as const,
                  value: 'rejected',
                },
              ],
            },
          },
        },
        storeLabel,
      ],
    },
  ],
}

/** Answer the request the supervised run waits on, once it is pending. */
async function answerPending(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  runId: string,
  decision: 'approve' | 'reject'
): Promise<void> {
  let pendingId: string | undefined
  await expect
    .poll(async () => {
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
        [runId]
      )
      pendingId = pending.rows[0]?.id as string | undefined
      return pendingId !== undefined
    })
    .toBe(true)
  const answered = await request.post(
    `/api/automations/runs/${runId}/approvals/${pendingId!}/${decision}`
  )
  expect(answered.status(), await answered.text()).toBe(200)
}

/** File a supervised label request; answer its run once it waits on the admin. */
async function requestSupervisedLabel(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  parcel: string
): Promise<string> {
  await request.post('/api/automations/supervised-label/webhook', { data: { parcel } })
  await expect
    .poll(async () => (await getLatestRunByName(executeQuery, 'supervised-label')).status)
    .toBe('waiting-approval')
  return (await getLatestRunByName(executeQuery, 'supervised-label')).id
}

/** The decision each pass's approval step recorded, in the order the passes ran. */
async function recordedDecisions(
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<readonly string[]> {
  const steps = await findRunSteps(executeQuery, runId)
  return steps
    .filter((step) => step.actionName === 'confirmLabel')
    .map((step) => {
      const output = JSON.stringify(step.output ?? null)
      return output.includes('"rejected"')
        ? 'rejected'
        : output.includes('"approved"')
          ? 'approved'
          : step.status
    })
}

test.describe('US-AUTOMATIONS-ACTIONS-FLOW-GOTO: Jump Back While a Condition Holds', () => {
  test(
    'APP-AUTOMATION-ACTION-FLOW-GOTO-001: while its condition holds, a flow/goto sends the run back to the earlier step it names: that step and every step after it run again, reading the newest outputs, and the run history lists each pass in order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a label poll that asks again until its third pass
      await startServerWithSchema(labelPollApp(3))

      // WHEN: a parcel's label is requested
      const response = await request.post('/api/automations/wait-for-label/webhook', {
        data: { parcel: 'PX-1042' },
      })
      expect(response.ok()).toBeTruthy()

      // THEN: the run went back twice, each pass logging the newest count,
      // then carried on past the jump and stored the label
      await expect
        .poll(() => loggedPasses(executeQuery))
        .toEqual(['PX-1042:1', 'PX-1042:2', 'PX-1042:3', 'PX-1042:done'])
      const run = await getLatestRunByName(executeQuery, 'wait-for-label')
      expect(run.status).toBe('completed')

      // AND: the run history lists every pass, in the order the steps ran
      const steps = await findRunSteps(executeQuery, run.id)
      expect(steps.map((step) => step.actionName)).toEqual([
        'countPass',
        'logPass',
        'checkAgain',
        'countPass',
        'logPass',
        'checkAgain',
        'countPass',
        'logPass',
        'checkAgain',
        'storeLabel',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-GOTO-002: a jump whose condition still holds once maxJumps jumps are spent fails the run, naming the jump step, its target and the bound, and the steps after it never run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a poll whose label never becomes ready, allowed two jumps back
      await startServerWithSchema(labelPollApp(100, 2))

      // WHEN: a parcel's label is requested
      await request.post('/api/automations/wait-for-label/webhook', {
        data: { parcel: 'PX-2077' },
      })

      // THEN: the run made its first pass and its two jumps, then failed
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'wait-for-label')).status)
        .toBe('failed')
      expect(await loggedPasses(executeQuery)).toEqual(['PX-2077:1', 'PX-2077:2', 'PX-2077:3'])

      // AND: its error names the jump, its target and the bound it spent
      const run = await getLatestRunByName(executeQuery, 'wait-for-label')
      expect(run.error).toContain("'checkAgain'")
      expect(run.error).toContain("'countPass'")
      expect(run.error).toContain('2')

      // AND: the label was never stored
      const steps = await findRunSteps(executeQuery, run.id)
      expect(steps.map((step) => step.actionName)).not.toContain('storeLabel')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-GOTO-003: a jump to a later step, to an unknown step, to itself, or to a step of another sequence is refused when the config is validated, naming the jump step and its target',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the poll as written, jumping back to an earlier step
      const accepted = await validateConfig(
        jumpApp([countPass('polls'), logPass('PX-1'), checkAgain(3), storeLabel])
      )
      // (the control: a backward jump in the same sequence validates)
      expect(accepted.exitCode, accepted.out).toBe(0)

      // WHEN: the jump targets the step after it, a name no step has, or itself
      const forward = { ...checkAgain(3), props: { ...checkAgain(3).props, step: 'storeLabel' } }
      const unknown = { ...checkAgain(3), props: { ...checkAgain(3).props, step: 'askCarrier' } }
      const itself = { ...checkAgain(3), props: { ...checkAgain(3).props, step: 'checkAgain' } }
      for (const [jump, target] of [
        [forward, 'storeLabel'],
        [unknown, 'askCarrier'],
        [itself, 'checkAgain'],
      ] as const) {
        const refused = await validateConfig(
          jumpApp([countPass('polls'), logPass('PX-1'), jump, storeLabel])
        )

        // THEN: each is refused, naming the jump step and the target it named
        expect(refused.exitCode, `${target}: ${refused.out}`).toBe(1)
        expect(refused.out).toContain("'checkAgain'")
        expect(refused.out).toContain(`'${target}'`)
      }

      // WHEN: a top-level jump targets a step inside a loop body
      const intoLoop = await validateConfig(
        jumpApp([
          {
            name: 'eachParcel',
            type: 'loop',
            operator: 'each',
            props: { items: '{{trigger.data.body.parcels}}', actions: [countPass('polls')] },
          },
          logPass('PX-1'),
          checkAgain(3),
        ])
      )

      // THEN: it is refused too: the target is in another sequence
      expect(intoLoop.exitCode, intoLoop.out).toBe(1)
      expect(intoLoop.out).toContain("'checkAgain'")
      expect(intoLoop.out).toContain("'countPass'")
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-GOTO-004: a jump inside a loop body goes back within the same item: each item checks again on its own, and the next item starts from the body first step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a batch poll walking two parcels, each checked again until its second pass
      await startServerWithSchema({
        name: 'parcel-desk',
        tables: [checksTable],
        automations: [
          {
            name: 'wait-for-batch',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'eachParcel',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.body.parcels}}',
                  actions: [
                    countPass('polls:{{loop.item}}'),
                    logPass('{{loop.item}}'),
                    checkAgain(2),
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: a batch of two parcels is requested
      await request.post('/api/automations/wait-for-batch/webhook', {
        data: { parcels: ['PX-3001', 'PX-3002'] },
      })

      // THEN: each parcel was checked twice, its jump staying within its own item
      await expect
        .poll(() => loggedPasses(executeQuery))
        .toEqual(['PX-3001:1', 'PX-3001:2', 'PX-3002:1', 'PX-3002:2'])
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'wait-for-batch')).status)
        .toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-GOTO-005: a flow/goto placed after an approval goes back to a step before the pause: the steps from the target run again and the run pauses on a new request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a supervised poll whose admin is asked, after each check, whether
      // the label is ready, and which goes back while the answer is no
      await startServerWithSchema(supervisedPollApp)
      await createAuthenticatedAdmin()
      const runId = await requestSupervisedLabel(request, executeQuery, 'PX-6001')

      // WHEN: the admin rejects the first pass
      await answerPending(request, executeQuery, runId, 'reject')

      // THEN: the run went back past the pause: the check ran again and logged
      // the second pass, and the run waits on a new request
      await expect.poll(() => loggedPasses(executeQuery)).toEqual(['PX-6001:1', 'PX-6001:2'])
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'supervised-label')).status)
        .toBe('waiting-approval')

      // WHEN: the admin approves the second pass
      await answerPending(request, executeQuery, runId, 'approve')

      // THEN: the run carried on past the jump and stored the label, in the same run
      await expect
        .poll(() => loggedPasses(executeQuery))
        .toEqual(['PX-6001:1', 'PX-6001:2', 'PX-6001:done'])
      const run = await getLatestRunByName(executeQuery, 'supervised-label')
      expect(run.id).toBe(runId)
      expect(run.status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-GOTO-006: an approval answered after a jump records its decision on the step row of the pass that paused, never on an earlier pass row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the supervised poll, waiting on the admin's first answer
      await startServerWithSchema(supervisedPollApp)
      await createAuthenticatedAdmin()
      const runId = await requestSupervisedLabel(request, executeQuery, 'PX-6002')

      // WHEN: the admin rejects the first pass, rejects the second, then approves the third
      await answerPending(request, executeQuery, runId, 'reject')
      await expect.poll(() => loggedPasses(executeQuery)).toEqual(['PX-6002:1', 'PX-6002:2'])
      await answerPending(request, executeQuery, runId, 'reject')
      await expect
        .poll(() => loggedPasses(executeQuery))
        .toEqual(['PX-6002:1', 'PX-6002:2', 'PX-6002:3'])
      await answerPending(request, executeQuery, runId, 'approve')
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'supervised-label')).status)
        .toBe('completed')

      // THEN: each pass's approval row holds the answer given to that pass, in order
      expect(await recordedDecisions(executeQuery, runId)).toEqual([
        'rejected',
        'rejected',
        'approved',
      ])
    }
  )

  test(
    "APP-AUTOMATION-ACTION-FLOW-GOTO-007: A step tolerated by `continueOnError` that succeeded on a first pass and fails on the pass after a jump is read by a later step as failed, with that pass's error, and the earlier pass's value is no longer readable",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a fetch that answers a label on the first pass and times out on the second
      await startServerWithSchema(flakyLabelApp)

      // WHEN: the run goes back once
      await request.post('/api/automations/fetch-label-twice/webhook', { data: { parcel: 'PX9' } })

      // THEN: the first pass logged the fetch as a success with its label
      const logged = await executeQuery('SELECT pass, status, label FROM fetches ORDER BY id ASC')
      const rows = logged.rows as readonly { pass: string; status: string; label: string }[]
      expect(rows).toHaveLength(2)
      expect(rows[0]).toEqual({ pass: '1', status: 'completed', label: 'LBL-PX9-1' })

      // AND: the second pass read the fetch as failed, and no longer the first pass's label
      expect(rows[1]?.pass).toBe('2')
      expect(rows[1]?.status).toBe('failed')
      expect(rows[1]?.label).not.toBe('LBL-PX9-1')

      // AND: the run went on past the tolerated failure, and the step row holds the second pass's error
      const run = await getLatestRunByName(executeQuery, 'fetch-label-twice')
      expect(run.status).toBe('completed-with-errors')
      const fetched = await executeQuery(
        `SELECT error FROM system.automation_run_steps WHERE run_id = $1 AND action_name = 'fetchLabel' ORDER BY step_index DESC LIMIT 1`,
        [run.id]
      )
      expect(String(fetched.rows[0]?.error)).toContain('carrier timed out on pass 2')
    }
  )

  test(
    "APP-AUTOMATION-ACTION-FLOW-GOTO-008: A manual run's answer is built from what its steps stand by after a jump: a step tolerated by `continueOnError` that answered on the first pass and failed on the second lends none of its first-pass keys to the answer",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the parcel desk's flaky label fetch, started by hand: the fetch answers a
      // label on the first pass, times out on the second, and is the last step to answer
      const [, fetchLabel, , checkPass] = flakyLabelApp.automations[0]!.actions
      await startServerWithSchema({
        ...flakyLabelApp,
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [
          {
            name: 'fetch-label-by-hand',
            trigger: { type: 'manual' as const, label: 'Fetch the label' },
            actions: [countPass('fetches:{{trigger.data.parcel}}'), fetchLabel, checkPass],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: an operator starts it by hand for one parcel, and the run goes back once
      const response = await request.post('/api/automations/fetch-label-by-hand/trigger', {
        data: { parcel: 'PX10' },
      })
      expect(response.ok(), await response.text()).toBe(true)

      // THEN: the answer carries no label: the fetch no longer stands by its first pass
      const { output } = (await response.json()) as { output?: Record<string, unknown> }
      expect(output?.['label']).toBeUndefined()
      expect(JSON.stringify(output ?? {})).not.toContain('LBL-PX9-1')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-GOTO-REGRESSION: a parcel desk polls a carrier until each label is ready',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await test.step('APP-AUTOMATION-ACTION-FLOW-GOTO-003: only a backward jump in the same sequence validates', async () => {
        const accepted = await validateConfig(
          jumpApp([countPass('polls'), logPass('PX-1'), checkAgain(3), storeLabel])
        )
        expect(accepted.exitCode, accepted.out).toBe(0)
        const forward = { ...checkAgain(3), props: { ...checkAgain(3).props, step: 'storeLabel' } }
        const refused = await validateConfig(
          jumpApp([countPass('polls'), logPass('PX-1'), forward, storeLabel])
        )
        expect(refused.exitCode, refused.out).toBe(1)
        expect(refused.out).toContain("'storeLabel'")
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-GOTO-001: the run goes back until the third pass, then stores the label', async () => {
        await startServerWithSchema(labelPollApp(3))
        await request.post('/api/automations/wait-for-label/webhook', {
          data: { parcel: 'PX-1042' },
        })
        await expect
          .poll(() => loggedPasses(executeQuery))
          .toEqual(['PX-1042:1', 'PX-1042:2', 'PX-1042:3', 'PX-1042:done'])
        const run = await getLatestRunByName(executeQuery, 'wait-for-label')
        expect(run.status).toBe('completed')
        expect(await findRunSteps(executeQuery, run.id)).toHaveLength(10)
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-GOTO-002: a poll that never converges fails once its jumps are spent', async () => {
        await startServerWithSchema(labelPollApp(100, 2), { freshDatabase: true })
        await request.post('/api/automations/wait-for-label/webhook', {
          data: { parcel: 'PX-2077' },
        })
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'wait-for-label')).status)
          .toBe('failed')
        expect(await loggedPasses(executeQuery)).toEqual(['PX-2077:1', 'PX-2077:2', 'PX-2077:3'])
        const run = await getLatestRunByName(executeQuery, 'wait-for-label')
        expect(run.error).toContain("'checkAgain'")
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-GOTO-004: inside a loop, each parcel is checked again on its own', async () => {
        await startServerWithSchema(
          {
            name: 'parcel-desk',
            tables: [checksTable],
            automations: [
              {
                name: 'wait-for-batch',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'eachParcel',
                    type: 'loop',
                    operator: 'each',
                    props: {
                      items: '{{trigger.data.body.parcels}}',
                      actions: [
                        countPass('polls:{{loop.item}}'),
                        logPass('{{loop.item}}'),
                        checkAgain(2),
                      ],
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await request.post('/api/automations/wait-for-batch/webhook', {
          data: { parcels: ['PX-3001', 'PX-3002'] },
        })
        await expect
          .poll(() => loggedPasses(executeQuery))
          .toEqual(['PX-3001:1', 'PX-3001:2', 'PX-3002:1', 'PX-3002:2'])
      })

      // The supervised poll: one boot serves GOTO-005 and GOTO-006
      await test.step('APP-AUTOMATION-ACTION-FLOW-GOTO-005: a jump after an approval goes back before the pause', async () => {
        await startServerWithSchema(supervisedPollApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const runId = await requestSupervisedLabel(request, executeQuery, 'PX-6001')
        await answerPending(request, executeQuery, runId, 'reject')
        await expect.poll(() => loggedPasses(executeQuery)).toEqual(['PX-6001:1', 'PX-6001:2'])
        await answerPending(request, executeQuery, runId, 'approve')
        await expect
          .poll(() => loggedPasses(executeQuery))
          .toEqual(['PX-6001:1', 'PX-6001:2', 'PX-6001:done'])
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-GOTO-006: each pass records its own answer', async () => {
        const runId = await requestSupervisedLabel(request, executeQuery, 'PX-6002')
        await answerPending(request, executeQuery, runId, 'reject')
        await expect
          .poll(async () =>
            (await loggedPasses(executeQuery)).filter((p) => p.startsWith('PX-6002'))
          )
          .toEqual(['PX-6002:1', 'PX-6002:2'])
        await answerPending(request, executeQuery, runId, 'reject')
        await expect
          .poll(async () =>
            (await loggedPasses(executeQuery)).filter((p) => p.startsWith('PX-6002'))
          )
          .toEqual(['PX-6002:1', 'PX-6002:2', 'PX-6002:3'])
        await answerPending(request, executeQuery, runId, 'approve')
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'supervised-label')).status)
          .toBe('completed')
        expect(await recordedDecisions(executeQuery, runId)).toEqual([
          'rejected',
          'rejected',
          'approved',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-GOTO-007: a tolerated failure on a later pass replaces the earlier pass', async () => {
        await startServerWithSchema(flakyLabelApp, { freshDatabase: true })
        await request.post('/api/automations/fetch-label-twice/webhook', {
          data: { parcel: 'PX9' },
        })
        const logged = await executeQuery('SELECT pass, status, label FROM fetches ORDER BY id ASC')
        const rows = logged.rows as readonly { pass: string; status: string; label: string }[]
        expect(rows).toHaveLength(2)
        expect(rows[0]).toEqual({ pass: '1', status: 'completed', label: 'LBL-PX9-1' })
        expect(rows[1]?.status).toBe('failed')
        expect(rows[1]?.label).not.toBe('LBL-PX9-1')
        const run = await getLatestRunByName(executeQuery, 'fetch-label-twice')
        expect(run.status).toBe('completed-with-errors')
      })

      await test.step("APP-AUTOMATION-ACTION-FLOW-GOTO-008: a manual run's answer lends nothing of a pass its step no longer stands by", async () => {
        const [, fetchLabel, , checkPass] = flakyLabelApp.automations[0]!.actions
        await startServerWithSchema(
          {
            ...flakyLabelApp,
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            automations: [
              {
                name: 'fetch-label-by-hand',
                trigger: { type: 'manual' as const, label: 'Fetch the label' },
                actions: [countPass('fetches:{{trigger.data.parcel}}'), fetchLabel, checkPass],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/fetch-label-by-hand/trigger', {
          data: { parcel: 'PX10' },
        })
        expect(response.ok(), await response.text()).toBe(true)
        const { output } = (await response.json()) as { output?: Record<string, unknown> }
        expect(output?.['label']).toBeUndefined()
        expect(JSON.stringify(output ?? {})).not.toContain('LBL-PX9-1')
      })
    }
  )
})
