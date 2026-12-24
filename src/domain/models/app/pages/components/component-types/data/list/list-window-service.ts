/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The window a paged list drawn from `children` shows, as its page address
 * names it. Pure: no I/O, no schema import.
 *
 * - **The parameter** is `<key>.page`: the list's own `id`, or its region id
 *   when another paged list of the page declares the same `id` or a control of
 *   the page mirrors itself under `<id>.page` ({@link listWindowKeysOf}).
 * - **The value** is digits alone, at most five, no leading zero, from 1 to
 *   {@link LIST_WINDOW_MAX}; anything else, and a parameter given twice, is
 *   the first window ({@link windowNumberOf}). A window past the reader's last
 *   row is the first one too ({@link windowsOf}).
 * - **The style**: `numbered` draws window n alone; the appending styles draw
 *   windows 1 to n, so the address shows what the reader had
 *   ({@link windowReadOf}), held to the engine's bound for a drawn list.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/** The highest window an address may name. */
export const LIST_WINDOW_MAX = 10_000

/** The rows an appending list shows at most: the engine's bound for a list the server draws. */
export const APPENDED_ROWS_MAX = 1000

/** How a paged list reaches its further rows: by page numbers, or by appending them. */
export type ListWindowMode = 'numbered' | 'loadMore' | 'infinite'

/** How a list pages: its mode, its window size, and the `limit` capping the whole list. */
export interface ListWindowPaging {
  readonly mode: ListWindowMode
  readonly size: number
  readonly limit?: number | undefined
}

/** The suffix every window parameter carries. */
const WINDOW_SUFFIX = '.page'

/** A window value as an address may write it: digits, no leading zero, five at most. */
const WINDOW_VALUE = /^[1-9]\d{0,4}$/

/** The parameter naming the window of the list keyed `key`. */
export const windowParamOf = (key: string): string => `${key}${WINDOW_SUFFIX}`

/** Whether `param` names a list's window (a value given twice is then read as no window). */
export const isWindowParam = (param: string): boolean =>
  param.endsWith(WINDOW_SUFFIX) && param.length > WINDOW_SUFFIX.length

/**
 * The window an address value names: 1 unless it is digits alone, five at most,
 * with no leading zero, from 1 to {@link LIST_WINDOW_MAX}.
 */
export const windowNumberOf = (value: string | undefined): number => {
  if (value === undefined || !WINDOW_VALUE.test(value)) return 1
  const asked = Number(value)
  return asked <= LIST_WINDOW_MAX ? asked : 1
}

const positiveInt = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined

const MODES: Readonly<Record<string, ListWindowMode>> = {
  numbered: 'numbered',
  loadMore: 'loadMore',
  infinite: 'infinite',
}

/**
 * How a list pages, or `undefined` when it does not: a `pagination` (its
 * `pageSize`, its `style`, `numbered` by default, a `limit` capping the whole
 * list), or a `limit` with `listDisplay.loadMore` (the `limit` is the window).
 */
export const listWindowPagingOf = (
  dataSource: unknown,
  listDisplay: unknown
): ListWindowPaging | undefined => {
  if (!isRecord(dataSource)) return undefined
  const limit = positiveInt(dataSource['limit'])
  const { pagination } = dataSource
  return isRecord(pagination)
    ? paginationPaging(pagination, limit)
    : loadMorePaging(isRecord(listDisplay) ? listDisplay['loadMore'] : undefined, limit)
}

/** A `pagination`'s paging: its page size, its style (`numbered` by default), `limit` capping it. */
const paginationPaging = (
  pagination: Readonly<Record<string, unknown>>,
  limit: number | undefined
): ListWindowPaging | undefined => {
  const size = positiveInt(pagination['pageSize'])
  const mode = MODES[String(pagination['style'] ?? 'numbered')]
  return size === undefined || mode === undefined ? undefined : { mode, size, limit }
}

/** A `listDisplay.loadMore` list's paging: its `limit` is the window. */
const loadMorePaging = (
  loadMore: unknown,
  limit: number | undefined
): ListWindowPaging | undefined => {
  if (limit === undefined || (loadMore !== 'button' && loadMore !== 'infinite')) return undefined
  return { mode: loadMore === 'button' ? 'loadMore' : 'infinite', size: limit }
}

/** A paged list of a page: its region, and the `id` its author gave it. */
export interface WindowedList {
  readonly region: string
  readonly id?: string | undefined
}

/**
 * The key of each list's window, by region: its own `id` when no other paged
 * list of the page declares that `id` and no control mirrors itself under
 * `<id>.page` (`mirrored`, the address keys controls write), else its region.
 */
