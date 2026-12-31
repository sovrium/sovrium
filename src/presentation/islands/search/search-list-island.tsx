/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState } from 'react'
import { renderResultsBody } from './search-list-renderers'
import { useBoundQuery, useUnboundQuery } from './search-query-binding'
import { rowMatchesQuery, rowMatchesWithinOneEdit, type RowMatchInput } from './search-row-match'
import { useServerSearch, type ServerSearch } from './search-server-query'
import type { ListRowInputs } from '../parts/list-item-rows'
import type { ChildTemplate, ItemTemplate } from './search-list-renderers'
import type React from 'react'

interface SearchListIslandProps {
  readonly id?: string
  readonly records: readonly Record<string, unknown>[]
  readonly searchFields: readonly string[]
  readonly limit?: number
  /** Set when the rows outgrow one page: each query is answered by the records endpoint. */
  readonly server?: ServerSearch | null
  readonly childTemplate: ChildTemplate
  readonly itemTemplate?: ItemTemplate
  /** How each formatted field reads: a metadata entry prints an option by its label. */
  readonly recordText?: ListRowInputs['recordText']
  readonly emptyMessage?: string
  readonly highlight?: boolean
  readonly bindTo?: string
  readonly placeholder?: string
  readonly className?: string
  readonly 'data-testid'?: string
}

interface FilterOptions extends RowMatchInput {
  readonly records: readonly Record<string, unknown>[]
  readonly query: string
  readonly limit: number
}

function filterRecords(options: FilterOptions): readonly Record<string, unknown>[] {
  const { records, query, limit } = options
  const exact = query
    ? records.filter((record) => rowMatchesQuery(record, query, options))
    : records
  // Nothing matched exactly: the second try tolerates one typo per word, as the server's does.
  const matched =
    exact.length === 0 && query
      ? records.filter((record) => rowMatchesWithinOneEdit(record, query, options))
      : exact
  return limit > 0 ? matched.slice(0, limit) : matched
}

interface SearchBoxProps {
  readonly value: string
  readonly placeholder: string
  readonly onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  readonly onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
}

function SearchBox({ value, placeholder, onChange, onKeyDown }: SearchBoxProps) {
  return (
    <input
      type="search"
      value={value}
      onChange={onChange}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      aria-label={placeholder}
      data-search-input="true"
      className="border-border bg-card text-foreground focus:border-ring focus:ring-ring mb-2 w-full rounded-md border py-2 pr-3 pl-3 text-sm focus:ring-1 focus:outline-none"
    />
  )
}

/**
 * Island component.
 *
 * ONE APPLIED-query state serves both input paths, because they are mutually
 * exclusive: when `bindTo` is set the own `SearchBox` is not rendered, and when
 * it is absent nothing subscribes to an external publisher.
 *
 * Both paths pause before a typed query applies:
 *
 *  - **Unbound** — the island's own box waits the default pause after the last
 *    keystroke; Enter and a paste apply at once ({@link useUnboundQuery}).
 *  - **Bound** — the pause belongs to the publishing `search-input` and is read
 *    off its DOM attributes by {@link useBoundQuery}. `useUnboundQuery` still
 *    runs (hooks are unconditional) but its box is never rendered, so nothing
 *    ever dispatches through it.
 *
 * Either way only the APPLIED query waits — the box echoes what was typed on
 * the very next render.
 */
export default function SearchListIsland({
  records,
  searchFields,
  limit = 0,
  server,
  childTemplate,
  itemTemplate,
  recordText,
  emptyMessage,
  bindTo,
  placeholder = 'Search...',
  className,
  'data-testid': testid,
}: SearchListIslandProps) {
  const [query, setQuery] = useState('')

  // Unbound: the island's own box drives the query, after the default pause.
  const searchBox = useUnboundQuery(setQuery)

  // Bound: an external `search-input` drives the query, debounced and
  // length-gated by that publisher's own declared controls.
  useBoundQuery(bindTo, setQuery)

  // When the rows outgrow the page the database searched: its answer is shown as it came.
  const answered = useServerSearch(server, query)
  const filteredRecords =
    answered ??
    filterRecords({
      records,
      query: server ? '' : query,
      searchFields,
      limit,
      childTemplate,
      itemTemplate,
    })

  // NOTE: Do NOT set id here — the island container (data-island div) already
  // carries the id from the SSR placeholder. Duplicating it would cause
  // strict-mode violations in Playwright (#id resolves to 2 elements).
  return (
    <div
      className={className}
      data-testid={testid}
    >
      {bindTo ? undefined : (
        <SearchBox
          {...searchBox}
          placeholder={placeholder}
        />
      )}
      {renderResultsBody({
        records: filteredRecords,
        emptyMessage,
        itemTemplate,
        childTemplate,
        inputs: { recordText },
      })}
    </div>
  )
}
