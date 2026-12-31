/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of an import written as its plan says: first the records its names
 * add, then its new rows, each after the ones it names, then the records it
 * completes. One transaction when there is more than one write, so a row that
 * is refused leaves no company behind.
 *
 * How a set of rows is written, behind which gates, is the caller's: this
 * program authorizes only the records a name adds, which the plan judged.
 */

import { Data, Effect, Predicate } from 'effect'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { nameFieldOf, type RecordKey } from '@/domain/models/app/tables/import-links-service'
import {
  newNameId,
  settledFields,
  type ImportPlan,
  type NewName,
  type PlannedRow,
} from '@/domain/models/app/tables/import-plan-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { NAMES_NO_FILE } from '../../buckets/files-named-by'
import { batchCreateWithSideEffects } from '../record-batch-orchestration'
import { recordWriteRequester } from '../record-create-orchestration'
import { planImportOf, type ImportRequest } from './plan-import'
import type { ImportContext } from './import-reach'

type Fields = Readonly<Record<string, unknown>>

/** What writing some rows answers: how many records it made and changed, and the new ones in order. */
export interface WrittenRows {
  readonly created: number
  readonly updated: number
  readonly ids: readonly RecordKey[]
}

/** How the caller writes a set of rows, behind its own gates. */
export interface ImportWriter<AddE, AddR, FillE, FillR> {
  /** Write each as a record of its own; `wantsIds` when a later row names one of them. */
  readonly add: (
    rows: readonly Fields[],
    wantsIds: boolean
  ) => Effect.Effect<WrittenRows, AddE, AddR>
  /** Fill the empty fields of records. */
  readonly complete: (
    records: readonly { readonly id: string; readonly fields: Fields }[]
  ) => Effect.Effect<WrittenRows, FillE, FillR>
}

/** The records its names add were refused: another record has the name, or a rule wants more. */
class NamesRefusedError extends Data.TaggedError('NamesRefusedError')<{
  readonly cause: unknown
}> {}

const isNamesRefused = (failure: unknown): failure is NamesRefusedError =>
  failure instanceof NamesRefusedError

type Ids = ReadonlyMap<string, RecordKey>

/** Add the records `names` need, one write per table, each by its name alone. */
const addNames = ({ app, reader }: ImportContext, names: readonly NewName[]) =>
  Effect.gen(function* () {
    const { session, role, groups } = reader
    const byTarget = Map.groupBy(names, ({ link }) => newNameId(link, ''))
    const written = yield* Effect.forEach([...byTarget.values()], (same) =>
      Effect.gen(function* () {
        const { link } = same[0]!
        const table = findTableByName(app.tables, link.relatedTable)
        const field = nameFieldOf(table, link.shownFields) ?? ''
        const { records = [] } = yield* batchCreateWithSideEffects({
          ...{ session, app, tableName: link.relatedTable, linkReader: reader },
          ...(groups === undefined ? {} : { userGroups: groups }),
          requester: recordWriteRequester(session.userId, role),
          fireEvents: table?.import?.fireEvents !== false,
          filesNamedBy: NAMES_NO_FILE,
          rows: same.map(({ name }) => ({ [field]: name })),
          returnRecords: true,
        })
        return same.map(
          ({ key }, index) => [newNameId(link, key), records[index]?.id as RecordKey] as const
        )
      })
    )
    return new Map(written.flat())
  }).pipe(Effect.mapError((cause) => new NamesRefusedError({ cause })))

const NOTHING: WrittenRows = { created: 0, updated: 0, ids: [] }

/** The new rows, a set for each depth: a row is written once the rows it names have their id. */
const addRows = <E, R>(
  plan: ImportPlan,
  names: Ids,
  writer: Pick<ImportWriter<E, R, never, never>, 'add'>
) => {
  const byDepth = Map.groupBy(plan.added, ({ row }) => plan.depth.get(row) ?? 0)
  const sets = [...byDepth.entries()].toSorted(([a], [b]) => a - b).map(([, rows]) => rows)
  const named = [...plan.added, ...plan.completed].some(({ pending }) =>
    pending.some(({ to }) => to.kind === 'row')
  )
  const start = { written: NOTHING, rows: new Map<number, RecordKey>() }
  return Effect.reduce(
    sets,
    () => start,
    (done, set) =>
      Effect.map(
        writer.add(
          set.map((row) => settledFields(row, { rows: done.rows, names })),
          named
        ),
        (answer) => ({
          written: {
            created: done.written.created + answer.created,
            updated: done.written.updated + answer.updated,
            ids: [],
          },
          rows: new Map([
            ...done.rows,
            ...answer.ids.map((id, index) => [set[index]?.row ?? -1, id] as const),
          ]),
        })
      )
  )
}

const writePlan = <AddE, AddR, FillE, FillR>(
  context: ImportContext,
  plan: ImportPlan,
  writer: ImportWriter<AddE, AddR, FillE, FillR>
) =>
  Effect.gen(function* () {
    const names: Ids =
      plan.newNames.length === 0 ? new Map() : yield* addNames(context, plan.newNames)
    const { written, rows } = yield* addRows(plan, names, writer)
    const records = plan.completed.map((row: PlannedRow) => ({
      id: row.id ?? '',
      fields: settledFields(row, { rows, names }),
    }))
    const { updated } = records.length === 0 ? NOTHING : yield* writer.complete(records)
    return { created: written.created, updated: written.updated + updated }
  })

/** Whether a plan makes more than one write, which must then be stored together. */
const writesTwice = ({ newNames, added, completed, depth }: ImportPlan): boolean =>
  newNames.length > 0 ||
  (added.length > 0 && completed.length > 0) ||
  added.some(({ row }) => (depth.get(row) ?? 0) > 0)

/**
 * Import some rows as the person importing. A name the linked table refuses to
 * add ties its rows to nothing, and is reported: the rows still land.
 */
export const importRows = <AddE, AddR, FillE, FillR>(
  context: ImportContext,
  request: ImportRequest,
  writer: ImportWriter<AddE, AddR, FillE, FillR>
) => {
  const attempt = (addsNames: boolean) =>
    Effect.gen(function* () {
      const { plan } = yield* planImportOf(context, { ...request, addsNames })
      const write = writePlan(context, plan, writer)
      const written = yield* writesTwice(plan)
        ? Effect.flatMap(RecordWriteUnit, (unit) =>
            unit.inOneTransaction(context.reader.session.userId, write)
          )
        : write
      return { ...written, plan }
    })
  return attempt(true).pipe(
    Effect.catchIf(isNamesRefused, ({ cause }) =>
      Effect.flatMap(
        Effect.sync(() =>
          logWarning('[tables] an import could not add the records its file names', {
            'table.name': context.tableName,
            reason: Predicate.hasProperty(cause, '_tag') ? String(cause._tag) : 'unknown',
          })
        ),
        () => attempt(false)
      )
    ),
    Effect.withSpan('tables.import-rows', {
      attributes: { 'table.name': context.tableName, rows: request.rows.length },
    })
  )
}
