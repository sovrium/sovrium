/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
} from '@/domain/models/app/languages/translation-resolver'
import { treeInLanguage } from '@/domain/models/app/pages/component-i18n-service'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  hostClassName,
  hostComponentType,
} from '@/presentation/render/registry/island-host-attributes'
import { keyOf } from '@/presentation/render/resolve/component-rewrite'
import { DRAWN_ITEM_KEY } from '@/presentation/render/resolve/drawn-island-content'
import { LIST_WINDOW_DRAWN } from '@/presentation/render/resolve/list-window-read'
import * as Renderers from '../elements'
import { omitInternalMarkers } from '../props/internal-marker-props'
import { DrawnListItems } from './drawn-list-items'
import { renderEmptyBoundList } from './empty-bound-list'
import {
  listRecordText,
  parseListDisplay,
  renderListIsland,
  type EngineLocale,
  type ListDisplayProps,
} from './list-island-host'
import { ListRows } from './list-row-context'
import { renderWindowedList } from './list-window-controls'
import type { ComponentRenderer, DispatchableComponentType } from './component-dispatch-config'
import type { Tables } from '@/domain/models/app/tables'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'
import type { DrawnListWindow } from '@/presentation/render/resolve/list-window-read'
import type { ReactElement } from 'react'

/** Stable identity for the search-list SSR placeholder input. */
const SEARCH_INPUT_STYLE = { width: '100%', marginBottom: '0.5rem', padding: '0.5rem' } as const

/** Stable identity for the list error fallback container. */
const LIST_ERROR_STYLE = {
  color: 'red',
  padding: '1rem',
  border: '1px solid red',
  borderRadius: '4px',
} as const

/** Builds the serialized island props from the resolved search element props. */
function buildSearchIslandProps(
  elementProps: Record<string, unknown>,
  listDisplay: ListDisplayProps | undefined,
  records: readonly unknown[],
  input: {
    readonly bindTo: string | undefined
    readonly placeholder: string | undefined
    readonly currentLang: string | undefined
    readonly recordText: unknown
  }
): string {
  const { bindTo, placeholder, currentLang, recordText } = input
  return JSON.stringify({
    id: elementProps['id'] as string | undefined,
    // Names the rows' table, and the view they are read through, which scope the
    // page payload filter to them. The island reads neither.
    table: elementProps['_searchTable'] as string | undefined,
    view: elementProps['_searchView'] as string | undefined,
    placeholder,
    records,
    searchFields: JSON.parse((elementProps['_searchFields'] as string) ?? '[]'),
    limit: elementProps['_searchLimit'] as number | undefined,
    server: JSON.parse((elementProps['_searchServer'] as string | undefined) ?? 'null'),
    // The rows' template as the page draws it in its language: what that language
    // hides is removed, its content and props applied, no other language sent.
    childTemplate: treeInLanguage(
      JSON.parse((elementProps['_searchChildTemplate'] as string) ?? '[]') as readonly unknown[],
      currentLang
    ),
    itemTemplate: listDisplay?.itemTemplate,
    // How an option field reads in a row's metadata: its label, as in any other list.
    recordText,
    emptyMessage: listDisplay?.emptyMessage,
    loadMore: listDisplay?.loadMore,
    highlight: listDisplay?.highlight,
    bindTo,
    'data-testid': elementProps['data-testid'] as string | undefined,
  })
}

/**
 * Renders the search island placeholder for client-side interactive search
 */
function renderSearchIsland(
  elementProps: Record<string, unknown>,
  {
    dataSource,
    ...locale
  }: EngineLocale & {
    readonly dataSource: unknown
    readonly tables?: Tables | undefined
  }
): ReactElement {
  const { currentLang, languages } = locale
  const listDisplay = parseListDisplay(elementProps['_listDisplay'])
  const records = JSON.parse(
    (elementProps['_searchRecords'] as string) ?? '[]'
  ) as readonly unknown[]
  const emptyMessage = listDisplay?.emptyMessage
  // When `bindTo` is set, an external `search-input` component drives the query,
  // so this list renders results only (no own input) to avoid duplicate inputs.
  const bindTo = elementProps['_searchBindTo'] as string | undefined
  // The engine's default placeholder, handed to the island only where it
  // differs from the English the island falls back to.
  const placeholder = resolveInterpreterString('search.placeholder', currentLang, languages)
  const islandProps = buildSearchIslandProps(elementProps, listDisplay, records, {
    bindTo,
    currentLang,
    recordText: listDisplay?.itemTemplate?.metadata
      ? listRecordText(dataSource, elementProps, locale)['recordText']
      : undefined,
    placeholder: resolveInterpreterStringOverrides(
      ['search.placeholder'],
      currentLang,
      languages
    )?.['search.placeholder'],
  })
  return (
    <div
      id={elementProps['id'] as string | undefined}
      data-island="search-list"
      data-component="list"
      data-component-type={hostComponentType(elementProps)}
      className={hostClassName(elementProps)}
      data-island-props={islandProps}
    >
      {/* SSR placeholder: search input skeleton visible before island hydration. */}
      {/* NOTE: No data-search-input attribute here — Playwright targets [data-search-input] */}
      {/* which only exists after React hydration, ensuring tests wait for the island to mount. */}
      {/* Omitted when bound to an external `search-input` (bindTo) to avoid a duplicate input box. */}
      {bindTo ? undefined : (
        <input
          type="search"
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={true}
          style={SEARCH_INPUT_STYLE}
        />
      )}
      {/* SSR empty-state: when no records match (initial load with empty table), */}
      {/* the configured emptyMessage is rendered so search-first pages show it */}
      {/* server-side, before the island hydrates. */}
      {records.length === 0 && emptyMessage ? <p>{emptyMessage}</p> : <ul />}
    </div>
  )
}

