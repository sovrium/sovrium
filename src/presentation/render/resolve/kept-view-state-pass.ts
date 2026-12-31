/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { filterBarKeysOf } from '@/domain/models/app/pages/components/component-types/data/filter-bar-view-state-key-service'
import { collectDataTableComponents } from '@/domain/models/app/pages/components/component-types/data/table/table-components-service'
import {
  stampedGridKeyOf,
  withStampedGrids,
} from '@/domain/models/app/pages/components/component-types/data/table/view-state-key-service'
import {
  arrangedColumns,
  gridPageSizeOffer,
  reconcileViewState,
  reordersFirstPage,
  type GridArrangementFrame,
} from '@/domain/models/app/pages/components/component-types/data/table/view-state-reconcile-service'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { isFieldReadableUnderFieldRules } from '@/domain/models/app/tables/field-read-filter-service'
import type { DataSourceDb } from './data-source-contracts'
import type { ViewState } from '@/domain/models/api/tables/view-state'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/**
 * A signed-in reader's kept grid arrangements, read once for the page being
 * drawn and stamped on its grids.
 *
 * Each grid of the page carries its key from the declared page
 * (`props._viewStateKey`, `view-state-key-service.ts`). For a signed-in reader
 * on an app page, the arrangements she keeps under those keys are read in ONE
 * query, each reconciled with the grid as configured now and as she may read
 * it, and stamped as `props._viewState: { key, state }`: the grid's server
 * drawing honours her columns, and its island starts from it, with no request
 * at mount. A grid she keeps nothing for is stamped with an empty state, which
 * still tells its island to keep what she changes.
 *
 * When the page's role overlay read them along with her roles
 * (`page-reader-facts.ts`), the reader answers from that read.
 *
 * Nothing is stamped for a visitor, a guest without an account, a render with
 * no reader of arrangements (a static build, a specimen), or the operator
 * console, whose grids keep their arrangement for the visit.
 */

/** The prop a grid carries its reader's kept arrangement under, from this pass to its renderer. */
export const KEPT_VIEW_STATE_PROP = '_viewState'

/** A grid's kept arrangement, as its renderer and its island read it. */
export interface KeptGridState {
  readonly key: string
  readonly state: ViewState
}

/** Who the page is drawn for, and through which reader. */
export interface KeptViewStateContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  /** The app whose console page this is, when the page is the operator console's. */
  readonly hostApp?: App | undefined
}

/** The number a grid declares at `key` of one of its records, when it declares one. */
const numberAt = (record: unknown, key: string): number | undefined => {
  const value = isRecord(record) ? record[key] : undefined
  return typeof value === 'number' ? value : undefined
}

/** The fields a grid draws as columns, in the author's order; `undefined` when it declares none. */
const declaredFields = (grid: Raw): readonly string[] | undefined => {
  const { columns } = grid
  if (!Array.isArray(columns)) return undefined
  return columns.flatMap((column: unknown) =>
    isRecord(column) && typeof column['field'] === 'string' && column['visible'] !== false
      ? [column['field']]
      : []
  )
}

/** The grid as configured now and as `ctx`'s reader may read it. */
function frameOf(grid: Raw, ctx: KeptViewStateContext): GridArrangementFrame {
  const dataSource = isRecord(grid['dataSource']) ? grid['dataSource'] : {}
  const table = typeof dataSource['table'] === 'string' ? dataSource['table'] : undefined
  const declared = (ctx.app.tables ?? []).find((candidate) => candidate.name === table)
  const fields =
    declaredFields(grid) ??
    (declared === undefined ? undefined : declared.fields.map((field) => field.name))
  const reader = callerReaderFromSession(ctx.session, ctx.app)
  const readable =
    table === undefined || reader === undefined || fields === undefined
      ? fields
      : fields.filter((field) => isFieldReadableUnderFieldRules(ctx.app, table, reader, field))
  const pageSize =
    numberAt(grid['pagination'], 'pageSize') ?? numberAt(dataSource['pagination'], 'pageSize')
  return {
    fields: readable,
    pageSizes: gridPageSizeOffer(pageSize, numberAt(dataSource, 'limit')),
    rowHeightFixed: grid['rowHeight'] !== undefined,
  }
}

/** Whether `ctx` draws the page for a signed-in reader of the app itself. */
export const drawsForReader = (
  ctx: KeptViewStateContext
): ctx is KeptViewStateContext & {
  readonly session: SessionInfo
} =>
  ctx.session !== undefined &&
  !isGuestSession(ctx.session.userId) &&
  (ctx.hostApp === undefined || ctx.hostApp === ctx.app)

