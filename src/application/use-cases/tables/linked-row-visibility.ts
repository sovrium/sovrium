/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which linked rows a reader may see through a many-to-many field.
 *
 * A many-to-many field lists the keys of rows in ANOTHER table, and that table
 * has its own row-level read rule. Handing a reader every linked key would
 * confirm that rows they may not read exist, and how they are keyed — and the
 * relationship labels built from those keys would name them. So each link list
 * is narrowed to the rows the related table's `read.when` admits for this
 * reader, the same rule a direct read of those rows applies.
 *
 * The narrowing is a single `id IN (…)` read of the linked rows per related
 * table, judged in memory by the shared domain evaluator; a related table with
 * no read rule, or an unrestricted reader, costs nothing.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  countedRowsOf,
  uncountedTablesIn,
  withCountedRows,
  type CountedRows,
} from '@/domain/models/app/tables/linked-presence-filter-service'
import {
  linkedIdsByRelatedTable,
  withReadableLinkedIds,
} from '@/domain/models/app/tables/linked-records-filter-service'
import { isRecordKeyShaped } from '@/domain/models/app/tables/record-id-service'
import { rowReadClauseOf } from '@/domain/models/app/tables/row-level-rule-projection-service'
import { rowPassesRule } from '@/domain/models/app/tables/row-level-write-decision-service'
import { admitsRow } from '@/domain/models/app/tables/row-read-admission-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { loadCurrentUserContext, rowRuleScopeOf } from './permissions/row-level-enforcement'
import { readerRowsOf } from './row-read-admission'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'
import type { RelatedReader } from '@/domain/models/app/tables/related-field-read-service'

/** Who is reading: the session that asks and the role it holds. */
export interface LinkReader {
  readonly session: Readonly<UserSession>
  readonly role: string
  /**
   * The groups the reader belongs to (un-prefixed), when the caller resolved
   * them. A table whose read grant names a `group:` is readable through them.
   */
  readonly groups?: readonly string[]
  /**
   * The write runs as the app, though it is judged by her read rules: an
   * automation step a person started. A link `selection` limits the people
   * who pick, so such a write is not held to it.
   */
  readonly writesAsApp?: true
  /**
   * A hosted form's write: the form judged every link it writes before
   * anything was written, with its own authority and the respondent's facts
   * (its option source, the related table's row rule for her, the link's
   * selection), so the write judges none of them again, as an administrator
   * or otherwise. A many-to-many key is still checked to exist.
   */
  readonly judgedByForm?: true
}

/**
 * The reader as the related-value rule asks about her: her role and groups,
 * and whether she is a visitor who is not signed in — decided by her session's
 * identity (the guest sentinel), never by the name of her role.
 */
export const relatedReaderOf = (reader: LinkReader): RelatedReader => ({
  role: reader.role,
  groups: reader.groups,
  signedOut: isGuestSession(reader.session.userId),
})

/** The linked rows of one record, by field name. */
type LinkLists = Readonly<Record<string, readonly (string | number)[]>>

/** Linked rows keyed by source record id, then by field name. */
export type LinkMap = Readonly<Record<string, LinkLists>>

/** Every key the map links to under the given field names. */
const linkedKeys = (linkMap: LinkMap, fieldNames: readonly string[]): readonly string[] => [
  ...new Set(
    Object.values(linkMap).flatMap((lists) =>
      fieldNames.flatMap((name) => (lists[name] ?? []).map(String))
    )
  ),
]

/**
 * The rows among `keys` that `reader` may read in `relatedTable`, keyed by id,
 * or `undefined` when the table imposes no read rule on this reader.
 */
export const readableRows = (
  app: App,
  relatedTable: Table,
  keys: readonly string[],
  reader: LinkReader
): Effect.Effect<
  ReadonlyMap<string, Readonly<Record<string, unknown>>> | undefined,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const rlp = relatedTable.rowLevelPermissions
    if (rlp?.read?.when === undefined) return undefined
    const isUnrestricted = isAdminEquivalent(reader.role, app)
    if (isUnrestricted) return undefined
    if (keys.length === 0) return new Map<string, Readonly<Record<string, unknown>>>()
    const ctx = yield* loadCurrentUserContext(
      { userId: reader.session.userId, role: reader.role, isUnrestricted },
      rlp,
      rowRuleScopeOf(relatedTable, app)
    )
    const repo = yield* TableRepository
    const rows = yield* repo.listRecords({
      session: reader.session,
      tableName: relatedTable.name,
      filter: { and: [{ field: 'id', operator: 'in', value: keys }] },
    })
    return new Map(
      rows
        // Judged as the records API reads the row (SQLite `1`/`0` read as booleans).
        .filter((row) => rowPassesRule(rlp, 'read', readStoredValues(relatedTable, row), ctx))
        .map((row) => [String(row.id), row])
    )
  }).pipe(Effect.withSpan('tables.readable-linked-rows'))

/**
 * The keys among `keys` that `reader` may read in `relatedTable`, or
 * `undefined` when the table imposes no read rule on this reader — its
 * row-level read rule, and the rows she may read a field of
 * (`readerRowsOf`): on a scope table whose fields her role cannot read, the
 * rows a grant admits.
 */
