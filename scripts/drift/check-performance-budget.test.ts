/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit test for the performance budget's aggregation canary and its universal-payload rule.
 *
 * The measurement functions themselves are pinned in
 * `scripts/lib/drift/js-chunks.test.ts`. The production check additionally runs
 * `runAggregationCanary` on every invocation and carries two walk sentinels, so
 * a total collapse is loud rather than green in CI as well as here.
 */

import { describe, expect, test } from 'bun:test'
import {
  runAggregationCanary,
  UNIVERSAL_BUDGET_SLACK_BYTES,
  universalBudgetFindings,
} from './check-performance-budget'

describe('runAggregationCanary', () => {
  // It also runs the client runtime partition canary (scripts/lib/drift/js-chunks.ts), so a walk
  // that counted an `import()` target as universal, or dropped a static import, throws here.
  test('passes against the real measurement functions', () => {
    // If this ever throws, the check has stopped measuring and every budget it
    // reports is fiction — which is precisely what the canary exists to convert
    // from a silent pass into a loud failure.
    expect(() => runAggregationCanary()).not.toThrow()
  })
})

describe('universalBudgetFindings — ceiling = measured + fixed slack', () => {
  const slack = 128

  test('the fixed slack is 128 bytes', () => {
    expect(UNIVERSAL_BUDGET_SLACK_BYTES).toBe(128)
  })

  test('passes at both edges of the band: ceiling == measured and ceiling == measured + slack', () => {
    expect(universalBudgetFindings(30_000, 30_000, slack)).toEqual([])
    expect(universalBudgetFindings(30_000, 30_128, slack)).toEqual([])
    expect(universalBudgetFindings(29_900, 30_000, slack)).toEqual([])
  })

  test('fails EXCEEDED one byte over the ceiling, naming measured + slack as the raise', () => {
    const findings = universalBudgetFindings(30_001, 30_000, slack)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.message).toContain('EXCEEDED by 1 B')
    expect(findings[0]?.message).toContain('UNIVERSAL_BUDGET_BYTES to 30129')
  })

  test('fails LOOSE once the payload drops by more than the slack, naming the value to lower to', () => {
    const findings = universalBudgetFindings(29_871, 30_000, slack)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.message).toContain('LOOSE by 1 B')
    expect(findings[0]?.message).toContain('Lower UNIVERSAL_BUDGET_BYTES to 29999')
  })

  test('a raise that overshoots measured + slack is itself LOOSE', () => {
    // The ~1.5% convention this replaced would have allowed 30,450 over 30,000.
    expect(universalBudgetFindings(30_000, 30_450, slack)[0]?.message).toContain('LOOSE by 322 B')
  })
})
