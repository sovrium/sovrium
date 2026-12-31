/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAggregateSeries } from './aggregate-series-validation'

const chartPage = (chart: Record<string, unknown>) => ({
  pages: [{ name: 'p', path: '/', components: [{ type: 'chart', ...chart }] }],
})

describe('validateAggregateSeries', () => {
  test('accepts one series under chartAggregate', () => {
    const config = chartPage({ chartAggregate: { function: 'count' }, series: [{ field: 'a' }] })
    expect(validateAggregateSeries(config)).toEqual([])
  })

  test('refuses a second series under chartAggregate, naming both keys', () => {
    const config = chartPage({
      chartAggregate: { function: 'count' },
      series: [{ field: 'a' }, { field: 'b' }],
    })
    const [message] = validateAggregateSeries(config)
    expect(message).toContain('series')
    expect(message).toContain('chartAggregate')
  })

  test('accepts many series on a chart without chartAggregate', () => {
    expect(
      validateAggregateSeries(chartPage({ series: [{ field: 'a' }, { field: 'b' }] }))
    ).toEqual([])
  })
})
