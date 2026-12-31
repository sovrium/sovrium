/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The regions of a page, as the renderer draws them.
 *
 * A region is a component whose rows the SERVER draws from a read: a list, a
 * container of cards bound to a table, a section drawn from a system source.
 * Each is stamped with its id before any pass reads the page, so the id is the
 * config's, the same for every reader, and the element drawn carries it
 * (`data-sovrium-region`). An island is no region: it reads for itself, and the
 * page's write entry point reads it again.
 *
 * A request for some regions alone draws the page with a hollow container in
 * the place of every component holding none of them, at every depth: nothing
 * is read for what is not answered, and each region keeps its place among its
 * siblings, so it is drawn exactly as the whole page draws it. A component
 * that can decide the answer's status keeps its place, as it does in a page
 * sent in parts (`page-sections.ts`).
 *
 * Which tables a region reads is compiled here and handed to the request that
 * asked; it is never drawn.
 */

import {
  REGION_ATTRIBUTE,
  stampRegions,
  type BindingReads,
  type RegionRules,
} from '@/domain/models/app/pages/data-plan/region-read-sets-service'
import { readSetClosureOf } from '@/domain/models/app/tables/answer-read-set-service'
import { decidesStatus } from '@/presentation/render/page/page-sections'
import { entryAsComponent, keyOf } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import { drawsOwnRows } from '@/presentation/render/resolve/nested-row-lists'
import { isSystemRowTemplate } from '@/presentation/render/resolve/system-rows-template-resolver'
import { isAddressedTabSet } from '@/presentation/render/resolve/tabs-lazy-resolver'
import type { PageRegions } from '@/application/ports/services/page-regions'
import type { App } from '@/domain/models/app'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * What a component's own binding reads: its table, the table of the reader's
 * own rows it joins (`mine`, `viewer-own-rows.ts`), and every table their rows
 * draw from. A tick written to the `mine` table redraws the region, though no
 * row of the bound table changed.
 */
const bindingReads =
  (app: App) =>
  (node: Readonly<Record<string, unknown>>): BindingReads => {
    const binding = node['dataSource']
    if (binding === undefined || binding === null) return undefined
    const table = keyOf(binding, 'table')
    if (typeof table !== 'string') return 'unknown'
    const mine = keyOf(keyOf(binding, 'mine'), 'table')
    return readSetClosureOf(app, typeof mine === 'string' ? [table, mine] : [table])
  }

/**
 * Every component whose rows the server draws is a region, but a conversation
 * frame (`message-scroller`): its island draws it again itself, with the read
 * position the page opened with, so the New marker stays while she reads. A
 * tab set that is an address (`declared` names its query property) is one
 * too, whatever its panels hold: opening a tab asks for it alone, at the
 * tab's address, and its open panel is all that is read.
 */
const rulesFor = (app: App, declared: ReadonlySet<string>): RegionRules => ({
  isRegion: (node) =>
    isAddressedTabSet(node, declared) ||
    (node['type'] !== 'message-scroller' &&
      (drawsOwnRows(entryAsComponent(node as Parameters<typeof entryAsComponent>[0])) ||
        isSystemRowTemplate(node))),
  readsOf: bindingReads(app),
})

/** A hollow container, standing where nothing is drawn: a new one for each place. */
const hollow = (): Component => ({ type: 'container' }) as Component

const regionOf = (node: unknown): unknown => keyOf(keyOf(node, 'props'), REGION_ATTRIBUTE)

/** `components` with a hollow container in the place of each one holding none of `kept`. */
const keepIn = (
  components: readonly unknown[],
  kept: ReadonlySet<string>,
  templates: Components | undefined
): readonly unknown[] =>
  components.map((node) => {
    if (typeof node !== 'object' || node === null) return node
    const id = regionOf(node)
    if (typeof id === 'string') return kept.has(id) ? node : hollow()
    if (someComponentInTree([node], templates, decidesStatus)) return node
    const holds = someComponentInTree([node], templates, (inner) => {
      const inside = regionOf(inner)
      return typeof inside === 'string' && kept.has(inside)
    })
    if (!holds) return hollow()
    const children = keyOf(node, 'children')
    return Array.isArray(children)
      ? { ...node, children: keepIn(children as readonly unknown[], kept, templates) }
      : node
  })

/** A page with its regions stamped, and how a page bound for drawing is cut down to the ones asked. */
export interface PageWithRegions {
  readonly page: Page
  /** The page as it is drawn for this request: whole, or the regions asked alone. */
  readonly kept: (bound: Page) => Page
}

/**
 * `page` with each region stamped with its id, for a page of the app itself (a
 * console mounted on it draws no region). A request for some regions alone is
 * told the regions the page compiles, and answers which to draw.
 */
export function pageWithRegions(
  page: Page,
  app: App,
  request: { readonly mounted: boolean; readonly regions?: PageRegions | undefined }
): PageWithRegions {
  const whole: PageWithRegions = { page, kept: (bound) => bound }
  if (request.mounted) return whole
  // A page with one path per language is one page: its regions are named from them all.
  const pattern = typeof page.path === 'string' ? page.path : JSON.stringify(page.path)
  const declared = new Set(Object.keys(page.query ?? {}))
  const { components, regions } = stampRegions(pattern, page.components, rulesFor(app, declared))
  const only = request.regions?.only(regions)
  if (regions.length === 0) return whole
  return {
    page: { ...page, components } as Page,
    kept: (bound) =>
      only === undefined || bound.components === undefined
        ? bound
        : ({ ...bound, components: keepIn(bound.components, only, app.components) } as Page),
  }
}
