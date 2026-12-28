/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records a table's `dateDependencies` move when a write changes a
 * record's end: the update, then every move it causes, as ONE transaction.
 *
 * The moves are the table's rule, made with the app's authority as a formula
 * is: they reach records the writer may not read or update, and no permission
 * of hers judges them. Each one is an ordinary update (`updateRecordVia`), so
 * the moved record's business rules apply, its history entry is attributed to
 * the writer, and its automations, webhook deliveries and realtime notices
 * start once everything committed, in the order of the moves. Each
 * notice reaches each reader through her own read filter, as any update's
 * does.
 *
 * What the writer is told: her own record, as she may read it, and nothing of
 * the moves. Neither the answer nor a refusal names, counts or dates a moved
 * record; a move a business rule refuses refuses the whole write with one
 * fixed sentence naming neither the record nor the rule.
 *
 * Cost: on a table that declares no dependency, or a write that does not
 * name the end field, nothing at all. Otherwise one read of the written
 * records' ends before the write and one after it; only when one of them
 * changed, one read of the table's ids, dates and links, planned in memory.
 */

import { Effect } from 'effect'
import { insideWriteUnit } from '@/application/ports/contracts/after-commit'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { NAMES_NO_FILE } from '@/application/use-cases/buckets/files-named-by'
import { DateDependencyLimitError } from '@/domain/errors'
import {
  asMoveRefusal,
  DATE_DEPENDENCY_LIMIT_REFUSAL,
  instantOf,
  planDateMoves,
  storedValueOf,
  type DateDependencyKind,
  type DateDependencyRule,
  type DependentRow,
} from '@/domain/models/app/tables/date-dependency-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { getManyToManyFieldSpecs, linkReadOf } from './many-to-many-fields'
import { engineMergesAiBaseline } from './record-create-orchestration'
import { updateRecordVia, type RecordUpdateInput } from './record-update-orchestration'
import type { TriggerRecordEventInput } from '@/application/use-cases/automations/trigger-record-event'
import type { App } from '@/domain/models/app'
import type { TableDateDependencies } from '@/domain/models/app/tables/date-dependencies'

/** A table's dependency, with the kind of its two fields resolved. */
interface ResolvedDependency {
  readonly config: TableDateDependencies
  readonly rule: DateDependencyRule
  readonly manyToMany: boolean
}

/** The dependency of `tableName` a write changing `fields` triggers, if any. */
const triggeredDependency = (
  app: App,
  tableName: string,
  fields: Readonly<Record<string, unknown>>
): ResolvedDependency | undefined => {
  const table = findTableByName(app.tables, tableName)
  const config = table?.dateDependencies
  if (table === undefined || config === undefined || !Object.hasOwn(fields, config.end)) {
    return undefined
  }
  const fieldOf = (name: string) =>
    table.fields.find((field) => field.name === name) as
      { readonly type: string; readonly relationType?: unknown } | undefined
  const kind: DateDependencyKind = fieldOf(config.start)?.type === 'datetime' ? 'datetime' : 'date'
  return {
    config,
    rule: { kind, mode: config.mode ?? 'push', gap: config.gap ?? 0 },
    manyToMany: fieldOf(config.predecessors)?.relationType === 'many-to-many',
  }
}

/** The predecessors of every record, read from the links of a many-to-many field with no id list. */
const linkedPredecessors = (app: App, tableName: string, field: string) =>
  Effect.gen(function* () {
    const specs = getManyToManyFieldSpecs(app.tables, tableName).filter(
      (spec) => spec.fieldName === field
    )
    if (specs.length === 0) return {}
    return yield* (yield* TableRepository).readManyToMany({
      sourceTable: tableName,
      sourceIds: 'every',
      fields: specs.map(linkReadOf),
    })
  })

/**
 * The table's records as the planner reads them: their id, dates and
 * predecessors' ids, and nothing else.
 */
const dependentRows = (app: App, tableName: string, dependency: ResolvedDependency) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const { config, rule } = dependency
    const rows = yield* repo.listRecords({
      session: buildSystemSession(),
      tableName,
      columns: [
        'id',
        config.start,
        config.end,
        ...(dependency.manyToMany ? [] : [config.predecessors]),
      ],
    })
    const links = dependency.manyToMany
      ? yield* linkedPredecessors(app, tableName, config.predecessors)
      : {}
    return rows.map((row): DependentRow => {
      const id = String(row['id'])
      const held = dependency.manyToMany
        ? links[id]?.[config.predecessors]
        : row[config.predecessors]
      const predecessors = (Array.isArray(held) ? held : [held])
        .filter((value) => value !== null && value !== undefined && value !== '')
        .map(String)
      return {
        id,
        start: instantOf(row[config.start], rule.kind),
        end: instantOf(row[config.end], rule.kind),
        predecessors,
      }
    })
  })

/** The ends the written records hold, by id: read before the write, and again after it. */
const endsOf = (tableName: string, ids: readonly string[], dependency: ResolvedDependency) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const rows = yield* repo.listRecords({
      session: buildSystemSession(),
      tableName,
      filter: { and: [{ field: 'id', operator: 'in', value: [...ids] }] },
      columns: ['id', dependency.config.end],
    })
    return new Map(
      rows.map(
        (row) =>
          [String(row['id']), instantOf(row[dependency.config.end], dependency.rule.kind)] as const
      )
    )
  })

