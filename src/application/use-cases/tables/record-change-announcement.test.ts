/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import {
  AfterCommit,
  afterCommit,
  type AfterCommitShape,
} from '@/application/ports/contracts/after-commit'
import {
  RecordChangeFeed,
  reportCommittedRows,
} from '@/application/ports/services/record-change-feed'
import { WriteGenerations } from '@/application/ports/services/write-context'
import { announceColourWrites, announceRecordWrites } from './record-change-announcement'
import type { App } from '@/domain/models/app'

/** A shop whose products carry an AI summary: the case where a commit releases an AI signal. */
const app = {
  name: 'shop',
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' },
        { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['sku'] },
      ],
    },
    { id: 2, name: 'orders', fields: [{ id: 1, name: 'reference', type: 'single-line-text' }] },
  ],
} as unknown as App

/**
 * One record write as the programs make it: its repository commits and
 * reports the row, then the orchestration hands the commit's effects (the
 * automation dispatch, the webhook delivery, the AI signal) to `afterCommit`.
 */
const recordWrite = (log: string[], table: string, id: string) =>
  Effect.sync(() => void log.push(`commit ${table}`)).pipe(
    Effect.andThen(reportCommittedRows([{ tableName: table, event: 'insert', recordId: id }])),
    Effect.andThen(
      afterCommit(
        Effect.sync(() => {
          log.push(`automation ${table}`)
          log.push(`webhook ${table}`)
          log.push(`ai-signal ${table}`)
        })
      )
    )
  )

/** A write made as one, as the record write unit makes it: first what was kept first, then the rest. */
const asOneUnit = <A, E, R>(log: string[], body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    let deferred: readonly Effect.Effect<void>[] = []
    let first: readonly Effect.Effect<void>[] = []
    const scope: AfterCommitShape = {
      defer: (work) =>
        Effect.sync(() => {
          deferred = [...deferred, work((services) => services)]
        }),
      deferFirst: (work) =>
        Effect.sync(() => {
          first = [...first, work]
        }),
    }
    const exit = yield* Effect.exit(Effect.provideService(body, AfterCommit, scope))
    if (Exit.isSuccess(exit)) {
      log.push('unit committed')
      yield* Effect.forEach([...first, ...deferred], (work) => work, { discard: true })
    }
    return yield* exit
  })

/**
 * Run `program` with generations whose bump logs `word` (a server's bump, or
 * a writing command's, whose bump IS its notice) and a feed that logs.
 */
const run = (log: string[], program: Effect.Effect<unknown, unknown>, word = 'bump') =>
  Effect.runPromiseExit(
    program.pipe(
      Effect.provideService(WriteGenerations, {
        bump: (_appId, tables) =>
          Effect.sync(() => {
            log.push(`${word} ${[...tables].sort().join(',')}`)
            return new Map(tables.map((table) => [table, 7]))
          }),
        current: () => Effect.succeed(7),
      }),
      Effect.provideService(RecordChangeFeed, {
        announce: (announcement) =>
          Effect.sync(() => {
            log.push(`announce ${announcement.changes.map((change) => change.tableName).join(',')}`)
          }),
      })
    )
  )

/** Whether every effect of `table`'s commit comes after its bump in `log`. */
const bumpedBeforeItsEffects = (log: readonly string[], table: string, word = 'bump'): boolean => {
  const bump = log.findIndex((line) => line.startsWith(word) && line.includes(table))
  const effects = log
    .map((line, index) => ({ line, index }))
    .filter(({ line }) =>
      [`automation ${table}`, `webhook ${table}`, `ai-signal ${table}`].includes(line)
    )
  return bump >= 0 && effects.length === 3 && effects.every(({ index }) => index > bump)
}

