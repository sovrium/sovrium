/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { readKeyOf, readOfKey, type ReadQuery } from '@/domain/models/api/tables/read-key'
import {
  cappedPageSize,
  gridPagination,
  sortParam,
} from '@/domain/models/api/tables/records-read-query'
import type { DataTablePagination } from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { DataSort } from '@/domain/models/app/pages/components/data-source'

/**
 * The page data plan's reads of a system endpoint (`dataSource.system`): a
 * figure's or a chart's whole answer, and a grid's first page.
 */

/** One planned read: the key the island looks its answer up by, and the GET it names. */
export interface PlannedRead {
  readonly key: string
  readonly path: string
  readonly query: ReadQuery
}

export const planned = (path: string, query: ReadQuery): PlannedRead => ({
  key: readKeyOf(path, query),
  path,
  query,
})

/** A system endpoint the plan may read: a path of the app's own API, no placeholder left. */
const PLANNABLE_ENDPOINT = /^\/api\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/

/** The endpoint, when the plan may read it; `undefined` for anything else. */
export const plannableEndpoint = (endpoint: unknown): string | undefined =>
  typeof endpoint === 'string' && PLANNABLE_ENDPOINT.test(endpoint) && !endpoint.includes('..')
    ? endpoint
    : undefined

/** A system source: an endpoint of the app's own API, and the static query it is read with. */
export interface PlannedSystemSource {
  readonly endpoint?: unknown
  readonly query?: Readonly<Record<string, string | number | boolean>>
}

/**
 * The read of a system source: the GET its island sends, its endpoint with its
 * static query (every value as text, as the browser writes it). Not planned for
 * an endpoint that still holds a placeholder or names anything but the app's
 * own API.
 */
export function planSystemRead(system: PlannedSystemSource | undefined): PlannedRead | undefined {
  const endpoint = plannableEndpoint(system?.endpoint)
  if (endpoint === undefined) return undefined
  const query = Object.fromEntries(
    Object.entries(system?.query ?? {}).map(([name, value]) => [name, String(value)] as const)
  )
  return planned(endpoint, query)
}

/**
 * The private key a system binding carries what its channel holds as the page
 * opens under: the value of each control publishing on `bindTo`, read off the
 * page's address, else none. Stamped by the renderer, which alone sees the
 * controls and the address (`render/resolve/channel-opening.ts`); absent when a
 * control opens on a value the server does not work out. A symbol, so whatever
 * prints a binding (an island's props, a page exported to a design tool) prints
 * the one the author wrote.
 */
export const CHANNEL_OPENING: unique symbol = Symbol('channel opening')

/** What a binding was handed under {@link CHANNEL_OPENING}. */
const openingHeldBy = (system: object | undefined): unknown =>
  (system as { readonly [CHANNEL_OPENING]?: unknown } | undefined)?.[CHANNEL_OPENING]

/** What a grid over a system endpoint is handed that its first page depends on. */
export interface PlannedSystemPageInputs {
  readonly dataSource?: {
    readonly system?: unknown
    readonly bindTo?: unknown
    readonly sort?: readonly DataSort[]
    readonly limit?: number
    readonly pagination?: { readonly pageSize?: number }
  }
  readonly pagination?: DataTablePagination
  readonly groupBy?: unknown
  readonly summary?: readonly unknown[]
}

/** The params a channel adds to a system read: every value it holds, an empty one withdrawn. */
const openingParams = (opening: unknown): ReadQuery =>
  Object.fromEntries(
    Object.entries(isRecord(opening) ? opening : {}).flatMap(([name, value]) =>
      typeof value === 'string' && value !== '' ? [[name, value] as const] : []
    )
  )

/**
 * A grid's first page of a system endpoint, as its island asks for it: the
 * source's static query, what the grid's channel holds as the page opens, then
 * the first page at the grid's size and its sort.
 *
 * Planned only for a grid that numbers its pages (`pagination`): a window with
 * the endpoint's own total beside it. One that declares none is handed the
 * endpoint's whole answer, of a size the page cannot bound, and reads it after
 * load; so does a feed (`loadMore`, `infinite`), a grouped grid, one whose
 * summary re-reads the endpoint unwindowed, one whose endpoint or query still
 * holds a placeholder, and one on a channel whose opening the server did not
 * work out.
 */
export function planSystemPageRead(inputs: PlannedSystemPageInputs): PlannedRead | undefined {
  const { dataSource = {} } = inputs
  const system = isRecord(dataSource.system) ? dataSource.system : undefined
  if (awaitsItsChannel(dataSource, system)) return undefined
  const { pagination: sized } = dataSource
  const pagination = gridPagination(inputs.pagination, {
    system,
    ...(sized && { pagination: sized }),
  })
  if (pagination === undefined || !readsOneWindow(inputs, pagination)) return undefined
  const read = planSystemRead(system)
  if (read === undefined || Object.values(read.query).some(holdsPlaceholder)) return undefined
  return planned(read.path, {
    limit: String(cappedPageSize(dataSource.limit, pagination.pageSize)),
    ...read.query,
    ...openingParams(openingHeldBy(system)),
    page: '1',
    ...sortedBy(dataSource.sort),
  })
}

const sortedBy = (sort: readonly DataSort[] | undefined): ReadQuery => {
  const param = sortParam(sort)
  return param === undefined ? {} : { sort: param }
}

/** Whether a grid listens to a channel whose opening the server did not work out. */
const awaitsItsChannel = (
  dataSource: { readonly bindTo?: unknown },
  system: Readonly<Record<string, unknown>> | undefined
): boolean =>
  (system?.['bindTo'] ?? dataSource.bindTo) !== undefined && openingHeldBy(system) === undefined

/** Whether a grid's first page is one numbered window: no feed, no groups, no summary. */
const readsOneWindow = (
  inputs: PlannedSystemPageInputs,
  pagination: DataTablePagination
): boolean =>
  pagination.style !== 'loadMore' &&
  pagination.style !== 'infinite' &&
  inputs.groupBy === undefined &&
  (inputs.summary ?? []).length === 0

/** Whether a query value still names something the page fills (`$param.x`, `$window.start`). */
const holdsPlaceholder = (value: ReadQuery[string]): boolean =>
  (typeof value === 'string' ? [value] : value).some((one) => one.startsWith('$'))

/**
 * Whether `key` names one page of one of `endpoints`: the first page of a grid
 * over a system endpoint, never a figure's or a chart's whole read of it.
 */
export const isSystemPageKey = (key: string, endpoints: ReadonlySet<string>): boolean => {
  const { path, query } = readOfKey(key)
  return endpoints.has(path) && query['page'] !== undefined && query['limit'] !== undefined
}
