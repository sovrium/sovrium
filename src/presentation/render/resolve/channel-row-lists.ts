/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `list` drawn through a `children` row template, on a shared-filter channel.
 *
 * Its rows are expanded on the server, which owns `$record` and every per-row
 * gate, so no island can redraw them: the channel has to reach the server's
 * read instead. Two halves, one per moment:
 *
 *  - {@link narrowChannelRowLists} runs on the page tree before the rows are
 *    read. It finds each such list, stamps it as a region the client runtime
 *    refreshes when the channel changes (`channel-region-refresh.ts`), and
 *    hands it the channel's conditions and search term as private markers.
 *    They are the ones the page ADDRESS carries for the channel, else the
 *    opening conditions of the channel's bars — the same expression the bar's
 *    hidden input already serves. The address is read in two spellings: the
 *    channel's own keys (`?<channel>.filter=`, `?<channel>.q=`,
 *    `?<channel>.@<operator>:<field>=`, the address the client re-reads the
 *    page under), and the address each control on the page mirrors itself in
 *    (`?<channel>.<field>=`), read back through that control's declaration. An
 *    address naming a field no control on the channel publishes narrows
 *    nothing.
 *  - {@link withChannelFilter} and {@link channelSearchOf} run where the
 *    list's own read is built, once the reader's field grants are known. They
 *    spend the markers and keep only the conditions on a field the table
 *    declares and the reader may read, and search only the fields she may
 *    read: the address is the reader's to write, and a condition or a match on
 *    a column hidden from her would tell her what it holds.
 */

import { mapObjectNodes, objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  filterParameterRefusal,
  LIST_SEARCH_MAX_LENGTH,
} from '@/domain/models/api/tables/list-parameter-bounds'
import { channelDataFilters } from '@/domain/models/app/pages/channel-row-filter-service'
import { isConditionKey } from '@/domain/models/app/pages/shared-filter-condition-service'
import { publisherWire } from '@/domain/models/app/pages/shared-filter-wire-service'
import { momentFieldReader } from '@/domain/models/app/tables/fields/field-types/date-time/moment-field-types-service'
import { pageSearchOf, searchTermOf } from '@/domain/models/app/tables/page-search-service'
import { buildFilterExpression } from '@/presentation/design/filter-expression'
import { renderDateClock } from '@/presentation/render/page/render-clock'
import { channelOpenings, publishedChannel } from './channel-opening'
import { rewriteComponent, tableBindingOf } from './component-rewrite'
import { markListWindows } from './list-window-pass'
import type { Page } from '@/domain/models/app/pages'
import type {
  ChannelClock,
  ReadsMoment,
} from '@/domain/models/app/pages/channel-row-filter-service'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { PageSearchValue } from '@/domain/models/app/tables/page-search-service'
import type { FilterBarCondition, FilterBarField } from '@/presentation/design/filter-expression'

/** The private resolver-to-resolver markers carrying a list's channel conditions and term. */
const CHANNEL_FILTER = '_channelFilter'
const CHANNEL_SEARCH = '_channelSearch'

/** The attribute naming a refreshed region's channel, read by the client runtime. */
const CHANNEL_REGION = 'data-channel-region'

/** The one marker every region the page's runtime redraws carries (`client-core-runtime.ts`). */
export const REDRAWN_REGION = 'data-redraw'

type Node = Readonly<Record<string, unknown>>

/** What a channel carries: its params and conditions, each a string. */
type ChannelBag = Readonly<Record<string, string>>

/** The channel a list binding listens on, when it reads rows of a table the server draws. */
const listenedChannel = (dataSource: Node): string | undefined => {
  const { bindTo, mode } = dataSource
  if (typeof bindTo !== 'string' || dataSource['sharedFilter'] === undefined) return undefined
  const drawnRows =
    mode !== 'search' && mode !== 'single' && typeof dataSource['table'] === 'string'
  return drawnRows ? bindTo : undefined
}

/**
 * The channel a server-drawn row-template list listens on, if it is one: a
 * `children` row template and no `listDisplay.itemTemplate`, which would make
 * it the list island (`isListIslandMode`), a subscriber in its own right.
 */
