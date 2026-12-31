/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  FormOpeningDatabaseError,
  FormOpeningRepository,
  type FormSeenState,
  type QueuedOpeningRun,
} from '@/application/ports/repositories/forms/form-opening-repository'
import {
  armsFormOpeningSweep,
  sweepOpeningsOnce,
  type OpeningSweepSteps,
} from './sweep-form-openings'
import type { App } from '@/domain/models/app'

/** The ledger step a test makes fail once, as a server stopping there would leave it. */
type FailurePoint = 'claim' | 'mark-seen' | 'start-claim' | 'read-queued'

/**
 * The openings ledger and the run rows, in memory, with the transaction's
 * all-or-nothing rule: a failed claim writes neither the claim nor its runs.
 */
const makeLedger = () => {
  const state = {
    seen: new Map<string, FormSeenState>(),
    claims: new Set<string>(),
    runs: new Map<string, { status: string; queuedAt: Date; formName: string }>(),
    marks: new Set<string>(),
    failNext: new Set<FailurePoint>(),
    nextId: 0,
  }
  const failing = (point: FailurePoint) => {
    if (!state.failNext.has(point)) return false
    state.failNext.delete(point)
    return true
  }
  const refuse = Effect.fail(new FormOpeningDatabaseError({ cause: 'the server stopped here' }))
  const repo = FormOpeningRepository.of({
    seenStates: (names) =>
      Effect.sync(() => new Map([...state.seen].filter(([name]) => names.includes(name)))),
    markSeen: (formName, isOpen, at) =>
      failing('mark-seen')
        ? refuse
        : Effect.sync(() => {
            const before = state.seen.get(formName)
            if (before?.isOpen !== isOpen) state.seen.set(formName, { isOpen, since: at })
          }),
    claimOpening: (formName, key, at, runs) =>
      failing('claim')
        ? refuse
        : Effect.sync(() => {
            const claim = `${formName}|${key}`
            if (state.claims.has(claim)) return false
            state.claims.add(claim)
            runs.forEach(() => {
              state.nextId += 1
              const id = `run-${String(state.nextId)}`
              state.runs.set(id, { status: 'queued', queuedAt: at, formName })
              state.marks.add(id)
            })
            return true
          }),
    queuedOpeningRuns: Effect.suspend(() =>
      failing('read-queued')
        ? refuse
        : Effect.succeed(
            [...state.marks].map((runId) => {
              const run = state.runs.get(runId)!
              return { runId, formName: run.formName, queuedAt: run.queuedAt }
            })
          )
    ),
    claimQueuedOpeningRun: (runId) =>
      failing('start-claim')
        ? refuse
        : Effect.sync(() => {
            const run = state.runs.get(runId)
            state.marks.delete(runId)
            if (run?.status !== 'queued') return false
            run.status = 'running'
            return true
          }),
  })
  return { state, repo }
}

const T = Date.parse('2026-11-12T09:00:00.000Z')
const SECOND = 1000

const appOf = (availability: Readonly<Record<string, unknown>>): App =>
  ({
    name: 'feedback-desk',
    forms: [{ id: 1, name: 'workshop-feedback', title: 'How was it?', fields: [], availability }],
    automations: [
      {
        name: 'invite',
        triggers: [{ type: 'form', form: 'workshop-feedback', event: 'opened' }],
        actions: [],
      },
    ],
  }) as unknown as App

/** One sweep against `ledger`, recording the runs it started. */
const sweeper = (
  app: App,
  ledger: ReturnType<typeof makeLedger>,
  options: { readonly answers?: number } = {}
) => {
  const started: QueuedOpeningRun[] = []
  const steps: OpeningSweepSteps<never> = {
    plannedRuns: () =>
      Effect.succeed([
        { automationId: 'a1', triggerName: 'form', triggerData: {}, confidential: false },
      ]),
    countedAnswers: () => Effect.succeed(options.answers ?? 0),
    startRun: (run) => Effect.sync(() => void started.push(run)),
  }
  const sweep = (nowMs: number) =>
    Effect.runPromise(
      Effect.provideService(
        Effect.orElseSucceed(
          sweepOpeningsOnce(app, steps, { nowMs, enabled: () => true }),
          () => 0
        ),
        FormOpeningRepository,
        ledger.repo
      )
    )
  return { sweep, started }
}

