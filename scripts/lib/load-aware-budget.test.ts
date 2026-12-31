/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MAX_LOAD_FACTOR,
  FORMATTER_LINTER_MAX_LOAD_FACTOR,
  describeBudget,
  loadAwareBudget,
  loadAwareBudgetMs,
  readMachineLoad,
  timeoutMessage,
} from './load-aware-budget'

describe('loadAwareBudgetMs', () => {
  test('an idle or lightly loaded machine keeps the base budget', () => {
    expect(loadAwareBudgetMs(300_000, { load1: 0, cores: 14 })).toBe(300_000)
    expect(loadAwareBudgetMs(300_000, { load1: 14, cores: 14 })).toBe(300_000)
  })

  test('the budget stretches with load per core', () => {
    // The measured failure: load average 34 on 14 cores.
    expect(loadAwareBudgetMs(300_000, { load1: 34, cores: 14 })).toBe(729_000)
  })

  test('the stretch is capped', () => {
    expect(loadAwareBudgetMs(300_000, { load1: 500, cores: 14 })).toBe(900_000)
    expect(loadAwareBudgetMs(300_000, { load1: 500, cores: 14 }, 2)).toBe(600_000)
  })

  test('nonsense load figures fall back to the base budget', () => {
    expect(loadAwareBudgetMs(300_000, { load1: Number.NaN, cores: 14 })).toBe(300_000)
    expect(loadAwareBudgetMs(300_000, { load1: 10, cores: 0 })).toBe(300_000)
  })

  test('the live reading is well-formed', () => {
    const load = readMachineLoad()
    expect(load.cores).toBeGreaterThanOrEqual(1)
    expect(load.load1).toBeGreaterThanOrEqual(0)
  })
})

describe('loadAwareBudget', () => {
  test('carries the reading that produced the number', () => {
    const budget = loadAwareBudget(300_000, { load1: 25.6, cores: 14 })
    expect(budget.idleMs).toBe(300_000)
    expect(budget.ms).toBe(549_000)
    expect(budget.factor).toBeCloseTo(25.6 / 14, 5)
    expect(budget.capped).toBe(false)
  })

  test('flags a factor clipped at the cap', () => {
    expect(loadAwareBudget(300_000, { load1: 77, cores: 14 }).capped).toBe(true)
    expect(loadAwareBudget(300_000, { load1: 42, cores: 14 }).capped).toBe(false)
  })

  test('Prettier and ESLint get a higher ceiling than the default', () => {
    // The observation behind the 4x: load 77 on 14 cores (factor 5.5).
    expect(DEFAULT_MAX_LOAD_FACTOR).toBe(3)
    expect(FORMATTER_LINTER_MAX_LOAD_FACTOR).toBe(4)
    const load = { load1: 77, cores: 14 }
    expect(loadAwareBudget(300_000, load).ms).toBe(900_000)
    expect(loadAwareBudget(300_000, load, FORMATTER_LINTER_MAX_LOAD_FACTOR).ms).toBe(1_200_000)
    expect(loadAwareBudget(120_000, load, FORMATTER_LINTER_MAX_LOAD_FACTOR).ms).toBe(480_000)
  })

  test('a zero idle budget stays zero but still carries the factor', () => {
    const budget = loadAwareBudget(0, { load1: 28, cores: 14 })
    expect(budget.ms).toBe(0)
    expect(budget.factor).toBe(2)
  })
})

describe('timeout messages', () => {
  test('name the budget, the idle budget, the factor and the load', () => {
    const budget = loadAwareBudget(300_000, { load1: 25.6, cores: 14 })
    expect(describeBudget(budget)).toBe('549 s (300 s idle budget × 1.8 at load 25.6 on 14 cores)')
    expect(timeoutMessage('ESLint', budget)).toBe(
      'ESLint timed out after 549 s (300 s idle budget × 1.8 at load 25.6 on 14 cores)'
    )
  })

  test('an idle machine reads as a factor of 1.0', () => {
    expect(timeoutMessage('Knip', loadAwareBudget(30_000, { load1: 2.04, cores: 14 }))).toBe(
      'Knip timed out after 30 s (30 s idle budget × 1.0 at load 2.0 on 14 cores)'
    )
  })

  test('a capped factor says so', () => {
    const budget = loadAwareBudget(120_000, { load1: 77, cores: 14 }, 4)
    expect(timeoutMessage('Prettier', budget)).toBe(
      'Prettier timed out after 480 s (120 s idle budget × 4.0, capped, at load 77.0 on 14 cores)'
    )
  })

  test('a nonsense load reading is printed as unknown, not NaN', () => {
    expect(describeBudget(loadAwareBudget(15_000, { load1: Number.NaN, cores: 14 }))).toBe(
      '15 s (15 s idle budget × 1.0 at load unknown on 14 cores)'
    )
  })
})
