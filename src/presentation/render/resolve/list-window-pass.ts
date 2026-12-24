/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The window each paged list drawn from `children` shows, read from the page
 * address before any row is read.
 *
 * A list the server draws once on its page (it is a region: a list repeated in
 * each row of another is none, and draws its first window) with a
 * `pagination`, or a `limit` with `listDisplay.loadMore`, is handed the window
 * its parameter names (`<key>.page`, `list-window-service.ts`) and the page
 * address its controls lead from, as a private marker the list's read spends
 * (`list-window-read.ts`). The value is bounded here, before anything reads
 * it: anything but a page number is the first window.
 */

import { mapObjectNodes, objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  listWindowKeysOf,
  listWindowPagingOf,
  windowNumberOf,
  windowParamOf,
  type ListWindowPaging,
  type WindowAddressBase,
} from '@/domain/models/app/pages/components/component-types/data/list/list-window-service'
import { REGION_ATTRIBUTE } from '@/domain/models/app/pages/data-plan/region-read-sets-service'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

/** The private marker a paged list carries from this pass to its read. */
export const LIST_WINDOW_MARKER = '_listWindow'

/** What a paged list is handed: its key, the window asked, how it pages, where its controls lead. */
export interface ListWindowAsked {
  readonly key: string
  readonly asked: number
  readonly paging: ListWindowPaging
  readonly base: WindowAddressBase
}

type Node = Readonly<Record<string, unknown>>

/** A paged list the server draws once on its page: its region, its author's id, how it pages. */
interface PagedList {
  readonly region: string
  readonly id?: string | undefined
  readonly paging: ListWindowPaging
}

/** Whether `node` is a list the server draws from its `children`, reading rows of a table. */
const drawsTableRows = (node: Node): boolean => {
  const { dataSource, children, listDisplay } = node
  if (node['type'] !== 'list' || !isRecord(dataSource)) return false
  const { mode, table } = dataSource
  const island = isRecord(listDisplay) && listDisplay['itemTemplate'] !== undefined
  const rows = typeof table === 'string' && (mode === undefined || mode === 'list')
  return Array.isArray(children) && children.length > 0 && !island && rows
}

/** `node` as a paged list drawn from `children` on its own region, when it is one. */
const pagedListOf = (node: Node): PagedList | undefined => {
  const { props, dataSource, listDisplay } = node
  if (!drawsTableRows(node) || !isRecord(props)) return undefined
  const { [REGION_ATTRIBUTE]: region, id } = props
  const paging = listWindowPagingOf(dataSource, listDisplay)
  if (typeof region !== 'string' || paging === undefined) return undefined
  return { region, paging, ...(typeof id === 'string' ? { id } : {}) }
}

/** The page address a window control leads from: the path, and the parameters it carries. */
const addressBaseOf = (
  address: string,
  query: Readonly<Record<string, string>> | undefined
): WindowAddressBase => ({
  path: address.split('?')[0] ?? address,
  params: Object.entries(query ?? {}).filter(([name]) => name !== '_partial'),
})

/**
 * `page` with each paged list drawn from `children` handed its window, read
 * from `query` under its key; `mirrored` are the address keys the page's
 * controls write, `address` the page's own (path and query). A page with no
 * known address, or no such list, comes back as it was.
 */
export function markListWindows(
  page: Page,
  query: Readonly<Record<string, string>> | undefined,
  {
    address,
    mirrored,
  }: { readonly address?: string | undefined; readonly mirrored: ReadonlySet<string> }
): Page {
  if (address === undefined) return page
  const lists = objectNodes(page.components).flatMap((node) => pagedListOf(node) ?? [])
  if (lists.length === 0) return page
  const keys = listWindowKeysOf(lists, mirrored)
  const base = addressBaseOf(address, query)
  const components = mapObjectNodes(page.components, (node) => {
    const list = pagedListOf(node)
    const key = list === undefined ? undefined : keys.get(list.region)
    if (list === undefined || key === undefined) return node
    const asked: ListWindowAsked = {
      key,
      asked: windowNumberOf(query?.[windowParamOf(key)]),
      paging: list.paging,
      base,
    }
    const props = node['props'] as Node
    return { ...node, props: { ...props, [LIST_WINDOW_MARKER]: asked } }
  })
  return { ...page, components: components as Page['components'] }
}

/** Whether `value` is the marker {@link markListWindows} wrote. */
const isListWindowAsked = (value: unknown): value is ListWindowAsked =>
  isRecord(value) &&
  typeof value['key'] === 'string' &&
  typeof value['asked'] === 'number' &&
  isRecord(value['paging']) &&
  isRecord(value['base'])

/** The window a list's read was handed, when it pages. */
export const listWindowAskedOf = (component: Component): ListWindowAsked | undefined => {
  const marked: unknown = component.props?.[LIST_WINDOW_MARKER]
  return isListWindowAsked(marked) ? marked : undefined
}
