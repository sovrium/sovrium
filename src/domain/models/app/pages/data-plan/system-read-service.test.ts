/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CHANNEL_OPENING, isSystemPageKey, planSystemPageRead } from './system-read-service'

const system = { endpoint: '/api/admin/people', rowsKey: 'people', totalKey: 'total' }
const numbered = { pagination: { pageSize: 25 } }

/** The first page of a numbered grid over the endpoint, `source` laid over its binding. */
const over = (source: Readonly<Record<string, unknown>>) =>
  planSystemPageRead({ dataSource: { system: { ...system, ...source } }, ...numbered })

describe('planSystemPageRead', () => {
  test('the first page at the grid size, beside the static query and the sort', () => {
    const read = planSystemPageRead({
      dataSource: {
        system: { ...system, query: { status: 'open' } },
        sort: [{ field: 'name', direction: 'asc' }],
      },
      ...numbered,
    })
    expect(read?.path).toBe('/api/admin/people')
    expect(read?.query).toEqual({ limit: '25', status: 'open', page: '1', sort: 'name:asc' })
  })

  test('a grid declaring no pagination, a feed, a grouped or a summed one is read after load', () => {
    const dataSource = { system }
    expect(planSystemPageRead({ dataSource })).toBeUndefined()
    expect(
      planSystemPageRead({ dataSource, pagination: { pageSize: 25, style: 'loadMore' } })
    ).toBeUndefined()
    expect(planSystemPageRead({ dataSource, ...numbered, groupBy: 'status' })).toBeUndefined()
    expect(planSystemPageRead({ dataSource, ...numbered, summary: [{}] })).toBeUndefined()
  })

  test('what a channel opens on is never printed with the binding', () => {
    const bound = { ...system, [CHANNEL_OPENING]: { search: 'ada' } }
    expect(JSON.parse(JSON.stringify(bound))).toEqual(system)
  })

  test('on a channel, what it holds as the page opens narrows the page', () => {
    const bindTo = 'people-filter'
    const opening = { [CHANNEL_OPENING]: { search: 'ada', status: '' } }
    expect(over({ bindTo })).toBeUndefined()
    expect(over({ bindTo, ...opening })?.query).toEqual({
      limit: '25',
      search: 'ada',
      page: '1',
    })
  })

  test('an endpoint or a query still holding a placeholder is not planned', () => {
    expect(over({ endpoint: '/api/admin/people/:id/runs' })).toBeUndefined()
    expect(over({ query: { table: '$param.table' } })).toBeUndefined()
  })
})

describe('isSystemPageKey', () => {
  const endpoints = new Set(['/api/admin/people'])

  test('one page of a declared endpoint, never a whole read of it nor another endpoint', () => {
    const page = planSystemPageRead({ dataSource: { system }, ...numbered })
    expect(isSystemPageKey(page?.key ?? '', endpoints)).toBe(true)
    expect(isSystemPageKey('/api/admin/people', endpoints)).toBe(false)
    expect(isSystemPageKey(page?.key ?? '', new Set(['/api/admin/runs']))).toBe(false)
  })
})
