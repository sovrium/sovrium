/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table as the table API answers one caller, for the page renderer.
 *
 * A server-rendered grid hands its reader a payload she can read with "view
 * source": its views, its permission map, its field list. That payload must
 * say no more than `GET /api/tables/:t/views` and `GET /api/tables/:t/
 * permissions` say the same reader — so it is computed by those two routes'
 * own programs, here, where the use-cases are reachable and the renderer's
 * tree is not. The renderer receives the result through its request context
 * (`ReadTableAsCaller`) and never evaluates a permission of its own.
 *
 * The caller is the one those routes build (`resolveTableReadCaller`): the
 * session's role and groups, plus — on a table with row-level rules, where the
 * records route counts them — the `user_access` roles the page session already
 * carries as `effectiveRoles`. A request with no session is judged by the role
 * the auth middleware gives her, or by the `guest` placeholder in an app without
 * sign-in (`roleWithNoSession`).
 */

import { Effect } from 'effect'
import {
  buildSignedOutReader,
  buildSyntheticSession,
} from '@/application/use-cases/automations/build-guest-session'
import { relatedReaderOf } from '@/application/use-cases/tables/linked-row-visibility'
import { lookupReadMasks } from '@/application/use-cases/tables/lookup-read-masks'
import {
  loadCurrentUserContext,
  rowRuleScopeOf,
} from '@/application/use-cases/tables/permissions/row-level-enforcement'
import { enrichRecordsWithRelatedLabels } from '@/application/use-cases/tables/record-link-enrichment'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import {
  rowsAsReaderReads,
  type RowReading,
} from '@/application/use-cases/tables/rows-as-reader-reads'
import {
  createGetPermissionsProgram,
  listViewsProgram,
  type TableCaller,
} from '@/application/use-cases/tables/table-operations'
import { getViewProgram } from '@/application/use-cases/tables/view-definition-program'
import { roleWithNoSession } from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID, isGuestSession } from '@/domain/models/app/auth/guest-session'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { fieldsReadOrWritable } from '@/domain/models/app/tables/field-write-permission-service'
import { relatedValuesRefusedTo } from '@/domain/models/app/tables/lookup-link-service'
import { decodeUserListValuesIn } from '@/domain/models/app/tables/user-list-field-service'
import {
  findViewByKey,
  viewFieldsServedTo,
} from '@/domain/models/app/tables/views/view-read-service'
import { logError } from '@/infrastructure/logging/logger'
import { unlockedReadPasswordsOf } from '@/presentation/api/middleware/read-password-unlocks'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import { answeredFormsReader } from './answered-forms-reader'
import { withoutRefusedValues, withRecordRoleFields } from './caller-table-answer'
import { organizationFactsReader } from './organization-facts-reader'
import { organizationPagesReaders } from './organization-pages-reader'
import { outsideRowsReader } from './outside-page-reader'
import { readPositionReader } from './read-position-reader'
import type {
  CallerTableView,
  LoadRowRuleContext,
  ReadQueryMasks,
  ReadReaderRows,
  ReadRecordLabels,
  ReadTableAsCaller,
} from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'
import type { CurrentUserContext } from '@/domain/models/app/tables/row-level-evaluator-service'
import type { Context } from 'hono'

/**
 * The caller the views and permissions routes would answer for this session, a
 * visitor holding the read passwords she typed (`unlocked`).
 */
function tableCallerOf(
  app: Parameters<ReadTableAsCaller>[0],
  session: SessionInfo | undefined,
  unlocked: ReadonlySet<string> | undefined
): TableCaller {
  const reader = callerReaderFromSession(session, app)
  if (reader === undefined || isGuestSession(reader.userId)) {
    const typed = unlocked === undefined ? {} : { unlockedReadPasswords: unlocked }
    return { role: roleWithNoSession(app), groups: [], anonymous: true, ...typed }
  }
  return { role: reader.role, groups: reader.groups, accessRoles: reader.accessRoles }
}

