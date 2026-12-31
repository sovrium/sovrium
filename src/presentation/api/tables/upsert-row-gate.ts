/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The row-level gate of `POST /api/tables/:table/records/upsert`.
 *
 * An upsert is a create and an update behind one verb, and it answers to the rules both
 * of those answer to: the table-level grants, then the table's row-level `read`/`write`
 * rules on every row it merges onto, as a PATCH of that row does.
 *
 * Records are grouped by their merge key and each group's fields merged in
 * order, since the upsert applies them in order to the same row; a record with
 * no merge value is a group of its own, the upsert creating a row for each. A group that
 * matches rows is an update of every one of them, checked the way a batch
 * update is: each row readable and writable as it stands, and still writable
 * as it will be written — any miss refuses the whole request with `404`. A
 * group that matches nothing is a create, checked against `create.when` as a
 * batch create is.
 *
 * A row the caller's row-level `read` rule hides, or that her list of the
 * table does not admit, is never a match ({@link hiddenMergeMatches}): a record matching only hidden rows is a create,
 * answering what a create of it would answer, and the hidden rows are left
 * alone — so neither the counts nor a refusal say that a hidden row holds the
 * key.
 */

import { Effect } from 'effect'
import { rawListRecordsProgram } from '@/application/use-cases/tables/raw-list-program'
import {
  readerListsEveryRow,
  rowsReaderMayNotList,
} from '@/application/use-cases/tables/row-read-admission'
import { sheetColumnsOf } from '@/application/use-cases/tables/sheet-list-summaries'
import { mergeMatchIds } from '@/application/use-cases/tables/upsert-merge-matches'
import { isResolvableColumnName } from '@/domain/models/app/tables/system-fields'
import {
  enforceBulkCreateGate,
  enforceBulkMutationGate,
  guardForTable,
  projectReadPredicateClause,
} from './row-level-guard'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { getTableContext } from '@/presentation/api/runtime/context-helpers'
import type { Context } from 'hono'

type Fields = Readonly<Record<string, unknown>>

/** One merge key's records, merged in order, and the rows it would update. */
interface UpsertTarget {
  readonly fields: Fields
  readonly ids: readonly string[]
}

/** What a record is merged by: a record giving no value there matches nothing, another such one included. */
const mergeKeyOf = (fields: Fields, fieldsToMergeOn: readonly string[], place: number): string => {
  const values = fieldsToMergeOn.map((name) => fields[name] ?? null)
  return JSON.stringify(values.includes(null) ? { place } : values)
}

/** The records grouped by merge key, each group's fields merged in the order they apply. */
const mergedByKey = (
  records: readonly { readonly fields: Fields }[],
  fieldsToMergeOn: readonly string[]
): readonly Fields[] => [
  ...records
    .reduce<ReadonlyMap<string, Fields>>((groups, record, place) => {
      const key = mergeKeyOf(record.fields, fieldsToMergeOn, place)
      return new Map([...groups, [key, { ...(groups.get(key) ?? {}), ...record.fields }]])
    }, new Map())
    .values(),
]

interface UpsertScope {
  readonly c: Context
  readonly app: App
  readonly table: Table | undefined
  readonly tableName: string
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly session: ReturnType<typeof getTableContext>['session']
  readonly fieldsToMergeOn: readonly string[]
}

/** The rows each merge key of `records` matches, every key's matches together. */
const allMergeMatches = (
  tableName: string,
  records: readonly { readonly fields: Fields }[],
  fieldsToMergeOn: readonly string[]
) =>
  Effect.map(
    Effect.forEach(
      mergedByKey(records, fieldsToMergeOn),
      (fields) => mergeMatchIds({ tableName, fields, fieldsToMergeOn }),
      { concurrency: 'unbounded' }
    ),
    (perKey): readonly string[] => [...new Set(perKey.flat())]
  )

/**
 * The ids of the rows the records' merge keys match that the caller may not
 * read: those her row-level `read` rule hides, and those her list of the
 * table does not admit (`callerUnlistedRows`) — to an upsert, rows that do not
 * exist. A caller whose list admits every row costs no further lookup.
 */
export const hiddenMergeMatches = (
  input: UpsertScope & { readonly records: readonly { readonly fields: Fields }[] }
) =>
  Effect.gen(function* () {
    const { app, tableName, session, userRole, userGroups } = input
    const ruleHidden = yield* ruleHiddenMergeMatches(input)
    const reader = { session, role: userRole, groups: userGroups }
    if (readerListsEveryRow(app, tableName, reader)) return ruleHidden
    const matched = yield* allMergeMatches(tableName, input.records, input.fieldsToMergeOn)
    const unlisted = yield* rowsReaderMayNotList(app, tableName, reader, matched)
    return [...new Set([...ruleHidden, ...unlisted])]
  })

