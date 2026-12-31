/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { filterBarKeyOf } from '@/domain/models/app/pages/components/component-types/data/filter-bar-view-state-key-service'
import { operatorsFor, parseFilterSet } from '@/presentation/design/filter-expression'
import {
  drawsForReader,
  withKeptViewStates,
  type KeptViewStateContext,
} from './kept-view-state-pass'
import type { Page } from '@/domain/models/app/pages'
import type { FilterBarCondition, FilterBarField } from '@/presentation/design/filter-expression'

/**
 * Which conditions a filter bar opens on, decided before the page is drawn.
 *
 * The page ADDRESS first, when the bar mirrors itself there and the address
 * carries its conditions; else, for a signed-in reader, the set she left on the
 * bar (her view state, under the bar's key), an emptied one included; else the
 * bar's declared `conditions`. The chosen set is written onto the bar as its
 * `conditions` and `combinator`, so the hidden input the bar serves, the row
 * lists expanded on its channel and every subscriber's first read are narrowed
 * by it: no request after load, no unfiltered flash.
 *
 * A remembered or address condition naming a field the bar does not offer this
 * reader (removed from the config, or one she may not read, which the fields
 * pass already left out) or an operator its field's kind does not offer is
 * dropped here, without a word: the two causes look the same, and the field's
 * name never reaches the served page.
 *
 * Beside the set, the bar is stamped with `_keptFilter`: the key the reader's
 * edits are kept under (a signed-in reader of the app only), and the declared
 * set Reset filters brings back when the bar opens on another one. The memory
 * is read with the reader's other kept states, in the one read the page's role
 * overlay makes (`page-reader-facts.ts`).
 */

/** The prop a bar carries its key and declared set under, from this pass to its renderer. */
export const KEPT_FILTER_PROP = '_keptFilter'

/** One set of conditions and how they combine. */
interface ConditionSet {
  readonly combinator: 'and' | 'or'
  readonly conditions: readonly FilterBarCondition[]
}

/** What this pass is drawn with: the reader and the page address. */
type KeptFilterContext = KeptViewStateContext & {
  readonly requestQuery?: Readonly<Record<string, string>> | undefined
}

const asCombinator = (value: unknown): 'and' | 'or' => (value === 'or' ? 'or' : 'and')

/** The conditions of `value` that are well formed, as strings. */
const conditionsIn = (value: unknown): readonly FilterBarCondition[] =>
  (Array.isArray(value) ? value : []).flatMap((item: unknown) => {
    if (!isRecord(item)) return []
    const { field, operator, value: compared } = item
    return typeof field === 'string' && typeof operator === 'string'
      ? [{ field, operator, value: typeof compared === 'string' ? compared : String(compared) }]
      : []
  })

/** `set` less every condition on a field the bar does not offer, or with an operator it does not. */
const offeredOnly = (set: ConditionSet, fields: readonly FilterBarField[]): ConditionSet => ({
  combinator: set.combinator,
  conditions: set.conditions.filter((condition) => {
    const field = fields.find((candidate) => candidate.name === condition.field)
    return field !== undefined && operatorsFor(field).includes(condition.operator)
  }),
})

/** The set a reader's kept state holds, when it holds one. */
const setOfKept = (stored: unknown): ConditionSet | undefined => {
  const filter = isRecord(stored) ? stored['filter'] : undefined
  if (!isRecord(filter)) return undefined
  return {
    combinator: asCombinator(filter['combinator']),
    conditions: conditionsIn(filter['conditions']),
  }
}

/** The set the bar's address carries, when it mirrors itself there and carries one. */
const setOfAddress = (
  bar: Raw,
  query: KeptFilterContext['requestQuery']
): ConditionSet | undefined => {
  const publishes = isRecord(bar['publishes']) ? bar['publishes'] : {}
  const { bindTo, url } = publishes
  if (url !== true || typeof bindTo !== 'string') return undefined
  const expression = query?.[`${bindTo}.filter`]
  return expression === undefined || expression === '' ? undefined : parseFilterSet(expression)
}

/** `bar` opening on the set it should, stamped with its key and its declared set. */
function openedBar(
  bar: Raw,
  key: string | undefined,
  stored: unknown,
  ctx: KeptFilterContext
): Raw {
  const fields = (Array.isArray(bar['fields']) ? bar['fields'] : []) as readonly FilterBarField[]
  const declared: ConditionSet = {
    combinator: asCombinator(bar['combinator']),
    conditions: conditionsIn(bar['conditions']),
  }
  const chosen = setOfAddress(bar, ctx.requestQuery) ?? setOfKept(stored)
  if (chosen === undefined && key === undefined) return bar
  const opening = chosen === undefined ? declared : offeredOnly(chosen, fields)
  return {
    ...bar,
    conditions: opening.conditions,
    combinator: opening.combinator,
    [KEPT_FILTER_PROP]: {
      ...(key === undefined ? {} : { key }),
      ...(chosen === undefined ? {} : { declared }),
    },
  }
}

/** `node` with each node `rewrites` names replaced, every other branch kept as the same object. */
const withRewrittenNodes = (node: unknown, rewrites: ReadonlyMap<Raw, Raw>): unknown => {
  if (Array.isArray(node)) {
    const mapped = node.map((child: unknown) => withRewrittenNodes(child, rewrites))
    return mapped.every((child, index) => child === node[index]) ? node : mapped
  }
  if (!isRecord(node)) return node
  const replaced = rewrites.get(node)
  if (replaced !== undefined) return replaced
  const entries = Object.entries(node).map(
    ([name, value]) => [name, withRewrittenNodes(value, rewrites)] as const
  )
  return entries.some(([name, value]) => value !== node[name]) ? Object.fromEntries(entries) : node
}

/** `page` with each filter bar opening on the set this reader and address call for. */
export async function withKeptFilterBars(page: Page, ctx: KeptFilterContext): Promise<Page> {
  const bars = objectNodes(page.components ?? []).filter((node) => node['type'] === 'filter-bar')
  if (bars.length === 0) return page
  const path = typeof page.path === 'string' ? page.path : undefined
  const keeps = drawsForReader(ctx) && ctx.db.readViewStates !== undefined && path !== undefined
  const keyed = bars.map((bar) => ({
    bar,
    key: keeps && path !== undefined ? filterBarKeyOf(path, bar) : undefined,
  }))
  const keys = [...new Set(keyed.flatMap(({ key }) => (key === undefined ? [] : [key])))]
  const read = ctx.db.readViewStates
  const kept =
    keys.length === 0 || read === undefined || ctx.session === undefined
      ? new Map<string, unknown>()
      : await read(ctx.session.userId, keys)
  const rewrites = new Map(
    keyed.map(({ bar, key }) => [
      bar,
      openedBar(bar, key, key === undefined ? undefined : kept.get(key), ctx),
    ])
  )
  return {
    ...page,
    components: withRewrittenNodes(page.components, rewrites) as Page['components'],
  }
}

/**
 * The reader's kept states applied around the page's row passes: her filter
 * bars' sets BEFORE them (a row-template list on a bar's channel is expanded
 * under the set the bar opens on), her grids' arrangements after them.
 */
export async function withKeptReaderState(
  page: Page,
  ctx: KeptFilterContext,
  rowPasses: (page: Page) => Promise<Page>
): Promise<Page> {
  return withKeptViewStates(await rowPasses(await withKeptFilterBars(page, ctx)), ctx)
}
