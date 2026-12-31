/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { VIEW_STATE_MAX_KEY_LENGTH } from '@/domain/models/api/tables/view-state'
import { collectDataTableComponents } from './table-components-service'

/**
 * The key a signed-in reader's arrangement of one grid is kept under:
 * `<page path>#<grid id>`.
 *
 * The page path is the page's DECLARED `path` (a record page `/projects/:id`
 * keeps one arrangement for every project), and the grid id its `props.id`. A
 * grid without one is named by its binding and its rank among the grids of the
 * page bound the same way, in page order: `<table>@<n>`, `<table>.<view>@<n>`
 * or `<endpoint>@<n>`, `n` counting from 1.
 *
 * Read off the page as declared, before any pass expands or gates it, by both
 * the page render (which stamps each grid with its key) and the arrangement
 * routes (which store only under a key naming a grid of the app), so the two
 * always agree on which grid a key names. A grid inside a `{ component }`
 * reference is not walked by either, and keeps its arrangement for the visit.
 */

/** The prop a grid carries its key under, from the page stamp to its renderer. */
export const VIEW_STATE_KEY_PROP = '_viewStateKey'

/** What a grid reads, as its key names it: its table (and view), or its endpoint. */
const bindingOf = (grid: Raw): string | undefined => {
  const { dataSource } = grid
  if (!isRecord(dataSource)) return undefined
  const { table, view, system, systemSource } = dataSource
  if (typeof table === 'string') {
    return typeof view === 'string' || typeof view === 'number' ? `${table}.${String(view)}` : table
  }
  if (isRecord(system) && typeof system['endpoint'] === 'string') return system['endpoint']
  return typeof systemSource === 'string' ? systemSource : undefined
}

/** The grid's own `props.id`, when it declares one. */
const declaredIdOf = (grid: Raw): string | undefined => {
  const id = isRecord(grid['props']) ? grid['props']['id'] : undefined
  return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * Every grid of `page` that has a key, with that key. A grid with neither an
 * id nor a binding (rows written in the config), or whose key would pass the
 * longest a key may be, has none.
 */
export function gridKeysOf(page: {
  readonly path?: unknown
  readonly components?: unknown
}): ReadonlyMap<Raw, string> {
  const { path } = page
  if (typeof path !== 'string') return new Map()
  const grids = collectDataTableComponents(page.components ?? [])
  const bindings = grids.map(bindingOf)
  const keyed = grids.flatMap((grid, index): readonly (readonly [Raw, string])[] => {
    const binding = bindings[index]
    const rank = bindings.slice(0, index + 1).filter((other) => other === binding).length
    const id = declaredIdOf(grid) ?? (binding === undefined ? undefined : `${binding}@${rank}`)
    const key = id === undefined ? undefined : `${path}#${id}`
    return key === undefined || key.length > VIEW_STATE_MAX_KEY_LENGTH ? [] : [[grid, key]]
  })
  return new Map(keyed)
}

/** Whether `key` names a grid of one of `pages`. */
export const namesDeclaredGrid = (
  pages: readonly { readonly path?: unknown; readonly components?: unknown }[],
  key: string
): boolean => pages.some((page) => [...gridKeysOf(page).values()].includes(key))

/**
 * `node` with each grid of `stamps` carrying its stamp's props beside its own,
 * at any depth; every branch holding no such grid is kept as it was, the same
 * object, so a pass reading identity sees no change there.
 */
export const withStampedGrids = (node: unknown, stamps: ReadonlyMap<Raw, Raw>): unknown => {
  if (Array.isArray(node)) {
    const mapped = node.map((child: unknown) => withStampedGrids(child, stamps))
    return mapped.every((child, index) => child === node[index]) ? node : mapped
  }
  if (!isRecord(node)) return node
  const entries = Object.entries(node).map(
    ([name, value]) => [name, withStampedGrids(value, stamps)] as const
  )
  const changed = entries.some(([name, value]) => value !== node[name])
  const walked: Raw = changed ? Object.fromEntries(entries) : node
  const stamp = stamps.get(node)
  if (stamp === undefined) return walked
  const props = isRecord(walked['props']) ? walked['props'] : {}
  return { ...walked, props: { ...props, ...stamp } }
}

/**
 * `page` with each of its grids carrying its key (`props._viewStateKey`), or
 * `page` itself when it holds no grid with one.
 */
export function withGridKeys<P extends { readonly path?: unknown; readonly components?: unknown }>(
  page: P
): P {
  const keys = gridKeysOf(page)
  if (keys.size === 0) return page
  const stamps = new Map([...keys].map(([grid, key]) => [grid, { [VIEW_STATE_KEY_PROP]: key }]))
  return { ...page, components: withStampedGrids(page.components, stamps) }
}

/** The key a grid was stamped with, when it carries one. */
export const stampedGridKeyOf = (props: unknown): string | undefined => {
  const key = isRecord(props) ? props[VIEW_STATE_KEY_PROP] : undefined
  return typeof key === 'string' ? key : undefined
}
