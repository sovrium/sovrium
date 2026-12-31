/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  VIEW_STATE_MAX_COLUMNS,
  VIEW_STATE_MAX_CONDITION_VALUE,
  VIEW_STATE_MAX_CONDITIONS,
  viewStatePutRequestSchema,
  viewStateResponseSchema,
  viewStateSchema,
} from './view-state'

const decodeState = (input: unknown) =>
  Schema.decodeUnknownExit(viewStateSchema, { onExcessProperty: 'error' })(input)

const isOk = (input: unknown): boolean => decodeState(input)._tag === 'Success'

describe('viewStateSchema', () => {
  test('accepts a full arrangement', () => {
    expect(
      isOk({
        columnOrder: ['title', 'due', 'status'],
        columnVisibility: { priority: false, notes: true },
        columnSizing: { title: 320 },
        rowHeight: 'tall',
        groupBy: 'status',
        sort: [{ field: 'due', direction: 'desc' }],
        pageSize: 50,
      })
    ).toBe(true)
  })

  test('accepts an empty arrangement and a grouping turned off', () => {
    expect(isOk({})).toBe(true)
    expect(isOk({ groupBy: null })).toBe(true)
  })

  test('refuses a member outside the kept shape: a grid filter list or a search term', () => {
    expect(isOk({ filter: [{ field: 'status', operator: 'equals', value: 'done' }] })).toBe(false)
    expect(isOk({ search: 'invoice' })).toBe(false)
  })

  test('refuses values out of bounds', () => {
    expect(isOk({ pageSize: 0 })).toBe(false)
    expect(isOk({ pageSize: 101 })).toBe(false)
    expect(isOk({ pageSize: 25.5 })).toBe(false)
    expect(isOk({ columnSizing: { title: 39 } })).toBe(false)
    expect(isOk({ columnSizing: { title: 2001 } })).toBe(false)
    expect(isOk({ rowHeight: 'huge' })).toBe(false)
    expect(isOk({ sort: [{ field: 'due', direction: 'up' }] })).toBe(false)
    expect(isOk({ columnOrder: [''] })).toBe(false)
    expect(
      isOk({ columnOrder: Array.from({ length: VIEW_STATE_MAX_COLUMNS + 1 }, (_, i) => `f${i}`) })
    ).toBe(false)
  })

  test('refuses a sort level carrying anything but its field and direction', () => {
    expect(isOk({ sort: [{ field: 'due', direction: 'asc', nulls: 'last' }] })).toBe(false)
  })
})

describe('viewStateSchema: a filter bar’s applied set', () => {
  const paid = { field: 'status', operator: 'eq', value: 'paid' }

  test('accepts an or set with a between and a within window, and an emptied set', () => {
    expect(
      isOk({
        filter: {
          combinator: 'or',
          conditions: [
            paid,
            { field: 'amount', operator: 'between', value: '890,3400' },
            { field: 'issued_at', operator: 'within', value: 'past-7d' },
          ],
        },
      })
    ).toBe(true)
    expect(isOk({ filter: { combinator: 'and', conditions: [] } })).toBe(true)
  })

  test('refuses more conditions than a bar holds, and a value over the bound', () => {
    const conditions = Array.from({ length: VIEW_STATE_MAX_CONDITIONS + 1 }, () => paid)
    expect(isOk({ filter: { combinator: 'and', conditions } })).toBe(false)
    const value = 'x'.repeat(VIEW_STATE_MAX_CONDITION_VALUE + 1)
    expect(
      isOk({
        filter: { combinator: 'and', conditions: [{ ...paid, operator: 'contains', value }] },
      })
    ).toBe(false)
  })

  test('refuses an operator the bar does not offer, and a condition carrying more', () => {
    const endsWith = { field: 'client', operator: 'endsWith', value: 'son' }
    expect(isOk({ filter: { combinator: 'and', conditions: [endsWith] } })).toBe(false)
    expect(isOk({ filter: { combinator: 'and', conditions: [{ ...paid, id: 1 }] } })).toBe(false)
    expect(isOk({ filter: { combinator: 'xor', conditions: [paid] } })).toBe(false)
  })
})

describe('viewStatePutRequestSchema', () => {
  test('wraps the state and refuses any other member', () => {
    const decode = Schema.decodeUnknownExit(viewStatePutRequestSchema, {
      onExcessProperty: 'error',
    })
    expect(decode({ state: { pageSize: 25 } })._tag).toBe('Success')
    expect(decode({ state: { pageSize: 25 }, userId: 'someone-else' })._tag).toBe('Failure')
  })
})

describe('viewStateResponseSchema', () => {
  test('answers the key, the state and when it was stored', () => {
    const decoded = Schema.decodeSync(viewStateResponseSchema)({
      key: '/tasks#task-table',
      state: { sort: [{ field: 'due', direction: 'asc' }] },
      updatedAt: '2026-11-25T09:00:00.000Z',
    })
    expect(decoded.key).toBe('/tasks#task-table')
  })
})
