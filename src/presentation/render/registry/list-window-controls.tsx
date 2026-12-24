/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A paged list drawn from `children`, with the controls of its window
 * (`resolve/list-window-read.ts`), all drawn by the server as LINKS to the
 * page's address carrying the window they lead to: they work without scripts,
 * and the page's runtime redraws the list alone when it has them
 * (`islands/runtime/list-window-navigation.ts`).
 *
 * The region (`data-sovrium-region`) is the wrapper, so the rows, the controls
 * and the status are one region, redrawn together; `data-list-window` names
 * its key, `data-list-window-mode` its style, `data-list-window-page` the
 * window shown.
 *
 *  - `numbered`: a `nav` named « Pagination »: Previous and Next when there is
 *    one, the first and last page, the current one (`aria-current="page"`)
 *    and two on each side, a gap drawn as an ellipsis that is no link.
 *  - `loadMore` and `infinite`: « Load more » to the next window, absent on the
 *    last; `infinite` is followed as the reader reaches it too.
 *  - A polite status: « Page n of N », or « shown of total loaded ».
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  pagerEntriesOf,
  windowAddressOf,
  type PagerEntry,
} from '@/domain/models/app/pages/components/component-types/data/list/list-window-service'
import { REGION_ATTRIBUTE } from '@/domain/models/app/pages/data-plan/region-read-sets-service'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { computeListLoadMoreClasses } from '@/presentation/design/list-default-classes'
import {
  computePaginationEdgeClasses,
  computePaginationLinkClasses,
  PAGINATION_CLASSES,
  PAGINATION_CONTENT_CLASSES,
  PAGINATION_EDGE_LABEL_CLASSES,
  PAGINATION_ELLIPSIS_CLASSES,
} from '@/presentation/design/pagination-default-classes'
import { REDRAWN_REGION } from '@/presentation/render/resolve/channel-row-lists'
import { renderIcon } from '../elements/icon-renderer'
import { ListRows } from './list-row-context'
import type { Languages } from '@/domain/models/app/languages'
import type { DrawnListWindow } from '@/presentation/render/resolve/list-window-read'
import type { ReactElement } from 'react'

/** The attributes the wrapper takes from the list: the region, and its channel when it has one. */
const WRAPPER_ATTRIBUTES = [REGION_ATTRIBUTE, 'data-channel-region', REDRAWN_REGION] as const

/** The marker on every window control: the page's runtime follows it in place. */
const WINDOW_LINK = { 'data-list-window-to': '', 'data-no-spa': '' } as const

/** The status line's classes: small, muted, centred under the controls. */
const STATUS_CLASSES = 'p-2 text-center text-xs text-muted-foreground'

interface WindowWords {
  readonly word: (key: string) => string
}

/** One page number, or the gap between two. */
function renderEntry(entry: PagerEntry, index: number, drawn: DrawnListWindow): ReactElement {
  if (entry === 'gap') {
    return (
      <li
        key={`gap-${index}`}
        data-slot="pagination-item"
      >
        <span
          data-slot="pagination-ellipsis"
          aria-hidden="true"
          className={PAGINATION_ELLIPSIS_CLASSES}
        >
          ...
        </span>
      </li>
    )
  }
  const current = entry === drawn.page
  return (
    <li
      key={entry}
      data-slot="pagination-item"
    >
      <a
        {...WINDOW_LINK}
        href={windowAddressOf(drawn.base, drawn.key, entry)}
        data-slot="pagination-link"
        aria-current={current ? 'page' : undefined}
        data-active={current ? '' : undefined}
        className={computePaginationLinkClasses(current)}
      >
        {entry}
      </a>
    </li>
  )
}

/** Previous or Next, a link with its chevron, drawn only when there is such a window. */
function renderEdge(edge: 'start' | 'end', target: number, drawn: DrawnListWindow, label: string) {
  const icon = renderIcon(
    {
      name: edge === 'start' ? 'chevron-left' : 'chevron-right',
      'aria-hidden': 'true',
      'data-icon': edge === 'start' ? 'inline-start' : 'inline-end',
      className: 'rtl:rotate-180',
    },
    []
  )
  return (
    <li data-slot="pagination-item">
      <a
        {...WINDOW_LINK}
        href={windowAddressOf(drawn.base, drawn.key, target)}
        data-slot="pagination-link"
        aria-label={label}
        className={computePaginationEdgeClasses(edge)}
      >
        {edge === 'start' && icon}
        <span className={PAGINATION_EDGE_LABEL_CLASSES}>{label}</span>
        {edge === 'end' && icon}
      </a>
    </li>
  )
}