/** Who the moves are written as, and how. */
interface MoveWriter {
  readonly app: App
  readonly tableName: string
  readonly session: RecordUpdateInput['session']
  readonly requester?: RecordUpdateInput['requester']
  readonly deliveryMode?: RecordUpdateInput['deliveryMode']
  /** Absent, the engine answers (`engineMergesAiBaseline`), as a road leaving it out is answered. */
  readonly isSqlite?: boolean
}

/**
 * The moves a write of `ids` causes, made after it in the same transaction:
 * planned on the table as it now stands, refused whole past the ceiling, each
 * made through the ordinary update.
 */
const moveDependents = <RA>(
  writer: MoveWriter,
  written: {
    readonly ids: readonly string[]
    readonly before: ReadonlyMap<string, number | undefined>
  },
  dependency: ResolvedDependency,
  dispatchAutomations: (event: TriggerRecordEventInput) => Effect.Effect<void, never, RA>
) =>
  Effect.gen(function* () {
    const { app, tableName } = writer
    const { config, rule } = dependency
    const endAfter = yield* endsOf(tableName, written.ids, dependency)
    // No written record's end changed: nothing can move, and nothing more is read.
    if (written.ids.every((id) => endAfter.get(id) === written.before.get(id))) return
    const rows = yield* dependentRows(app, tableName, dependency)
    const isSqlite = writer.isSqlite ?? (yield* engineMergesAiBaseline)
    const plan = planDateMoves(
      rows,
      written.ids.map((id) => ({
        id,
        endBefore: written.before.get(id),
        endAfter: endAfter.get(id),
      })),
      rule
    )
    if (plan.kind === 'too-many') {
      return yield* Effect.fail(new DateDependencyLimitError(DATE_DEPENDENCY_LIMIT_REFUSAL))
    }
    yield* Effect.forEach(
      plan.moves,
      (move) =>
        updateRecordVia(
          {
            ...{ session: writer.session, app, tableName, recordId: move.id },
            fields: {
              [config.start]: storedValueOf(move.start, rule.kind),
              [config.end]: storedValueOf(move.end, rule.kind),
            },
            // A move changes two dates: no stored file is named or replaced.
            ...{ filesNamedBy: NAMES_NO_FILE, replacedFiles: 'keep' },
            isSqlite,
            ...(writer.requester === undefined ? {} : { requester: writer.requester }),
            ...(writer.deliveryMode === undefined ? {} : { deliveryMode: writer.deliveryMode }),
          },
          dispatchAutomations
        ).pipe(Effect.mapError(asMoveRefusal)),
      { discard: true }
    )
  })

/** `body` as one transaction, joining the enclosing one when there is one. */
const asOneWrite = <A, E, R>(author: string, body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    if (yield* insideWriteUnit) return yield* body
    return yield* Effect.flatMap(RecordWriteUnit, (unit) => unit.inOneTransaction(author, body))
  })

/**
 * {@link updateRecordVia}, followed by the moves its table's date dependency
 * causes, all as one transaction. The answer is the update's own.
 */
export const updateRecordWithDependencies = <RA>(
  input: RecordUpdateInput,
  dispatchAutomations: (event: TriggerRecordEventInput) => Effect.Effect<void, never, RA>
) => {
  const { app, tableName } = input
  const dependency = triggeredDependency(app, tableName, input.fields)
  if (dependency === undefined) return updateRecordVia(input, dispatchAutomations)
  const ids = [String(input.recordId)]
  return asOneWrite(
    input.session.userId,
    Effect.gen(function* () {
      const before = yield* endsOf(tableName, ids, dependency)
      const updated = yield* updateRecordVia(input, dispatchAutomations)
      yield* moveDependents(input, { ids, before }, dependency, dispatchAutomations)
      return updated
    })
  ).pipe(Effect.withSpan('tables.update-record-with-dependencies', { attributes: { tableName } }))
}

/**
 * An update of several records (`write`), followed by the moves its table's date dependency
 * causes from every record it changed the end of, all as one transaction.
 */
export const withBatchDependencyMoves = <A, E, R, RA>(
  input: MoveWriter & {
    readonly records: readonly {
      readonly id: string
      readonly fields: Readonly<Record<string, unknown>>
    }[]
  },
  write: Effect.Effect<A, E, R>,
  dispatchAutomations: (event: TriggerRecordEventInput) => Effect.Effect<void, never, RA>
) => {
  const { app, tableName } = input
  const changed = input.records.filter(
    (record) => triggeredDependency(app, tableName, record.fields) !== undefined
  )
  const dependency =
    changed[0] === undefined ? undefined : triggeredDependency(app, tableName, changed[0].fields)
  if (dependency === undefined) return write
  const ids = changed.map((record) => String(record.id))
  return asOneWrite(
    input.session.userId,
    Effect.gen(function* () {
      const before = yield* endsOf(tableName, ids, dependency)
      const written = yield* write
      yield* moveDependents(input, { ids, before }, dependency, dispatchAutomations)
      return written
    })
  ).pipe(Effect.withSpan('tables.batch-update-with-dependencies', { attributes: { tableName } }))
}
