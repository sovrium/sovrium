/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { literalPrefixPattern, readAllPages } from './bytea-list'

describe('literalPrefixPattern (the list prefix, read literally)', () => {
  test('a plain prefix only gains the trailing wildcard', () => {
    expect(literalPrefixPattern('exports/q1')).toBe('exports/q1%')
  })

  test('underscores and percent signs are escaped, never wildcards', () => {
    expect(literalPrefixPattern('exports/q1_')).toBe('exports/q1\\_%')
    expect(literalPrefixPattern('exports/100%')).toBe('exports/100\\%%')
  })

  test('the escape character itself is escaped first', () => {
    expect(literalPrefixPattern('a\\b_')).toBe('a\\\\b\\_%')
  })

  test('an empty prefix matches every key', () => {
    expect(literalPrefixPattern('')).toBe('%')
  })
})

describe('readAllPages (a listing is never cut at one page)', () => {
  const keys = Array.from({ length: 7 }, (_, index) => `staff/${String(index).padStart(2, '0')}`)
  const pagesOf = (pageSize: number) => {
    const asked: Array<string | undefined> = []
    const readPage = async (after: string | undefined) => {
      asked.push(after)
      return keys.filter((key) => after === undefined || key > after).slice(0, pageSize)
    }
    return { asked, readPage }
  }

  test('every key is read, each page after the last key of the one before', async () => {
    const { asked, readPage } = pagesOf(3)
    expect(await readAllPages(readPage, 3)).toEqual(keys)
    expect(asked).toEqual([undefined, 'staff/02', 'staff/05'])
  })

  test('a full last page asks once more and stops on the empty one', async () => {
    const { asked, readPage } = pagesOf(7)
    expect(await readAllPages(readPage, 7)).toEqual(keys)
    expect(asked).toEqual([undefined, 'staff/06'])
  })

  test('nothing under the prefix reads one empty page', async () => {
    expect(await readAllPages(async () => [], 1000)).toEqual([])
  })

  test('a listing of 200 pages is read whole, in order, one read per page', async () => {
    const PAGES = 200
    const PAGE = 50
    const all = Array.from(
      { length: PAGES * PAGE - 7 },
      (_, n) => `k/${String(n).padStart(6, '0')}`
    )
    let reads = 0
    const readPage = async (after: string | undefined) => {
      reads += 1
      const start = after === undefined ? 0 : all.indexOf(after) + 1
      return all.slice(start, start + PAGE)
    }
    expect(await readAllPages(readPage, PAGE)).toEqual(all)
    expect(reads).toBe(PAGES)
  })
})
