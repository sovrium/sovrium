/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The key of a read: the GET an island would send, written as its path, then
 * `?` and its query parameters sorted by name.
 *
 * One key names one question for the server's page data plan, the page's data
 * block and the island that reads it after mount, so two components asking the
 * same question with their parameters written in another order meet on one
 * entry. A parameter sent several times keeps its values in the order written:
 * the sort is by name only, and stable.
 */

/** One query parameter of a read: a value, or the values of a parameter sent several times. */
export type ReadQueryValue = string | readonly string[]

/** The query parameters of a read, by name. */
export type ReadQuery = Readonly<Record<string, ReadQueryValue>>

const byName = ([a]: readonly [string, string], [b]: readonly [string, string]): number =>
  a < b ? -1 : a > b ? 1 : 0

const pairsOf = (query: ReadQuery): readonly (readonly [string, string])[] =>
  Object.entries(query).flatMap(([name, value]) =>
    (typeof value === 'string' ? [value] : value).map((one) => [name, one] as const)
  )

const keyFrom = (path: string, pairs: readonly (readonly [string, string])[]): string => {
  const sorted = pairs.toSorted(byName).map(([name, value]) => [name, value])
  const search = new URLSearchParams(sorted).toString()
  return search === '' ? path : `${path}?${search}`
}

/** The key of the GET of `path` with `query`. */
export const readKeyOf = (path: string, query: ReadQuery): string => keyFrom(path, pairsOf(query))

/**
 * The key of a read written as an address: a path with its query string, or a
 * whole URL (its origin is dropped: a key is an address on the app itself).
 */
export const readKeyOfAddress = (address: string): string => {
  const url = new URL(address, 'http://read.invalid')
  return keyFrom(url.pathname, [...url.searchParams.entries()])
}

/** A key read back as the path and query a GET of it sends. */
export const readOfKey = (
  key: string
): { readonly path: string; readonly query: Readonly<Record<string, readonly string[]>> } => {
  const url = new URL(key, 'http://read.invalid')
  const names = [...new Set(url.searchParams.keys())]
  return {
    path: url.pathname,
    query: Object.fromEntries(names.map((name) => [name, url.searchParams.getAll(name)])),
  }
}