export const rowListChannel = (node: Node): string | undefined => {
  const { dataSource, children, listDisplay } = node
  if (node['type'] !== 'list' || !isRecord(dataSource)) return undefined
  const drawsRows = Array.isArray(children) && children.length > 0
  const island = isRecord(listDisplay) && listDisplay['itemTemplate'] !== undefined
  return drawsRows && !island ? listenedChannel(dataSource) : undefined
}

/** The `[channel, opening expression]` a filter bar publishes, when `node` is one. */
const openingOf = (node: Node): readonly (readonly [string, string])[] => {
  const { type, conditions, fields, combinator } = node
  const channel = type === 'filter-bar' ? publishedChannel(node) : undefined
  if (channel === undefined) return []
  const expression = buildFilterExpression(
    Array.isArray(conditions) ? (conditions as readonly FilterBarCondition[]) : [],
    Array.isArray(fields) ? (fields as readonly FilterBarField[]) : [],
    combinator === 'or' ? 'or' : 'and'
  )
  return [[channel, expression]]
}

/** Each address key a control among `nodes` mirrors itself in, with the channel key it stands for. */
const mirroredKeysOf = (nodes: readonly Node[]): ReadonlyMap<string, string> =>
  new Map(
    nodes.flatMap((node) =>
      (publisherWire(node['publishes'])?.keys ?? []).flatMap(({ bagKey, urlKey }) =>
        urlKey === undefined ? [] : [[urlKey, bagKey] as const]
      )
    )
  )

/** A channel key the address may spell for itself: a bar's expression, a term, a condition. */
const isChannelKey = (key: string): boolean =>
  key === 'filter' || key === 'q' || isConditionKey(key)

/**
 * An address value held to the list's bounds before anything reads it: a
 * `filter` over a bound is read as absent (the page draws as if the address
 * did not carry it), and a `q` is cut at the term a list accepts, as the box
 * would hold it.
 */
const withinListBounds = (key: string, value: string): string | undefined => {
  if (key === 'q') return value.slice(0, LIST_SEARCH_MAX_LENGTH)
  return key === 'filter' && filterParameterRefusal('filter', value) !== undefined
    ? undefined
    : value
}

