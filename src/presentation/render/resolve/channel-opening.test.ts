/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { planGridRead } from '@/domain/models/app/pages/data-plan/planned-reads-service'
import { channelOpenings, withChannelOpening } from './channel-opening'

const grid = {
  type: 'table',
  pagination: { pageSize: 5 },
  dataSource: {
    system: { endpoint: '/api/admin/users', bindTo: 'people', sharedFilter: {} },
  },
}
const searchBox = {
  type: 'search-input',
  publishes: { bindTo: 'people', param: 'search', url: true },
}
const bar = { type: 'filter-bar', publishes: { bindTo: 'people' }, fields: [{ name: 'status' }] }

/** The query of the grid's first page as the page asks for it, beside `control`; none when it does not. */
const firstPageBeside = (
  control: Readonly<Record<string, unknown>>,
  query?: Readonly<Record<string, string>>
) => {
  const opened = channelOpenings([control, grid], query)(grid)
  const dataSource = withChannelOpening(grid.dataSource, opened['props'])
  if (!isRecord(dataSource)) return undefined
  return planGridRead({ dataSource, pagination: grid.pagination })?.query
}

describe('channelOpenings: the first page of a grid on a channel', () => {
  test('is asked for as the address narrows it', () => {
    expect(firstPageBeside(searchBox, { 'people.search': 'ann' })).toEqual({
      limit: '5',
      page: '1',
      search: 'ann',
    })
  })

  test('is asked for whole beside a control that opens on nothing', () => {
    expect(firstPageBeside(searchBox)).toEqual({ limit: '5', page: '1' })
    expect(firstPageBeside(bar)).toEqual({ limit: '5', page: '1' })
    expect(firstPageBeside({ ...bar, conditions: [] })).toEqual({ limit: '5', page: '1' })
  })

  test('is left to the browser beside a control that opens on a value of its own', () => {
    const conditions = [{ field: 'status', operator: 'eq', value: 'open' }]
    expect(firstPageBeside({ ...searchBox, defaultValue: 'ann' })).toBeUndefined()
    expect(firstPageBeside({ ...bar, conditions })).toBeUndefined()
  })

  test('takes nothing of a control on another channel', () => {
    const elsewhere = { ...searchBox, defaultValue: 'ann', publishes: { bindTo: 'x', param: 'q' } }
    expect(firstPageBeside(elsewhere)).toEqual({ limit: '5', page: '1' })
  })
})
