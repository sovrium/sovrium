/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { hasUpdatePermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import {
  boardDrawnFields,
  gridDrawnFields,
  listDrawnFields,
  nameableFields,
  openedViews,
  type ReaderJudge,
  withSaveVersion,
} from '@/domain/models/app/pages/data-plan/drawn-fields-service'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  tableOpensForReader,
  viewOpensForReader,
} from '@/domain/models/app/tables/views/view-grant-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import {
  componentFields,
  entryAsComponent,
  keyOf,
  rewriteComponent,
  type ComponentEntry,
} from '@/presentation/render/resolve/component-rewrite'
import { writeGateRoles } from '@/presentation/render/resolve/write-permission-gates'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * The fields each element that draws rows of a table draws, stamped on its
 * `dataSource` as `readFields`: a grid's, a board's and a list's reads then ask
 * those fields alone (`?fields=`), the page data plan's first read and the
 * island's every later one alike, and the server draws the first page from the
 * same read (`drawn-fields-service.ts`).
 *
 * Stamped once, before the page's data is resolved, so the resolver that draws
 * the first page and the renderer that names the element's planned read both
 * read the same binding and ask the same question.
 */

type Table = NonNullable<App['tables']>[number]

/** Whether a grid bound to a view reads it grouped: its rows then answer group summaries. */
const readsGroupedView = (binding: unknown, table: Table): boolean => {
  const view = keyOf(binding, 'view')
  return typeof view === 'string' && findViewByKey(table.views, view)?.groupBy !== undefined
}

/** Who reads the page: her role and groups, or a visitor's (no role). */
type Reader = Parameters<typeof isFieldReadableByCaller>[2]

/** The reader of a page drawn for `session`. */
const readerOf = (session: SessionInfo | undefined): Reader =>
  session === undefined
    ? { role: SIGNED_OUT_VISITOR_ROLE, groups: [] }
    : { role: session.role, groups: session.groups ?? [] }

/**
 * The fields a node of `type` draws over `table`, among those its reader may
 * read through the views she may open (a field she may not read is never
 * named, even in a read's address), or `undefined` to ask every field. Read
 * off the whole node but its binding.
 */
const drawnFieldsFor = (
  node: Readonly<Record<string, unknown>>,
  table: Table,
  judge: ReaderJudge
): string | undefined => {
  const names = nameableFields(node, table, judge)
  if (names.length === 0) return undefined
  const { dataSource: _binding, ...drawn } = node
  if (node['type'] === 'kanban') return boardDrawnFields(drawn, names)
  if (node['type'] === 'list') {
    const itemTemplate = keyOf(node['listDisplay'], 'itemTemplate')
    // A list bound to a grouped view draws its rows under the view's groups,
    // so it reads the field they group by beside the ones its items print.
    const viewGroupBy = openedViews(node, table, judge.opens).map((view) => view.groupBy)
    return itemTemplate === undefined
      ? undefined
      : listDrawnFields({ ...drawn, viewGroupBy }, names)
  }
  if (node['type'] !== 'table' || readsGroupedView(node['dataSource'], table)) return undefined
  const views = openedViews(node, table, judge.opens).map((view) => ({
    fields: view.fields,
    groupBy: view.groupBy,
  }))
  return gridDrawnFields({ ...drawn, groupBy: [node['groupBy'], views] }, names)
}

/**
 * Whether a node can save its rows for its reader with the version it started
 * from: she may update its table, and it is a grid with a column declaring
 * `editable: true` or an `autoSave`. A board's move sends no version, so a
 * board asks for none.
 */
const savesRows = (
  node: Readonly<Record<string, unknown>>,
  table: Table,
  { app, session }: { readonly app: App; readonly session: SessionInfo | undefined }
): boolean => {
  if (!hasUpdatePermissionForRoles(table, writeGateRoles(session), app)) return false
  if (node['type'] !== 'table') return false
  const columns = Array.isArray(node['columns']) ? (node['columns'] as readonly unknown[]) : []
  return (
    node['autoSave'] !== undefined || columns.some((column) => keyOf(column, 'editable') === true)
  )
}