/**
 * The ids of the rows the records' merge keys match that the caller's
 * row-level `read` rule hides — none on a table without row-level rules or for
 * a caller they do not narrow. Trashed rows are judged like the others: the
 * rule decides, not the trash. A read that fails hides every match.
 */
const ruleHiddenMergeMatches = (
  input: UpsertScope & { readonly records: readonly { readonly fields: Fields }[] }
) =>
  Effect.gen(function* () {
    const { app, table, tableName, userRole, userGroups, session, fieldsToMergeOn } = input
    if (!table?.rowLevelPermissions) return []
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    if (!guard) return []
    const clause = projectReadPredicateClause(table.rowLevelPermissions, guard.current)
    if (clause === 'bypass' || clause === 'no-rlp') return []
    const matched = yield* allMergeMatches(tableName, input.records, fieldsToMergeOn)
    if (matched.length === 0 || clause === 'empty' || clause === undefined) return matched
    // effect-swallow: a read that fails hides every match.
    const readable = yield* Effect.result(
      rawListRecordsProgram(
        session as UserSession,
        tableName,
        { and: [{ field: 'id', operator: 'in', value: matched }, clause] },
        { includeDeleted: true, omitColumns: sheetColumnsOf(app, tableName) }
      )
    )
    if (readable._tag === 'Failure') return matched
    const visible = new Set(readable.success.map((row) => String(row.id)))
    return matched.filter((id) => !visible.has(id))
  })

/**
 * Refuse an upsert whose writes the caller's row-level rules do not allow, or
 * `undefined` when every create and update it would make is in scope. A table
 * with no row-level rules, and a caller they do not narrow, pass untouched.
 */
export const enforceUpsertRowGate = (
  input: UpsertScope & {
    /** The records as they will be written (fields the role may not write already dropped). */
    readonly records: readonly { readonly fields: Fields }[]
    /** The matched rows the caller's read rule hides ({@link hiddenMergeMatches}). */
    readonly hiddenIds: readonly string[]
  }
) =>
  Effect.gen(function* () {
    const { c, app, table, tableName, userRole, userGroups, session, records, fieldsToMergeOn } =
      input
    const hidden = new Set(input.hiddenIds)
    if (!table?.rowLevelPermissions) return undefined
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    if (!guard) return undefined

    const targets: readonly UpsertTarget[] = yield* Effect.forEach(
      mergedByKey(records, fieldsToMergeOn),
      (fields) =>
        Effect.map(mergeMatchIds({ tableName, fields, fieldsToMergeOn }), (ids) => ({
          fields,
          ids: ids.filter((id) => !hidden.has(id)),
        })),
      { concurrency: 'unbounded' }
    )

    const creates = targets.filter((target) => target.ids.length === 0)
    const createError =
      creates.length === 0
        ? undefined
        : enforceBulkCreateGate({ c, table, guard, records: creates.map((t) => t.fields) })
    if (createError) return createError

    const updates = targets.filter((target) => target.ids.length > 0)
    if (updates.length === 0) return undefined
    return yield* enforceBulkMutationGate({
      c,
      table,
      session,
      tableName,
      ids: updates.flatMap((target) => target.ids),
      guard,
      op: 'write',
      changes: new Map(
        updates.flatMap((target) => target.ids.map((id) => [id, target.fields] as const))
      ),
    })
  })

/**
 * The first merge field that resolves to no column of `table`, or undefined when
 * every one of them does — including when the table itself is unknown, which is
 * the TABLE lookup's verdict to give, not this one's.
 *
 * System columns (`id`, the timestamps, the authorship columns) exist without
 * appearing in `fields[]`, so the shared `isResolvableColumnName` predicate is
 * used rather than a bare `fields[]` lookup — the same predicate both halves of
 * the record-filter field check already share, so the two cannot come to
 * opposite verdicts about one name.
 */
export function unresolvableMergeField(
  table: NonNullable<App['tables']>[number] | undefined,
  fieldsToMergeOn: readonly string[]
): string | undefined {
  if (!table) return undefined
  const declaredFieldNames = new Set(table.fields.map((f) => f.name))
  return fieldsToMergeOn.find((name) => !isResolvableColumnName(declaredFieldNames, name))
}

/**
 * The matched rows the caller's row-level read rule hides — no match for the
 * update check, the row gate and the write alike. A merge field naming no
 * column is never looked up: the permission check answers it.
 */
export const hiddenMatchesOf = (input: Parameters<typeof hiddenMergeMatches>[0]) =>
  unresolvableMergeField(input.table, input.fieldsToMergeOn) === undefined
    ? hiddenMergeMatches(input)
    : Effect.succeed<readonly string[]>([])
