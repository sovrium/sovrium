/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import { InProcessDepths } from '@/application/ports/services/app-self-dispatch'
import { relayFrom } from '@/domain/models/app/automations/run-relay-service'
import { createCalledWriteOnlyValues } from './run/write-only-values'
import {
  runPagePressedAutomationWith,
  type PagePressDispatchInput,
  type RunPagePressedAutomationOptions,
} from './run-page-pressed-automation'
import type { RunAutomationResult } from './run-automation'
import type { App } from '@/domain/models/app'

type Automation = NonNullable<App['automations']>[number]

const reserveTable = {
  name: 'reserve-table',
  triggers: [{ type: 'manual' }],
  actions: [],
} as unknown as Automation

const app = { name: 'salon-camelia', automations: [reserveTable] } as unknown as App

const completed = { status: 'success', runId: 'run-1' } as unknown as RunAutomationResult

/** A pause repository answering `paused` and nothing else. */
const pauses = (paused: readonly string[]) =>
  ({
    listPausedNames: Effect.succeed(new Set(paused)),
  }) as unknown as AutomationPauseRepository['Service']

/** Run the use-case with a recording dispatch; answers the result and what was dispatched. */
const press = async (
  options: Partial<RunPagePressedAutomationOptions>,
  paused: readonly string[] = []
) => {
  const calls: PagePressDispatchInput[] = []
  const dispatch = (input: PagePressDispatchInput) =>
    Effect.sync((): RunAutomationResult | undefined => {
      calls.push(input)
      return completed
    })
  const program = runPagePressedAutomationWith(dispatch)({
    automation: reserveTable,
    app,
    triggerData: { body: { guests: 2 } },
    userId: undefined,
    ...options,
  }).pipe(Effect.provideService(AutomationPauseRepository, pauses(paused)))
  const result = await Effect.runPromise(Effect.result(program))
  return { result, calls }
}

describe('runPagePressedAutomation', () => {
  test('refuses a paused automation as an unknown name and dispatches nothing', async () => {
    const { result, calls } = await press({}, ['reserve-table'])
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure).toEqual({ _tag: 'AutomationNotFound', name: 'reserve-table' })
    }
    expect(calls).toHaveLength(0)
  })

  test('refuses an automation switched off in config and dispatches nothing', async () => {
    const off = { ...reserveTable, enabled: false } as Automation
    const { result, calls } = await press({ automation: off })
    expect(Result.isFailure(result)).toBe(true)
    expect(calls).toHaveLength(0)
  })

  test('dispatches an active automation once and answers its result', async () => {
    const { result, calls } = await press({}, ['some-other-automation'])
    expect(Result.isSuccess(result)).toBe(true)
    if (Result.isSuccess(result)) expect(result.success).toBe(completed)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.automation.name).toBe('reserve-table')
    expect(calls[0]?.triggerData).toEqual({ body: { guests: 2 } })
  })

  test('records a signed-in presser as the hand-starter', async () => {
    const { calls } = await press({ userId: 'user-leo' })
    expect(calls[0]?.userId).toBe('user-leo')
    expect(calls[0]?.startedByHand).toBe(true)
  })

  test('runs a press with no session by hand, as a visitor, in an app with sign-in', async () => {
    const signedApp = { ...app, auth: { strategies: [{ type: 'emailAndPassword' }] } } as App
    const { calls } = await press({ app: signedApp, userId: undefined })
    expect(calls[0]?.userId).toBeUndefined()
    expect(calls[0]?.startedByHand).toBe(true)
    expect(calls[0]?.startedAsGuest).toBe(true)
    expect(calls[0]?.shownToPresser).toBeUndefined()
  })

  test('runs a press with no session as the system in an app without sign-in', async () => {
    const { calls } = await press({ userId: undefined })
    expect(calls[0]?.startedByHand).toBeUndefined()
    expect(calls[0]?.startedAsGuest).toBeUndefined()
    // Whoever pressed still reads the answer.
    expect(calls[0]?.shownToPresser).toBe(true)
  })
})

