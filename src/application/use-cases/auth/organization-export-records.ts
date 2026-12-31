/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records an export of one organisation reads: page after page, as its
 * owner reads them on the records API, or as the operator, who reads them all.
 * An owner's export holds no field, no row and no table her own reading would
 * not give her, a table she may not export included.
 */

import { Effect, Option, Stream } from 'effect'
import {
  OrganizationExportRepository,
  type ExportedChange,
  type ExportedComment,
} from '@/application/ports/repositories/auth/organization-export-repository'
import {
  listRecordsAsCaller,
  synthesizeCallerSession,
  type CallerRowFilter,
} from '@/application/use-cases/tables/list-records-as-caller'
import { loadCallerIdentity } from '@/application/use-cases/tables/permissions/caller-write-authority'
import { buildReadListFilter } from '@/application/use-cases/tables/permissions/row-level-read-filter'
import {
  hasExportPermissionForRoles,
  hasReadPermissionForCaller,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { commentTableKeysOf } from '@/domain/models/app/tables/comment-address-service'
import { filterChangesReadableByAny } from '@/domain/models/app/tables/field-read-filter-service'
import { servedEntryChanges } from '@/domain/models/app/tables/record-version-service'
import type { App, Table } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/** Who exports: an owner, by her account, or the operator at the shell beside the database. */
export type ExportingPerson =
  { readonly kind: 'owner'; readonly userId: string } | { readonly kind: 'operator' }

/** How one table is read for whoever exports. */
interface TableReader {
  readonly userId: string | undefined
  readonly role: string
  readonly groups: readonly string[]
  readonly rowFilter: CallerRowFilter
  readonly everything: boolean
}

const EXPORT_SESSION_LABEL = { id: 'organization-export', token: 'organization-export' }

/** The operator reads as an administrator does, of the one organisation the reach names. */
const OPERATOR: TableReader = {
  userId: undefined,
  role: 'admin',
  groups: [],
  rowFilter: undefined,
  everything: true,
}

/** How `person` reads `table`; `undefined` when nothing of it is hers to export. */
const readerOf = Effect.fnUntraced(function* (app: App, table: Table, person: ExportingPerson) {
  if (person.kind === 'operator') return OPERATOR
  const identity = yield* loadCallerIdentity(app, person.userId, table)
  if (identity === undefined) return undefined
  const { effectiveRoles, role, groups } = identity
  const reads = hasReadPermissionForCaller(table, { effectiveRoles, signedOut: false }, app)
  if (!reads || !hasExportPermissionForRoles(table, effectiveRoles, app)) return undefined
  const rowFilter = buildReadListFilter(table, identity.ctx)
  if (rowFilter === 'empty' || rowFilter === 'reject') return undefined
  const reader: TableReader = { userId: person.userId, role, groups, rowFilter, everything: false }
  return reader
})

/** One record, with what stands on it. */
export interface ExportedRecord {
  readonly record: TransformedRecord
  readonly comments: readonly ExportedComment[]
  readonly history: readonly ExportedChange[]
}

/** Records of one table read together, and whether every file they name goes with them. */
export interface ExportedPage {
  readonly table: Table
  readonly everyFile: boolean
  readonly records: readonly ExportedRecord[]
}

/** What the page of records after `last` is asked by: past its id, or by count where ids are the app's own. */
const pageAfter = (table: Table, last: string | undefined, read: number, size: number) => {
  if (table.primaryKey !== undefined) return { offset: read, limit: size }
  const clauses = last === undefined ? [] : [{ field: 'id', operator: 'greaterThan', value: last }]
  return { clauses, limit: size }
}

/** What stands on `records`, as `reader` may read it: approved comments, and values of her fields. */
const withWhatStandsOn = Effect.fnUntraced(function* (
  app: App,
  table: Table,
  reader: TableReader,
  records: readonly TransformedRecord[]
) {
  const beside = yield* OrganizationExportRepository
  const asked = {
    tableName: table.name,
    tableKeys: commentTableKeysOf(table),
    recordIds: records.map(({ id }) => String(id)),
  }
  const comments = Map.groupBy(yield* beside.commentsOf(asked), ({ recordId }) => recordId)
  const history = Map.groupBy(yield* beside.historyOf(asked), ({ recordId }) => recordId)
  const callers = [{ role: reader.role, groups: reader.groups }]
  const scope = { app, tableName: table.name }
  return records.map((record): ExportedRecord => ({
    record,
    comments: (comments.get(String(record.id)) ?? []).filter(
      ({ status }) => reader.everything || status === 'approved'
    ),
    history: (history.get(String(record.id)) ?? []).map((entry) => ({
      ...entry,
      changes: filterChangesReadableByAny({
        ...scope,
        callers,
        changes: servedEntryChanges(entry.changes, scope).changes,
      }),
    })),
  }))
})

/** The records of `table` whoever exports may take, `size` at a time; none when it is not hers. */
export const exportedPagesOf = (app: App, table: Table, person: ExportingPerson, size: number) =>
  Stream.unwrap(
    Effect.map(readerOf(app, table, person), (reader) => {
      if (reader === undefined) return Stream.empty
      const session = synthesizeCallerSession(reader.userId, EXPORT_SESSION_LABEL)
      return Stream.paginate({ last: undefined as string | undefined, read: 0 }, ({ last, read }) =>
        Effect.gen(function* () {
          const page = yield* listRecordsAsCaller({
            app,
            tableName: table.name,
            session,
            role: reader.role,
            groups: reader.groups,
            rowFilter: reader.rowFilter,
            sort: 'id:asc',
            ...pageAfter(table, last, read, size),
          }).pipe(Effect.catchTag('NotFoundError', () => Effect.void))
          const records = page?.records ?? []
          const told: ExportedPage = {
            table,
            everyFile: reader.everything,
            records: yield* withWhatStandsOn(app, table, reader, records),
          }
          const next = { last: records.at(-1)?.id, read: read + records.length }
          return [
            records.length === 0 ? [] : [told],
            records.length < size ? Option.none() : Option.some(next),
          ] as const
        })
      )
    })
  ).pipe(Stream.withSpan('auth.organization-export-table'))