/**
 * One view's definition as `GET /api/tables/:t/views/:v` answers the caller —
 * the view's own grant decides, so a public view answers a visitor — or
 * `undefined` where that route refuses her (or no view was named).
 */
async function boundViewFor(
  app: Parameters<ReadTableAsCaller>[0],
  tableName: string,
  ctx: { readonly caller: TableCaller; readonly view: string | undefined }
): Promise<CallerTableView['boundView']> {
  if (ctx.view === undefined) return undefined
  const answer = await Effect.runPromise(
    Effect.result(getViewProgram(tableName, ctx.view, app, ctx.caller))
  )
  return answer._tag === 'Success' ? (answer.success as CallerTableView['boundView']) : undefined
}

/** The fields a view serves `caller`, whom the table refuses, in the view's own order. */
function fieldsServedBy(app: App, tableName: string, caller: TableCaller, key: string) {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  const view = findViewByKey(table?.views, key)
  if (table === undefined || view === undefined) return []
  const names = view.fields?.length ? view.fields : table.fields.map((field) => field.name)
  return names.filter(viewFieldsServedTo(app, tableName, view, { ...caller, readsTable: false }))
}

/** The table passwords a request's visitor typed on a page; `undefined`, none. */
type UnlockedPasswords = TableCaller['unlockedReadPasswords']

/** The routes' answers for one caller; a refusal answers as an empty view. */
export const routesAnswerFor = async (
  app: App,
  tableName: string,
  session: SessionInfo | undefined,
  asked: { readonly view?: string | undefined; readonly unlocked?: UnlockedPasswords } = {}
): Promise<CallerTableView> => {
  const { view, unlocked } = asked
  // A typed password opens the table's own records, and counts in the view's
  // definition as its route counts it. With no `auth` it opens as well the
  // table's views asking for no grant of their own.
  const typed = tableCallerOf(app, session, unlocked)
  const caller = app.auth === undefined ? typed : tableCallerOf(app, session, undefined)
  const [views, permissions, boundView] = await Promise.all([
    Effect.runPromise(Effect.result(listViewsProgram(tableName, app, caller))),
    Effect.runPromise(Effect.result(createGetPermissionsProgram(tableName, app, typed))),
    boundViewFor(app, tableName, { caller: typed, view }),
  ])
  return {
    views: views._tag === 'Success' ? views.success : [],
    permissionMap: permissions._tag === 'Success' ? permissions.success : undefined,
    ...(view !== undefined && { boundView }),
    ...(view !== undefined &&
      boundView !== undefined &&
      permissions._tag !== 'Success' && {
        viewFields: fieldsServedBy(app, tableName, caller, view),
      }),
  }
}

/**
 * The reader the records API would label a record for: the session's role and
 * groups, or the signed-out visitor (`buildSignedOutReader`). In an app without
 * auth that visitor is the one its records API serves: the tables that open
 * `read` to everyone, under their read rule and field grants. Only the
 * operator console mounted into an app reads past them.
 */
function labelReaderOf(app: Parameters<ReadRecordLabels>[0], session: SessionInfo | undefined) {
  const reader = callerReaderFromSession(session, app)
  if (reader !== undefined && !isGuestSession(reader.userId)) {
    return {
      session: buildSyntheticSession(reader.userId),
      role: reader.role,
      groups: reader.groups,
    }
  }
  return buildSignedOutReader(app)
}

/**
 * A bound record's `_display` labels — a `user` field's person, a relationship's
 * linked record — computed by the records API's own enrichment, on this
 * request's services, so a page names exactly what `GET /records/:id` names its
 * reader: a related record she may not read, or a display field she may not
 * read, stays unnamed.
 */
