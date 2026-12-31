/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldsOfReachable, pageAiActionOf, reachableAiActions } from './page-ai-action-service'
import type { App } from '@/domain/models/app'

const action = {
  action: 'openAiSummary',
  table: 'customer_feedback',
  view: 'low_ratings',
  agent: 'insights',
  fields: ['comment'],
}

const app = {
  name: 'bakery',
  tables: [
    {
      id: 1,
      name: 'customer_feedback',
      fields: [{ id: 1, name: 'comment', type: 'long-text' }],
      views: [{ id: 'low_ratings', name: 'Low ratings' }],
    },
  ],
  pages: [
    { name: 'feedback', path: '/feedback', components: [{ type: 'button', action }] },
    {
      name: 'staff',
      path: '/staff',
      access: { require: 'admin' },
      components: [{ type: 'button', action: { ...action, fields: ['rating'] } }],
    },
  ],
} as unknown as App

const member = { userId: 'u1', role: 'member' }

describe('pageAiActionOf', () => {
  test('reads the action a node carries, of the kind asked', () => {
    expect(pageAiActionOf({ type: 'button', action }, 'openAiSummary')).toMatchObject({
      table: 'customer_feedback',
      agent: 'insights',
    })
    expect(pageAiActionOf({ type: 'button', action }, 'openAiDrafts')).toBeUndefined()
  })
})

describe('reachableAiActions', () => {
  test('admits exactly the declared table, view and agent on a page she may open', () => {
    const ask = { tableName: 'customer_feedback', viewId: 'low_ratings', agent: 'insights' }
    const reached = reachableAiActions(app, 'openAiSummary', ask, { session: member })
    expect(reached.map((found) => found.fields)).toEqual([['comment']])
    expect(fieldsOfReachable(reached)).toEqual(['comment'])
  })

  test('another view, another agent or no view admits nothing', () => {
    const base = { tableName: 'customer_feedback', agent: 'insights' }
    expect(
      reachableAiActions(app, 'openAiSummary', { ...base, viewId: undefined }, { session: member })
    ).toEqual([])
    expect(
      reachableAiActions(
        app,
        'openAiSummary',
        { ...base, viewId: 'low_ratings', agent: 'analyst' },
        { session: member }
      )
    ).toEqual([])
  })
})
