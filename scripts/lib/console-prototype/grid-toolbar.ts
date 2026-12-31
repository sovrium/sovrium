/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The controls around a grid that live draws from islands the export leaves
 * as a loading stub: the grid's View menu (shadcn's data-table view options:
 * Hide fields, Row height), the period filter's closed trigger, and the
 * filter bar's add control. Each uses the island's own class recipe and words.
 */

import { computeDateTriggerClasses } from '@/presentation/design/date-trigger-default-classes'
import { FILTER_BAR_ADD_CLASSES } from '@/presentation/design/filter-bar-default-classes'
import { computeTablePagerButtonClasses } from '@/presentation/design/table-default-classes'
import { attrJson, type Grid, type Loose } from './board-parts'
import {
  elChildren,
  esc,
  findAll,
  fragment,
  getAttr,
  ownBox,
  insertAt,
  setAttr,
  type El,
} from './html'

const CHECK =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>'
const PLUS =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-icon="inline-start"><path d="M5 12h14"></path><path d="M12 5v14"></path></svg>'

/** The row heights a reader picks from, as the View menu names them. */
const ROW_HEIGHTS = [
  ['short', 'datatable.rowHeight.short', 'Short'],
  ['medium', 'datatable.rowHeight.medium', 'Medium'],
  ['tall', 'datatable.rowHeight.tall', 'Tall'],
  ['extra-tall', 'datatable.rowHeight.extraTall', 'Extra tall'],
] as const

/**
 * A grid's View menu: its trigger, and a popover holding Hide fields (one
 * checkbox per column, a hidden-by-default column unchecked) and, unless the
 * grid declares its row height, Row height.
 */
export const viewMenu = (grid: Grid, t: (k: string, fallback: string) => string): string => {
  const gid = grid.id
  const view = t('datatable.viewOptions', 'View')
  const heights = grid.rowHeightDeclared
    ? ''
    : `<div class="proto-menu-sep" role="separator"></div><div class="proto-menu-label">${esc(t('datatable.rowHeight', 'Row height'))}</div>${ROW_HEIGHTS.map(([value, k, fallback]) => `<div class="proto-menu-item" role="menuitemradio" aria-checked="${value === 'medium' ? 'true' : 'false'}"><span class="proto-check" data-checked="${value === 'medium' ? 'true' : 'false'}">${CHECK}</span>${esc(t(k, fallback))}</div>`).join('')}`
  return `<div class="proto-row-menu"><button type="button" data-slot="data-table-view-options" class="${computeTablePagerButtonClasses({ variant: 'ghost' })}" aria-haspopup="menu" aria-expanded="{{g.${gid}.viewOpen}}" onClick="{{g.${gid}.viewToggle}}">${esc(view)}</button><sc-if value="{{g.${gid}.viewIs}}" hint-placeholder-val="{{false}}"><div class="proto-popover" role="menu" aria-label="${esc(view)}"><div class="proto-menu-label">${esc(t('datatable.hideFields', 'Hide fields'))}</div><sc-for list="{{g.${gid}.fields}}" as="f" hint-placeholder-count="4"><button type="button" class="proto-menu-item" role="menuitemcheckbox" aria-checked="{{f.checked}}" onClick="{{f.toggle}}"><span class="proto-check" data-checked="{{f.checked}}">${CHECK}</span>{{f.label}}</button></sc-for>${heights}</div></sc-if></div>`
}

/** Mark an island's exported loading stub as the loading view, and add what live draws after it. */
const replaceStub = (island: El, html: string): void => {
  for (const child of elChildren(island))
    if (getAttr(child, 'aria-busy') === 'true') setAttr(ownBox(child), 'data-proto-when', 'loading')
  setAttr(island, 'data-proto-redrawn', '')
  const drawn = fragment(html)
  for (const node of drawn)
    if (node.kind === 'el')
      setAttr(node, 'data-proto-when', 'loaded offline undeclared empty error')
  insertAt(island, island.children.length, drawn)
}

/**
 * The period filters and filter bars of a board, drawn closed as live draws
 * them: a period filter's trigger reading its placeholder (no period chosen),
 * and the filter bar's "Add filter".
 */
export const drawToolbarIslands = (
  pageRoot: El,
  t: (k: string, fallback: string) => string
): void => {
  for (const island of findAll(
    pageRoot,
    (e) => getAttr(e, 'data-island') === 'date-range-picker'
  )) {
    const p: Loose = attrJson(island, 'data-island-props') ?? {}
    const prompt = p.placeholder ?? t('dateRangePicker.pick', 'Pick a period')
    // live draws its label inside the island's own root, where the wrapper's
    // `[&>div>span:first-child]:sr-only` keeps it for screen readers only: the label the
    // export draws one level up is never shown, and the redraw puts it where live does
    for (const child of elChildren(island))
      if (child.tag === 'span') setAttr(ownBox(child), 'data-proto-when', 'none')
    replaceStub(
      island,
      `<div>${p.label === undefined ? '' : `<span class="text-md block font-medium">${esc(p.label)}</span>`}<span class="relative block w-full"><button type="button" data-date-range-trigger aria-haspopup="dialog" aria-expanded="false" class="${computeDateTriggerClasses({ state: 'default' })}">${esc(prompt)}</button></span></div>`
    )
  }
  for (const island of findAll(pageRoot, (e) => getAttr(e, 'data-island') === 'filter-bar'))
    replaceStub(
      island,
      `<span class="relative inline-flex"><button type="button" aria-haspopup="dialog" aria-expanded="false" data-slot="button" data-variant="outline" data-size="sm" data-icon="inline-start" class="${FILTER_BAR_ADD_CLASSES}">${PLUS}${esc(t('filterBar.addFilter', 'Add filter'))}</button></span>`
    )
}
