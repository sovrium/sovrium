/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isPublicViewOf, matchPublicViewRead } from './public-view-read'

const app = {
  tables: [
    {
      id: 1,
      name: 'campaigns',
      views: [
        { id: 'open_campaigns', name: 'Open campaigns', permissions: { public: true } },
        { id: 'team_board', name: 'Team board', permissions: { read: 'all' } },
        { id: 'staff_view', name: 'Staff view' },
      ],
    },
  ],
}

describe('matchPublicViewRead', () => {
  test('matches the definition and the records routes on GET', () => {
    expect(matchPublicViewRead('GET', '/api/tables/1/views/open_campaigns')).toEqual({
      tableKey: '1',
      viewKey: 'open_campaigns',
    })
    expect(matchPublicViewRead('GET', '/api/tables/campaigns/views/v/records/')).toEqual({
      tableKey: 'campaigns',
      viewKey: 'v',
    })
  })

  test('matches a HEAD as the GET it shadows', () => {
    expect(matchPublicViewRead('HEAD', '/api/tables/campaigns/views/v/records')).toEqual({
      tableKey: 'campaigns',
      viewKey: 'v',
    })
  })

  test('decodes an escaped view name', () => {
    expect(
      matchPublicViewRead('GET', '/api/tables/campaigns/views/Open%20campaigns/records')?.viewKey
    ).toBe('Open campaigns')
  })

  test('never matches the catalogue, a deeper path or a write', () => {
    expect(matchPublicViewRead('GET', '/api/tables/1/views')).toBeUndefined()
    expect(matchPublicViewRead('GET', '/api/tables/1/views/v/records/3')).toBeUndefined()
    expect(matchPublicViewRead('POST', '/api/tables/1/views/v/records')).toBeUndefined()
    expect(matchPublicViewRead('GET', '/api/tables/1/records')).toBeUndefined()
  })
})

describe('isPublicViewOf', () => {
  test('admits a public view by table id or name and view id or name', () => {
    expect(isPublicViewOf(app, { tableKey: '1', viewKey: 'open_campaigns' })).toBe(true)
    expect(isPublicViewOf(app, { tableKey: 'campaigns', viewKey: 'Open campaigns' })).toBe(true)
  })

  test("refuses read: 'all', no permissions block and an unknown view alike", () => {
    for (const viewKey of ['team_board', 'staff_view', 'no_such_view']) {
      expect(isPublicViewOf(app, { tableKey: '1', viewKey })).toBe(false)
    }
    expect(isPublicViewOf(app, { tableKey: 'ghost', viewKey: 'open_campaigns' })).toBe(false)
    expect(isPublicViewOf(undefined, { tableKey: '1', viewKey: 'open_campaigns' })).toBe(false)
  })
})
