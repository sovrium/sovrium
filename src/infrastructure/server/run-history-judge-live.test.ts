/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  BootLedgerDatabaseError,
  BootLedgerRepository,
} from '@/application/ports/repositories/admin/boot-ledger-repository'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { RunHistoryJudgeLive } from './run-history-judge-live'
import type { App } from '@/domain/models/app'

const STARTED = new Date('2026-12-01T00:00:00Z')
const appNow = () => ({ name: 'atelier', automations: [] }) as unknown as App
const THEN = JSON.stringify({
  name: 'atelier',
  automations: [{ name: 'announce', actions: [{ name: 'say', type: 'log', operator: 'write' }] }],
})

/** Runs `use` on a judge over a ledger of one start, which fails its first `failures` reads. */
const withJudge = <A>(
  use: (judge: RunHistoryJudge['Service']) => Effect.Effect<A>,
  failures = 0
): Promise<{ readonly answer: A; readonly reads: number }> => {
  const ledger = { reads: 0 }
  const repository = {
    listStarts: Effect.suspend(() => {
      ledger.reads += 1
      return ledger.reads <= failures
        ? Effect.fail(new BootLedgerDatabaseError({ cause: 'the database is away' }))
        : Effect.succeed([{ id: 'a', appName: 'atelier', configHash: 'one', bootedAt: STARTED }])
    }),
    readSnapshotTexts: () => Effect.succeed(new Map([['a', THEN]])),
  } as unknown as BootLedgerRepository['Service']
  return Effect.runPromise(
    Effect.flatMap(RunHistoryJudge, use).pipe(
      Effect.map((answer) => ({ answer, reads: ledger.reads })),
      Effect.provide(
        RunHistoryJudgeLive.pipe(Layer.provide(Layer.succeed(BootLedgerRepository, repository)))
      )
    )
  )
}

const concerned = (judge: RunHistoryJudge['Service'], app: App) =>
  Effect.map(
    judge.judgeOf(app),
    (known) => known.pastRunsOf('announce', STARTED.getTime() + 1).concerned
  )

describe('the judge of the run history', () => {
  test('reads the ledger once, however many runs are read, together or not', async () => {
    const { answer, reads } = await withJudge((judge) => {
      const app = appNow()
      const page = Effect.forEach(Array.from({ length: 50 }), () => concerned(judge, app), {
        concurrency: 10,
      })
      return Effect.andThen(page, page)
    })
    expect(answer).toEqual(Array.from({ length: 50 }, () => false))
    expect(reads).toBe(1)
  })

  test('keeps what it read for another configuration of the same server', async () => {
    const { reads } = await withJudge((judge) =>
      Effect.andThen(concerned(judge, appNow()), concerned(judge, appNow()))
    )
    expect(reads).toBe(1)
  })

  test('holds every past run concerned while the ledger cannot be read, then asks it again', async () => {
    const { answer, reads } = await withJudge((judge) => {
      const app = appNow()
      return Effect.all([concerned(judge, app), concerned(judge, app)], { concurrency: 1 })
    }, 1)
    expect(answer).toEqual([true, false])
    expect(reads).toBe(2)
  })
})
