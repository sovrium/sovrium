/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import type { Request } from '@playwright/test'

/**
 * What a page may read after load, whatever the machine's load.
 *
 * A page carries in its data block the answers of the reads it planned. A
 * read its drawing needs (a figure, a list, a grid without a view switcher) is
 * waited for and always rides in the block. A read its drawing does not need
 * (a chart, a board, a grid opening a view switcher and its views list) is
 * waited for only briefly past the draw: on a loaded machine it can miss, the
 * block then leaves it out, and its island joins the server's read once, in
 * the page's one batch after load. So a criterion about such a read states
 * what holds either way: nothing the block carried is read again, at most one
 * batch follows the page, and no address is asked twice.
 */

/** A read's address, its query sorted, so a block's key and a batch's entry compare. */
export const addressOf = (path: string, params: URLSearchParams): string => {
  const sorted = [...params.entries()].sort(([a, x], [b, y]) =>
    a === b ? x.localeCompare(y) : a.localeCompare(b)
  )
  return sorted.length === 0 ? path : `${path}?${new URLSearchParams(sorted).toString()}`
}

/** The address of a data block's key (a GET's path and query). */
export const addressOfKey = (key: string): string => {
  const url = new URL(key, 'http://page.invalid')
  return addressOf(url.pathname, url.searchParams)
}

/** An address's path, its query aside. */
export const pathOfAddress = (address: string): string =>
  new URL(address, 'http://page.invalid').pathname

/** The addresses one data request asks: a GET's own, or each entry of a batch. */
export const addressesAsked = (request: Request): readonly string[] => {
  const url = new URL(request.url())
  if (request.method() === 'GET') return [addressOf(url.pathname, url.searchParams)]
  const body = request.postDataJSON() as {
    readonly reads?: ReadonlyArray<{ readonly path: string; readonly query?: unknown }>
  } | null
  return (body?.reads ?? []).map(({ path, query }) => {
    const params = new URLSearchParams()
    for (const [name, value] of Object.entries((query ?? {}) as Record<string, unknown>))
      for (const each of Array.isArray(value) ? value : [value]) params.append(name, String(each))
    return addressOf(path, params)
  })
}

/**
 * Assert that `requests`, the data requests a page sent after load, are at most
 * one batch (`POST /api/reads`) asking only answers the block left out
 * (`carried` holds the addresses it carried), each once. A GET, a second
 * request, or a read of anything the block carried fails, so an island that
 * fetches what it was given still fails. Returns the addresses the batch
 * asked: none when the block carried every answer.
 */
export function expectOneBatchOfWhatTheBlockLeftOut(
  carried: ReadonlySet<string>,
  requests: readonly Request[],
  what: string
): readonly string[] {
  const described = requests.map((r) => `${r.method()} ${new URL(r.url()).pathname}`)
  expect(
    described.length,
    `${what}: data requests after load (${described.join(', ')})`
  ).toBeLessThanOrEqual(1)
  expect(
    described.filter((request) => request !== 'POST /api/reads'),
    `${what}: only a batch may join a read the block left out`
  ).toEqual([])
  const asked = requests.flatMap(addressesAsked)
  expect(
    asked.filter((address) => carried.has(address)),
    `${what}: reads of answers the data block carried`
  ).toEqual([])
  expect(new Set(asked).size, `${what}: an address read twice (${asked.join(', ')})`).toBe(
    asked.length
  )
  return asked
}
