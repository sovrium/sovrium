/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import {
  CellColorsRepository,
  type CellColorsEntry,
} from '@/application/ports/repositories/tables/cell-colors-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { rulesOf } from '@/domain/models/app/tables/business-rule-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { colourLockRefusal } from './permissions/business-rule-gate'
import { rawGetRecordProgram } from './read-record-programs'
import { announceColourWrites } from './record-change-announcement'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'
import type { CellColorsWrite } from '@/domain/models/app/tables/cell-colors-service'

/**
 * Store the colours set by hand on records of `table`, all of them or none.
 *
 * A colour is formatting: the write touches the colour column alone, so it
 * moves no `updatedAt`, writes no history entry and starts no record-updated
 * automation or webhook. Who may set each colour is the caller's to have
 * judged before: this program only stores. A record whose colours would hold
 * more than 64 KiB refuses the whole write (`ValidationError`).
 *
 * A colour is still part of what a read of the record answers, so once
 * stored (after the enclosing unit's commit, and not at all if it rolls back)
 * the table moves its write generation, a record whose colour is its write's
 * only change (`alone`) is listed in the write's receipt, and pages open on
 * the table that read a coloured row are told to read it again by one
 * `resync` carrying no colour, row or field. A record the same write also
 * changes through its verb is listed and announced by that verb's own write
 * as well.
 */
export const writeCellColorsProgram = (
  app: App,
  table: Table,
  entries: readonly CellColorsEntry[],
  alone: ReadonlySet<string>
) =>
  Effect.flatMap(CellColorsRepository, (repository) => repository.apply({ table, entries })).pipe(
    Effect.flatMap((written) => announceColourWrites(app, written, alone)),
    Effect.withSpan('tables.write-cell-colors', {
      attributes: { tableName: table.name, records: entries.length },
    })
  )

/** The write's own answer, when it is not the one that stores the colours: it rolls everything back. */
class WriteNotAccepted<A> extends Data.TaggedError('WriteNotAccepted')<{ readonly answer: A }> {}

/**
 * The colours set beside a write, then `write` itself (the fields of the
 * records, through their verb's own path, the moves of a date dependency
 * included), as ONE transaction: the colours are stored first, so the
 * write's answer reads the record with its colours as they now stand. When
 * `accepted` says the write's answer is not a success (a refusal it answered
 * rather than failed with), or when either fails, nothing of either is
 * stored, and the write's answer or failure is the result.
 */
export const writeWithCellColorsProgram = <A, E, R>(
  colours: {
    readonly app: App
    /** Whose write it is: the account the unit holds. */
    readonly author: string
    readonly table: Table
    readonly entries: readonly CellColorsEntry[]
    readonly alone: ReadonlySet<string>
  },
  write: Effect.Effect<A, E, R>,
  accepted: (answer: A) => boolean
) =>
  Effect.flatMap(RecordWriteUnit, (unit) =>
    unit.inOneTransaction(
      colours.author,
      Effect.gen(function* () {
        yield* writeCellColorsProgram(colours.app, colours.table, colours.entries, colours.alone)
        const answer = yield* write
        if (!accepted(answer)) return yield* new WriteNotAccepted({ answer })
        return answer
      })
    )
  ).pipe(
    Effect.catchIf(
      (failure): failure is WriteNotAccepted<A> => failure instanceof WriteNotAccepted,
      (refused) => Effect.succeed(refused.answer)
    ),
    Effect.withSpan('tables.write-with-cell-colors', {
      attributes: { tableName: colours.table.name, records: colours.entries.length },
    })
  )

/** One record's colours, as the locks judge them: by field, at its position in a batch. */
export interface ColouredRecord {
  readonly id: string
  readonly colors: CellColorsWrite
  /** The entry's position in a batch; absent for a single record. */
  readonly index?: number
}

/**
 * The refusal colours set by hand meet from the record-state locks of the
 * records they colour: each colour is judged as a write of its field's value,
 * read on the record as it stands, and refused with that write's answer.
 * `undefined` when every colour may be set, or when the table has no rules.
 */
export const colourLockRefusalProgram = (input: {
  readonly app: App
  readonly tableName: string
  readonly session: Readonly<UserSession>
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly colours: readonly ColouredRecord[]
}) =>
  Effect.gen(function* () {
    const { app, tableName, session, colours } = input
    if (rulesOf(findTableByName(app.tables, tableName)).length === 0) return undefined
    const rows = yield* Effect.forEach(colours, (entry) =>
      rawGetRecordProgram(session, tableName, entry.id, app)
    )
    const writes = colours.map((entry, position) => ({
      op: 'update' as const,
      ...(rows[position] === null || rows[position] === undefined
        ? {}
        : { existing: rows[position] }),
      change: Object.fromEntries(Object.keys(entry.colors).map((field) => [field, null])),
      ...(entry.index === undefined ? {} : { index: entry.index, recordId: entry.id }),
    }))
    const scope = { app, tableName, userId: session.userId }
    return yield* colourLockRefusal(
      { ...scope, userRole: input.userRole, userGroups: input.userGroups },
      writes
    )
  }).pipe(
    Effect.withSpan('tables.colour-lock-refusal-program', {
      attributes: { tableName: input.tableName },
    })
  )
