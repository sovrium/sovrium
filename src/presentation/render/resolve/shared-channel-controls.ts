/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mapObjectNodes, objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { SEARCH_TERM_MAX_LENGTH } from '@/domain/models/api/search-term'
import { LIST_SEARCH_MAX_LENGTH } from '@/domain/models/api/tables/list-parameter-bounds'
import type { Page } from '@/domain/models/app/pages'

/**
 * Name, on each control that publishes on a channel, the data components it
 * narrows — so the control can carry `aria-controls` and a screen-reader user
 * knows what operating it changes.
 *
 * Derived here, never authored: the page is the one place that sees both
 * sides of a channel. A subscriber is a data component whose `dataSource`
 * (or its `system` source) carries `bindTo` + `sharedFilter` and that has an
 * id to point at. The ids land on the publisher's `publishes` as `controls`,
 * a space-separated list, read by the island that draws the control.
 *
 * Beside them lands `maxLength`, the longest term the channel's reads accept:
 * 500 characters when a subscriber reads a records table, 200 when every one
 * reads a console or system source. A search box stops there, so it never
 * sends a term its list refuses.
 */

type Node = Readonly<Record<string, unknown>>

/** The channel a data source listens on, when it subscribes to one. */
const listenedChannel = (source: unknown): string | undefined => {
  if (!isRecord(source)) return undefined
  if (isRecord(source['system'])) return listenedChannel(source['system'])
  const { bindTo } = source
  return typeof bindTo === 'string' && source['sharedFilter'] !== undefined ? bindTo : undefined
}

/** The longest search term a subscriber's read accepts: a table's list, or a system source's. */
const termLimitOf = (source: unknown): number =>
  isRecord(source) && isRecord(source['system']) ? SEARCH_TERM_MAX_LENGTH : LIST_SEARCH_MAX_LENGTH

/** Each channel's longest accepted term: the widest any of its subscribers under `value` reads. */
const termLimitsUnder = (value: unknown): ReadonlyMap<string, number> =>
  objectNodes(value).reduce((limits, node) => {
    const channel = listenedChannel(node['dataSource'])
    if (channel === undefined) return limits
    const limit = Math.max(limits.get(channel) ?? 0, termLimitOf(node['dataSource']))
    return new Map([...limits, [channel, limit]])
  }, new Map<string, number>())

/** Every `[channel, id]` a subscriber under `value` declares. */
const subscribersUnder = (value: unknown): readonly (readonly [string, string])[] =>
  objectNodes(value).flatMap((node) => {
    const channel = listenedChannel(node['dataSource'])
    const { props } = node
    const id = isRecord(props) ? props['id'] : undefined
    return channel !== undefined && typeof id === 'string' ? [[channel, id] as const] : []
  })

/** What a publisher learns of its channel's subscribers: their ids, and the term they accept. */
interface ChannelFacts {
  readonly controls: ReadonlyMap<string, string>
  readonly termLimits: ReadonlyMap<string, number>
}

/** `node` naming its channel's subscribers and their term limit when it publishes on a known channel. */
const withControls = (node: Node, { controls, termLimits }: ChannelFacts): Node => {
  const { publishes } = node
  if (!isRecord(publishes)) return node
  const channel = String(publishes['bindTo'])
  const ids = controls.get(channel)
  // Only a search box types a term; every other publisher sends a choice.
  const maxLength = node['type'] === 'search-input' ? termLimits.get(channel) : undefined
  if (ids === undefined && maxLength === undefined) return node
  return {
    ...node,
    publishes: {
      ...publishes,
      ...(ids === undefined ? {} : { controls: ids }),
      ...(maxLength === undefined ? {} : { maxLength }),
    },
  }
}

/** The page, its publishers stamped with the data components they narrow and the term they accept. */
export function stampChannelControls(page: Page): Page {
  const pairs = subscribersUnder(page.components)
  const termLimits = termLimitsUnder(page.components)
  if (pairs.length === 0 && termLimits.size === 0) return page
  const controls = new Map(
    [...new Set(pairs.map(([channel]) => channel))].map((channel) => [
      channel,
      pairs
        .filter(([candidate]) => candidate === channel)
        .map(([, id]) => id)
        .join(' '),
    ])
  )
  return {
    ...page,
    components: mapObjectNodes(page.components, (node) =>
      withControls(node, { controls, termLimits })
    ) as Page['components'],
  }
}
