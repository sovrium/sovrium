/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { CHANNEL_OPENING } from '@/domain/models/app/pages/data-plan/system-read-service'
import { isConditionKey } from '@/domain/models/app/pages/shared-filter-condition-service'
import { publisherWire } from '@/domain/models/app/pages/shared-filter-wire-service'
import type { PublishedKey } from '@/domain/models/app/pages/shared-filter-wire-service'

/**
 * What a shared-filter channel holds as its page opens, for a grid reading a
 * system endpoint through it: each control's value from the page's address
 * when it mirrors itself there (`publishes.url`), else none.
 *
 * Carried on the grid's props ({@link OPENING_KEY}) and handed to its binding
 * where the page data plan reads it ({@link withChannelOpening}), so the plan
 * asks the endpoint for the very page the grid's island asks for first: an
 * address carrying a search or a filter is drawn, and answered, as that page.
 * A channel one of whose controls opens on a value the server does not work
 * out (a default choice, a switch drawn on, a bar's opening conditions) is left
 * to the island, which reads after load as it did.
 */

type Node = Readonly<Record<string, unknown>>
type Bag = Readonly<Record<string, string>>

/**
 * The prop a grid carries its channel's opening under, from this pass to the
 * renderer: an underscore marker, like the first page drawn for it, so every
 * pass between them that rebuilds the node keeps it and none prints it. Written
 * as a query string: a `$` the reader typed is no token to those passes.
 */
const OPENING_KEY = '_channelOpening'

/** The keys a control declares the value it opens on under. */
const OPENS_ON = [
  'defaultValue',
  'defaultChecked',
  'defaultPressed',
  'defaultRange',
  'checked',
  'pressed',
  'value',
  'conditions',
] as const

/** Whether a declared opening value is one: not absent, empty or off. */
const holdsValue = (value: unknown): boolean =>
  !(value === undefined || value === null || value === '' || value === false) &&
  !(Array.isArray(value) && value.length === 0)

/** The choices of a native select, as values; the first is what an unset one opens on. */
const choicesOf = (node: Node): readonly string[] =>
  (Array.isArray(node['options']) ? node['options'] : []).flatMap((option: unknown) =>
    isRecord(option) && typeof option['value'] === 'string' ? [option['value']] : []
  )

/** Whether a control opens on no value of its own. */
const opensEmpty = (node: Node): boolean => {
  const props = isRecord(node['props']) ? node['props'] : {}
  if (OPENS_ON.some((key) => holdsValue(node[key]) || holdsValue(props[key]))) return false
  if (node['type'] !== 'native-select') return true
  const unset = node['emptyOption'] !== undefined || node['placeholder'] !== undefined
  return unset || !holdsValue(choicesOf(node)[0])
}

/** What a control takes from the address for one key: a choice it offers, or any text it accepts. */
const addressedValue = (
  node: Node,
  { urlKey }: PublishedKey,
  query: Bag | undefined
): string | undefined => {
  const value = urlKey === undefined ? undefined : query?.[urlKey]
  if (value === undefined || node['type'] !== 'native-select') return value
  return choicesOf(node).includes(value) ? value : undefined
}

/** One control's part of its channel as the page opens; `undefined` when it opens on its own value. */
const openingOf = (node: Node, query: Bag | undefined): Bag | undefined => {
  const keys = publisherWire(node['publishes'])?.keys ?? []
  const held = keys.flatMap((key) => {
    const value = addressedValue(node, key, query)
    return value === undefined ? [] : [[key.bagKey, value] as const]
  })
  return held.length > 0 || opensEmpty(node) ? Object.fromEntries(held) : undefined
}

/** The channel a control publishes on, if it does; a filter bar names its channel and nothing else. */
export const publishedChannel = ({ type, publishes }: Node): string | undefined => {
  if (type !== 'filter-bar') return publisherWire(publishes)?.bindTo
  const channel = isRecord(publishes) ? publishes['bindTo'] : undefined
  return typeof channel === 'string' ? channel : undefined
}

/** The channel a grid's system binding listens on, if it does. */
const listenedChannel = (node: Node): string | undefined => {
  const { type, dataSource } = node
  if (type !== 'table' || !isRecord(dataSource) || !isRecord(dataSource['system'])) return undefined
  const { bindTo, sharedFilter } = dataSource['system']
  return typeof bindTo === 'string' && sharedFilter !== undefined ? bindTo : undefined
}

/** The part of `bag` a subscriber takes: the params it names, or all of them; a condition always. */
const takenBy = (sharedFilter: unknown, bag: Bag): Bag => {
  const params = isRecord(sharedFilter) ? sharedFilter['params'] : undefined
  return Array.isArray(params) && params.length > 0
    ? Object.fromEntries(
        Object.entries(bag).filter(([key]) => params.includes(key) || isConditionKey(key))
      )
    : bag
}

/**
 * The rewrite handing each grid on a channel what that channel holds as the
 * page of `nodes` opens at `query`; any other node comes back as it is.
 */
export const channelOpenings = (
  nodes: readonly Node[],
  query: Bag | undefined
): ((node: Node) => Node) => {
  const publishers = nodes.filter((node) => publishedChannel(node) !== undefined)
  return (node) => {
    const channel = listenedChannel(node)
    if (channel === undefined) return node
    const parts = publishers
      .filter((publisher) => publishedChannel(publisher) === channel)
      .map((publisher) => openingOf(publisher, query))
    if (parts.includes(undefined)) return node
    const dataSource = node['dataSource'] as Node
    const system = dataSource['system'] as Node
    const opening = takenBy(system['sharedFilter'], Object.assign({}, ...parts) as Bag)
    const props = isRecord(node['props']) ? node['props'] : {}
    return { ...node, props: { ...props, [OPENING_KEY]: new URLSearchParams(opening).toString() } }
  }
}

/**
 * A grid's binding as the page data plan reads it: with what its channel holds
 * as the page opens, when `props` carry it; as it is otherwise.
 */
export const withChannelOpening = (dataSource: unknown, props: unknown): unknown => {
  const carried = isRecord(props) ? props[OPENING_KEY] : undefined
  if (typeof carried !== 'string' || !isRecord(dataSource)) return dataSource
  const { system } = dataSource
  if (!isRecord(system)) return dataSource
  const opening = Object.fromEntries(new URLSearchParams(carried))
  return { ...dataSource, system: { ...system, [CHANNEL_OPENING]: opening } }
}
