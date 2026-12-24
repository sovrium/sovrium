/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a list drawn from `listDisplay.itemTemplate` pages its records. Its page
 * size is its binding's `limit`; a binding that declares no `limit` but an
 * appending `pagination` (`loadMore` or `infinite`) pages by that
 * `pagination.pageSize`, and the style names the list's way to the next page
 * when `listDisplay.loadMore` names none. A numbered `pagination` draws page
 * controls a list over an item template does not have, so it leaves the list
 * as it was. Pure: no I/O, no schema import.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

type RawRecord = Readonly<Record<string, unknown>>

/** The `listDisplay.loadMore` an appending `pagination.style` stands for. */
const LOAD_MORE_OF_STYLE: Readonly<Record<string, string>> = {
  loadMore: 'button',
  infinite: 'infinite',
}

/** The binding's appending pagination: its page size and its `loadMore`, when it declares one. */
const appendingPagination = (
  binding: RawRecord
): { readonly pageSize: number; readonly loadMore: string } | undefined => {
  const { pagination } = binding
  if (!isRecord(pagination)) return undefined
  const loadMore = LOAD_MORE_OF_STYLE[String(pagination['style'])]
  const { pageSize } = pagination
  if (loadMore === undefined || typeof pageSize !== 'number' || pageSize <= 0) return undefined
  return { pageSize, loadMore }
}

/**
 * The binding a list reads its pages through, its appending `pagination`'s
 * page size written as its `limit` when it declares none; any other binding
 * as it was.
 */
export const listPagedBinding = (binding: unknown): unknown => {
  if (!isRecord(binding) || binding['limit'] !== undefined) return binding
  const paging = appendingPagination(binding)
  return paging === undefined ? binding : { ...binding, limit: paging.pageSize }
}

/**
 * The `listDisplay` a list draws, its way to the next page taken from its
 * binding's appending `pagination` when it names none of its own.
 */
const listPagedDisplay = (display: unknown, binding: unknown): unknown => {
  if (!isRecord(binding) || binding['limit'] !== undefined) return display
  if (isRecord(display) && display['loadMore'] !== undefined) return display
  const paging = appendingPagination(binding)
  if (paging === undefined) return display
  return { ...(isRecord(display) ? display : {}), loadMore: paging.loadMore }
}

/**
 * A list's binding and its `listDisplay`, paged by its appending `pagination`
 * as {@link listPagedBinding} and {@link listPagedDisplay} read it.
 */
export const listPaging = (
  component: unknown
): { readonly binding: unknown; readonly display: unknown } => {
  const node: RawRecord = isRecord(component) ? component : {}
  return {
    binding: listPagedBinding(node['dataSource']),
    display: listPagedDisplay(node['listDisplay'], node['dataSource']),
  }
}