const recordLabelReader =
  (c: Context): ReadRecordLabels =>
  async (app, tableName, records, session) => {
    const unlabelled = records.map(() => undefined)
    const stored = records.flatMap((row) =>
      // A raw row: on SQLite a list of people is still its JSON text.
      row['id'] === undefined || row['id'] === null
        ? []
        : [{ id: String(row['id']), fields: decodeUserListValuesIn(app.tables, tableName, row) }]
    )
    if (stored.length === 0) return unlabelled
    const reader = labelReaderOf(app, session)
    const answer = await runOnRequest(
      c,
      enrichRecordsWithRelatedLabels(
        app,
        tableName,
        stored.map((record) => ({ ...record, createdAt: '', updatedAt: '' }) as TransformedRecord),
        { reader: relatedReaderOf(reader), linkReader: reader }
      ).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            logError(`[pages] labels of ${tableName} records could not be read`, cause)
          })
        )
      )
    )
    // effect-swallow: see the tap above. The page still renders, its user and
    // relationship fields reading as their stored ids rather than failing it.
    if (answer._tag !== 'Success') return unlabelled
    const byId = new Map(
      answer.success.map((record) => [
        String(record.id),
        (record as { readonly _display?: Record<string, string> })._display,
      ])
    )
    return records.map(({ id }) =>
      id === undefined || id === null ? undefined : byId.get(String(id))
    )
  }

/** The memo key of a row-rule context: everything it is built from, so two readers never share one. */
const rowRuleContextKey = (tableName: string, reader: Parameters<LoadRowRuleContext>[2]): string =>
  JSON.stringify(
    reader === undefined
      ? [tableName]
      : [tableName, reader.userId, reader.role, reader.isUnrestricted === true, reader.email]
  )

/**
 * A table's row-rule context for one reader, loaded as the records API loads
 * it (`loadCurrentUserContext`, in the table's scope) on this request's
 * services — once per table and reader for the whole request, however many
 * components and lookups ask. A signed-out reader gets the signed-out context.
 */
const rowRuleContextLoader = (c: Context): LoadRowRuleContext => {
  const loaded = new Map<string, Promise<CurrentUserContext>>()
  return (app, tableName, reader) => {
    const key = rowRuleContextKey(tableName, reader)
    const cached = loaded.get(key)
    if (cached !== undefined) return cached
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    const projection =
      reader === undefined
        ? { userId: GUEST_USER_ID, role: GUEST_USER_ID, isUnrestricted: false }
        : {
            userId: reader.userId,
            role: reader.role,
            isUnrestricted: reader.isUnrestricted === true,
            ...(reader.email === undefined ? {} : { email: reader.email }),
          }
    const scope = table === undefined ? undefined : rowRuleScopeOf(table, app)
    const context = runOnRequest(
      c,
      loadCurrentUserContext(projection, table?.rowLevelPermissions, scope)
    ).then((answer) => {
      if (answer._tag === 'Success') return answer.success
      throw new Error(`the row-rule context of ${tableName} could not be loaded`)
    })
    loaded.set(key, context)
    return context
  }
}

/**
 * The rows of a table the records list admits the page's reader, read by the
 * list's own program (`readerRowsOf`) for the reader it labels a record for —
 * once per table and caller for the whole request. A read that cannot be made
 * admits no row: a list drawn from it fails closed.
 */
/**
 * Stored rows as the records API serves them to `reading`'s reader
 * (`rowsAsReaderReads`, every lookup road judged: a page reads no junction
 * after). A read that fails gives no row back, so a page draws no granted field.
 */
const grantedRowsReader =
  (c: Context, reading: RowReading) =>
  async (rows: readonly Readonly<Record<string, unknown>>[]) => {
    const answer = await runOnRequest(c, rowsAsReaderReads(reading, rows, { everyRoad: true }))
    if (answer._tag === 'Success') return answer.success.map(({ readable }) => readable)
    logError(
      `[pages] the rows of ${reading.tableName} could not be read for its reader`,
      answer.failure
    )
    return []
  }