describe('runPagePressedAutomation — a press judged on its record', () => {
  const pressed = { table: 'orders', recordId: '1', control: 'orders:0:0' }

  /** Run with a judge answering `judged`, and a recording dispatch. */
  const judgedPress = async (
    judge: NonNullable<Parameters<typeof runPagePressedAutomationWith<never, never>>[1]>,
    triggerData: Record<string, unknown> = { body: { ref: 'SENT-BY-PAGE' } }
  ) => {
    const calls: PagePressDispatchInput[] = []
    const dispatch = (input: PagePressDispatchInput) =>
      Effect.sync((): RunAutomationResult | undefined => {
        calls.push(input)
        return completed
      })
    const program = runPagePressedAutomationWith(
      dispatch,
      judge
    )({ automation: reserveTable, app, triggerData, userId: 'u1', press: pressed }).pipe(
      Effect.provideService(AutomationPauseRepository, pauses([]))
    )
    return { result: await Effect.runPromise(Effect.result(program)), calls }
  }

  test("a sheet action runs with the input the server read off the record, not the page's", async () => {
    const { calls } = await judgedPress(() => Effect.succeed({ ref: 'BC-1034' }))
    expect(calls[0]?.triggerData).toEqual({ body: { ref: 'BC-1034' }, input: { ref: 'BC-1034' } })
  })

  test('a record refused to the presser, or one the condition excludes, runs nothing', async () => {
    const { result, calls } = await judgedPress(() =>
      Effect.fail({ _tag: 'AutomationNotFound' as const, name: 'reserve-table' })
    )
    expect(Result.isFailure(result)).toBe(true)
    expect(calls).toEqual([])
  })

  test('another judged control keeps the input its press sent', async () => {
    const { calls } = await judgedPress(() => Effect.void)
    expect(calls[0]?.triggerData).toEqual({ body: { ref: 'SENT-BY-PAGE' } })
  })
})

describe('runPagePressedAutomation — a press a run of the app asked for', () => {
  /** What the asking run read: Sofia Marchetti's guest record. */
  const fedReads = { refs: [{ table: 'guests', record: '42' }], calledRuns: [] }
  const ledger = createCalledWriteOnlyValues()

  /** Press as the app's own request from run `run-asking` does, at the depths it carries. */
  const pressFromRun = async () => {
    const calls: PagePressDispatchInput[] = []
    const dispatch = (input: PagePressDispatchInput) =>
      Effect.sync((): RunAutomationResult | undefined => {
        calls.push(input)
        return completed
      })
    const program = runPagePressedAutomationWith(dispatch)({
      automation: reserveTable,
      app,
      triggerData: { body: { guest: 'Sofia Marchetti' } },
      userId: undefined,
      selfCall: {
        relay: relayFrom('run-asking', 2),
        fedReads,
        handRefsTo: 'run-asking',
        handsRefsBack: true,
        writeOnly: { blind: false, called: ledger },
      },
    }).pipe(
      Effect.provideService(AutomationPauseRepository, pauses([])),
      Effect.provideService(InProcessDepths, { callDepth: 3, recordEventDepth: 1 })
    )
    await Effect.runPromise(program)
    return calls
  }

  test('is indexed against what the asking run read and hands it the refs of its answer', async () => {
    const [call] = await pressFromRun()
    expect(call?.handOver).toEqual({
      relay: relayFrom('run-asking', 2),
      fedReads,
      handRefsTo: 'run-asking',
      handsRefsBack: true,
    })
  })

  test('counts its call depth and record-event depth from the asking run', async () => {
    const [call] = await pressFromRun()
    expect(call?.callDepth).toBe(3)
    expect(call?.recordEventDepth).toBe(1)
  })

  test("shares the asking chain's write-only ledger", async () => {
    const [call] = await pressFromRun()
    expect(call?.writeOnly?.called).toBe(ledger)
  })

  test('a press from outside carries no hand-over and starts at depth 0', async () => {
    const { calls } = await press({})
    expect(calls[0]?.handOver).toBeUndefined()
    expect(calls[0]?.callDepth).toBeUndefined()
    expect(calls[0]?.writeOnly).toBeUndefined()
  })
})
