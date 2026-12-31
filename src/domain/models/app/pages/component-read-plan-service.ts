/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read plan a component bound to a table is drawn under, and the cards it
 * keeps for its reader. The page renderer draws from it
 * (`render/resolve/read-plan-gates.ts`), and a press of a button on that page
 * is judged by it (`unreadable-component-service.ts`).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  servesMountedOperator,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import {
  callerReaderFromSession,
  noAuthReadPlan,
  tableReadPrincipal,
} from '@/domain/models/app/tables/caller-record-gate-service'
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  type ReadAccessPlan,
  type TableLike,
} from '@/domain/models/app/tables/read-access-plan-service'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import { cardListsOf, rewritePlaces } from './component-places-service'
import { pruneNodes } from './component-prune-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const fieldOf = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

/** Who a table is read for: her session, and the table passwords she typed on a page. */
export interface TableReader {
  readonly session: SessionInfo | undefined
  readonly unlockedReadPasswords?: ReadonlySet<string> | undefined
}

/** The table `name` as a read plan is built for it, or `undefined` when the app declares none. */
export const plannedTableOf = (app: App, name: unknown): TableLike | undefined =>
  (app.tables ?? []).find((table) => table.name === name) as TableLike | undefined

/**
 * The composed read plan for an SSR data-bound component.
 *
 * With no `auth` configured it is {@link noAuthReadPlan}: refused for a table
 * that does not open `read` to everyone, else no column restricted but the
 * write-only ones — and `undefined` only for a table the app does not declare.
 *
 * ROW-LEVEL SCOPING IS NOT PART OF THIS PLAN: `rowContext` is omitted, the
 * plan reports `'unresolved'`, and no caller reads that field. The row-level
 * rule is answered in memory against the fetched rows (`record-read-gate.ts`):
 * by `readRowsForCaller` for every server-drawn list, search, option list and
 * sidebar, and by the single-row checks of a `mode: single` binding, a
 * page-level `dataSource` and a collection page. A
 * grid's island reads through the records API, which applies it in SQL.
 */
export const resolveRenderPlan = (ctx: {
  readonly matchedTable: TableLike | undefined
  readonly app: App
  readonly session: SessionInfo | undefined
  /** The table passwords the visitor typed on a page (`db.unlockedReadPasswords`). */
  readonly unlockedReadPasswords?: ReadonlySet<string> | undefined
  /** The component reads its records through the records API, shares included. */
  readonly readsSharedRecords?: boolean | undefined
}): ReadAccessPlan | undefined => {
  const { unlockedReadPasswords, readsSharedRecords } = ctx
  // No `auth`: refused unless the table opens `read` to everyone (or its
  // `readPassword` was typed), then full access.
  if (servesNoAuthVisitor(ctx.app) || servesMountedOperator(ctx.app)) {
    return noAuthReadPlan(ctx.app, ctx.matchedTable, unlockedReadPasswords)
  }
  return buildReadAccessPlan({
    app: ctx.app,
    table: ctx.matchedTable,
    principal: tableReadPrincipal(ctx.matchedTable, callerReaderFromSession(ctx.session, ctx.app)),
    policy: CANONICAL_READ_POLICY,
    unlockedReadPasswords,
    readsSharedRecords,
  })
}

/** The component types that read a sharing table through the records API, so a share reaches them. */
const SHARE_READING_TYPES: ReadonlySet<unknown> = new Set(['table', 'sheet'])

/**
 * Whether `component` reads its records through the records API over a table
 * that declares `permissions.share`: it then shows a signed-in reader her live
 * shared records, and mounts for her even when her role reads none of the table.
 */
export const readsSharedRecords = (component: object, table: TableLike | undefined): boolean =>
  SHARE_READING_TYPES.has(fieldOf(component, 'type')) && declaresShare(table)

/**
 * The read plan a top-level data-bound component resolves under: the composed
 * plan of its table, opened to the reader's live shared records when the
 * component reads them (`readsSharedRecords`).
 */
export const componentRenderPlan = (
  component: object,
  ctx: Omit<Parameters<typeof resolveRenderPlan>[0], 'readsSharedRecords'>
): ReadAccessPlan | undefined =>
  resolveRenderPlan({ ...ctx, readsSharedRecords: readsSharedRecords(component, ctx.matchedTable) })

/** Every table a binding names, at any depth of it (a graph's `nodes[].table` included). */
const tablesNamedBy = (binding: unknown): readonly string[] => {
  if (Array.isArray(binding)) return binding.flatMap(tablesNamedBy)
  if (!isRecord(binding)) return []
  return Object.entries(binding).flatMap(([key, value]) =>
    key === 'table' && typeof value === 'string' ? [value] : tablesNamedBy(value)
  )
}

/** Whether a node's binding names a declared table the reader may not read. */
const namesUnreadableTable = (node: unknown, app: App, reader: TableReader): boolean =>
  tablesNamedBy(fieldOf(node, 'dataSource')).some((name) => {
    const matchedTable = plannedTableOf(app, name)
    if (matchedTable === undefined) return false
    return resolveRenderPlan({ ...reader, matchedTable, app })?.allowed === false
  })

/**
 * A board's, a gallery's or a carousel's card, without any component bound to a
 * table its reader may not read, at any depth of it. The island is handed the
 * card as written and draws each child from the card's own record, never from a
 * binding of the child's, so such a component leaves the card whole, whatever
 * frame its type keeps elsewhere. The node itself when nothing left.
 */
export const withReadableCards = <N extends object>(
  component: N,
  app: App,
  reader: TableReader
): N => {
  const type = fieldOf(component, 'type')
  return rewritePlaces(component, cardListsOf(typeof type === 'string' ? type : ''), (entries) =>
    pruneNodes(entries, { keep: (node) => !namesUnreadableTable(node, app, reader) })
  )
}
