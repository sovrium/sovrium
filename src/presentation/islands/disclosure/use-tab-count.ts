/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useRef, useState } from 'react'
import { toApiConditions } from '../runtime/records-api'
import { createRecordsClient, createViewRecordsClient } from '../runtime/rpc-client'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

/** What a counted tab binds to: a table, and its filter or view. */
export interface TabCountSource {
  readonly table: string
  readonly view?: string
  readonly filter?: readonly DataFilter[]
}

/** What tells a count its table changed: a write of the page, and the page's connection. */
const WRITE_EVENTS = ['sovrium:crud-success', 'sovrium:row-event']

/** The noun after the figure, singular and plural. */
export interface TabCountLabel {
  readonly one: string
  readonly other: string
}

const origin = typeof window === 'undefined' ? '' : window.location.origin
const records = createRecordsClient(origin)
const views = createViewRecordsClient(origin)

/**
 * Ask for a count: through a view, its records route counts what the view
 * serves this reader (`pagination.total`, one row asked for); bound to the
 * table, its aggregate. Each name is encoded once, here: the client puts it in
 * the path as given.
 */
const askCount = (source: TabCountSource) => {
  const conditions = toApiConditions(source.filter)
  const filter = conditions.length > 0 ? { filter: JSON.stringify({ and: conditions }) } : {}
  const tableId = encodeURIComponent(source.table)
  return source.view === undefined
    ? records.api.tables[':tableId'].aggregate.$get({ param: { tableId }, query: filter })
    : views.api.tables[':tableId'].views[':viewId'].records.$get({
        param: { tableId, viewId: encodeURIComponent(source.view) },
        query: { limit: '1', ...filter },
      })
}

/** The figure an answer carries: the aggregate's count, or a view page's total. */
const figureOf = (
  answer: {
    readonly aggregations?: { readonly count?: unknown }
    readonly pagination?: { readonly total?: unknown }
  },
  throughView: boolean
): number | null => {
  const count = Number(throughView ? answer.pagination?.total : answer.aggregations?.count)
  return Number.isFinite(count) ? count : null
}

/**
 * The count, or `undefined` when the reader may not read the table, or the
 * read failed: a tab whose figure cannot be known draws its bare label, never
 * a zero that would say how many rows a refused table holds.
 */
const readCount = async (source: TabCountSource): Promise<number | null> => {
  try {
    const response = await askCount(source)
    if (!response.ok) return null
    return figureOf(
      (await response.json()) as Parameters<typeof figureOf>[0],
      source.view !== undefined
    )
  } catch {
    // A network failure is a figure not known, drawn as the bare label.
    return null
  }
}

/**
 * The live figure of one counted tab, read on mount, and again when its table
 * is written (on the page, or by another person). Plain state rather than the page's query
 * cache: a tab strip draws on every page that has one, and the cache's weight
 * would ride with it.
 */
export function useTabCount(source: TabCountSource | undefined): number | undefined {
  const [count, setCount] = useState<number | undefined>(undefined)
  const sourceRef = useRef(source)
  sourceRef.current = source
  const question =
    source === undefined ? undefined : JSON.stringify([source.table, source.view, source.filter])
  const table = source?.table
  useEffect(() => {
    if (question === undefined) return undefined
    const state = { live: true }
    const read = (): void => {
      const { current } = sourceRef
      if (current === undefined) return
      void readCount(current).then((figure) => {
        if (state.live) setCount(figure ?? undefined)
      })
    }
    read()
    // A write on the page, or another person's change the page's connection
    // reports, reads the figure again.
    // The controller is handed over as the listeners' options: its `signal` removes them.
    const stop = new AbortController()
    const onWrite = (event: Event): void => {
      if ((event as CustomEvent<{ table?: string } | undefined>).detail?.table === table) read()
    }
    WRITE_EVENTS.forEach((name) => document.addEventListener(name, onWrite, stop))
    return () => {
      state.live = false
      stop.abort()
    }
  }, [question, table])
  return count
}

/**
 * A trigger's caption with its figure: `Health · 2`, `Health · 1 problem`.
 * The bare label when there is no figure, or a zero the author did not ask to
 * show.
 */
export const countedTabLabel = (
  label: string,
  count: number | undefined,
  words: TabCountLabel | undefined,
  showZero: boolean | undefined
): string => {
  if (count === undefined || (count === 0 && showZero !== true)) return label
  const word = words === undefined ? '' : ` ${count === 1 ? words.one : words.other}`
  return `${label} · ${String(count)}${word}`
}
