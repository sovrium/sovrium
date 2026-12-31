/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for confidential automations
 *
 * Source: src/domain/models/app/automations/automation.ts (`confidential`)
 * User Story: US-AUTOMATIONS-AUTOMATION-DEFINITIONS-003
 */

test.use({ serverMode: 'inprocess' })

// ============================================================================
// US-AUTOMATIONS-AUTOMATION-DEFINITIONS-003: Confidential Runs Keep No Payload
//
// `confidential: true` keeps a run's outline (status, trigger, timings, each
// step's name, status and timings) and none of its values once it ends. Every
// criterion pairs the confidential automation with the SAME automation left
// unmarked, which keeps the values: that twin is the positive control proving
// the value really went through the run, so its absence from the confidential
// run's rows is the switch at work and not a run that carried nothing.
// ============================================================================

/** An employee's bank account: the value a confidential run must never store. */
const PAYROLL_IBAN = 'FR7630006000011234567890189'
const PAYROLL_EMPLOYEE = 'Ines Moreau'

/** The note a confidential run and its failed step carry in place of an error. */
const WITHHELD_NOTE = 'Withheld: this automation keeps its run data confidential.'

/** Reads the employee and IBAN off the webhook body and returns both. */
const checkIbanStep = {
  name: 'checkIban',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    code: 'async function execute(context: CodeContext) { return { employee: context.inputData.employee, country: context.inputData.iban.slice(0, 2), iban: context.inputData.iban } }',
    inputData: {
      employee: '{{trigger.data.body.employee}}',
      iban: '{{trigger.data.body.iban}}',
    },
  },
}

/** Prepares the transfer, echoing the IBAN in its output. */
const prepareTransferStep = {
  name: 'prepareTransfer',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    code: 'async function execute(context: CodeContext) { return { reference: "PAY-2026-11", creditor: context.inputData.iban } }',
    inputData: { iban: '{{trigger.data.body.iban}}' },
  },
}

/** A bank that refuses the account, quoting it in the error. */
const refusedTransferStep = {
  name: 'sendTransfer',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    code: 'async function execute(context: CodeContext) { throw new Error("Bank refused account " + context.inputData.iban) }',
    inputData: { iban: '{{trigger.data.body.iban}}' },
  },
}

const PAYROLL_WEBHOOK = { type: 'webhook' as const, method: 'POST' as const }

/** The same automation twice: `confidential: true`, and unmarked (`-plain`). */
const twins = <const A extends readonly unknown[]>(name: string, actions: A) =>
  [
    { name, confidential: true, trigger: PAYROLL_WEBHOOK, actions },
    { name: `${name}-plain`, trigger: PAYROLL_WEBHOOK, actions },
  ] as const

/** A payroll app whose every automation exists confidential and unmarked. */
const payrollApp = {
  name: 'payroll-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'bonuses',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'iban', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    ...twins('export-payroll', [checkIbanStep, prepareTransferStep]),
    ...twins('bank-transfer', [checkIbanStep, refusedTransferStep]),
    ...twins('payslip-lookup', [
      checkIbanStep,
      respondWithStepOutput({ employee: '{{trigger.data.body.employee}}' }),
    ]),
    ...twins('pay-through-ledger', [
      checkIbanStep,
      {
        name: 'postLedger',
        type: 'automation' as const,
        operator: 'call' as const,
        props: {
          name: 'ledger-entry',
          mode: 'sync' as const,
          inputData: { iban: '{{trigger.data.body.iban}}' },
        },
      },
    ]),
    {
      name: 'ledger-entry',
      trigger: { type: 'automation-call' as const },
      actions: [
        {
          name: 'bookCredit',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute(context: CodeContext) { return { ledger: "512000", creditor: context.inputData.iban } }',
            inputData: { iban: '{{trigger.data.iban}}' },
          },
        },
      ],
    },
    ...[true, false].map((confidential) => ({
      name: confidential ? 'transfer-by-hand' : 'transfer-by-hand-plain',
      ...(confidential ? { confidential: true } : {}),
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'sendTransfer',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute(context: CodeContext) { throw new Error("Bank refused account " + context.inputData.iban) }',
            inputData: { iban: '{{trigger.data.iban}}' },
          },
        },
      ],
    })),
    ...twins('approve-bonus', [
      {
        name: 'askManager',
        type: 'approval' as const,
        operator: 'request' as const,
        props: { approvers: 'all-admins' as const, message: 'Approve the November bonus?' },
      },
      {
        name: 'recordBonus',
        type: 'record' as const,
        operator: 'create' as const,
        props: {
          table: 'bonuses',
          data: {
            employee: '{{trigger.data.body.employee}}',
            iban: '{{trigger.data.body.iban}}',
          },
        },
      },
    ]),
  ],
}