export const readableKeys = (
  app: App,
  relatedTable: Table,
  keys: readonly string[],
  reader: LinkReader
): Effect.Effect<
  ReadonlySet<string> | undefined,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const rows = yield* readableRows(app, relatedTable, keys, reader)
    const { admission } = yield* readerRowsOf(app, relatedTable.name, reader)
    const byRule = rows === undefined ? undefined : [...rows.keys()]
    if (admission.kind === 'every-row') return byRule === undefined ? undefined : new Set(byRule)
    return new Set((byRule ?? keys).filter((key) => admitsRow(admission, key)))
  }).pipe(Effect.withSpan('tables.readable-linked-keys'))

/**
 * The records of `tableName` that count for `reader` when a filter asks
 * whether a record links any: those {@link readableKeys} would keep, asked as a
 * condition of the query rather than of ids it has not read yet.
 */
const countedRowsFor = (app: App, tableName: string, reader: LinkReader) =>
  Effect.gen(function* () {
    const table = findTableByName(app.tables, tableName)
    if (table === undefined) return 'no-row' as const
    const rlp = table.rowLevelPermissions
    const isUnrestricted = isAdminEquivalent(reader.role, app)
    const { admission } = yield* readerRowsOf(app, tableName, reader)
    if (rlp?.read?.when === undefined || isUnrestricted) {
      return countedRowsOf({ kind: 'every-row' }, admission)
    }
    const ctx = yield* loadCurrentUserContext(
      { userId: reader.session.userId, role: reader.role, isUnrestricted },
      rlp,
      rowRuleScopeOf(table, app)
    )
    return countedRowsOf(rowReadClauseOf(rlp, ctx), admission)
  })

/** `filter` with each "has a linked record" condition told which records count for `reader`. */
const withReaderCounts = <F>(app: App, filter: F, reader: LinkReader) =>
  Effect.gen(function* () {
    const tables = uncountedTablesIn(filter)
    if (tables.length === 0) return filter
    const counted = yield* Effect.forEach(tables, (name) =>
      countedRowsFor(app, name, reader).pipe(
        Effect.map((rows): readonly [string, CountedRows] => [name, rows])
      )
    )
    return withCountedRows(filter, new Map(counted))
  })

/**
 * `filter` with each condition on a many-to-many field comparing only the
 * linked records `reader` may read there ({@link readableKeys}, the verdict
 * her read of those links gets): an id of a record the related table's
 * row-level rule keeps from her compares as an id no record holds. One read
 * per related table, none when no condition names one; a related table that
 * cannot be found is judged as hiding every id. A condition asking whether a
 * record links any counts the same records ({@link countedRowsFor}).
 */
export const narrowLinkedRecordIds = <F>(
  app: App,
  asked: F,
  reader: LinkReader
): Effect.Effect<
  F,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const filter = yield* withReaderCounts(app, asked, reader)
    const wanted = linkedIdsByRelatedTable(filter)
    if (wanted.size === 0 || isAdminEquivalent(reader.role, app)) return filter
    const verdicts = yield* Effect.forEach([...wanted], ([name, ids]) => {
      const table = findTableByName(app.tables, name)
      if (table === undefined) return Effect.succeed([name, new Set<string>()] as const)
      // An id no record of the table could hold is read as one no record holds.
      const keys = ids.filter((id) => isRecordKeyShaped(id, table, app.auth?.scopeTables))
      return readableKeys(app, table, keys, reader).pipe(
        Effect.map((readable) => [name, readable] as const)
      )
    })
    return withReadableLinkedIds(filter, new Map(verdicts))
  }).pipe(Effect.withSpan('tables.narrow-linked-record-ids'))

/**
 * `linkMap` with every link the reader may not read removed. Fields whose
 * related table has no read rule pass through untouched.
 */
export const filterReadableLinks = (
  app: App | undefined,
  specs: readonly { readonly fieldName: string; readonly relatedTable: string }[],
  linkMap: LinkMap,
  reader: LinkReader | undefined
): Effect.Effect<
  LinkMap,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (app === undefined || reader === undefined) return linkMap
    const relatedTables = [...new Set(specs.map((spec) => spec.relatedTable))]
    const verdicts = yield* Effect.forEach(relatedTables, (name) => {
      const table = findTableByName(app.tables, name)
      if (table === undefined) return Effect.succeed([name, undefined] as const)
      const fieldNames = specs.filter((s) => s.relatedTable === name).map((s) => s.fieldName)
      return readableKeys(app, table, linkedKeys(linkMap, fieldNames), reader).pipe(
        Effect.map((readable) => [name, readable] as const)
      )
    })
    const readableByTable = new Map(verdicts)
    const relatedOf = new Map(specs.map((spec) => [spec.fieldName, spec.relatedTable]))
    const keep = (fieldName: string, key: string | number): boolean => {
      const readable = readableByTable.get(relatedOf.get(fieldName) ?? '')
      return readable === undefined || readable.has(String(key))
    }
    return Object.fromEntries(
      Object.entries(linkMap).map(([recordId, lists]) => [
        recordId,
        Object.fromEntries(
          Object.entries(lists).map(([fieldName, keys]) => [
            fieldName,
            keys.filter((key) => keep(fieldName, key)),
          ])
        ),
      ])
    )
  }).pipe(Effect.withSpan('tables.filter-readable-links'))