export const listWindowKeysOf = (
  lists: readonly WindowedList[],
  mirrored: ReadonlySet<string>
): ReadonlyMap<string, string> => {
  const declared = lists.flatMap(({ id }) => (id === undefined || id === '' ? [] : [id]))
  const once = (id: string): boolean => declared.filter((other) => other === id).length === 1
  return new Map(
    lists.map(({ region, id }) => {
      const own = id !== undefined && id !== '' && once(id) && !mirrored.has(windowParamOf(id))
      return [region, own ? id : region] as const
    })
  )
}

/** The rows of a list the reader may read, capped by its `limit`. */
const cappedTotal = (paging: ListWindowPaging, total: number): number =>
  paging.limit === undefined ? total : Math.min(total, paging.limit)

/** Whether a list draws windows 1 to n rather than window n alone. */
export const appends = (paging: ListWindowPaging): boolean => paging.mode !== 'numbered'

/**
 * How many windows the reader's rows fill: her rows after the list's own
 * conditions, capped by `limit` and, for an appending list, by the bound.
 */
export const windowsOf = (paging: ListWindowPaging, total: number): number => {
  const rows = cappedTotal(paging, total)
  const shown = appends(paging) ? Math.min(rows, APPENDED_ROWS_MAX) : rows
  return Math.ceil(shown / paging.size)
}

/** What is read for window `n`: a page of `pageSize` rows (1-based), and the rows kept of it. */
export interface WindowRead {
  readonly page: number
  readonly pageSize: number
}

/**
 * The read of window `n`: window n alone for a `numbered` list, windows 1 to n
 * for an appending one, never past the bound.
 */
export const windowReadOf = (paging: ListWindowPaging, n: number): WindowRead =>
  appends(paging)
    ? { page: 1, pageSize: Math.min(n * paging.size, APPENDED_ROWS_MAX) }
    : { page: n, pageSize: paging.size }

/**
 * The rows window `n` keeps of what was read: none past the list's `limit`,
 * whose last window ends at it.
 */
export const keptRowsOf = (paging: ListWindowPaging, n: number, read: number): number => {
  if (paging.limit === undefined) return read
  const before = appends(paging) ? 0 : (n - 1) * paging.size
  return Math.max(0, Math.min(read, paging.limit - before))
}

/** One entry of a numbered pager: a page number, or a gap drawn as an ellipsis. */
export type PagerEntry = number | 'gap'

/** How many pages are drawn on each side of the current one. */
const PAGER_SIBLINGS = 2

/**
 * The entries of a numbered pager: the first and the last page, the current
 * one and two on each side, a gap of more than one page drawn as `'gap'`.
 */
export const pagerEntriesOf = (current: number, pages: number): readonly PagerEntry[] => {
  if (pages <= 1) return pages === 1 ? [1] : []
  const from = Math.max(1, current - PAGER_SIBLINGS)
  const to = Math.min(pages, current + PAGER_SIBLINGS)
  const shown = [
    ...new Set([1, ...Array.from({ length: to - from + 1 }, (_, i) => from + i), pages]),
  ].toSorted((a, b) => a - b)
  return shown.flatMap((page, index): readonly PagerEntry[] => {
    const before = shown[index - 1]
    return before !== undefined && page - before > 1 ? ['gap', page] : [page]
  })
}

/** The page's address a window control leads to: its path and the parameters it keeps. */
export interface WindowAddressBase {
  readonly path: string
  readonly params: readonly (readonly [string, string])[]
}

/**
 * The page's address showing window `n` of the list keyed `key`: its other
 * parameters as they were, and no window parameter at all for the first.
 */
export const windowAddressOf = (base: WindowAddressBase, key: string, n: number): string => {
  const param = windowParamOf(key)
  const kept = base.params.filter(([name]) => name !== param)
  const pairs = [...kept, ...(n > 1 ? [[param, String(n)] as const] : [])]
  const query = new URLSearchParams(pairs.map(([name, value]) => [name, value]))
  const search = query.toString()
  return search === '' ? base.path : `${base.path}?${search}`
}

/**
 * The query a page is drawn under, each window parameter the address gives
 * more than once (`repeated`, every value it carries) read as no window.
 */
export const withRepeatedWindowsVoided = (
  query: Readonly<Record<string, string>> | undefined,
  repeated: Readonly<Record<string, readonly string[]>>
): Readonly<Record<string, string>> | undefined => {
  const voided = Object.entries(repeated).filter(
    ([param, values]) => isWindowParam(param) && values.length > 1
  )
  return voided.length === 0
    ? query
    : { ...query, ...Object.fromEntries(voided.map(([param]) => [param, ''] as const)) }
}
