/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which rows of a table a reader may be answered with, asked of the database:
 * the records read gate for her (`callerReadScope`), whose row-level read rule
 * is ANDed onto the read in SQL — over the live rows only ({@link readScopeOf})
 * — and only over the rows the records list admits her (`admittedRowsOf`, the
 * list's own answer, `readerRowsOf`). For an agent answering a person, the rows
 * both row rules admit.
 *
 * One scope, read three ways: as a `readScope` a read carries
 * ({@link readScopeOf}), narrowed to a list of ids ({@link narrowToIds}), and
 * as the ids among a list the reader may be answered with
 * ({@link readableIdsAmong}). The chat reads, its tools, its write gate and the
 * read-back of RAG hits all ask it here.
 */

import { Effect } from 'effect'
import { listDynamicRecords } from '@/application/use-cases/ai/dynamic-record-query'
import {
  buildGuestSession,
  buildSyntheticSession,
} from '@/application/use-cases/automations/build-guest-session'
import { INTRINSIC_DELETED_AT_COLUMN } from '@/domain/models/app/tables/system-fields'
import { logError } from '@/infrastructure/logging/logger'
import { callerReadScope } from './caller-read-authority'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilterNode,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { ReaderRows } from '@/application/use-cases/tables/row-read-admission'
import type { App, Table } from '@/domain/models/app'
import type { RowReadAdmission } from '@/domain/models/app/tables/row-read-admission-service'

/**
 * The rows of one table a reader may be answered with:
 *
 *  - `refused` — the records API would not let the reader read the table;
 *  - `all` — no row-level rule narrows the reader;
 *  - `nothing` — the rule admits no row;
 *  - `scoped` — the rule's SQL clause, to AND onto the read.
 */
export type ReaderRowScope =
  | { readonly kind: 'refused' }
  | { readonly kind: 'all' }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'scoped'; readonly clause: QueryFilterNode }

/** Who reads: the parts of a reader the row scope is asked about. */
export interface RowScopeReader {
  readonly role: string
  readonly groups: readonly string[]
  /** The signed-in user the records gate judges rows for; absent for no one. */
  readonly userId?: string | undefined
  /** True for a declared agent, which reads under its declared role. */
  readonly agent?: boolean | undefined
  /** The person a declared agent answers: the scope is what BOTH may read. */
  readonly answering?: RowScopeReader | undefined
}

/**
 * The rows of a table the records list admits a reader (`readerRowsOf`), or
 * `undefined` when no list narrows her. Handed in, so a caller that keeps one
 * answer per reader and table (a chat turn) asks it once.
 */
export type AdmittedRowsOf = (
  app: App | undefined,
  tableName: string,
  reader: RowScopeReader
) => Effect.Effect<ReaderRows | undefined, never, DataSourceRepository>

/** What judging a reader's rows needs from the server. */
export type ReaderRowScopeRequirements = AuthRepository | DataSourceRepository | TableRepository

/**
 * The rows of `tableName` `reader` may be answered with (see above): for an
 * agent answering a person, the rows both row rules admit.
 */
export const readerRowScope = (
  app: App | undefined,
  reader: RowScopeReader,
  tableName: string,
  admittedRowsOf: AdmittedRowsOf
): Effect.Effect<ReaderRowScope, never, ReaderRowScopeRequirements> =>
  Effect.gen(function* () {
    const own = yield* ownRowScope(app, tableName, reader, admittedRowsOf)
    if (reader.answering === undefined || own.kind === 'refused' || own.kind === 'nothing') {
      return own
    }
    const theirs = yield* readerRowScope(app, reader.answering, tableName, admittedRowsOf)
    return intersectRowScopes(own, theirs)
  }).pipe(Effect.withSpan('tables.reader-row-scope', { attributes: { 'table.name': tableName } }))

/** The rows two readers may BOTH read: a refusal or an empty side wins, clauses AND. */
const intersectRowScopes = (left: ReaderRowScope, right: ReaderRowScope): ReaderRowScope => {
  if (left.kind === 'refused' || right.kind === 'refused') return { kind: 'refused' }
  if (left.kind === 'nothing' || right.kind === 'nothing') return { kind: 'nothing' }
  if (left.kind === 'all') return right
  if (right.kind === 'all') return left
  return { kind: 'scoped', clause: { and: [left.clause, right.clause] } }
}

/**
 * The rows of `tableName` `reader` alone may read: those her row-level rule
 * admits, narrowed to those the records list admits her (`admittedRowsOf`).
 */
