/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { joinCursorPages } from './use-system-cursor-pages'
import type { TableRecord } from '../runtime/types'

const PAGE_1: readonly TableRecord[] = [{ id: 'r1' }, { id: 'r2' }]
const PAGE_2: readonly TableRecord[] = [{ id: 'r3' }]

describe('joinCursorPages', () => {
  test('the first page is the whole answer', () => {
    expect(joinCursorPages([], PAGE_1, false)).toEqual(PAGE_1)
  })

  test('a continuation APPENDS — the rows already read stay put, and stay first', () => {
    // Appending rather than replacing is the whole difference between a
    // continuation and a pager: a cursor cannot go back, so swapping page 1 for
    // page 2 would put the reader's first rows beyond reach for the session.
    expect(joinCursorPages(PAGE_1, PAGE_2, false)).toEqual([...PAGE_1, ...PAGE_2])
  })

  test('while the continuation is in flight the carried pages are the whole answer', () => {
    // `keepPreviousData` hands back the page just carried, so appending it would
    // render every one of its rows twice for the length of the fetch.
    expect(joinCursorPages(PAGE_1, PAGE_1, true)).toEqual(PAGE_1)
  })

  test('a stale FIRST page still renders — nothing has been carried to fall back on', () => {
    // The stale branch must not blank a grid that has never continued; that is
    // the placeholder keeping the previous rows on screen, which is its job.
    expect(joinCursorPages([], PAGE_1, true)).toEqual(PAGE_1)
  })

  test('does not mutate the carried pages', () => {
    const carried = [...PAGE_1]
    joinCursorPages(carried, PAGE_2, false)
    expect(carried).toEqual([...PAGE_1])
  })
})