/** Every stored run of an automation, oldest first, with its trigger name. */
async function storedRuns(executeQuery: ExecuteQueryFn, automationName: string) {
  const result = await executeQuery(
    `SELECT r.id, r.status, r.trigger_name AS "triggerName", r.trigger_data AS "triggerData",
            r.started_at AS "startedAt", r.completed_at AS "completedAt",
            r.duration_ms AS "durationMs", r.error
       FROM system.automation_runs r
       JOIN system.automation_definitions d ON d.id = r.automation_id
      WHERE d.name = $1
      ORDER BY r.created_at ASC`,
    [automationName]
  )
  return result.rows as readonly {
    readonly id: string
    readonly status: string
    readonly triggerName: string
    readonly triggerData: unknown
    readonly startedAt: unknown
    readonly completedAt: unknown
    readonly durationMs: unknown
    readonly error: string | null
  }[]
}

/** Every stored step of a run, in order, with every column a value could sit in. */
async function storedSteps(executeQuery: ExecuteQueryFn, runId: string) {
  const result = await executeQuery(
    `SELECT action_name AS "actionName", step_index AS "stepIndex", status, input, output,
            logs, started_at AS "startedAt", completed_at AS "completedAt", error
       FROM system.automation_run_steps
      WHERE run_id = $1
      ORDER BY step_index ASC`,
    [runId]
  )
  return result.rows as readonly {
    readonly actionName: string
    readonly status: string
    readonly startedAt: unknown
    readonly completedAt: unknown
    readonly error: string | null
  }[]
}

/** Fire a webhook with the employee's details and wait for its run to settle. */
async function payEmployee(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automationName: string,
  settled: string
) {
  await request.post(`/api/automations/${automationName}/webhook`, {
    data: { employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN },
  })
  await expect
    .poll(async () => (await storedRuns(executeQuery, automationName)).at(-1)?.status)
    .toBe(settled)
  const [run] = (await storedRuns(executeQuery, automationName)).slice(-1)
  return run!
}

