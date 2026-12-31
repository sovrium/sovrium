/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { nextQueryStep, notionTarget, refuseNotionSource, truncatedProperties } from './notion'

const capped = (results: readonly unknown[]) => ({
  results,
  has_more: false,
  next_cursor: null,
  request_status: { type: 'incomplete', incomplete_reason: 'query_result_limit_reached' },
})

describe('nextQueryStep', () => {
  test('follows the cursor inside a window, and stops when Notion says it is done', () => {
    expect(nextQueryStep({ has_more: true, next_cursor: 'c2' }, { after: 't0' })).toEqual({
      kind: 'next',
      position: { after: 't0', next: 'c2' },
    })
    expect(nextQueryStep({ has_more: false, next_cursor: null }, {})).toEqual({ kind: 'done' })
  })

  test("opens a new window at the last row's creation time when the cap is reached", () => {
    const page = capped([{ created_time: 't1' }, { created_time: 't2' }])
    expect(nextQueryStep(page, {})).toEqual({ kind: 'next', position: { after: 't2' } })
  })

  test('stops rather than loop when a window cannot move forward', () => {
    expect(nextQueryStep(capped([{ created_time: 't2' }]), { after: 't2' }).kind).toBe('stuck')
    const other = { request_status: { type: 'incomplete', incomplete_reason: 'other' } }
    expect(nextQueryStep(other, {}).kind).toBe('stuck')
  })
})

describe('truncatedProperties', () => {
  test('reads a truncated relation in full, with the formulas and rollups of its row', () => {
    const row = {
      properties: {
        Client: { id: 'cli', type: 'relation', relation: [], has_more: true },
        Other: { id: 'oth', type: 'relation', relation: [], has_more: false },
        Sum: { id: 'sum', type: 'rollup', rollup: {} },
        Calc: { id: 'calc', type: 'formula', formula: {} },
        Name: { id: 'title', type: 'title', title: [] },
      },
    }
    expect(truncatedProperties(row)).toEqual(['cli', 'sum', 'calc'])
    expect(truncatedProperties({ properties: { Other: row.properties.Other } })).toEqual([])
  })

  test('reads people in full past 25', () => {
    const people = Array.from({ length: 25 }, (_unused, index) => ({ id: String(index) }))
    expect(truncatedProperties({ properties: { P: { id: 'p', type: 'people', people } } })).toEqual(
      ['p']
    )
  })
})

describe('the Notion source', () => {
  test('accepts a database id with or without dashes', () => {
    expect(refuseNotionSource('7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6')).toBeUndefined()
    expect(refuseNotionSource('7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6')).toBeUndefined()
    expect(refuseNotionSource('https://notion.so/x')).toContain('notion:<databaseId>')
  })

  test('sends the pinned API version and the token as a bearer', () => {
    expect(notionTarget('tok').headers).toEqual({
      authorization: 'Bearer tok',
      'notion-version': '2025-09-03',
    })
  })
})