describe('announceRecordWrites: the bump comes first after a commit', () => {
  test('outside a unit, the bump follows the commit before the automation, the webhook and the AI signal', async () => {
    const log: string[] = []
    await run(log, announceRecordWrites(app)(recordWrite(log, 'products', '1')))
    expect(log).toEqual([
      'commit products',
      'bump products',
      'automation products',
      'webhook products',
      'ai-signal products',
      'announce products',
    ])
  })

  test('a step of several writes bumps each commit before that commit’s effects', async () => {
    const log: string[] = []
    const step = recordWrite(log, 'products', '1').pipe(
      Effect.andThen(announceRecordWrites(app)(recordWrite(log, 'orders', '2')))
    )
    await run(log, announceRecordWrites(app)(step))
    expect(bumpedBeforeItsEffects(log, 'products')).toBe(true)
    expect(bumpedBeforeItsEffects(log, 'orders')).toBe(true)
    // One announcement for the step, after every bump and every effect.
    expect(log.at(-1)).toBe('announce products,orders')
  })

  test('in a unit holding several scopes, every table moves before any effect of the commit', async () => {
    const log: string[] = []
    await run(
      log,
      asOneUnit(
        log,
        announceRecordWrites(app)(recordWrite(log, 'products', '1')).pipe(
          Effect.andThen(announceRecordWrites(app)(recordWrite(log, 'orders', '2')))
        )
      )
    )
    const committed = log.indexOf('unit committed')
    expect(log.slice(committed + 1, committed + 3)).toEqual(['bump products', 'bump orders'])
    expect(bumpedBeforeItsEffects(log, 'products')).toBe(true)
    expect(bumpedBeforeItsEffects(log, 'orders')).toBe(true)
  })

  test('a unit inside a scope bumps at its commit, before the effects it kept', async () => {
    const log: string[] = []
    await run(
      log,
      announceRecordWrites(app)(
        asOneUnit(
          log,
          recordWrite(log, 'products', '1').pipe(Effect.andThen(recordWrite(log, 'orders', '2')))
        )
      )
    )
    const committed = log.indexOf('unit committed')
    expect(log.slice(committed + 1, committed + 2)).toEqual(['bump orders,products'])
    expect(bumpedBeforeItsEffects(log, 'products')).toBe(true)
    expect(bumpedBeforeItsEffects(log, 'orders')).toBe(true)
  })

  test('a unit that rolls back moves nothing and starts nothing', async () => {
    const log: string[] = []
    const exit = await run(
      log,
      asOneUnit(
        log,
        announceRecordWrites(app)(recordWrite(log, 'products', '1')).pipe(
          Effect.andThen(Effect.fail('refused'))
        )
      )
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(log).toEqual(['commit products'])
  })

  test('in a writing command, the notice is the first statement after each commit, for a table with AI fields too', async () => {
    const log: string[] = []
    const seed = recordWrite(log, 'products', '1').pipe(
      Effect.andThen(recordWrite(log, 'orders', '2'))
    )
    await run(log, announceRecordWrites(app)(seed), 'notice')
    const commits = log
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.startsWith('commit '))
    expect(commits).toHaveLength(2)
    expect(commits.map(({ line, index }) => [line, log[index + 1]])).toEqual([
      ['commit products', 'notice products'],
      ['commit orders', 'notice orders'],
    ])
    expect(bumpedBeforeItsEffects(log, 'products', 'notice')).toBe(true)
  })
})

describe('announceColourWrites: the bump comes first after the unit’s commit', () => {
  test('a colour written beside a record write moves its table before that write’s effects', async () => {
    const log: string[] = []
    await run(
      log,
      asOneUnit(
        log,
        recordWrite(log, 'orders', '2').pipe(
          Effect.andThen(
            announceColourWrites(
              app,
              [{ tableName: 'products', event: 'update', recordId: '1' }],
              new Set(['1'])
            )
          )
        )
      )
    )
    const committed = log.indexOf('unit committed')
    expect(log[committed + 1]).toBe('bump products')
    expect(log.indexOf('bump products')).toBeLessThan(log.indexOf('automation orders'))
  })
})