/** The `nav` of a numbered list. */
function renderPager(drawn: DrawnListWindow, { word }: WindowWords): ReactElement {
  const { page, pages } = drawn
  return (
    <nav
      aria-label={word('list.pagination')}
      data-slot="pagination"
      className={PAGINATION_CLASSES}
    >
      <ul
        data-slot="pagination-content"
        className={PAGINATION_CONTENT_CLASSES}
      >
        {page > 1 && renderEdge('start', page - 1, drawn, word('list.previousPage'))}
        {pagerEntriesOf(page, pages).map((entry, index) => renderEntry(entry, index, drawn))}
        {page < pages && renderEdge('end', page + 1, drawn, word('list.nextPage'))}
      </ul>
    </nav>
  )
}

/** « Load more », a link to the next window; none on the last. */
function renderLoadMore(drawn: DrawnListWindow, { word }: WindowWords): ReactElement | undefined {
  if (drawn.page >= drawn.pages) return undefined
  return (
    <div className={computeListLoadMoreClasses()}>
      <a
        {...WINDOW_LINK}
        {...buttonSlotAttributes('sm')}
        href={windowAddressOf(drawn.base, drawn.key, drawn.page + 1)}
        className={computeButtonDefaultClasses({ variant: 'secondary', size: 'sm' })}
      >
        {word('list.loadMore')}
      </a>
    </div>
  )
}

/** What the status says: the page shown, or the rows loaded. */
const statusOf = (drawn: DrawnListWindow, { word }: WindowWords): string =>
  drawn.mode === 'numbered'
    ? word('list.page')
        .replace('{page}', String(drawn.page))
        .replace('{pages}', String(drawn.pages))
    : word('list.loaded')
        .replace('{loaded}', String(drawn.shown))
        .replace('{total}', String(drawn.total))

/** The wrapper's attributes, taken off the list, and the list's own. */
const splitRegion = (
  domProps: Record<string, unknown>
): { readonly wrapper: Record<string, unknown>; readonly list: Record<string, unknown> } => {
  const wrapper = Object.fromEntries(
    WRAPPER_ATTRIBUTES.flatMap((name) => (name in domProps ? [[name, domProps[name]]] : []))
  )
  const list = Object.fromEntries(
    Object.entries(domProps).filter(
      ([name]) => !(WRAPPER_ATTRIBUTES as readonly string[]).includes(name)
    )
  )
  return { wrapper, list }
}

/** A paged list drawn from `children`: its rows, its window's controls, and its status. */
export function renderWindowedList(
  domProps: Record<string, unknown>,
  renderedChildren: readonly ReactElement[],
  drawn: DrawnListWindow,
  locale: { readonly currentLang: string | undefined; readonly languages: Languages | undefined }
): ReactElement {
  const words: WindowWords = {
    word: (key) => resolveInterpreterString(key, locale.currentLang, locale.languages),
  }
  const { wrapper, list } = splitRegion(domProps)
  const paged = drawn.pages > 1
  return (
    <div
      {...wrapper}
      {...{ [REDRAWN_REGION]: '' }}
      data-list-window={drawn.key}
      data-list-window-mode={drawn.mode}
      data-list-window-page={drawn.page}
    >
      <ul {...list}>
        <ListRows>{renderedChildren}</ListRows>
      </ul>
      {paged && drawn.mode === 'numbered' && renderPager(drawn, words)}
      {paged && drawn.mode !== 'numbered' && renderLoadMore(drawn, words)}
      {paged && (
        <p
          role="status"
          aria-live="polite"
          data-list-window-status=""
          className={STATUS_CLASSES}
        >
          {statusOf(drawn, words)}
        </p>
      )}
    </div>
  )
}
