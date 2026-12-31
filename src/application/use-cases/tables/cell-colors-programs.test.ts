/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { AfterCommit } from '@/application/ports/contracts/after-commit'
import { CellColorsRepository } from '@/application/ports/repositories/tables/cell-colors-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  RecordChangeFeed,
  type CommittedRowChange,
  type RecordWriteAnnouncement,
} from '@/application/ports/services/record-change-feed'
import {
  NO_WRITE_CONTEXT,
  WriteContext,
  WriteGenerations,
  type WrittenRow,
} from '@/application/ports/services/write-context'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { writeCellColorsProgram, writeWithCellColorsProgram } from './cell-colors-programs'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * A colour set by hand is part of what a read of the record answers, so once
 * stored (after the enclosing unit's commit) its table moves its write
 * generation, a record whose colour is its write's only change is noted for
 * the write's receipt, and the table is announced as one `resync` judged on its rows
 * that carries no colour. A record the verb also writes is noted by the verb.
 */

const TABLE = {
  id: 1,
  name: 'expenses',
  fields: [{ id: 1, name: 'spent', type: 'number' }],
} as unknown as Table
const APP = { name: 'ledger', tables: [TABLE] } as unknown as App

const stored = (recordId: string): CommittedRowChange => ({
  tableName: 'expenses',
  event: 'update',
  recordId,
  row: { id: recordId, spent: 60, _cell_colors: '{"spent":"#bfdbfe"}' },
  previous: { id: recordId, spent: 60, _cell_colors: null },
})

/** Everything the write told: the announcements, the bumps and the receipt notes. */
interface Told {
  readonly announced: RecordWriteAnnouncement[]
  readonly bumped: (readonly string[])[]
  readonly noted: WrittenRow[]
}

const telling = <A, E>(
  program: Effect.Effect<A, E, CellColorsRepository | RecordWriteUnit | OrganizationBoundary>
) => {
  const told: Told = { announced: [], bumped: [], noted: [] }
  const run = program.pipe(
    withinReach(NEUTRAL_REACH),
    Effect.provideService(CellColorsRepository, {
      apply: ({ entries }) => Effect.succeed(entries.map((entry) => stored(entry.id))),
    }),
    Effect.provideService(RecordWriteUnit, {
      // One transaction: work deferred inside it runs once it succeeded, never after a failure.
      inOneTransaction: <A, E, R>(_author: string | undefined, body: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          let deferred: readonly Effect.Effect<void>[] = []
          let first: readonly Effect.Effect<void>[] = []
          const exit = yield* Effect.exit(
            body.pipe(
              Effect.provideService(AfterCommit, {
                defer: (work) =>
                  Effect.sync(() => {
                    deferred = [...deferred, work((services) => services)]
                  }),
                deferFirst: (work) =>
                  Effect.sync(() => {
                    first = [...first, work]
                  }),
              })
            )
          )
          if (Exit.isSuccess(exit)) yield* Effect.forEach([...first, ...deferred], (work) => work)
          return yield* exit
        }),
    } as unknown as RecordWriteUnit['Service']),
    Effect.provideService(RecordChangeFeed, {
      announce: (announcement) => Effect.sync(() => told.announced.push(announcement)),
    }),
    Effect.provideService(WriteGenerations, {
      bump: (_appId, tables) =>
        Effect.sync(() => {
          told.bumped.push(tables)
          return new Map(tables.map((table) => [table, 4]))
        }),
      current: () => Effect.succeed(0),
    }),
    Effect.provideService(WriteContext, {
      ...NO_WRITE_CONTEXT,
      mutationId: 'm-1',
      writerSessionId: () => 's-1',
      noteWritten: (rows) => Effect.sync(() => told.noted.push(...rows)),
    })
  )
  return { told, run }
}

const ENTRIES = [
  { id: '1', colors: { spent: '#bfdbfe' } },
  { id: '2', colors: { spent: '#bfdbfe' } },
]

describe('a colour-only write', () => {
  test('moves the generation once and notes each record it alone changed', async () => {
    const { told, run } = telling(writeCellColorsProgram(APP, TABLE, ENTRIES, new Set(['1'])))
    await Effect.runPromise(run)
    expect(told.bumped).toEqual([['expenses']])
    expect(told.noted).toMatchObject([
      { tableName: 'expenses', event: 'update', recordId: '1', generation: 4 },
    ])
  })

  test('is announced as one resync judged on every coloured row, carrying no colour', async () => {
    const { told, run } = telling(writeCellColorsProgram(APP, TABLE, ENTRIES, new Set(['1'])))
    await Effect.runPromise(run)
    expect(told.announced).toHaveLength(1)
    const [announcement] = told.announced
    expect(announcement).toMatchObject({
      appId: 'ledger',
      asResync: true,
      echo: { mutationId: 'm-1', sessionId: 's-1' },
    })
    expect(announcement?.changes.map((change) => change.recordId)).toEqual(['1', '2'])
    // The rows ride along for judging only, and never with their colours.
    expect(JSON.stringify(announcement)).not.toContain('#bfdbfe')
    expect(JSON.stringify(announcement)).not.toContain('_cell')
  })

  test('is still announced, and notes nothing, when its verb writes every record it coloured', async () => {
    const { told, run } = telling(writeCellColorsProgram(APP, TABLE, ENTRIES, new Set()))
    await Effect.runPromise(run)
    expect(told.noted).toEqual([])
    expect(told.bumped).toEqual([['expenses']])
    expect(told.announced.map((announcement) => announcement.asResync)).toEqual([true])
  })
})

const ONE_ALONE = { entries: ENTRIES.slice(0, 1), alone: new Set(['1']) }

describe('a colour stored beside a verb', () => {
  test('moves the generation once the unit committed', async () => {
    const { told, run } = telling(
      writeWithCellColorsProgram(
        { ...{ app: APP, author: 'u1', table: TABLE }, ...ONE_ALONE },
        Effect.succeed(200),
        (answer) => answer === 200
      )
    )
    expect(await Effect.runPromise(run)).toBe(200)
    expect(told.bumped).toEqual([['expenses']])
    expect(told.noted.map((row) => ('recordId' in row ? row.recordId : ''))).toEqual(['1'])
    expect(told.announced.map((announcement) => announcement.asResync)).toEqual([true])
  })

  test('moves nothing when the verb refused and the unit rolled back', async () => {
    const { told, run } = telling(
      writeWithCellColorsProgram(
        { ...{ app: APP, author: 'u1', table: TABLE }, ...ONE_ALONE },
        Effect.succeed(409),
        (answer) => answer === 200
      )
    )
    expect(await Effect.runPromise(run)).toBe(409)
    expect(told.noted).toEqual([])
    expect(told.bumped).toEqual([])
    expect(told.announced).toEqual([])
  })
})