/** Everything stored or served about a run, as one string to search for a value. */
async function everythingKeptAbout(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<string> {
  const [row] = (await executeQuery(`SELECT * FROM system.automation_runs WHERE id = $1`, [runId]))
    .rows
  const steps = (
    await executeQuery(`SELECT * FROM system.automation_run_steps WHERE run_id = $1`, [runId])
  ).rows
  const detail = await request.get(`/api/automations/runs/${runId}`)
  expect(detail.status(), `GET /api/automations/runs/${runId}`).toBe(200)
  return JSON.stringify({ row, steps, detail: await detail.json() })
}

/** The payroll app with `confidential` dropped from the bonus approval (-026). */
const payrollAppForgettingBonus = {
  ...payrollApp,
  automations: payrollApp.automations.map((automation) =>
    automation.name === 'approve-bonus'
      ? { name: automation.name, trigger: automation.trigger, actions: automation.actions }
      : automation
  ),
}

/** Corrected accounts an admin replays a ledger entry with (-029). */
const CORRECTED_IBAN = 'FR1420041010050500013M02606'
const SECOND_CORRECTED_IBAN = 'DE89370400440532013000'

/** Replay a ledger run with a corrected account, as an admin; wait for the replay to end. */
async function replayLedgerWith(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  replay: { readonly runId: string; readonly iban: string; readonly runsAfter: number }
) {
  const { runId, iban, runsAfter } = replay
  const answer = await request.post(`/api/automations/runs/${runId}/replay`, {
    data: { triggerData: { iban } },
  })
  expect(answer.status()).toBe(200)
  await expect
    .poll(async () => {
      const runs = await storedRuns(executeQuery, 'ledger-entry')
      return runs.length === runsAfter ? runs.at(-1)?.status : runs.length
    })
    .toBe('completed')
}

/** The payroll office's admin, signed in again after a restart (-026, -027). */
const PAYROLL_ADMIN = { email: 'paie@payroll.example', password: 'PayrollAdmin123!' }

test.describe('US-AUTOMATIONS-AUTOMATION-DEFINITIONS-003: Confidential Runs Keep No Payload', () => {
  test(
    'APP-AUTOMATION-DEFINITION-021: once a run of a confidential automation ends, it keeps its status, trigger name and timings and each step name, status and timings, and the values it carried appear nowhere in its stored row, its steps or the runs API, while the same run unmarked keeps them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a payroll export marked confidential, and the same export unmarked
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin()

      // WHEN: each one pays Ines Moreau to her bank account
      const confidential = await payEmployee(request, executeQuery, 'export-payroll', 'completed')
      const plain = await payEmployee(request, executeQuery, 'export-payroll-plain', 'completed')

      // THEN: the unmarked run kept the account it carried (the value went through)
      expect(await everythingKeptAbout(request, executeQuery, plain.id)).toContain(PAYROLL_IBAN)

      // AND: the confidential run keeps its outline: status, trigger and timings
      expect(confidential).toMatchObject({ status: 'completed', triggerName: 'webhook' })
      expect(confidential.startedAt).not.toBeNull()
      expect(confidential.completedAt).not.toBeNull()
      expect(confidential.triggerData).toBeNull()

      // AND: both steps, by name, with the same statuses as the unmarked run and their timings
      const steps = await storedSteps(executeQuery, confidential.id)
      const plainSteps = await storedSteps(executeQuery, plain.id)
      expect(steps.map((step) => [step.actionName, step.status])).toEqual(
        plainSteps.map((step) => [step.actionName, step.status])
      )
      expect(steps.map((step) => step.actionName)).toEqual(['checkIban', 'prepareTransfer'])
      for (const step of steps) {
        expect(step.startedAt, step.actionName).not.toBeNull()
        expect(step.completedAt, step.actionName).not.toBeNull()
      }

      // AND: neither the account nor the employee's name is stored or served anywhere
      const kept = await everythingKeptAbout(request, executeQuery, confidential.id)
      expect(kept).not.toContain(PAYROLL_IBAN)
      expect(kept).not.toContain(PAYROLL_EMPLOYEE)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-022: a failed confidential run says which step failed and carries the withheld note in place of the error text, on the run and on the step, and the value the error quoted is stored nowhere',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a bank transfer the bank refuses, quoting the account in its error,
      // marked confidential, and the same transfer unmarked
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin()

      // WHEN: each one tries to pay Ines Moreau
      const confidential = await payEmployee(request, executeQuery, 'bank-transfer', 'failed')
      const plain = await payEmployee(request, executeQuery, 'bank-transfer-plain', 'failed')

      // THEN: the unmarked run's error quotes the account (the refusal really carries it)
      expect(plain.error).toContain(PAYROLL_IBAN)

      // AND: the confidential run failed with the withheld note, not the bank's words
      expect(confidential.status).toBe('failed')
      expect(confidential.error).toBe(WITHHELD_NOTE)

      // AND: its steps say which one failed, the failed one carrying the same note
      const steps = await storedSteps(executeQuery, confidential.id)
      expect(steps.map((step) => [step.actionName, step.status])).toEqual([
        ['checkIban', 'completed'],
        ['sendTransfer', 'failed'],
      ])
      expect(steps[1]!.error).toBe(WITHHELD_NOTE)

      // AND: the account is stored nowhere, error text included
      const kept = await everythingKeptAbout(request, executeQuery, confidential.id)
      expect(kept).not.toContain(PAYROLL_IBAN)
      expect(kept).not.toContain('Bank refused account')
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-023: a synchronous webhook caller of a confidential automation still receives the answer the run computed, and a replay of that run without new trigger data answers 409',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a payslip lookup that answers its caller, confidential and unmarked
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin()

      // WHEN: the payroll tool looks Ines Moreau's payslip up
      const answer = await request.post('/api/automations/payslip-lookup/webhook', {
        data: { employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN },
      })

      // THEN: the caller receives the answer the run computed from her details
      expect(answer.status()).toBe(200)
      expect(await answer.json()).toEqual({ output: { employee: PAYROLL_EMPLOYEE } })

      // AND: the run itself kept none of it
      await expect
        .poll(async () => (await storedRuns(executeQuery, 'payslip-lookup')).at(-1)?.status)
        .toBe('completed')
      const [run] = await storedRuns(executeQuery, 'payslip-lookup')
      expect(await everythingKeptAbout(request, executeQuery, run!.id)).not.toContain(
        PAYROLL_EMPLOYEE
      )

      // AND: replaying it without new trigger data is refused, it has none to replay
      const replay = await request.post(`/api/automations/runs/${run!.id}/replay`, { data: {} })
      expect(replay.status()).toBe(409)

      // AND: the unmarked lookup's run replays with its own data
      const plain = await payEmployee(request, executeQuery, 'payslip-lookup-plain', 'completed')
      const replayPlain = await request.post(`/api/automations/runs/${plain.id}/replay`, {
        data: {},
      })
      expect(replayPlain.ok()).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-024: a confidential run paused on an approval resumes with the data it had once approved, and once it ends no stored row of it, paused or resumed, keeps that data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a bonus the manager must approve before it is recorded, on a
      // confidential automation, waiting for the admin's answer
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin()
      const paused = await payEmployee(request, executeQuery, 'approve-bonus', 'waiting-approval')
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
        [paused.id]
      )
      expect(pending.rows).toHaveLength(1)

      // WHEN: the admin approves the bonus
      const approved = await request.post(
        `/api/automations/runs/${paused.id}/approvals/${String(pending.rows[0]?.id)}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: the run resumed with the data it had: the bonus is recorded for Ines
      await expect
        .poll(async () => (await executeQuery(`SELECT employee, iban FROM bonuses`)).rows)
        .toEqual([{ employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN }])
      await expect
        .poll(async () =>
          (await storedRuns(executeQuery, 'approve-bonus')).some(
            (run) => run.status === 'completed'
          )
        )
        .toBe(true)

      // AND: once it has ended, no stored row of it keeps her name or account
      for (const run of await storedRuns(executeQuery, 'approve-bonus')) {
        const kept = await everythingKeptAbout(request, executeQuery, run.id)
        expect(kept, `run ${run.id} (${run.status})`).not.toContain(PAYROLL_IBAN)
        expect(kept, `run ${run.id} (${run.status})`).not.toContain(PAYROLL_EMPLOYEE)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-025: a run started by a confidential automation through automation/call is confidential itself, though the called automation is not, while the same callee started by an unmarked caller keeps its values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a payroll that books each transfer through a shared ledger
      // automation, which is not confidential, from a confidential caller and
      // from the same caller unmarked
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin()

      // WHEN: each caller pays Ines Moreau, calling the ledger with her account
      await payEmployee(request, executeQuery, 'pay-through-ledger', 'completed')
      await payEmployee(request, executeQuery, 'pay-through-ledger-plain', 'completed')

      // THEN: the ledger ran once per caller, and booked the credit both times
      const ledgerRuns = await storedRuns(executeQuery, 'ledger-entry')
      expect(ledgerRuns.map((run) => run.status)).toEqual(['completed', 'completed'])

      // AND: the ledger run the unmarked caller started kept her account
      // (the positive control: the value really went through the callee)
      expect(await everythingKeptAbout(request, executeQuery, ledgerRuns[1]!.id)).toContain(
        PAYROLL_IBAN
      )

      // AND: the ledger run the confidential caller started kept its outline and
      // none of it: confidential for that call
      expect(
        (await storedSteps(executeQuery, ledgerRuns[0]!.id)).map((step) => step.actionName)
      ).toEqual(['bookCredit'])
      expect(await everythingKeptAbout(request, executeQuery, ledgerRuns[0]!.id)).not.toContain(
        PAYROLL_IBAN
      )
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-029: a replay with new trigger data of a run its confidential caller marked confidential is confidential itself, though the replayed automation is not, while the same replay of a run an unmarked caller started keeps its values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the shared ledger entry, not confidential, run once by a
      // confidential payroll and once by the same payroll unmarked
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin()
      await payEmployee(request, executeQuery, 'pay-through-ledger', 'completed')
      await payEmployee(request, executeQuery, 'pay-through-ledger-plain', 'completed')
      const [markedRun, plainRun] = await storedRuns(executeQuery, 'ledger-entry')

      // WHEN: an admin replays the run the unmarked payroll started, with a corrected account
      await replayLedgerWith(request, executeQuery, {
        runId: plainRun!.id,
        iban: CORRECTED_IBAN,
        runsAfter: 3,
      })

      // THEN: that replay keeps the corrected account (the positive control: the
      // new value really went through the ledger)
      const plainReplay = (await storedRuns(executeQuery, 'ledger-entry')).at(-1)!
      expect(await everythingKeptAbout(request, executeQuery, plainReplay.id)).toContain(
        CORRECTED_IBAN
      )

      // WHEN: the admin replays the run the confidential payroll started, with
      // another corrected account
      await replayLedgerWith(request, executeQuery, {
        runId: markedRun!.id,
        iban: SECOND_CORRECTED_IBAN,
        runsAfter: 4,
      })

      // THEN: the replay is confidential, as the run it replays: it keeps its outline
      // and none of the new account it ran with
      const markedReplay = (await storedRuns(executeQuery, 'ledger-entry')).at(-1)!
      expect(markedReplay.status).toBe('completed')
      expect(
        (await storedSteps(executeQuery, markedReplay.id)).map((step) => step.actionName)
      ).toEqual(['bookCredit'])
      expect(await everythingKeptAbout(request, executeQuery, markedReplay.id)).not.toContain(
        SECOND_CORRECTED_IBAN
      )
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-026: a run remembers it started confidential: once confidential is dropped from the config while it waits, it still ends keeping none of its values, and it still cannot be replayed without new trigger data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: a bonus waiting on the admin's approval, on a confidential automation
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin(PAYROLL_ADMIN)
      const paused = await payEmployee(request, executeQuery, 'approve-bonus', 'waiting-approval')

      // WHEN: the server restarts on the same database with `confidential`
      // dropped from the bonus approval, and the admin then approves the bonus
      await startServerWithSchema(payrollAppForgettingBonus)
      await signIn(PAYROLL_ADMIN)
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
        [paused.id]
      )
      const approved = await request.post(
        `/api/automations/runs/${paused.id}/approvals/${String(pending.rows[0]?.id)}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: the run resumed with the data it had and recorded the bonus
      await expect
        .poll(async () => (await executeQuery(`SELECT employee, iban FROM bonuses`)).rows)
        .toEqual([{ employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN }])
      await expect
        .poll(async () => (await storedRuns(executeQuery, 'approve-bonus')).at(-1)?.status)
        .toBe('completed')

      // AND: it ended as the confidential run it started as: none of her data is kept
      const kept = await everythingKeptAbout(request, executeQuery, paused.id)
      expect(kept).not.toContain(PAYROLL_IBAN)
      expect(kept).not.toContain(PAYROLL_EMPLOYEE)

      // AND: replaying it without new trigger data is refused, under the new config too
      const replay = await request.post(`/api/automations/runs/${paused.id}/replay`, { data: {} })
      expect(replay.status()).toBe(409)

      // AND: a bonus filed after the change keeps its data, as the config now says
      // (the control: the mark belongs to the run, not to the automation's name)
      await payEmployee(request, executeQuery, 'approve-bonus', 'waiting-approval')
      const [later] = (await storedRuns(executeQuery, 'approve-bonus')).slice(-1)
      expect(await everythingKeptAbout(request, executeQuery, later!.id)).toContain(PAYROLL_IBAN)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-027: an ended confidential run that still holds a value, its withhold having failed, is withheld by the sweep when the server starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: a confidential payroll export that ran and was withheld
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin(PAYROLL_ADMIN)
      const run = await payEmployee(request, executeQuery, 'export-payroll', 'completed')
      expect(await everythingKeptAbout(request, executeQuery, run.id)).not.toContain(PAYROLL_IBAN)

      // AND: its withhold failed half-way: the run row and its first step still
      // hold the employee's account, as a crash between two writes would leave them
      await executeQuery(
        `UPDATE system.automation_runs SET trigger_data = $2::jsonb WHERE id = $1`,
        [run.id, JSON.stringify({ body: { employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN } })]
      )
      await executeQuery(
        `UPDATE system.automation_run_steps SET output = $2::jsonb WHERE run_id = $1 AND action_name = 'checkIban'`,
        [run.id, JSON.stringify({ employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN })]
      )
      // (the control: the account really is back at rest)
      expect(await everythingKeptAbout(request, executeQuery, run.id)).toContain(PAYROLL_IBAN)

      // WHEN: the server restarts on the same database and configuration
      await startServerWithSchema(payrollApp)
      await signIn(PAYROLL_ADMIN)

      // THEN: the sweep withholds the run again: none of her data is kept
      await expect
        .poll(async () =>
          (await everythingKeptAbout(request, executeQuery, run.id)).includes(PAYROLL_IBAN)
        )
        .toBe(false)
      expect(await everythingKeptAbout(request, executeQuery, run.id)).not.toContain(
        PAYROLL_EMPLOYEE
      )

      // AND: its outline is kept
      expect((await storedSteps(executeQuery, run.id)).map((step) => step.actionName)).toEqual([
        'checkIban',
        'prepareTransfer',
      ])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-028: the caller of a run started by hand of a confidential automation that fails receives the withheld note as its error, while the same run unmarked answers the error text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a transfer an admin starts by hand, which the bank refuses quoting
      // the account, confidential and unmarked
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin()

      // WHEN: the admin starts each one for Ines Moreau's account
      const start = async (automation: string) => {
        const response = await request.post(`/api/automations/${automation}/trigger`, {
          data: { iban: PAYROLL_IBAN },
        })
        return { status: response.status(), body: await response.text() }
      }
      const plain = await start('transfer-by-hand-plain')
      const confidential = await start('transfer-by-hand')

      // THEN: the unmarked run answers the bank's words, the account in them
      // (the positive control: the error really carries the value)
      expect(plain.body).toContain(PAYROLL_IBAN)

      // AND: the confidential run answers the same status with the withheld note
      // and none of the bank's words
      expect(confidential.status).toBe(plain.status)
      expect(JSON.parse(confidential.body)).toMatchObject({
        status: 'failed',
        error: WITHHELD_NOTE,
      })
      expect(confidential.body).not.toContain(PAYROLL_IBAN)
      expect(confidential.body).not.toContain('Bank refused account')
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-CONFIDENTIAL-REGRESSION: a payroll office keeps its runs outline and none of its employees data',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      await startServerWithSchema(payrollApp)
      await createAuthenticatedAdmin(PAYROLL_ADMIN)

      await test.step('APP-AUTOMATION-DEFINITION-021: a confidential run keeps its outline and none of its values', async () => {
        const confidential = await payEmployee(request, executeQuery, 'export-payroll', 'completed')
        const plain = await payEmployee(request, executeQuery, 'export-payroll-plain', 'completed')
        expect(await everythingKeptAbout(request, executeQuery, plain.id)).toContain(PAYROLL_IBAN)
        expect(
          (await storedSteps(executeQuery, confidential.id)).map((step) => step.actionName)
        ).toEqual(['checkIban', 'prepareTransfer'])
        expect(await everythingKeptAbout(request, executeQuery, confidential.id)).not.toContain(
          PAYROLL_IBAN
        )
      })

      await test.step('APP-AUTOMATION-DEFINITION-022: a failed confidential run carries the withheld note', async () => {
        const failed = await payEmployee(request, executeQuery, 'bank-transfer', 'failed')
        expect(failed.error).toBe(WITHHELD_NOTE)
        expect(await everythingKeptAbout(request, executeQuery, failed.id)).not.toContain(
          PAYROLL_IBAN
        )
      })

      await test.step('APP-AUTOMATION-DEFINITION-023: the caller still gets its answer, and the run cannot be replayed', async () => {
        const answer = await request.post('/api/automations/payslip-lookup/webhook', {
          data: { employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN },
        })
        expect(await answer.json()).toEqual({ output: { employee: PAYROLL_EMPLOYEE } })
        await expect
          .poll(async () => (await storedRuns(executeQuery, 'payslip-lookup')).at(-1)?.status)
          .toBe('completed')
        const [run] = await storedRuns(executeQuery, 'payslip-lookup')
        expect(
          (await request.post(`/api/automations/runs/${run!.id}/replay`, { data: {} })).status()
        ).toBe(409)
      })

      await test.step('APP-AUTOMATION-DEFINITION-024: an approved confidential bonus is recorded and its runs keep no data', async () => {
        const paused = await payEmployee(request, executeQuery, 'approve-bonus', 'waiting-approval')
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
          [paused.id]
        )
        await request.post(
          `/api/automations/runs/${paused.id}/approvals/${String(pending.rows[0]?.id)}/approve`
        )
        await expect
          .poll(async () => (await executeQuery(`SELECT employee FROM bonuses`)).rows)
          .toEqual([{ employee: PAYROLL_EMPLOYEE }])
        for (const run of await storedRuns(executeQuery, 'approve-bonus')) {
          expect(await everythingKeptAbout(request, executeQuery, run.id)).not.toContain(
            PAYROLL_IBAN
          )
        }
      })

      await test.step('APP-AUTOMATION-DEFINITION-025: a run a confidential caller starts through automation/call is confidential', async () => {
        await payEmployee(request, executeQuery, 'pay-through-ledger', 'completed')
        await payEmployee(request, executeQuery, 'pay-through-ledger-plain', 'completed')
        const ledgerRuns = await storedRuns(executeQuery, 'ledger-entry')
        expect(await everythingKeptAbout(request, executeQuery, ledgerRuns[1]!.id)).toContain(
          PAYROLL_IBAN
        )
        expect(await everythingKeptAbout(request, executeQuery, ledgerRuns[0]!.id)).not.toContain(
          PAYROLL_IBAN
        )
      })

      await test.step('APP-AUTOMATION-DEFINITION-029: a replay of a run a confidential caller marked is confidential', async () => {
        const [markedRun] = await storedRuns(executeQuery, 'ledger-entry')
        await replayLedgerWith(request, executeQuery, {
          runId: markedRun!.id,
          iban: SECOND_CORRECTED_IBAN,
          runsAfter: 3,
        })
        const replay = (await storedRuns(executeQuery, 'ledger-entry')).at(-1)!
        expect(await everythingKeptAbout(request, executeQuery, replay.id)).not.toContain(
          SECOND_CORRECTED_IBAN
        )
      })

      await test.step('APP-AUTOMATION-DEFINITION-028: a failed confidential run started by hand answers the withheld note', async () => {
        const response = await request.post('/api/automations/transfer-by-hand/trigger', {
          data: { iban: PAYROLL_IBAN },
        })
        const body = await response.text()
        expect(JSON.parse(body)).toMatchObject({ status: 'failed', error: WITHHELD_NOTE })
        expect(body).not.toContain(PAYROLL_IBAN)
      })

      await test.step('APP-AUTOMATION-DEFINITION-027: the boot sweep withholds an ended confidential run still holding a value', async () => {
        const run = await payEmployee(request, executeQuery, 'export-payroll', 'completed')
        await executeQuery(
          `UPDATE system.automation_runs SET trigger_data = $2::jsonb WHERE id = $1`,
          [run.id, JSON.stringify({ body: { employee: PAYROLL_EMPLOYEE, iban: PAYROLL_IBAN } })]
        )
        await startServerWithSchema(payrollApp)
        await signIn(PAYROLL_ADMIN)
        await expect
          .poll(async () =>
            (await everythingKeptAbout(request, executeQuery, run.id)).includes(PAYROLL_IBAN)
          )
          .toBe(false)
      })

      await test.step('APP-AUTOMATION-DEFINITION-026: a run marked confidential stays so after the config drops the key', async () => {
        const paused = await payEmployee(request, executeQuery, 'approve-bonus', 'waiting-approval')
        await startServerWithSchema(payrollAppForgettingBonus)
        await signIn(PAYROLL_ADMIN)
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
          [paused.id]
        )
        await request.post(
          `/api/automations/runs/${paused.id}/approvals/${String(pending.rows[0]?.id)}/approve`
        )
        await expect
          .poll(async () => (await storedRuns(executeQuery, 'approve-bonus')).at(-1)?.status)
          .toBe('completed')
        expect(await everythingKeptAbout(request, executeQuery, paused.id)).not.toContain(
          PAYROLL_IBAN
        )
        const replay = await request.post(`/api/automations/runs/${paused.id}/replay`, { data: {} })
        expect(replay.status()).toBe(409)
      })
    }
  )
})