/** What the address says of `channel`, or `undefined` when it names none of its keys. */
const addressedBag = (
  channel: string,
  query: ChannelBag | undefined,
  mirrored: ReadonlyMap<string, string>
): ChannelBag | undefined => {
  const prefix = `${channel}.`
  const entries = Object.entries(query ?? {}).flatMap(([key, value]) => {
    if (!key.startsWith(prefix)) return []
    const own = key.slice(prefix.length)
    const read = mirrored.get(key) ?? (isChannelKey(own) ? own : undefined)
    const bounded = read === undefined ? undefined : withinListBounds(read, value)
    return read === undefined || bounded === undefined ? [] : [[read, bounded] as const]
  })
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

/** The tables a row list reads, as far as which fields hold a moment goes. */
type ChannelTables = readonly {
  readonly name: string
  readonly fields: readonly { readonly name: string; readonly type?: string }[]
}[]

/** What stamping a page's row lists reads: each channel's bag, the clock, the tables' moments. */
interface StampScope {
  readonly bagOf: (channel: string) => ChannelBag
  readonly clock: ChannelClock
  readonly readsMomentOf: (table: unknown) => ReadsMoment
}

/** `node` stamped and handed its channel's conditions, when it is a row-template list on one. */
const stamped = (node: Node, { bagOf, clock, readsMomentOf }: StampScope): Node => {
  const channel = rowListChannel(node)
  if (channel === undefined) return node
  const bag = bagOf(channel)
  const table = isRecord(node['dataSource']) ? node['dataSource']['table'] : undefined
  const conditions = channelDataFilters(bag, clock, readsMomentOf(table))
  const term = searchTermOf(bag['q'])
  const props = isRecord(node['props']) ? node['props'] : {}
  const marker =
    conditions !== undefined && conditions.length > 0 ? { [CHANNEL_FILTER]: conditions } : {}
  const searched = term === undefined ? {} : { [CHANNEL_SEARCH]: term }
  const region = { [CHANNEL_REGION]: channel, [REDRAWN_REGION]: '' }
  return { ...node, props: { ...props, ...region, ...marker, ...searched } }
}

/**
 * The page, each server-drawn row-template list on a channel stamped as a
 * refreshable region and handed the channel's current conditions, their
 * relative dates resolved against `clock` (by default the render's own day and
 * minute in the instance zone, the ones the page's other filters read), a day
 * on a moment field of the list's table among `tables` as its zone midnight. A
 * grid over a system endpoint is handed what its channel opens on
 * (`channel-opening.ts`).
 */
export function narrowChannelRowLists(
  page: Page,
  query: Readonly<Record<string, string>> | undefined,
  {
    app,
    retryAddress,
    clock = renderDateClock(),
  }: {
    readonly app?: { readonly tables?: ChannelTables | undefined }
    readonly retryAddress?: string | undefined
    readonly clock?: ChannelClock
  } = {}
): Page {
  const tables = app?.tables
  const nodes = objectNodes(page.components)
  const openings = new Map(nodes.flatMap(openingOf))
  const mirrored = mirroredKeysOf(nodes)
  const bagOf = (channel: string): ChannelBag => {
    const opening = openings.get(channel)
    const addressed = addressedBag(channel, query, mirrored)
    return addressed ?? (opening === undefined ? {} : { filter: opening })
  }
  const readsMomentOf = (table: unknown): ReadsMoment =>
    momentFieldReader(tables?.find((candidate) => candidate.name === table)?.fields, tables)
  const withOpening = channelOpenings(nodes, query)
  const components = mapObjectNodes(page.components, (node) =>
    withOpening(stamped(node, { bagOf, clock, readsMomentOf }))
  )
  const narrowed = { ...page, components: components as Page['components'] }
  // Each paged list's window, read from the same address: a key a control mirrors is no window's.
  return markListWindows(narrowed, query, {
    address: retryAddress,
    mirrored: new Set(mirrored.keys()),
  })
}

/** The view of a table the channel conditions are judged against. */
interface ChannelTable {
  readonly fields: readonly { readonly name: string }[]
}

/**
 * `component` with its channel conditions spent into its own filter: those on
 * a field `table` declares and outside `restricted`, the reader's hidden set.
 * A value its column cannot hold is not judged here: the channel's conditions
 * join the list's own `filter`, and the read refuses such a value in every one
 * of them alike (`pageReadFilterOf`), an `in` list keeping the values it can.
 */
export function withChannelFilter(
  component: Component,
  table: ChannelTable,
  restricted: ReadonlySet<string>
): Component {
  const { props } = component
  if (props === undefined || !(CHANNEL_FILTER in props || CHANNEL_SEARCH in props)) return component
  const { [CHANNEL_FILTER]: marked, [CHANNEL_SEARCH]: _term, ...rest } = props
  const published = marked ?? []
  const declared = new Set(['id', ...table.fields.map((field) => field.name)])
  const kept = (published as readonly DataFilter[]).filter(
    (condition) => declared.has(condition.field) && !restricted.has(condition.field)
  )
  const dataSource = tableBindingOf(component)
  if (dataSource === undefined) return rewriteComponent(component, { props: rest })
  const filter = [...(dataSource.filter ?? []), ...kept]
  return rewriteComponent(component, { props: rest, dataSource: { ...dataSource, filter } })
}

/** The table and reader a channel term is judged against. */
interface SearchedTable {
  readonly table: Parameters<typeof pageSearchOf>[0]
  /** The fields hidden from the reader, and those holding every language. */
  readonly restricted: ReadonlySet<string>
  readonly translatable: ReadonlySet<string>
}

/**
 * The search the channel's term asks of `component`'s read, over the fields
 * of the table its reader may read, or `undefined` when its channel holds none.
 */
export function channelSearchOf(
  component: Component,
  { table, restricted, translatable }: SearchedTable
): PageSearchValue | undefined {
  const term = component.props?.[CHANNEL_SEARCH]
  return typeof term === 'string'
    ? pageSearchOf(table, term, { restricted, translatable })
    : undefined
}
