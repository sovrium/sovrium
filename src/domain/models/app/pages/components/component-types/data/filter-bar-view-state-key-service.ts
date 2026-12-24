/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { VIEW_STATE_MAX_KEY_LENGTH } from '@/domain/models/api/tables/view-state'

/**
 * The key a signed-in reader's applied filter-bar conditions are kept under:
 * `<page path>#<bar id>`, in the same store as a grid's arrangement.
 *
 * The page path is the page's DECLARED `path`, so a record page remembers one
 * set for all its records. The bar id is its `props.id`, else
 * `filter-bar:<channel>`: two bars without an id on one channel of one page
 * publish the same expression, so they share one memory.
 *
 * Read by the page render (which applies the memory before the page is drawn)
 * and by the view-state routes (which keep a filter only under a key naming a
 * bar of a page the reader may open), so the two agree on which bar a key names.
 */

/** The id a bar without `props.id` is keyed by: its channel, prefixed. */
const BAR_ID_PREFIX = 'filter-bar:'

/** The bar's own id: its `props.id`, else its channel prefixed; none without a channel. */
const barIdOf = (bar: Raw): string | undefined => {
  const props = isRecord(bar['props']) ? bar['props'] : {}
  const { id } = props
  if (typeof id === 'string' && id !== '') return id
  const publishes = isRecord(bar['publishes']) ? bar['publishes'] : {}
  const { bindTo } = publishes
  return typeof bindTo === 'string' && bindTo !== '' ? `${BAR_ID_PREFIX}${bindTo}` : undefined
}

/** The key of `bar` on a page declared at `path`, or `undefined` past the longest a key may be. */
export function filterBarKeyOf(path: string, bar: Raw): string | undefined {
  const id = barIdOf(bar)
  if (id === undefined) return undefined
  const key = `${path}#${id}`
  return key.length > VIEW_STATE_MAX_KEY_LENGTH ? undefined : key
}

/** Every filter bar of `page` that has a key, with that key, at any depth. */
export function filterBarKeysOf(page: {
  readonly path?: unknown
  readonly components?: unknown
}): ReadonlyMap<Raw, string> {
  const { path } = page
  if (typeof path !== 'string') return new Map()
  return new Map(
    objectNodes(page.components ?? []).flatMap((node): readonly (readonly [Raw, string])[] => {
      if (node['type'] !== 'filter-bar') return []
      const key = filterBarKeyOf(path, node)
      return key === undefined ? [] : [[node, key]]
    })
  )
}

/** Whether `key` names a filter bar of one of `pages`. */
export const namesDeclaredFilterBar = (
  pages: readonly { readonly path?: unknown; readonly components?: unknown }[],
  key: string
): boolean => pages.some((page) => [...filterBarKeysOf(page).values()].includes(key))
