/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records list's filter with the caller's live shared records in it: ONE
 * result set, under the request's own filter, search, sort and paging, with
 * one total.
 *
 * The rows the list admits become « what her own rules admit, or a shared
 * record », both under the request's conditions. A shared record is offered
 * only when its share keeps every field the request filters or sorts on, and
 * a search finds it only through the fields its share shows unmasked, so a
 * query can never tell her anything about a field the share does not show;
 * and none is offered to a request for figures or groups, which stay by role.
 */

import { buildSearchFilter, type SearchFilterInput } from './list-records-search'
import { admitSharedIds, sharedListOf } from './record-share-grant'
import {
  buildListFilter,
  mergeFilters,
  type FilterNode,
  type FilterStructure,
} from './row-level-read-helpers'
import type { Table } from '@/domain/models/app'
import type { Context } from 'hono'

/** The record keys every share shows, whatever its fields. */
const ALWAYS_KEPT: ReadonlySet<string> = new Set(['id', 'createdAt', 'updatedAt', 'created_at'])

/** Every field name a filter's leaves compare. */
export const fieldsNamedBy = (filter: unknown): readonly string[] => {
  if (Array.isArray(filter)) return filter.flatMap(fieldsNamedBy)
  if (typeof filter !== 'object' || filter === null) return []
  const node = filter as Readonly<Record<string, unknown>>
  if (typeof node['field'] === 'string') return [node['field']]
  return [...fieldsNamedBy(node['and']), ...fieldsNamedBy(node['or'])]
}

/** The field names a `sort` parameter orders by (`title:asc,-amount`). */
export const fieldsSortedBy = (sort: string | undefined): readonly string[] =>
  (sort ?? '')
    .split(',')
    .map((part) => part.trim().replace(/^-/, '').split(':')[0] ?? '')
    .filter((name) => name !== '')

/** One offered shared record: its id, and the fields its share shows unmasked. */
interface OfferedShare {
  readonly id: string
  readonly shown: ReadonlySet<string>
}

/** The shared records this request's list may hold, given what it filters and sorts on. */
const offeredShares = (
  c: Context,
  table: Table | undefined,
  named: readonly string[]
): readonly OfferedShare[] => {
  const list = table === undefined ? undefined : sharedListOf(c, table.name)
  if (list === undefined) return []
  if (c.req.query('aggregate') !== undefined || c.req.query('groupBy') !== undefined) return []
  return [...list.keeps]
    .filter(([, kept]) => named.every((name) => ALWAYS_KEPT.has(name) || kept.has(name)))
    .map(([id, kept]) => ({ id, shown: list.searchable?.get(id) ?? kept }))
}

/**
 * The condition each offered shared record is listed under: its id, and the
 * search matched over the fields its share shows. Records whose shares show
 * the same fields share one condition.
 */
export const sharedConditions = (
  offered: readonly OfferedShare[],
  searchOver: ((shown: ReadonlySet<string>) => FilterStructure) | undefined
): readonly FilterNode[] => {
  const groups = offered.reduce<ReadonlyMap<string, readonly OfferedShare[]>>((acc, share) => {
    const key = [...share.shown].toSorted().join('\u0000')
    return new Map([...acc, [key, [...(acc.get(key) ?? []), share]]])
  }, new Map())
  return [...groups.values()].map((group) => {
    const isShared = { field: 'id', operator: 'in', value: group.map((share) => share.id) }
    const search = searchOver?.(group[0]!.shown)?.and ?? []
    return search.length === 0 ? isShared : { and: [isShared, ...search] }
  })
}

/**
 * The list's merged filter (`buildListFilter`), widened to the shared records
 * the request may hold. `ownReads` is false when her own role reads none of
 * the table: she then lists her shared records alone. Her own rows are
 * searched as her role reads them; a shared record through what its share
 * shows, so a search on a field the share hides never finds it.
 */
export const listFilterWithShares = (
  c: Context,
  input: {
    readonly table: Table | undefined
    readonly guard: Parameters<typeof buildListFilter>[1]
    readonly viewFilter: FilterStructure
    readonly filter: FilterStructure
    /** The request's `?q=`, searched as her role reads (`buildSearchFilter`). */
    readonly searching: SearchFilterInput
    readonly ownReads: boolean
  }
): FilterStructure | 'empty' | 'reject' => {
  const { table, guard, viewFilter, filter, searching, ownReads } = input
  const search = buildSearchFilter(searching)
  const withSearch = mergeFilters(filter, search)
  const own = ownReads ? buildListFilter(table, guard, viewFilter, withSearch) : 'empty'
  const named = [...fieldsNamedBy(filter), ...fieldsSortedBy(c.req.query('sort'))]
  const offered = offeredShares(c, table, named)
  admitSharedIds(
    c,
    offered.map((share) => share.id)
  )
  if (offered.length === 0) return own
  const searchOver = (shown: ReadonlySet<string>) => buildSearchFilter(searching, shown)
  const shared = sharedConditions(offered, search === undefined ? undefined : searchOver)
  return widenedToShared(own, {
    merged: mergeFilters(viewFilter, filter),
    ownMerged: mergeFilters(viewFilter, withSearch),
    shared,
  })
}

/** `own` (her rows under the request's conditions) or one of the `shared` records under them. */
const widenedToShared = (
  own: FilterStructure | 'empty' | 'reject',
  parts: {
    readonly merged: FilterStructure
    readonly ownMerged: FilterStructure
    readonly shared: ReturnType<typeof sharedConditions>
  }
): FilterStructure => {
  const { merged, ownMerged, shared } = parts
  const anyShared = shared.length === 1 ? shared[0]! : { or: [...shared] }
  if (own === 'empty' || own === 'reject') return mergeFilters(merged, { and: [anyShared] })
  // No row rule narrows her own rows: the program adds the shared ones to the rows it admits.
  const ownConditions = own?.and ?? []
  if (ownConditions.length === (ownMerged?.and ?? []).length) return own
  return mergeFilters(merged, { and: [{ or: [{ and: ownConditions }, ...shared] }] })
}