/** The grids of `page` stamped with a key, each with its key. */
const keyedGridsOf = (page: Page): readonly { readonly grid: Raw; readonly key: string }[] =>
  collectDataTableComponents(page.components ?? []).flatMap((grid) => {
    const key = stampedGridKeyOf(grid['props'])
    return key === undefined ? [] : [{ grid, key }]
  })

/**
 * The keys {@link withKeptViewStates} and the filter bars' pass may read for
 * `page` drawn as `ctx` says: none when it reads nothing (no reader of
 * arrangements, no signed-in reader of the app, no keyed grid or bar). Read off
 * the page before its passes run, so a superset of the keys the passes ask: a
 * component a later pass removes only names a state of hers that is then not drawn.
 */
export const keptViewStateKeysOf = (page: Page, ctx: KeptViewStateContext): readonly string[] =>
  ctx.db.readViewStates === undefined || !drawsForReader(ctx)
    ? []
    : [...new Set([...keyedGridsOf(page).map(({ key }) => key), ...filterBarKeysOf(page).values()])]

/** A reader's kept arrangements, as one read before the render fetched them. */
interface KeptAlready {
  readonly userId: string
  /** The keys that read asked: a key outside them was not read, not unkept. */
  readonly keys: readonly string[]
  readonly kept: ReadonlyMap<string, unknown>
}

/**
 * `db`, its arrangement reader answering from `already` when asked for that
 * reader and keys it read; any other question goes to `db`'s own reader.
 */
export const withKeptViewStatesAnsweredBy = (
  db: DataSourceDb,
  already: KeptAlready
): DataSourceDb => {
  const own = db.readViewStates
  if (own === undefined) return db
  const asked = new Set(already.keys)
  return {
    ...db,
    readViewStates: async (userId, keys) =>
      userId === already.userId && keys.every((key) => asked.has(key))
        ? new Map(
            keys.flatMap((key) =>
              already.kept.has(key) ? [[key, already.kept.get(key)] as const] : []
            )
          )
        : own(userId, keys),
  }
}

/** `page` with each keyed grid carrying its reader's kept arrangement, read in one query. */
export async function withKeptViewStates(page: Page, ctx: KeptViewStateContext): Promise<Page> {
  const read = ctx.db.readViewStates
  if (read === undefined || !drawsForReader(ctx)) return page
  const grids = keyedGridsOf(page)
  if (grids.length === 0) return page
  const kept = await read(ctx.session.userId, [...new Set(grids.map(({ key }) => key))])
  const stamps = new Map(
    grids.map(({ grid, key }) => {
      const stored = kept.get(key)
      const state = isRecord(stored) ? (stored as ViewState) : {}
      const reconciled = reconcileViewState(state, frameOf(grid, ctx))
      return [grid, { [KEPT_VIEW_STATE_PROP]: { key, state: reconciled } }] as const
    })
  )
  return { ...page, components: withStampedGrids(page.components, stamps) as Page['components'] }
}

/** The kept arrangement a grid's props carry, when this pass stamped one. */
export const keptGridStateOf = (props: Raw): KeptGridState | undefined => {
  const kept = props[KEPT_VIEW_STATE_PROP]
  if (!isRecord(kept)) return undefined
  const { key, state } = kept
  // The state was reconciled by this pass from a stored arrangement the store validated.
  return typeof key === 'string' && isRecord(state) ? { key, state: state as ViewState } : undefined
}

/**
 * A grid's declared columns as its reader arranged them, from its props: hers
 * first, in her order, each shown or hidden as she left it. As declared when no
 * arrangement was stamped, or the grid declares no columns.
 */
export const arrangedColumnsOf = (props: unknown, columns: unknown): unknown => {
  const kept = isRecord(props) ? keptGridStateOf(props) : undefined
  return kept === undefined || !Array.isArray(columns)
    ? columns
    : arrangedColumns(columns, kept.state)
}

/**
 * Whether a grid's kept arrangement changes which rows its first page of
 * `firstPageSize` holds: the server then draws no first page for it.
 */
export const reordersKeptPage = (props: unknown, firstPageSize: number): boolean => {
  const kept = isRecord(props) ? keptGridStateOf(props) : undefined
  return kept !== undefined && reordersFirstPage(kept.state, firstPageSize)
}
