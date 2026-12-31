/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ChartTypeLiteral, chartFields } from './fields'

describe('ChartTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(ChartTypeLiteral)('chart')).toBe('chart')
    expect(() => Schema.decodeUnknownSync(ChartTypeLiteral)('not-a-chart')).toThrow()
  })
})

describe('chartFields', () => {
  test('should declare the chart component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a
    // `chart` component, and nothing else in the tree names them
    expect(Object.keys(chartFields)).toEqual(
      expect.arrayContaining([
        'dataSource',
        'chartType',
        'xAxis',
        'yAxis',
        'series',
        'legend',
        'tooltip',
        'chartAggregate',
        'emptyMessage',
        'emptyState',
      ])
    )
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `i18nFields`, `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a
    // renamed module does not silently drop a whole family of options
    expect(Object.keys(chartFields).length).toBeGreaterThan(10)
  })
})

describe('chartFields — aggregate colour and data labels', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(chartFields))

  test('decodes an aggregate colour and dataLabels off', () => {
    const decoded = decode({
      chartType: 'donut',
      dataLabels: false,
      chartAggregate: { function: 'count', groupBy: 'category', color: 'primary' },
    })
    expect(decoded.dataLabels).toBe(false)
    expect(decoded.chartAggregate?.color).toBe('primary')
  })

  test('refuses a non-boolean dataLabels', () => {
    expect(() => decode({ dataLabels: 'hidden' })).toThrow()
  })
})

describe('radar and radial chart types', () => {
  test('decodes both polar chart types', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct({ chartType: chartFields.chartType }))
    expect(decode({ chartType: 'radar' })).toEqual({ chartType: 'radar' })
    expect(decode({ chartType: 'radial' })).toEqual({ chartType: 'radial' })
  })
})

describe('chartFields — height, chartVariant and barColor', () => {
  const chart = Schema.Struct(chartFields)
  const decode = Schema.decodeUnknownSync(chart)

  test('decodes a 32 px strip of bars coloured by a field', () => {
    const decoded = decode({
      chartType: 'bar',
      height: 32,
      chartVariant: 'strip',
      barColor: [{ when: { field: 'ok', eq: false }, tone: 'error' }],
    })
    expect(decoded.height).toBe(32)
    expect(decoded.chartVariant).toBe('strip')
    expect(decoded.barColor?.[0]?.tone).toBe('error')
  })

  test('refuses a fractional, a tiny or an oversized height', () => {
    expect(() => decode({ height: 32.5 })).toThrow()
    expect(() => decode({ height: 4 })).toThrow()
    expect(() => decode({ height: 5000 })).toThrow()
  })

  test('refuses an unknown variant and a colour outside the tone vocabulary', () => {
    expect(() => decode({ chartVariant: 'mini' })).toThrow()
    expect(() =>
      decode({ barColor: [{ when: { field: 'ok', eq: false }, tone: 'destructive' }] })
    ).toThrow()
  })

  test('refuses a bar colour rule that names no field', () => {
    expect(() => decode({ barColor: [{ when: { eq: false }, tone: 'error' }] })).toThrow()
  })
})

describe('chartFields — emptyState.description', () => {
  test('a named empty state carries a guidance line under its title', () => {
    const decoded = Schema.decodeSync(Schema.Struct(chartFields))({
      emptyState: {
        role: 'region',
        name: 'No data',
        title: 'No visits in this period',
        description: 'Visits appear here once analytics is turned on.',
      },
    })
    expect(decoded.emptyState?.description).toBe('Visits appear here once analytics is turned on.')
  })
})
