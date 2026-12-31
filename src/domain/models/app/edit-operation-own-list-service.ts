/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the app already lists a kind of thing: the columns its own list shows,
 * and what a row of it opens. A new list of the same kind is made alike, so it
 * never shows a detail the app keeps for its own use.
 *
 * Read on what a page draws, the shared parts it places included.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { drawnItems } from './pages/placement-expansion-service'

type Node = Readonly<Record<string, unknown>>

/** The records each component drawn under `node` shows, in the order the page shows them. */
const sourcesUnder = (node: unknown): readonly Node[] => {
  if (Array.isArray(node)) return node.flatMap(sourcesUnder)
  if (!isRecord(node)) return []
  const source = node['dataSource']
  return [
    ...(isRecord(source) && typeof source['table'] === 'string' ? [source] : []),
    ...Object.values(node).flatMap(sourcesUnder),
  ]
}

/** A page a menu can open, with what it draws: never the page of one record. */
const openablePages = (
  doc: Node
): ReadonlyArray<{ readonly path: string; readonly drawn: unknown }> => {
  const templates = arrayOf(doc['components'])
  return arrayOf(doc['pages'])
    .filter(isRecord)
    .flatMap(({ path, components }) =>
      typeof path === 'string' && !path.includes(':')
        ? [{ path, drawn: drawnItems(arrayOf(components), templates) }]
        : []
    )
}

/**
 * The addresses of the pages about a kind of thing, the closest first: those
 * that open on all of its records, then those that show some of them.
 */
export const pagesAbout = (doc: Node, table: string): readonly ReadonlySet<string>[] => {
  const pages = openablePages(doc).map(({ path, drawn }) => ({
    path,
    sources: sourcesUnder(drawn),
  }))
  const own = pages.filter(
    ({ sources: [first] }) => first?.['table'] === table && first['filter'] === undefined
  )
  const showing = pages.filter(({ sources }) => sources.some((source) => source['table'] === table))
  return [own, showing].map((each) => new Set(each.map(({ path }) => path)))
}

/** Every list of `table` drawn under `node`, in the order the page shows them. */
const listsUnder = (node: unknown, table: string): readonly Node[] => {
  if (Array.isArray(node)) return node.flatMap((each) => listsUnder(each, table))
  if (!isRecord(node)) return []
  const source = node['dataSource']
  const isList =
    node['type'] === 'table' &&
    isRecord(source) &&
    source['table'] === table &&
    arrayOf(node['columns']).length > 0
  return isList ? [node] : Object.values(node).flatMap((each) => listsUnder(each, table))
}

/** Whether a list shows every record of its kind, or a view of them, rather than a few picked for one page. */
const isWhole = (list: Node): boolean =>
  isRecord(list['dataSource']) && list['dataSource']['filter'] === undefined

/** What a list opens or runs by naming another part of its page, which a new page does not have. */
const needsPart = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(needsPart)
  if (!isRecord(value)) return false
  return value['component'] !== undefined || Object.values(value).some(needsPart)
}

/** Whether a column is on screen when the list opens. */
const isShown = (column: unknown): boolean =>
  isRecord(column) &&
  column['visible'] !== false &&
  column['visible'] !== 'hidden' &&
  !needsPart(column)

/** What a new list takes from the app's own beside its columns. */
const LAYOUT_KEYS = ['viewSwitcher', 'phoneLayout', 'pagination', 'rowHeight'] as const

/**
 * What a new list of `table` is laid out with, read from the app's own list of
 * it: its columns on screen, and what a row opens when that is a page. Nothing
 * when no page lists that kind of thing, or only beside one record.
 */
export const ownListLayout = (doc: Node, table: string): Node => {
  const lists = openablePages(doc).flatMap(({ drawn }) => listsUnder(drawn, table))
  const own = lists.find(isWhole) ?? lists[0]
  if (own === undefined) return {}
  const columns = arrayOf(own['columns']).filter(isShown)
  if (columns.length === 0) return {}
  const opens = own['onRowClick']
  return {
    ...Object.fromEntries(
      LAYOUT_KEYS.flatMap((key) => (own[key] === undefined ? [] : [[key, own[key]]]))
    ),
    columns,
    ...(isRecord(opens) && !needsPart(opens) ? { onRowClick: opens } : {}),
  }
}
