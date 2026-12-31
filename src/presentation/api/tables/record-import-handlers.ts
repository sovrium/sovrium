/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/tables/:tableId/records/import` — the grid's CSV import, one
 * chunk of rows at a time.
 *
 * An import is a named road, not a batch call a script could mark: the access
 * log shows it, the documentation names it, and it is the one road a table's
 * `import: { fireEvents: false }` makes silent — no webhook delivery, no record
 * automation — while every other road writing the same table, the batch and
 * upsert routes included, fires as usual. The live stream still announces the
 * imported rows. The switch is the operator's, in the configuration; nothing in
 * the request can make an import silent.
 *
 * Each strategy writes through the road it stands for, behind that road's own
 * gates: `create` and `skip` are a batch create (`guardBatchCreate`), `overwrite`
 * an upsert on `mergeOn` (`guardUpsert`). Both duplicate checks are judged only
 * over what the caller may read, so neither reveals a record hidden from her:
 * `skip` drops, on the server, the rows whose `mergeOn` value a record she may
 * read already holds; `overwrite` refuses a `mergeOn` she may not read (`404`,
 * whether or not a record holds the value) and counts a record her row-level
 * rule hides as no match, so the row is created instead.
 * The numbers, the days and the tick boxes of the rows are read as the file
 * writes them, and an empty cell as no value, before anything judges them
 * (`read-import-rows.ts`).
 * Answers `{ created, updated, skipped }`.
 */

import { Data, Effect } from 'effect'
import { namedByPerson } from '@/application/use-cases/buckets/files-named-by'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import {
  readImportRows,
  refuseUnreadValues,
} from '@/application/use-cases/tables/import/read-import-rows'
import { importRows } from '@/application/use-cases/tables/import/write-import'
import { rawListRecordsProgram } from '@/application/use-cases/tables/raw-list-program'
import {
  batchCreateWithSideEffects,
  batchUpdateWithSideEffects,
  upsertWithSideEffects,
} from '@/application/use-cases/tables/record-batch-orchestration'
import { recordWriteRequester } from '@/application/use-cases/tables/record-create-orchestration'
import { sheetColumnsOf } from '@/application/use-cases/tables/sheet-list-summaries'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import {
  importRecordsRequestSchema,
  importRecordsResponseSchema,
} from '@/domain/models/api/tables/records'
import { hasReadPermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { importedLinksOf, nameIn } from '@/domain/models/app/tables/import-links-service'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { pageReaderLanguage } from '@/presentation/api/runtime/page-write-language'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { checkViewerPermission } from './batch-permission-helpers'
import {
  guardBatchCreate,
  guardBatchUpdateValues,
  guardUpsert,
  refuseImportLookup,
  refuseMaskedMergeFields,
} from './batch-write-guards'
import { refuseUnfillableRows } from './import-field-guard'
import { getLinkReader } from './link-reader'
import { guardForTable, projectReadPredicateClause } from './row-level-guard'
import { maskUnreadableUniqueConflict } from './unique-conflict-mask'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { ImportRecordsRequest } from '@/domain/models/api/tables/record-import'
import type { App } from '@/domain/models/app'
import type { ImportPlan } from '@/domain/models/app/tables/import-plan-service'
import type { Context } from 'hono'

type Fields = Readonly<Record<string, unknown>>
type ImportRow = { readonly fields: Record<string, unknown> }

/** A row as it is read, and as the file writes it. */
type ReadRow = ImportRow & { readonly written: Fields }

/** A row-level read rule as one filter clause. */
type ReadClause = Exclude<ReturnType<typeof projectReadPredicateClause>, string | undefined>

/**
 * The `mergeOn` values among `rows` that a record the caller may read already
 * holds. Empty when she may read neither the table nor the field, and when her
 * row-level read rule leaves her nothing.
 */
const readableDuplicates = (c: Context, app: App, mergeOn: string, rows: readonly ImportRow[]) =>
  Effect.gen(function* () {
    const { session, tableName } = getTableContext(c)
    const scope = yield* readScopeFor(c, app, mergeOn)
    const values = rows
      .map((row) => row.fields[mergeOn])
      .filter((v) => v !== undefined && v !== null)
    if (scope === undefined || values.length === 0) return new Set<string>()
    // effect-swallow: a duplicate check that cannot read finds no duplicate; the write's own unique rule still holds.
    const found = yield* Effect.result(
      rawListRecordsProgram(
        session as UserSession,
        tableName,
        { and: [{ field: mergeOn, operator: 'in', value: values }, ...scope] },
        { omitColumns: sheetColumnsOf(app, tableName) }
      )
    )
    return found._tag === 'Failure'
      ? new Set<string>()
      : new Set(found.success.map((row) => String(row[mergeOn])))
  })

/**
 * The extra clauses that keep a duplicate check inside what the caller may
 * read: none on a table without row-level rules, her read rule otherwise.
 * `undefined` when she may read neither the table nor the field, or when her
 * rule leaves her nothing.
 */
const readScopeFor = (c: Context, app: App, mergeOn: string) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((t) => t.name === tableName)
    const roles = buildEffectiveRoles(userRole, userGroups)
    if (!hasReadPermissionForRoles(table, roles, app)) return undefined
    if (!isFieldReadableByCaller(app, tableName, { role: userRole, groups: userGroups }, mergeOn)) {
      return undefined
    }
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    if (guard === undefined) return [] as readonly ReadClause[]
    const clause = projectReadPredicateClause(table?.rowLevelPermissions, guard.current)
    if (clause === 'empty' || clause === undefined) return undefined
    return typeof clause === 'object' ? ([clause] as readonly ReadClause[]) : []
  })

/** A set of rows refused by one of the gates, carrying the gate's own answer. */
class ImportRefusedError extends Data.TaggedError('ImportRefusedError')<{
  readonly response: Response
}> {}

const refuseWith = (response: Response) => Effect.fail(new ImportRefusedError({ response }))

type Unread = Parameters<typeof refuseUnreadValues>[2]

interface WriteScope {
  readonly c: Context
  readonly app: App
  readonly fireEvents: boolean
}

/** What every write of an import carries: who writes, who names its files, and into which table. */
const writeInputOf = ({ c, app, fireEvents }: WriteScope) => {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  return {
    ...{ session, app, tableName, userGroups, fireEvents },
    requester: recordWriteRequester(session.userId, userRole),
    filesNamedBy: namedByPerson(session.userId, userRole),
    linkReader: getLinkReader(c),
  }
}

const asRecords = (rows: readonly Fields[]): readonly ImportRow[] =>
  rows.map((fields) => ({ fields: { ...fields } }))

/** New rows, and the empty fields of records: a batch create and a batch update, behind their gates. */
const addingWriter = (scope: WriteScope) => ({
  add: (rows: readonly Fields[], wantsIds: boolean) =>
    Effect.gen(function* () {
      const refusal = yield* guardBatchCreate(scope.c, scope.app, asRecords(rows))
      if (refusal) return yield* refuseWith(refusal)
      const { created, records = [] } = yield* batchCreateWithSideEffects({
        ...writeInputOf(scope),
        rows,
        returnRecords: wantsIds,
      })
      return { created, updated: 0, ids: records.map(({ id }) => id) }
    }),
  // Whether she may change each record was judged with the plan, on the record itself.
  complete: (records: readonly { readonly id: string; readonly fields: Fields }[]) =>
    Effect.gen(function* () {
      const completed = records.map(({ id, fields }) => ({ id, fields: { ...fields } }))
      const refusal = yield* guardBatchUpdateValues(scope.c, scope.app, completed)
      if (refusal) return yield* refuseWith(refusal)
      const { updated } = yield* batchUpdateWithSideEffects({
        ...writeInputOf(scope),
        records: completed,
      })
      return { created: 0, updated, ids: [] }
    }),
})

/** Rows written over the records they match: an upsert on `mergeOn`, behind its gates. */
const overwritingWriter = (scope: WriteScope, mergeOn: string) => ({
  ...addingWriter(scope),
  add: (rows: readonly Fields[], wantsIds: boolean) =>
    Effect.gen(function* () {
      const validation = yield* guardUpsert(scope.c, scope.app, asRecords(rows), [mergeOn])
      if (!validation.success) return yield* refuseWith(validation.response)
      const { created, updated, records } = yield* upsertWithSideEffects({
        ...writeInputOf(scope),
        recordsData: validation.strippedRecords.map((record) => record.fields),
        fieldsToMergeOn: [mergeOn],
        hiddenIds: validation.hiddenIds,
        returnRecords: wantsIds,
      })
      return { created, updated, ids: wantsIds ? records.map(({ id }) => id) : [] }
    }),
})

/** Who imports, into which table. */
const importContextOf = (c: Context, app: App) => ({
  app,
  tableName: getTableContext(c).tableName,
  reader: getLinkReader(c),
  pageLanguage: pageReaderLanguage(c, app),
})

/** The rows of one call to write, with what the route already left out of it. */
interface RowsToImport {
  readonly records: readonly ReadRow[]
  readonly strategy: 'create' | 'overwrite' | 'match'
  readonly mergeOn?: string | undefined
}

/** What a written plan answers; nothing is said of names when the rows gave none. */
const answerOf = (
  strategy: RowsToImport['strategy'],
  { created, updated, plan }: { created: number; updated: number; plan: ImportPlan }
) => ({
  ...{ created, updated },
  skipped:
    strategy === 'match'
      ? plan.outcomes.alreadyHere + plan.outcomes.kept + plan.outcomes.leftOut
      : 0,
  ...(strategy === 'match' ? { outcomes: plan.outcomes } : {}),
  ...(plan.links.length === 0 ? {} : { links: plan.links }),
  ...(plan.notes.length === 0 ? {} : { notes: plan.notes }),
})

/**
 * Write the rows through the road their strategy stands for. A row a gate
 * refuses refuses the call, and nothing of it is stored, the records its names
 * would have added included.
 */
const writeRows = (scope: WriteScope, input: RowsToImport) => {
  const { c, app } = scope
  const { records, strategy, mergeOn } = input
  const context = importContextOf(c, app)
  const rows = records.map(({ fields }) => fields)
  const request = { rows, strategy, mergeOn, written: records.map(({ written }) => written) }
  const written = Effect.gen(function* () {
    return strategy === 'overwrite' && mergeOn !== undefined
      ? yield* importRows(context, request, overwritingWriter(scope, mergeOn))
      : yield* importRows(context, request, addingWriter(scope))
  })
  return Effect.map(written, (result) => answerOf(strategy, result))
}

/** The refusal of rows the caller may not create, their names set aside. */
const refuseUnnamed = (c: Context, app: App, records: readonly ImportRow[]) =>
  Effect.gen(function* () {
    // Every row is judged, one that is not written included; its names are judged with the rows written.
    const links = new Set(
      importedLinksOf(app, getTableContext(c).tableName).map(({ field }) => field)
    )
    const unnamed = records.map(({ fields }) => ({
      fields: Object.fromEntries(
        Object.entries(fields).filter(
          ([field, value]) => typeof value !== 'string' || !links.has(field)
        )
      ),
    }))
    return yield* guardBatchCreate(c, app, unnamed)
  })

/** `skip`: the rows a record the caller may read already holds are left out. */
const rowsToSkip = (c: Context, app: App, mergeOn: string, records: readonly ImportRow[]) =>
  Effect.gen(function* () {
    // A skip on a value the caller reads masked would compare its stored text.
    const refusal =
      (yield* refuseUnnamed(c, app, records)) ?? refuseMaskedMergeFields(c, app, [mergeOn])
    if (refusal) return yield* refuseWith(refusal)
    const duplicates = yield* readableDuplicates(c, app, mergeOn, records)
    return records.map(({ fields }) => {
      const value = fields[mergeOn]
      // A row giving no value is recognised as nobody.
      return value !== undefined && value !== null && duplicates.has(String(value))
    })
  })

/** Import the rows `skip` keeps, its notes said of the rows as they were sent. */
const importSkipping = (scope: WriteScope, mergeOn: string, records: readonly ReadRow[]) =>
  Effect.gen(function* () {
    const skips = yield* rowsToSkip(scope.c, scope.app, mergeOn, records)
    const kept = records.flatMap((row, index) => (skips[index] === true ? [] : [{ row, index }]))
    const skipped = records.length - kept.length
    if (kept.length === 0) return { created: 0, updated: 0, skipped }
    const answer = yield* writeRows(scope, {
      records: kept.map(({ row }) => row),
      strategy: 'create',
    })
    const notes = answer.notes?.map((note) => ({ ...note, row: kept[note.row]?.index ?? note.row }))
    return { ...answer, skipped, ...(notes === undefined ? {} : { notes }) }
  })

/** Whether the rows name a record in the place of a link. */
const nameLinks = (app: App, tableName: string, records: readonly ImportRow[]): boolean =>
  importedLinksOf(app, tableName).some((link) =>
    records.some(({ fields }) => nameIn(fields, link.field) !== undefined)
  )

/** Refuse the values that are not read, once the caller is known to be allowed to write them. */
const refuseUnread = ({ c, app }: WriteScope, records: readonly ImportRow[], unread: Unread) =>
  Effect.gen(function* () {
    const refusal = yield* refuseUnnamed(c, app, records)
    return refusal
      ? yield* refuseWith(refusal)
      : yield* refuseUnreadValues(app, getTableContext(c).tableName, unread)
  })

/** Import the rows of one call, a gate's refusal answered as the gate words it. */
const importResponse = (scope: WriteScope, request: ImportRecordsRequest) =>
  Effect.gen(function* () {
    const { c, app } = scope
    const { records: sent, strategy, mergeOn, readings } = request
    const refused = yield* refuseUnfillableRows(c, app, request)
    if (refused) return refused
    const asWritten = sent.map(({ fields }) => fields)
    const { rows, unread } = yield* readImportRows(importContextOf(c, app), asWritten, {
      given: readings,
      replaces:
        strategy === 'overwrite' && mergeOn !== undefined ? { recognisedBy: mergeOn } : undefined,
    })
    const records = rows.map((fields, index) => ({
      fields: { ...fields },
      written: asWritten[index] ?? {},
    }))
    const { tableName } = getTableContext(c)
    // Nothing is looked up for a caller who may not create here.
    if (strategy === 'match' || nameLinks(app, tableName, records)) {
      const refusal = yield* refuseImportLookup(c, app, mergeOn)
      if (refusal) return refusal
    }
    const write = Effect.gen(function* () {
      if (unread.length > 0) return yield* refuseUnread(scope, records, unread)
      if (strategy === 'skip' && mergeOn !== undefined) {
        return yield* importSkipping(scope, mergeOn, records)
      }
      const writtenAs = strategy === 'skip' ? 'create' : strategy
      return yield* writeRows(scope, { records, strategy: writtenAs, mergeOn })
    })
    const result = yield* Effect.result(write)
    if (result._tag === 'Failure' && result.failure instanceof ImportRefusedError) {
      return result.failure.response
    }
    const response = yield* respondWith(c, Effect.fromResult(result), importRecordsResponseSchema)
    const written = records.map((row) => row.fields)
    return yield* maskUnreadableUniqueConflict(c, app, { written }, response)
  })

/** The grants an import strategy needs: an overwrite updates too. */
const grantsFor = (strategy: string): ('create' | 'update')[] =>
  strategy === 'overwrite' ? ['create', 'update'] : ['create']

/** Import one chunk of a CSV file into the table. */
export async function handleImportRecords(c: Context, app: App) {
  const result = await validateRequest(c, importRecordsRequestSchema)
  if (!result.success) return result.response
  const { strategy } = result.data
  // A viewer the table names in none of the grants the strategy needs is refused first.
  const viewerCheck = checkViewerPermission(c, app, grantsFor(strategy))
  if (viewerCheck) return viewerCheck
  const { tableName } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableName)
  // The operator's switch, read from the configuration — never from the request.
  const fireEvents = table?.import?.fireEvents !== false
  const program = importResponse({ c, app, fireEvents }, result.data)
  return runHandlerEffect(c, answerFailures(c, removingFilesOfRefusedWrite(program)))
}

/** The import route's handler: records as JSON, a chunk of a file at a time. */
export const importRecordsRoute = (app: App) => (c: Context) => handleImportRecords(c, app)
