/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a component bound to a table reads of its rows while its page is
 * drawn, by type: the window each render read is bounded by, or none. A read
 * whose rows the server never draws is not made at all: the component's island
 * reads them once it starts.
 *
 * A component drawing rows from its `children` on the server (a `list`, a
 * `container`) is bounded by the engine whatever it declares: at most
 * {@link SERVER_DRAWN_ROWS} rows, and {@link NESTED_DRAWN_ROWS} for a copy
 * nested in each row of another component with no `limit` of its own.
 */
export const RENDER_ROWS_WINDOWS = {
  'event-calendar':
    'none: its island reads its first window once it starts (the reader’s clock and time zone)',
  timeline: 'none: its island reads its first window once it starts (the reader’s clock)',
  map: 'none: its island reads its pins once it starts (the reader’s viewport)',
  tree: 'none: its island reads its rows once it starts',
  gallery: 'none: its island reads its cards once it starts',
  chart: 'none: its island reads its groups once it starts, from the page’s planned answer',
  kanban: 'none: its island reads its cards once it starts, from the page’s planned answer',
  kpi: 'window: one aggregate, its figure',
  table: 'window: its first page, at most its page size',
  list: 'window: at most 1,000 rows, or 100 per row of another component it is nested in',
} as const

/**
 * Whether the server reads a component's rows to draw its page: `false` for a
 * type whose server drawing draws none of them (its island reads them).
 */
export const readsRowsAtRender = (type: string): boolean => {
  const window = (RENDER_ROWS_WINDOWS as Readonly<Record<string, string>>)[type]
  return window === undefined || !window.startsWith('none:')
}

/** Most rows a component drawing rows on the server draws, whatever it declares. */
export const SERVER_DRAWN_ROWS = 1000

/** Most rows a copy nested in each row of another component draws, with no `limit` of its own. */
export const NESTED_DRAWN_ROWS = 100

/**
 * The column a read windowed per value (each parent's rows of a nested copy,
 * read in one statement) carries the number of rows of that value its reader
 * may read in.
 */
export const PER_VALUE_TOTAL_COLUMN = '__sovrium_value_total'

/** The column a read windowed per value ranks each row of its value in. */
export const PER_VALUE_RANK_COLUMN = '__sovrium_value_rank'

/** The rows a server-drawn component reads, and whether the engine's bound set that window. */
export interface DrawnRowsWindow {
  readonly size: number
  /** No `limit` and no page size, or a `limit` past the bound: the reader is told when more exist. */
  readonly bounded: boolean
}

/**
 * The window of a component drawing rows on the server: its `limit`, its page
 * size, or the smaller of both, never past {@link SERVER_DRAWN_ROWS}; with
 * neither, the engine's bound ({@link NESTED_DRAWN_ROWS} for a copy nested in
 * each row of another component).
 */
export const drawnRowsWindow = (
  declared: { readonly limit?: number | undefined; readonly pageSize?: number | undefined },
  nested: boolean
): DrawnRowsWindow => {
  const { limit, pageSize } = declared
  const own = limit === undefined ? pageSize : Math.min(limit, pageSize ?? limit)
  if (own === undefined) {
    return { size: nested ? NESTED_DRAWN_ROWS : SERVER_DRAWN_ROWS, bounded: true }
  }
  return {
    size: Math.min(own, SERVER_DRAWN_ROWS),
    bounded: pageSize === undefined && own > SERVER_DRAWN_ROWS,
  }
}
