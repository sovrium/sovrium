/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { materializedViewsOf, refreshTimeoutSentence, tickDecision } from './refresh-service'

describe('materializedViewsOf', () => {
  test('lists the views that store their rows, with their schedule and mode', () => {
    const app = {
      tables: [
        {
          name: 'orders',
          views: [
            { id: 'live', query: 'SELECT 1' },
            {
              id: 'revenue',
              query: 'SELECT 1',
              materialized: true,
              refresh: { schedule: '0 * * * *', key: ['id'] },
            },
            { id: 7, materialized: true },
            { id: 'active', materialized: true },
          ],
        },
      ],
    }
    expect(materializedViewsOf(app)).toEqual([
      { tableName: 'orders', viewId: 'revenue', schedule: '0 * * * *', concurrently: true },
      { tableName: 'orders', viewId: 'active', schedule: undefined, concurrently: false },
    ])
  })

  test('a view naming its key is recomputed without blocking readers, and one without a key is not', () => {
    const app = {
      tables: [
        {
          name: 'orders',
          views: [
            { id: 'keyed', query: 'SELECT 1', materialized: true, refresh: { key: ['id'] } },
            {
              id: 'keyless',
              query: 'SELECT 1',
              materialized: true,
              refresh: { schedule: '0 * * * *' },
            },
          ],
        },
      ],
    }
    expect(materializedViewsOf(app).map((view) => [view.viewId, view.concurrently])).toEqual([
      ['keyed', true],
      ['keyless', false],
    ])
  })

  test('an app with no table lists none', () => {
    expect(materializedViewsOf({})).toEqual([])
  })
})

describe('tickDecision', () => {
  test('skips a tick while the previous recompute of that view runs, and runs it otherwise', () => {
    expect(tickDecision(new Set(['revenue']), 'revenue')).toEqual({
      run: false,
      sentence:
        'Skipped the refresh of the materialized view "revenue": the previous refresh is still running.',
    })
    expect(tickDecision(new Set(['other']), 'revenue')).toEqual({ run: true })
  })
})

describe('refreshTimeoutSentence', () => {
  test('tells the statement timeout, and nothing for another failure', () => {
    expect(refreshTimeoutSentence('revenue', '57014')).toBe(
      'The refresh of the materialized view "revenue" stopped after 15 minutes, and it keeps its previous rows.'
    )
    expect(refreshTimeoutSentence('revenue', '23505')).toBeUndefined()
    expect(refreshTimeoutSentence('revenue', undefined)).toBeUndefined()
  })
})