const readerRowsReader = (c: Context): ReadReaderRows => {
  const loaded = new Map<string, ReturnType<ReadReaderRows>>()
  return (app, tableName, session) => {
    const reader = labelReaderOf(app, session)
    const key = JSON.stringify([tableName, reader.session.userId, reader.role, reader.groups])
    const cached = loaded.get(key)
    if (cached !== undefined) return cached
    const rows = runOnRequest(c, readerRowsOf(app, tableName, reader)).then((answer) => {
      if (answer._tag === 'Success') {
        const reading = { app, tableName, reader, grants: answer.success.grants }
        return { ...answer.success, asRead: grantedRowsReader(c, reading) }
      }
      logError(
        `[pages] the rows of ${tableName} its reader may list could not be read`,
        answer.failure
      )
      return { admission: { kind: 'no-row' as const }, grants: new Map() }
    })
    loaded.set(key, rows)
    return rows
  }
}

/**
 * The masks of the lookups and counts a page's query names, computed by the
 * records list's own program (`lookupReadMasks`) for the reader it labels a
 * record for, so a page filtered or sorted on a count she reads narrowed
 * steers on it exactly as her records list does. A read that cannot be made
 * fails the render rather than steering on the stored figure.
 */
export const queryMasksReader =
  (c: Context): ReadQueryMasks =>
  async (app, tableName, session, query) => {
    const sort = query.sort?.map(({ field, direction }) => `${field}:${direction}`).join(',')
    const masks = lookupReadMasks(app, tableName, labelReaderOf(app, session), {
      filter: query.filter,
      ...(sort === undefined ? {} : { sort }),
    })
    const answer = await runOnRequest(c, masks)
    if (answer._tag === 'Success') return answer.success
    throw new Error(`the read masks of ${tableName} could not be computed`, {
      cause: answer.failure,
    })
  }

/**
 * The routes' answers for one caller, and — as the views and permissions
 * routes refuse it — a table whose records list admits her no row answered as
 * one that does not exist (`refused`): no view, no permission map and no
 * view's definition either, since a view's records route refuses her too.
 */
const tableAsCallerReader =
  (readerRows: ReadReaderRows, unlocked: UnlockedPasswords): ReadTableAsCaller =>
  async (app, tableName, session, view) => {
    // A form she may submit on a table answering her no map still offers her the
    // fields her own field rules let her read or write — never any other.
    const { role, groups } = labelReaderOf(app, session)
    const formFields = () => fieldsReadOrWritable(app, tableName, { role, groups })
    // Both reads, whatever the first answers: a table admitting her no row takes
    // the same reads as one admitting her some, and neither waits on the other.
    const [answer, rows] = await Promise.all([
      routesAnswerFor(app, tableName, session, { view, unlocked }),
      readerRows(app, tableName, session),
    ])
    if (rows.admission.kind === 'no-row') {
      return { views: [], permissionMap: undefined, refused: true, formFields: formFields() }
    }
    const reader = relatedReaderOf(labelReaderOf(app, session))
    const told = withRecordRoleFields(
      withoutRefusedValues(answer, relatedValuesRefusedTo(app, tableName, reader)),
      { app, tableName, reader },
      rows
    )
    return told.permissionMap === undefined ? { ...told, formFields: formFields() } : told
  }

/**
 * The table API's answers a page render carries for this request, and — given
 * the app — the table passwords its visitor typed on a page, which the page's
 * reads count as the records API counts them.
 */
export const callerTableReaders = (c: Context, app?: App) => {
  const readReaderRows = readerRowsReader(c)
  const unlocked = app === undefined ? undefined : unlockedReadPasswordsOf(c, app)
  return {
    ...(unlocked === undefined ? {} : { unlockedReadPasswords: unlocked }),
    ...(app === undefined ? {} : organizationPagesReaders(c, app)),
    readTableAsCaller: tableAsCallerReader(readReaderRows, unlocked),
    // A table held in an outside database is read through the records API's own compiler.
    readOutsideRows: outsideRowsReader(c),
    readRecordLabels: recordLabelReader(c),
    loadRowRuleContext: rowRuleContextLoader(c),
    readReaderRows,
    readQueryMasks: queryMasksReader(c),
    readReadPosition: readPositionReader(c),
    readAnsweredForms: answeredFormsReader(c),
    readOrganizationFacts: organizationFactsReader(c),
  }
}