describe('sweepOpeningsOnce: an opening runs once whatever stops the server', () => {
  const app = appOf({ opensAt: new Date(T).toISOString() })

  test('a form seen closed then open queues its run, starts it once, and never again', async () => {
    const ledger = makeLedger()
    const { sweep, started } = sweeper(app, ledger)
    await sweep(T - 15 * SECOND)
    expect(started).toHaveLength(0)
    await sweep(T + SECOND)
    await sweep(T + 16 * SECOND)
    expect(started).toHaveLength(1)
    expect(ledger.state.runs.get(started[0]!.runId)?.status).toBe('running')
  })

  test('a claim whose transaction fails writes nothing, and the next sweep claims it', async () => {
    const ledger = makeLedger()
    const { sweep, started } = sweeper(app, ledger)
    await sweep(T - 15 * SECOND)
    ledger.state.failNext.add('claim')
    await sweep(T + SECOND)
    expect(ledger.state.runs.size).toBe(0)
    expect(ledger.state.seen.get('workshop-feedback')?.isOpen).toBe(false)
    await sweep(T + 16 * SECOND)
    await sweep(T + 31 * SECOND)
    expect(started).toHaveLength(1)
  })

  test('a stop after the transaction and before the form is recorded open runs the queued run once', async () => {
    const ledger = makeLedger()
    const { sweep, started } = sweeper(app, ledger)
    await sweep(T - 15 * SECOND)
    // The server stops: the form is not recorded open, and no queued run is read.
    ledger.state.failNext.add('mark-seen')
    ledger.state.failNext.add('read-queued')
    await sweep(T + SECOND)
    expect(ledger.state.runs.size).toBe(1)
    expect(started).toHaveLength(0)
    // The next boot finds the opening already claimed, records the form, and starts the run.
    await sweep(T + 60 * SECOND)
    await sweep(T + 75 * SECOND)
    expect(started).toHaveLength(1)
    expect(ledger.state.runs.size).toBe(1)
  })

  test('a stop after the form is recorded open and before the run is claimed runs it at the next sweep', async () => {
    const ledger = makeLedger()
    const { sweep, started } = sweeper(app, ledger)
    await sweep(T - 15 * SECOND)
    ledger.state.failNext.add('start-claim')
    await sweep(T + SECOND)
    expect(started).toHaveLength(0)
    expect(ledger.state.seen.get('workshop-feedback')?.isOpen).toBe(true)
    await sweep(T + 16 * SECOND)
    await sweep(T + 31 * SECOND)
    expect(started).toHaveLength(1)
  })

  test('two servers sweeping one database at once start the run once', async () => {
    const ledger = makeLedger()
    const first = sweeper(app, ledger)
    const second = sweeper(app, ledger)
    await first.sweep(T - 15 * SECOND)
    await Promise.all([first.sweep(T + SECOND), second.sweep(T + SECOND)])
    expect(first.started.length + second.started.length).toBe(1)
  })

  test('a form first seen open runs nothing', async () => {
    const ledger = makeLedger()
    const { sweep, started } = sweeper(app, ledger)
    await sweep(T + SECOND)
    await sweep(T + 16 * SECOND)
    expect(started).toHaveLength(0)
  })
})

describe('sweepOpeningsOnce: maxSubmissions bounds an opening', () => {
  const app = appOf({ opensAt: new Date(T).toISOString(), maxSubmissions: 1 })

  test('a form holding its bound records the opening and queues no run', async () => {
    const ledger = makeLedger()
    const { sweep, started } = sweeper(app, ledger, { answers: 1 })
    await sweep(T - 15 * SECOND)
    await sweep(T + SECOND)
    await sweep(T + 16 * SECOND)
    expect(started).toHaveLength(0)
    expect(ledger.state.claims.size).toBe(1)
    expect(ledger.state.runs.size).toBe(0)
  })

  test('a form with room left runs once', async () => {
    const ledger = makeLedger()
    const { sweep, started } = sweeper(app, ledger, { answers: 0 })
    await sweep(T - 15 * SECOND)
    await sweep(T + SECOND)
    expect(started).toHaveLength(1)
  })
})

describe('sweepOpeningsOnce: a queued run outlives the automation watching its form', () => {
  const app = appOf({ opensAt: new Date(T).toISOString() })
  const unwatched = { ...app, automations: [] } as unknown as App

  test('a run queued before every watcher was removed or paused is still handed on by the next sweep', async () => {
    const ledger = makeLedger()
    await sweeper(app, ledger).sweep(T - 15 * SECOND)
    ledger.state.failNext.add('start-claim')
    await sweeper(app, ledger).sweep(T + SECOND)
    expect(ledger.state.marks.size).toBe(1)
    const { sweep, started } = sweeper(unwatched, ledger)
    await sweep(T + 16 * SECOND)
    expect(started).toHaveLength(1)
    expect(ledger.state.marks.size).toBe(0)
  })

  test('the sweep is armed while a queued opening run waits, and not otherwise', async () => {
    const ledger = makeLedger()
    const arms = (target: App) =>
      Effect.runPromise(
        Effect.provideService(armsFormOpeningSweep(target), FormOpeningRepository, ledger.repo)
      )
    expect(await arms(unwatched)).toBe(false)
    expect(await arms(app)).toBe(true)
    await sweeper(app, ledger).sweep(T - 15 * SECOND)
    ledger.state.failNext.add('start-claim')
    await sweeper(app, ledger).sweep(T + SECOND)
    expect(await arms(unwatched)).toBe(true)
    ledger.state.failNext.add('read-queued')
    expect(await arms(unwatched)).toBe(true)
  })
})