/**
 * Extracts and strips internal props: a list drawn from its children reads
 * whether it is bound, and passes no marker on.
 */
function extractListProps(elementProps: Record<string, unknown>): {
  readonly domProps: Record<string, unknown>
  readonly dataSourceBound: boolean | undefined
} {
  // `domProps` drops every marker (`_record`, `_readOnly`, the `_list*`,
  // `_search*` and `_pagination*` families), not only the one read here.
  const domProps = omitInternalMarkers(elementProps)
  return { domProps, dataSourceBound: elementProps['_dataSourceBound'] as boolean | undefined }
}

/**
 * The `<ul>` props of a list drawn from its children, with its declared `list`
 * part classes applied as a list drawn from an item template applies them. A
 * list with no declared part keeps its props untouched.
 */
function withListPartClasses(
  domProps: Record<string, unknown>,
  styles: Pick<ComponentDesignResolution, 'parts' | 'partFloors'> | undefined
): Record<string, unknown> {
  const declared = styles?.parts['list']
  if (declared === undefined) return domProps
  const own = domProps['className'] as string | undefined
  return { ...domProps, className: resolveClasses('', declared, own, styles?.partFloors['list']) }
}

/**
 * A list's rows drawn from its children: in its window, with its controls,
 * when it pages (`list-window-controls.tsx`); else the rows alone. A paged
 * list given no window (one repeated in each row of another) draws its first
 * window and no control it could not follow.
 */
function renderChildRows(
  listProps: Record<string, unknown>,
  renderedChildren: readonly ReactElement[],
  drawnWindow: DrawnListWindow | undefined,
  locale: EngineLocale
): ReactElement {
  if (drawnWindow !== undefined) {
    return renderWindowedList(listProps, renderedChildren, drawnWindow, locale)
  }
  return (
    <div>
      <ul {...listProps}>
        <ListRows>{renderedChildren}</ListRows>
      </ul>
    </div>
  )
}

/**
 * Special components (card-*, navigation, list, etc.)
 *
 * These components have complex rendering logic or use custom UI components.
 */
export const specialComponents: Partial<Record<DispatchableComponentType, ComponentRenderer>> = {
  list: ({
    elementProps,
    content,
    design,
    renderedChildren,
    currentLang,
    languages,
    designStyles,
    tables,
    component,
  }) => {
    // CAP-1: a client-fetching data-bound list (DB table OR system read
    // endpoint), stamped by the data-source resolver. Emit the `list` island
    // host; the island fetches its rows and renders the itemTemplate items.
    if (elementProps['_listIslandMode']) {
      return renderListIsland(elementProps, { currentLang, languages, tables }, designStyles)
    }

    // Show error if dataSource validation failed
    const dataSourceError = elementProps['_dataSourceError'] as string | undefined
    if (dataSourceError) {
      return (
        <div
          data-testid={elementProps['data-testid'] as string | undefined}
          role="alert"
          style={LIST_ERROR_STYLE}
        >
          {dataSourceError}
        </div>
      )
    }

    // Search mode: render island placeholder for client-side interactive search
    const searchMode = elementProps['_searchMode'] as boolean | undefined
    if (searchMode) {
      return renderSearchIsland(elementProps, {
        currentLang,
        languages,
        tables,
        dataSource: keyOf(component, 'dataSource'),
      })
    }

    const { domProps, dataSourceBound } = extractListProps(elementProps)

    // One record drawn by the item template: its item, as the mounted list draws one.
    const drawnItem = elementProps[DRAWN_ITEM_KEY] as readonly (readonly string[])[] | undefined
    if (drawnItem !== undefined) {
      return (
        <div {...domProps}>
          <DrawnListItems
            items={drawnItem}
            itemLayout={undefined}
            parts={designStyles?.parts}
            ariaLabel={domProps['aria-label'] as string | undefined}
          />
          {renderedChildren}
        </div>
      )
    }

    // Render list with children (data-bound or static) when no HTML content string
    if (!content && renderedChildren.length > 0) {
      const listProps = withListPartClasses(domProps, designStyles)
      const drawnWindow = elementProps[LIST_WINDOW_DRAWN] as DrawnListWindow | undefined
      return renderChildRows(listProps, renderedChildren, drawnWindow, { currentLang, languages })
    }
    // Ensure data-bound lists are visible even when empty (no records in table)
    if (dataSourceBound && !content) {
      return renderEmptyBoundList(domProps, elementProps)
    }
    return Renderers.renderList(domProps, content, design)
  },

  // `li` is the one registry key that is NOT a schema component type — no author
  // can declare it. It is SYNTHESIZED at render time by `expandDataSourceChildren`
  // (`data-source-resolver.ts`), which wraps each record of a data-bound list in
  // an `li` before substituting record vars, so deleting it would drop every
  // data-bound list row through to the `div` fallback. Admitted deliberately by
  // `SynthesizedOnlyComponentType` in `component-dispatch-config.ts`.
  // Its children are inside this list item already: an item among them that is
  // one link is not wrapped in a second (`list-row-context.tsx`).
  li: ({ elementProps, content, renderedChildren }) =>
    Renderers.renderListItem(
      elementProps,
      content,
      renderedChildren.length === 0
        ? renderedChildren
        : [
            <ListRows
              key="rows"
              inList={false}
            >
              {renderedChildren}
            </ListRows>,
          ]
    ),
}