/** The table a node draws rows of, when it reads one directly (no control, no system source). */
const ownTableOf = (node: Readonly<Record<string, unknown>>, app: App): Table | undefined => {
  const binding = node['dataSource']
  const table = keyOf(binding, 'table')
  if (typeof table !== 'string') return undefined
  if (['system', 'bindTo', 'sharedFilter'].some((key) => keyOf(binding, key) !== undefined))
    return undefined
  return app.tables?.find((candidate) => candidate.name === table)
}

/** Each child entry of a node, at any depth, the node first. */
const nodesIn = (items: ReadonlyArray<ComponentEntry> | undefined): readonly Node[] =>
  (items ?? []).flatMap((item) => {
    if (typeof item === 'string') return []
    const node = componentFields(entryAsComponent(item))
    const { children } = node
    return [node, ...(Array.isArray(children) ? nodesIn(children as ComponentEntry[]) : [])]
  })

type Node = Readonly<Record<string, unknown>>

/**
 * The question an element asks of its rows, less the fields: its type, its
 * binding, its paging and its summary. Two elements asking the same one read
 * the same rows.
 */
const questionOf = (node: Node): string =>
  JSON.stringify([node['type'], node['dataSource'], node['pagination'], node['summary']])

/** The union of the fields several elements ask; every field when one of them asks every field. */
const unionOf = (asked: readonly (string | undefined)[]): string | undefined =>
  asked.includes(undefined)
    ? undefined
    : [...new Set(asked.flatMap((fields) => (fields as string).split(',')))].toSorted().join(',')

/**
 * Every grid, board and list of `items` with the fields it draws on its
 * binding, for the page's reader. Elements asking the same rows (the same
 * type, binding, paging and summary) ask the union of their fields, so the
 * page reads them once and carries one answer for them.
 * Only the app's own tables are read: a mounted console's grids over its host's
 * tables ask every field.
 */
export const withDrawnFields = <T extends ReadonlyArray<ComponentEntry> | undefined>(
  items: T,
  { app, session }: { readonly app: App; readonly session?: SessionInfo | undefined }
): T => {
  const reader = readerOf(session)
  const viewReader = callerReaderFromSession(session, app)
  const fieldsOf = (node: Node, table: Table): string | undefined =>
    withSaveVersion(
      drawnFieldsFor(node, table, {
        readsTable: tableOpensForReader(app, table, viewReader),
        readable: (field) => isFieldReadableByCaller(app, table.name, reader, field),
        opens: (view) => viewOpensForReader(app, table, view, viewReader),
      }),
      savesRows(node, table, { app, session })
    )
  const asked = nodesIn(items).reduce((byQuestion, node) => {
    const table = ownTableOf(node, app)
    if (table === undefined) return byQuestion
    const question = questionOf(node)
    return new Map([
      ...byQuestion,
      [question, [...(byQuestion.get(question) ?? []), fieldsOf(node, table)]],
    ])
  }, new Map<string, readonly (string | undefined)[]>())
  const stamp = (item: ComponentEntry): ComponentEntry => {
    if (typeof item === 'string') return item
    const component = entryAsComponent(item)
    const node = componentFields(component)
    const { children } = node
    const walked = Array.isArray(children)
      ? rewriteComponent(component, {
          children: (children as ReadonlyArray<ComponentEntry>).map(stamp),
        })
      : component
    const readFields =
      ownTableOf(node, app) === undefined ? undefined : unionOf(asked.get(questionOf(node)) ?? [])
    if (readFields === undefined) return walked
    // A named table means an object binding: the guard only says so to the compiler.
    const dataSource = isRecord(node['dataSource']) ? node['dataSource'] : {}
    return rewriteComponent(walked, { dataSource: { ...dataSource, readFields } })
  }
  return items?.map(stamp) as T
}
