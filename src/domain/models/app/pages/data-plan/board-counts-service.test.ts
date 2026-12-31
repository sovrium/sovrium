/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BOARD_COLUMN_BOUND, boardCountsGroupBy, boardCountsQuery } from './board-counts-service'

describe('boardCountsGroupBy', () => {
  test('counts the columns, then each column of each lane on a board with swimlanes', () => {
    expect(boardCountsGroupBy({ kanbanGroupBy: { field: 'status' } })).toBe('status')
    expect(
      boardCountsGroupBy({ kanbanGroupBy: { field: 'status' }, swimlanes: { field: 'team' } })
    ).toBe('status,team')
  })

  test('asks nothing when the column field is not readable or absent', () => {
    expect(boardCountsGroupBy({ kanbanGroupBy: {} })).toBeUndefined()
    expect(boardCountsGroupBy({ kanbanGroupBy: { field: '' } })).toBeUndefined()
    expect(boardCountsGroupBy({ swimlanes: { field: 'team' } })).toBeUndefined()
  })

  test('a lane on the column field itself adds no second level', () => {
    expect(
      boardCountsGroupBy({ kanbanGroupBy: { field: 'status' }, swimlanes: { field: 'status' } })
    ).toBe('status')
    expect(
      boardCountsGroupBy({ kanbanGroupBy: { field: 'status' }, swimlanes: { field: '' } })
    ).toBe('status')
  })
})

describe('boardCountsQuery', () => {
  test('bounds the columns of a field with open values, at the engine bound', () => {
    expect(boardCountsQuery({ kanbanGroupBy: { field: 'hotel' } })).toEqual({
      groupBy: 'hotel',
      groupLimit: String(BOARD_COLUMN_BOUND),
    })
    expect(boardCountsQuery({ kanbanGroupBy: { field: 'hotel' }, columnOptions: [] })).toEqual({
      groupBy: 'hotel',
      groupLimit: String(BOARD_COLUMN_BOUND),
    })
  })

  test('never bounds a field with declared options: every option is a column', () => {
    expect(
      boardCountsQuery({ kanbanGroupBy: { field: 'depot' }, columnOptions: ['North', 'South'] })
    ).toEqual({ groupBy: 'depot' })
  })

  test('asks nothing when the column field is not readable', () => {
    expect(boardCountsQuery({ kanbanGroupBy: { field: '' } })).toBeUndefined()
  })
})
