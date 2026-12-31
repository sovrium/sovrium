/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectViewRelativeDateRefusals } from './view-relative-date-validation'

const appWith = (view: Readonly<Record<string, unknown>>) => ({
  tables: [{ name: 'articles', views: [view] }],
})

describe('collectViewRelativeDateRefusals', () => {
  test('refuses a filter value outside the grammar, naming the table, view and value', () => {
    const [refusal, ...rest] = collectViewRelativeDateRefusals(
      appWith({
        id: 'next_month',
        filters: { field: 'public_on', operator: 'lessThanOrEqual', value: '$today+1m' },
      })
    )
    expect(rest).toEqual([])
    expect(refusal).toContain("Table 'articles', view 'next_month'")
    expect(refusal).toContain("'$today+1m'")
    expect(refusal).toContain('$startOfMonth')
    expect(refusal).not.toMatch(/release|refused from/)
  })

  test('reads nested groups, list values and colour rule conditions', () => {
    const refusals = collectViewRelativeDateRefusals(
      appWith({
        id: 'due',
        filters: {
          and: [{ or: [{ field: 'due', operator: 'in', value: ['$today', '$startOfYear'] }] }],
        },
        colors: [
          { when: { field: 'due', operator: 'lessThan', value: '$now-1y' }, color: '#fee2e2' },
          { field: 'amount', colors: ['#fff', '#000'] },
        ],
      })
    )
    expect(refusals.map((refusal) => refusal.match(/'(\$[^']+)'/)?.[1])).toEqual([
      '$startOfYear',
      '$now-1y',
    ])
  })

  test('says nothing about tokens of the grammar or plain values', () => {
    expect(
      collectViewRelativeDateRefusals(
        appWith({
          id: 'week',
          filters: {
            and: [
              { field: 'due', operator: 'greaterThan', value: '$today' },
              { field: 'due', operator: 'lessThanOrEqual', value: '$today+7d' },
              { field: 'seen', operator: 'greaterThanOrEqual', value: '$now-1h' },
              { field: 'status', operator: 'equals', value: 'open' },
            ],
          },
        })
      )
    ).toEqual([])
    expect(collectViewRelativeDateRefusals({ tables: 'none' })).toEqual([])
    expect(collectViewRelativeDateRefusals(undefined)).toEqual([])
  })
})

describe('the filters of a count, rollup or lookup', () => {
  test('refuse a value outside the grammar, naming the table and the field', () => {
    const refusals = collectViewRelativeDateRefusals({
      tables: [
        {
          name: 'projects',
          fields: [
            {
              name: 'malformed_count',
              type: 'count',
              filters: { field: 'due_on', operator: 'lessThan', value: '$today+1m' },
            },
            {
              name: 'upcoming_count',
              type: 'count',
              filters: { field: 'due_on', operator: 'greaterThan', value: '$today' },
            },
            { name: 'note', type: 'single-line-text', filters: { value: '$today+1m' } },
          ],
        },
      ],
    })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain("Table 'projects', field 'malformed_count'")
    expect(refusals[0]).toContain("'$today+1m'")
  })
})
