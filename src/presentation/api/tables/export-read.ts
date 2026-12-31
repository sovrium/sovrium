/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one read behind every records export: the download (`GET …/export`), a
 * view published as a feed (`…/views/:view/feed.csv`) and a view emailed as a
 * file (`POST …/export/email`). Each names WHO reads (a signed-in caller, or a
 * feed's `readAs` account) and, optionally, a view; the gates, the row rule,
 * the field permissions, the masks and the withheld columns are then the same
 * for all three, so a feed or an attachment can never hold a cell its reader's
 * own export would not.
 *
 * A view narrows the read as its records route does: its filters come first
 * (each condition naming the reader read as hers), its sort is the order, and
 * its `fields` are the columns, in its order.
 */

import { Effect } from 'effect'
import { createListRecordsProgram } from '@/application/use-cases/tables/list-records-program'
import {
  organizationConditionOf,
  organizationNamesOf,
} from '@/application/use-cases/tables/record-organizations'
import { viewReadAdmits } from '@/application/use-cases/tables/table-operations'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { ORGANIZATION_RECORD_KEY } from '@/domain/models/app/auth/organizations-service'
import { judgeTableExportGrant } from '@/domain/models/app/auth/table-read-grant-service'
import { ALL_LANGUAGES } from '@/domain/models/app/languages/localized-value-service'
import {
  mergeViewFilter,
  viewFiltersForReader,
  viewReader,
  viewSortParam,
} from '@/domain/models/app/tables/views/view-read-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { readerExportColumns } from './export-columns'
import { languageColumnsOf } from './export-language-columns'
import { validateFilterParam } from './field-permission-validation'
import { boundRefusal } from './list-bounds-validation'
import { requestDateClock, withoutMaskedComparisons } from './list-records-filter'
import {
  guardForTable,
  passesTableRoleGate,
  resolveAccessRolesFor,
  type RowLevelGuardContext,
} from './row-level-guard'
import { buildListFilter, mergeFilters, type FilterStructure } from './row-level-read-helpers'
import type { ExportRecord } from './export-cells'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { Context } from 'hono'

/** Who an export reads as: the signed-in caller, or a feed's `readAs` account. */
export interface ExportReader {
  readonly session: UserSession
  readonly userRole: string
  readonly userGroups: readonly string[]
  /**
   * The table passwords a visitor unlocked on a page, for the one export that
   * honours them (the CSV download); absent, the read verdict counts none.
   */
  readonly unlockedReadPasswords?: ReadonlySet<string>
}

type TableView = NonNullable<Table['views']>[number]

/** A caller-supplied condition (`?filterField=`, `?recordIds=`), checked against her field grants. */
export interface ExportFilterClause {
  readonly field: string
  readonly operator: string
  readonly value: unknown
}

/** What one export asks for. */
export interface ExportAsk {
  readonly c: Context
  readonly app: App
  readonly table: Table
  readonly reader: ExportReader
  readonly filter?: { readonly and: readonly ExportFilterClause[] } | undefined
  readonly visibleFields?: readonly string[] | undefined
  readonly view?: TableView | undefined
  /** The organisation staff keep the file to (`organizationConditionOf`); read for nobody else. */
  readonly organization?: string | undefined
  /** At most this many rows; one more is read so a cut can be told apart from an exact fit. */
  readonly maxRows?: number | undefined
  /** Why the caller's own parameters are over their bounds: refused once the gates admit her. */
  readonly overBound?: string | undefined
}

/** The rows and columns one reader's export holds. */
export interface ExportRows {
  readonly table: Table
  readonly records: readonly ExportRecord[]
  readonly tableFieldNames: readonly string[]
  readonly withheld: ReadonlySet<string>
  readonly languages: ReadonlyMap<string, readonly string[]>
  readonly visibleFields?: readonly string[] | undefined
  /** More rows matched than `maxRows`: the export holds the first `maxRows` only. */
  readonly truncated: boolean
  /** The row rule admits the reader no row at all, so nothing was read. */
  readonly admitsNoRow: boolean
  /** How many rows matched for the reader, read and cut alike. */
  readonly matched?: number
}

/**
 * The table's read gate and its `export` permission, for the reader's roles: a
 * refusal answers as a table that does not exist (S1).
 */
const passesExportGate = (
  app: App,
  table: Table,
  reader: ExportReader,
  guard: RowLevelGuardContext | undefined
): boolean => {
  const effectiveRoles =
    guard?.effectiveRoles ?? buildEffectiveRoles(reader.userRole, reader.userGroups)
  const { unlockedReadPasswords } = reader
  const signedOut = isGuestSession(reader.session.userId)
  const caller = guard ?? { effectiveRoles, allTables: app, signedOut }
  const reads = passesTableRoleGate(table, 'read', { ...caller, unlockedReadPasswords })
  const exporter = { effectiveRoles, signedOut, unlockedReadPasswords }
  return reads && judgeTableExportGrant(table, exporter, app)._tag === 'Allowed'
}

/** Whether the view admits the reader, as its own records route judges it. */
const viewAdmits = (ask: ExportAsk) =>
  Effect.gen(function* () {
    const { app, table, view, reader } = ask
    if (view === undefined) return true
    const accessRoles = yield* resolveAccessRolesFor(reader.session, [table])
    return viewReadAdmits(app, table, view, {
      role: reader.userRole,
      groups: reader.userGroups,
      accessRoles,
      anonymous: isGuestSession(reader.session.userId),
    })
  })

/** The view's filters read as the reader's, then the caller's own conditions behind them. */
const conditionsOf = (ask: ExportAsk): FilterStructure => {
  const { app, table, reader, view } = ask
  const own = withoutMaskedComparisons(app, table.name, reader, ask.filter) as FilterStructure
  if (view === undefined) return own
  const facts = viewReader(
    reader.session.userId,
    reader.userRole,
    isGuestSession(reader.session.userId)
  )
  return mergeViewFilter(
    viewFiltersForReader(view.filters, facts, requestDateClock(ask.c), table, app.tables),
    own as { readonly and: readonly never[] } | undefined
  ) as FilterStructure
}

/** The columns a view names, when it names any. */
const viewColumns = (ask: ExportAsk): readonly string[] | undefined =>
  ask.view?.fields !== undefined && ask.view.fields.length > 0 ? ask.view.fields : ask.visibleFields

/**
 * Every gate one export clears, in order: the table's read and `export`
 * grants, the view's own grant, the bounds of the caller's own parameters
 * (after the grants, so a bound never confirms a table exists), then the field
 * check on a caller-supplied filter. A `Response` refuses; `undefined` lets the
 * read through.
 */
const exportGate = (ask: ExportAsk, guard: RowLevelGuardContext | undefined) =>
  Effect.gen(function* () {
    const { c, app, table, reader } = ask
    if (!passesExportGate(app, table, reader, guard)) return notFound(c)
    if (!(yield* viewAdmits(ask))) return notFound(c)
    if (ask.overBound !== undefined) return boundRefusal(c, ask.overBound)
    return validateFilterParam(ask.filter, {
      app,
      tableName: table.name,
      userRole: reader.userRole,
      userGroups: reader.userGroups,
      c,
    })
  })

/** The records the reader's export holds, at most `maxRows` (one more read to tell a cut). */
const listExportRecords = (ask: ExportAsk, filter: FilterStructure) => {
  const { app, table, reader } = ask
  const sort = ask.view === undefined ? undefined : viewSortParam(ask.view.sorts)
  return Effect.result(
    createListRecordsProgram({
      session: reader.session,
      tableName: table.name,
      app,
      userRole: reader.userRole,
      userGroups: reader.userGroups,
      filter,
      ...(sort === undefined ? {} : { sort, sortByOptionOrder: true }),
      // A file keeps every language of a translatable field; a link's name is
      // one cell, so it is read in the app's default language.
      language: ALL_LANGUAGES,
      limit: ask.maxRows === undefined ? Number.MAX_SAFE_INTEGER : ask.maxRows + 1,
    })
  )
}

/**
 * The records as staff's file names their organisation: its name in the column
 * that otherwise holds its id, and nothing once it is erased. The records as
 * they are for anyone else.
 */
const namedByOrganization = (tableName: string, records: readonly ExportRecord[]) =>
  Effect.map(organizationNamesOf(tableName, records), (names) =>
    names === undefined
      ? records
      : records.map((record) => {
          const id = record.fields[ORGANIZATION_RECORD_KEY]
          if (typeof id !== 'string') return record
          return {
            ...record,
            fields: { ...record.fields, [ORGANIZATION_RECORD_KEY]: names[id] ?? '' },
          }
        })
  )

/** The row guard an export was admitted with, handed from its gate to its read. */
export interface AdmittedExport {
  readonly guard: RowLevelGuardContext | undefined
}

/**
 * Gate one export without reading a row: a `Response` when a gate refuses
 * (404, or the field-permission answer to a filter on a field the reader may
 * not read), else what its read needs. A caller that must count something
 * between the gate and the read (an emailed view's reservation) splits here.
 */
export const gateExport = Effect.fn('tables.gate-export')(function* (ask: ExportAsk) {
  const guard = yield* guardForTable(ask.reader.session, ask.reader, ask.table, ask.app)
  const refused = yield* exportGate(ask, guard)
  return refused ?? ({ guard } satisfies AdmittedExport)
})

/** Read one export {@link gateExport} admitted: the rows and columns the reader's export holds. */
export const readAdmittedExportRows = Effect.fn('tables.read-admitted-export-rows')(function* (
  ask: ExportAsk,
  admitted: AdmittedExport
) {
  const { c, app, table, reader } = ask
  const { guard } = admitted

  // Column NAMES are a read surface too: an empty export emits this list as
  // its header, and a populated one takes its column ORDER from it.
  const role = { session: reader.session, role: reader.userRole, groups: reader.userGroups }
  const { withheld, tableFieldNames } = yield* readerExportColumns(app, table, role)
  const languages = languageColumnsOf(app, table.name)
  const shape = { table, tableFieldNames, withheld, languages, visibleFields: viewColumns(ask) }

  const whose = yield* organizationConditionOf(table.name, ask.organization)
  const asked = mergeFilters(conditionsOf(ask), whose && { and: [whose] })
  const finalFilter = buildListFilter(table, guard, undefined, asked)
  if (finalFilter === 'empty' || finalFilter === 'reject') {
    return {
      ...shape,
      records: [],
      truncated: false,
      admitsNoRow: true,
      matched: 0,
    } satisfies ExportRows
  }
  const either = yield* listExportRecords(ask, finalFilter)
  // A table whose reader may read no field fails the list as a table that
  // does not exist, and the export answers it as such.
  if (either._tag === 'Failure') return toErrorResponse(c, either.failure)
  const all = either.success.records as readonly ExportRecord[]
  const truncated = ask.maxRows !== undefined && all.length > ask.maxRows
  const kept = truncated ? all.slice(0, ask.maxRows) : all
  const records = yield* namedByOrganization(table.name, kept)
  const matched = Math.max(either.success.pagination?.total ?? all.length, all.length)
  return { ...shape, records, truncated, admitsNoRow: false, matched } satisfies ExportRows
})

/**
 * Gate and read one export: a `Response` when a gate refuses (404, or the
 * field-permission answer to a filter on a field the reader may not read),
 * else the rows and columns the reader's export holds.
 */
export const readExportRows = Effect.fn('tables.read-export-rows')(function* (ask: ExportAsk) {
  const admitted = yield* gateExport(ask)
  if (admitted instanceof Response) return admitted
  return yield* readAdmittedExportRows(ask, admitted)
})
