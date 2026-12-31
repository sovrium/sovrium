/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records a `record-picker` starts on, named before the page is drawn.
 *
 * A picker's `defaultValue` is a record id, or a list of ids with `multiple`.
 * The reader sees those records by name the moment the page opens, so the
 * names travel with the page rather than being looked up by the browser once
 * it has loaded: the server reads them here, through the records gate as THIS
 * reader (`readRowsForCaller`), and stamps them on the picker's props.
 *
 * A record the reader may not read, or one that does not exist, is left out:
 * the picker starts without it, and its name never reaches the page. A
 * visitor who may not read the table at all gets no starting record.
 */

import { readRowsForCaller } from './record-read-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/** The prop the picker island reads its starting records from. */
export const STARTING_LINKS_KEY = '_startingLinks'

type Node = Readonly<Record<string, unknown>>

/** One starting record: its id and its name, as a candidate carries them. */
interface StartingLink {
  readonly value: string
  readonly label: string
}

/** The starting ids a picker declares, in the order written. */
const startingIds = (node: Node): readonly string[] => {
  const declared = node['defaultValue']
  const ids = Array.isArray(declared) ? declared : declared === undefined ? [] : [declared]
  return ids
    .filter((id) => typeof id === 'string' || typeof id === 'number')
    .map(String)
    .filter((id) => id !== '')
}

/** The table a picker reads, and the column its records are named by. */
const sourceOf = (node: Node) =>
  (node['dataSource'] as
    { readonly table?: unknown; readonly displayField?: unknown } | undefined) ?? {}

/** A picker that starts on records, or `false` for any other node. */
const startsOnRecords = (node: Node): boolean =>
  node['type'] === 'record-picker' &&
  typeof sourceOf(node).table === 'string' &&
  startingIds(node).length > 0

/** Every node of the tree, in document order. */
const walk = (nodes: readonly unknown[]): readonly Node[] =>
  nodes.flatMap((node) => {
    if (typeof node !== 'object' || node === null) return []
    const { children } = node as Node
    return [node as Node, ...(Array.isArray(children) ? walk(children) : [])]
  })

/** Read, as the reader, the records one picker starts on: named, in the order written. */
async function linksOf(
  picker: Node,
  ctx: { readonly app: App; readonly session: SessionInfo | undefined; readonly db: DataSourceDb }
): Promise<readonly StartingLink[]> {
  const { table, displayField } = sourceOf(picker)
  const ids = startingIds(picker)
  const { rows } = await readRowsForCaller({
    app: ctx.app,
    tableName: table as string,
    session: ctx.session,
    db: ctx.db,
    query: { filter: [{ field: 'id', operator: 'in', value: ids }] },
  })
  return ids.flatMap((id) => {
    const row = rows.find((candidate) => String(candidate['id']) === id)
    if (row === undefined) return []
    const name = typeof displayField === 'string' ? row[displayField] : undefined
    return [{ value: id, label: name === undefined || name === null ? id : String(name) }]
  })
}

/** Put each picker's starting records on it, leaving every other node as it was. */
const stampLinks = (
  nodes: readonly unknown[],
  links: ReadonlyMap<Node, readonly StartingLink[]>
): readonly unknown[] =>
  nodes.map((node) => {
    if (typeof node !== 'object' || node === null) return node
    const found = links.get(node as Node)
    const { children } = node as Node
    const stamped = Array.isArray(children)
      ? { ...(node as Node), children: stampLinks(children, links) }
      : (node as Node)
    return found === undefined ? stamped : { ...stamped, [STARTING_LINKS_KEY]: found }
  })

/** Name, as the reader, the records every picker of the page starts on. */
export async function resolvePickerStartingLinks(
  page: Page,
  ctx: { readonly app: App; readonly session: SessionInfo | undefined; readonly db: DataSourceDb }
): Promise<Page> {
  const components = (page.components ?? []) as readonly unknown[]
  const pickers = walk(components).filter(startsOnRecords)
  if (pickers.length === 0) return page
  const links = await Promise.all(pickers.map((picker) => linksOf(picker, ctx)))
  const byPicker = new Map(pickers.map((picker, index) => [picker, links[index] ?? []]))
  return { ...page, components: stampLinks(components, byPicker) as Page['components'] }
}
