/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { sessionReachesPageBinding } from './page-automation-binding-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * What a page's AI buttons admit (`openAiSummary`, `openAiDrafts`), read by
 * BOTH their render gate and their routes, so the button drawn and the request
 * answered cannot disagree.
 *
 * `POST /api/ai/summaries` and `POST /api/ai/drafts` exist only for what a
 * page declares: some page the caller may open (its `access`, through the
 * nodes it shows her) places an action of that kind naming the request's
 * table (its id or its name), exactly its view (none for none; drafts name
 * none) and its agent. The fields sent, the agent and its prompt are then the
 * DECLARED action's, never the request's: a request picks among what the
 * pages offer, it never widens it.
 *
 * The walk is the page press's (`sessionReachesPageBinding`): every page's
 * component tree at any depth, the component templates it places included, and
 * it fails closed.
 */

/** The two kinds of page AI action. */
export type AiActionKind = 'openAiSummary' | 'openAiDrafts'

/** A page AI action, as authored. */
export interface PageAiAction {
  readonly action: AiActionKind
  readonly table: string
  readonly view?: string | undefined
  readonly agent: string
  readonly fields?: readonly string[] | undefined
  readonly questions?: boolean | undefined
  readonly maxCount?: number | undefined
}

/** One request, as its route resolved it: the table's name, the view's id (none for none), the agent. */
export interface AiActionAsk {
  readonly tableName: string
  readonly viewId: string | undefined
  readonly agent: string
}

type Page = NonNullable<App['pages']>[number]

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The page AI action of `kind` a value is, or `undefined`. */
const asAiAction = (value: unknown, kind: AiActionKind): PageAiAction | undefined => {
  if (!isRecord(value)) return undefined
  const { action, table, view, agent, fields, questions, maxCount } = value
  if (action !== kind || typeof table !== 'string' || typeof agent !== 'string') return undefined
  return {
    action: kind,
    table,
    agent,
    ...(typeof view === 'string' ? { view } : {}),
    ...(Array.isArray(fields) ? { fields: fields.map(String) } : {}),
    ...(typeof questions === 'boolean' ? { questions } : {}),
    ...(typeof maxCount === 'number' ? { maxCount } : {}),
  }
}

/** The page AI action of `kind` a component node carries as its own `action`. */
export const pageAiActionOf = (node: unknown, kind: AiActionKind): PageAiAction | undefined =>
  isRecord(node) ? asAiAction(node['action'], kind) : undefined

/**
 * Every page AI action of `kind` held anywhere in `value`, its `children`
 * aside (the walk visits those as nodes of their own).
 */
const aiActionsIn = (value: unknown, kind: AiActionKind): readonly PageAiAction[] => {
  if (Array.isArray(value)) return value.flatMap((item) => aiActionsIn(item, kind))
  if (!isRecord(value)) return []
  const own = asAiAction(value, kind)
  const nested = Object.entries(value)
    .filter(([key]) => key !== 'children')
    .flatMap(([, child]) => aiActionsIn(child, kind))
  return own === undefined ? nested : [own, ...nested]
}

/** Every page AI action of `kind` anywhere in `value`, `children` included. */
const allAiActionsIn = (value: unknown, kind: AiActionKind): readonly PageAiAction[] => {
  if (Array.isArray(value)) return value.flatMap((item) => allAiActionsIn(item, kind))
  if (!isRecord(value)) return []
  const own = asAiAction(value, kind)
  const nested = Object.values(value).flatMap((child) => allAiActionsIn(child, kind))
  return own === undefined ? nested : [own, ...nested]
}

/** What an action resolves to: its table, and its view (none for none). */
export interface AiActionTarget {
  readonly table: NonNullable<App['tables']>[number]
  readonly view: NonNullable<NonNullable<App['tables']>[number]['views']>[number] | undefined
}

/**
 * The table and view an action names, resolved as its route resolves a
 * request: `undefined` when either names nothing the config declares, so the
 * button is not drawn and no request is admitted through it.
 */
export const resolveAiActionTarget = (
  app: App,
  action: PageAiAction
): AiActionTarget | undefined => {
  const table = findTableByIdOrName(app.tables, action.table)
  if (table === undefined) return undefined
  if (action.view === undefined) return { table, view: undefined }
  const view = findViewByKey(table.views, action.view)
  return view === undefined ? undefined : { table, view }
}

/** Whether one action admits `ask`: its table, exactly its view, and its agent. */
const admits = (app: App, action: PageAiAction, ask: AiActionAsk): boolean => {
  const target = resolveAiActionTarget(app, action)
  if (target === undefined || target.table.name !== ask.tableName) return false
  const viewId = target.view === undefined ? undefined : String(target.view.id)
  return viewId === ask.viewId && action.agent === ask.agent
}

/** Whether two authored actions are the same declaration. */
const sameAction = (left: PageAiAction, right: PageAiAction): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

/**
 * The actions of `kind` that a page `session` may open places and that admit
 * `ask`: empty when none does, and then the route answers as for a table that
 * does not exist. Each distinct declaration is judged on its own, so the
 * fields a request is given are those of a button she can reach, never of one
 * on a page she may not open.
 */
export const reachableAiActions = (
  app: App,
  kind: AiActionKind,
  ask: AiActionAsk,
  session: SessionInfo | undefined
): readonly PageAiAction[] => {
  const declared = [
    ...allAiActionsIn(app.pages ?? [], kind),
    ...allAiActionsIn(app.components ?? [], kind),
  ].filter((action) => admits(app, action, ask))
  const distinct = declared.filter(
    (action, index) => declared.findIndex((other) => sameAction(other, action)) === index
  )
  const pages: readonly Page[] = app.pages ?? []
  return distinct.filter((action) =>
    sessionReachesPageBinding(
      app,
      (node) => aiActionsIn(node, kind).some((held) => sameAction(held, action)),
      session,
      pages
    )
  )
}

/**
 * The fields the reachable actions send: `undefined` (every field she may
 * read) when one of them names none, else every field they name together.
 */
export const fieldsOfReachable = (
  actions: readonly PageAiAction[]
): readonly string[] | undefined =>
  actions.some((action) => action.fields === undefined)
    ? undefined
    : [...new Set(actions.flatMap((action) => action.fields ?? []))]
