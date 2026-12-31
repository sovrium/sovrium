/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDistributionFigures } from './bins-validation'

const appWith = (component: Readonly<Record<string, unknown>>) => ({
  tables: [
    {
      name: 'expenses',
      fields: [
        { name: 'customer', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
        { name: 'spent_on', type: 'date' },
      ],
    },
  ],
  pages: [{ name: 'stats', path: '/stats', components: [component] }],
})

const chart = (chartAggregate: Readonly<Record<string, unknown>>) => ({
  type: 'chart',
  dataSource: { table: 'expenses' },
  chartAggregate,
})

describe('validateDistributionFigures', () => {
  test('accepts bins on a number field', () => {
    const config = appWith(chart({ function: 'count', groupBy: 'amount', bins: { width: 50 } }))
    expect(validateDistributionFigures(config)).toEqual([])
  })

  test('refuses bins on a field holding no number, naming it', () => {
    const config = appWith(chart({ function: 'count', groupBy: 'customer', bins: { width: 10 } }))
    const [message] = validateDistributionFigures(config)
    expect(message).toContain('bins')
    expect(message).toContain('customer')
  })

  test('refuses bins beside interval, fillEmpty, limit or order', () => {
    const config = appWith(
      chart({
        function: 'count',
        groupBy: 'amount',
        bins: { count: 4 },
        interval: 'month',
        limit: 5,
      })
    )
    const messages = validateDistributionFigures(config)
    expect(messages).toHaveLength(2)
    expect(messages.join('\n')).toContain('chartAggregate.interval')
    expect(messages.join('\n')).toContain('chartAggregate.limit')
  })

  test('refuses a value count without a field on a chart and on a KPI', () => {
    expect(
      validateDistributionFigures(
        appWith(chart({ function: 'countDistinct', groupBy: 'customer' }))
      )
    ).toHaveLength(1)
    const kpi = { type: 'kpi', kpiAggregate: { function: 'countEmpty' } }
    const [message] = validateDistributionFigures(appWith(kpi))
    expect(message).toContain('countEmpty')
    expect(message).toContain('field')
  })

  test('accepts a value count naming its field', () => {
    const kpi = { type: 'kpi', kpiAggregate: { function: 'countEmpty', field: 'customer' } }
    expect(validateDistributionFigures(appWith(kpi))).toEqual([])
  })

  test('refuses bins and value counts on a view, naming the view and the table', () => {
    const onView = { table: 'expenses', view: 'spring' }
    const histogram = {
      type: 'chart',
      dataSource: onView,
      chartAggregate: { function: 'count', groupBy: 'amount', bins: { width: 50 } },
    }
    const [message] = validateDistributionFigures(appWith(histogram))
    expect(message).toContain('chartAggregate.bins')
    expect(message).toContain('spring')
    expect(message).toContain('Bind the table `expenses`')
    const kpi = {
      type: 'kpi',
      dataSource: onView,
      kpiAggregate: { function: 'countDistinct', field: 'customer' },
    }
    expect(validateDistributionFigures(appWith(kpi))[0]).toContain('countDistinct')
  })

  test('accepts a sum on a view and bins on the table', () => {
    const sum = {
      type: 'chart',
      dataSource: { table: 'expenses', view: 'spring' },
      chartAggregate: { function: 'sum', field: 'amount', groupBy: 'customer' },
    }
    expect(validateDistributionFigures(appWith(sum))).toEqual([])
  })
})
