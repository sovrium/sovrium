/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DATA_PLAN_COVERAGE } from './coverage'

const NOT_PLANNED = /^not-planned: \S.{9,}$/

describe('DATA_PLAN_COVERAGE', () => {
  test('every entry is a compiler case or a stated reason', () => {
    const entries = [
      ...Object.values(DATA_PLAN_COVERAGE.componentTypes),
      ...Object.values(DATA_PLAN_COVERAGE.bindingKinds),
    ]
    for (const entry of entries)
      expect(typeof entry === 'function' || NOT_PLANNED.test(String(entry))).toBe(true)
  })

  test('the grid, the KPI and the chart are planned', () => {
    expect(typeof DATA_PLAN_COVERAGE.componentTypes.table).toBe('function')
    expect(typeof DATA_PLAN_COVERAGE.componentTypes.kpi).toBe('function')
    expect(typeof DATA_PLAN_COVERAGE.componentTypes.chart).toBe('function')
  })
})