const ownRowScope = (
  app: App | undefined,
  tableName: string,
  reader: RowScopeReader,
  admittedRowsOf: AdmittedRowsOf
): Effect.Effect<ReaderRowScope, never, ReaderRowScopeRequirements> =>
  Effect.gen(function* () {
    const ruled = yield* ruledRowScope(app, tableName, reader)
    if (ruled.kind === 'refused' || ruled.kind === 'nothing') return ruled
    const rows = yield* admittedRowsOf(app, tableName, reader)
    return rows === undefined ? ruled : intersectRowScopes(ruled, admittedRowScope(rows.admission))
  })

/** The rows the records list admits, as a row scope: admitting none refuses the table. */
const admittedRowScope = (admission: RowReadAdmission): ReaderRowScope => {
  if (admission.kind === 'every-row') return { kind: 'all' }
  if (admission.kind === 'no-row') return { kind: 'refused' }
  return { kind: 'scoped', clause: { field: 'id', operator: 'in', value: admission.ids } }
}

/**
 * The rows `reader`'s row-level rule admits her, by the records read gate for her
 * session or the guest one (see above); an unreadable scope refuses, logged (E6).
 */
const ruledRowScope = (
  app: App | undefined,
  tableName: string,
  reader: RowScopeReader
): Effect.Effect<ReaderRowScope, never, ReaderRowScopeRequirements> =>
  Effect.gen(function* () {
    const table = app?.tables?.find((candidate) => candidate.name === tableName)
    if (app === undefined || table === undefined || unruledFor(table, reader))
      return { kind: 'all' }
    const session =
      reader.userId === undefined ? buildGuestSession() : buildSyntheticSession(reader.userId)
    const scope = yield* callerReadScope(app, session, tableName).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          logError('[ai-chat] reading the caller read scope failed; refusing the table', cause, {
            table: tableName,
          })
          return undefined
        })
      )
    )
    if (scope === undefined) return { kind: 'refused' }
    if (scope.clause === undefined) return { kind: 'all' }
    return scope.clause === 'nothing'
      ? { kind: 'nothing' }
      : { kind: 'scoped', clause: scope.clause }
  })

/** A reader with no user whom no rule narrows: a declared agent, or any on a table with none. */
const unruledFor = (table: Table, reader: RowScopeReader): boolean =>
  reader.userId === undefined &&
  (reader.agent === true || table.rowLevelPermissions?.read?.when === undefined)

/**
 * A live row: not in the trash. The records API reads no row whose
 * `deleted_at` is set (every table the engine creates carries the column), so
 * neither does a read under a row scope.
 */
const LIVE_ROW: QueryFilterNode = {
  field: INTRINSIC_DELETED_AT_COLUMN,
  operator: 'isNull',
  value: undefined,
}

/**
 * The `readScope` a dynamic read carries: the live rows, narrowed by the
 * row-level rule for a `scoped` scope. A `nothing` or `refused` scope reads no
 * row, and its callers answer without a query.
 */
export const readScopeOf = (scope: ReaderRowScope): { readonly readScope?: QueryFilterNode } => {
  if (scope.kind === 'all') return { readScope: LIVE_ROW }
  if (scope.kind === 'scoped') return { readScope: { and: [LIVE_ROW, scope.clause] } }
  return {}
}

/**
 * `scope` narrowed to the rows `ids` names; no narrowing without a list, and
 * an empty list admits no row.
 */
export const narrowToIds = (
  scope: ReaderRowScope,
  ids: readonly string[] | undefined
): ReaderRowScope => {
  if (ids === undefined || scope.kind === 'refused' || scope.kind === 'nothing') return scope
  if (ids.length === 0) return { kind: 'nothing' }
  const clause = { field: 'id', operator: 'in', value: ids } as const
  return scope.kind === 'all'
    ? { kind: 'scoped', clause }
    : { kind: 'scoped', clause: { and: [scope.clause, clause] } }
}

/**
 * The ids, among `ids`, of the live rows of `tableName` `scope` admits — one
 * read for all of them, none for a `refused` or `nothing` scope. A row that
 * does not come back (hidden by the rule, in the trash, or gone) is not among
 * them. A failed read fails: the caller decides what refusing it means.
 */
export const readableIdsAmong = (
  scope: ReaderRowScope,
  input: { readonly tableName: string; readonly ids: readonly string[] }
) =>
  Effect.gen(function* () {
    if (scope.kind === 'refused' || scope.kind === 'nothing') return new Set<string>()
    const rows = yield* listDynamicRecords({
      table: input.tableName,
      columns: ['id'],
      conditions: [{ column: 'id', operator: 'in', value: input.ids }],
      limit: input.ids.length,
      ...readScopeOf(scope),
    })
    return new Set(rows.map((row) => String(row['id'])))
  }).pipe(
    Effect.withSpan('tables.readable-ids-among', {
      attributes: { 'table.name': input.tableName, 'records.count': input.ids.length },
    })
  )
