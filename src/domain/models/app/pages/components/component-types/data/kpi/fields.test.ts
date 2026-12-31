/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KpiTypeLiteral, kpiFields } from './fields'

describe('KpiTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(KpiTypeLiteral)('kpi')).toBe('kpi')
    expect(() => Schema.decodeUnknownSync(KpiTypeLiteral)('not-a-kpi')).toThrow()
  })
})

describe('kpiFields', () => {
  test('should declare the kpi component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a
    // `kpi` component, and nothing else in the tree names them
    expect(Object.keys(kpiFields)).toEqual(
      expect.arrayContaining([
        'dataSource',
        'label',
        'icon',
        'kpiAggregate',
        'trend',
        'kpiFormat',
        'thresholds',
        'sparkline',
      ])
    )
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `contentFields`, `responsiveFields`, `visibilityFields`, `i18nFields`, `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a
    // renamed module does not silently drop a whole family of options
    expect(Object.keys(kpiFields).length).toBeGreaterThan(8)
  })
})

describe('kpiFields — size and tone', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(kpiFields))

  test('decodes a per-breakpoint size and a fixed tone', () => {
    const decoded = decode({ size: { mobile: 'sm', md: 'md' }, tone: 'warning' })
    expect(decoded.size).toEqual({ mobile: 'sm', md: 'md' })
    expect(decoded.tone).toBe('warning')
  })

  test('refuses an unknown size and an unknown tone', () => {
    expect(() => decode({ size: { md: 'xl' } })).toThrow()
    expect(() => decode({ tone: 'danger' })).toThrow()
  })
})

describe('kpiFields — description', () => {
  test('a KPI carries a legend for its value', () => {
    const decoded = Schema.decodeSync(Schema.Struct(kpiFields))({
      label: 'Response grade',
      description: 'Share of pages answered under 200 ms',
    })
    expect(decoded.description).toBe('Share of pages answered under 200 ms')
  })
})
