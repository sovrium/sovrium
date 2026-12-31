/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  lacksContract,
  measureCoverage,
  qualityStepLiterals,
  runGateContractCoverage,
  type CoverageInputs,
} from './check-gate-contract-coverage'

const DRIFT = Array.from({ length: 40 }, (_, i) => `Drift ${i}`)
const STEPS = Array.from({ length: 10 }, (_, i) => `Step ${i}`)

/** A document with a paragraph for every name in `covered`, padded past the paragraph floor. */
const doc = (covered: readonly string[]): string =>
  [
    '# Quality gates',
    ...Array.from({ length: 20 }, (_, i) => `> **\`Padding ${i}\` holds.** Why.`),
    ...covered.map((name) => `> **\`${name}\` fails when…** Why.`),
  ].join('\n\n')

const inputs = (overrides: Partial<CoverageInputs> = {}): CoverageInputs => ({
  driftNames: DRIFT,
  qualityNames: STEPS,
  qualitySourceNames: STEPS,
  contracts: doc([...DRIFT, ...STEPS]),
  baseline: [],
  ...overrides,
})

describe('the matcher', () => {
  test('is the bold-lead rule a red run uses', () => {
    expect(lacksContract('> **`Knip` fails.**', 'Knip')).toBe(false)
    expect(lacksContract('> **Caching.** `Knip` is cached.', 'Knip')).toBe(true)
    expect(lacksContract('> **`Unit Tests` run.**', 'Unit Tests (shard 1)')).toBe(false)
  })

  test('reads every step-name literal once', () => {
    const source = "{ name: 'Format' }\n{ name: 'Format' }\n{ name: 'ESLint', run }\nname: label"
    expect(qualityStepLiterals(source)).toEqual(['Format', 'ESLint'])
  })
})

describe('the ratchet', () => {
  test('a covered tree with an empty baseline passes', () => {
    expect(runGateContractCoverage(inputs())).toEqual({ ok: true, report: '' })
  })

  test('a gate with no paragraph and no baseline row fails, naming it', () => {
    const outcome = runGateContractCoverage(
      inputs({ contracts: doc([...DRIFT.slice(1), ...STEPS]) })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('Drift 0')
  })

  test('a baselined gap passes', () => {
    const outcome = runGateContractCoverage(
      inputs({ contracts: doc([...DRIFT.slice(1), ...STEPS]), baseline: ['Drift 0'] })
    )
    expect(outcome.ok).toBe(true)
  })

  test('a baselined gate that now has a paragraph is stale and fails', () => {
    const result = measureCoverage(inputs({ baseline: ['Drift 3'] }))
    expect(result.stale).toEqual(['Drift 3'])
    expect(runGateContractCoverage(inputs({ baseline: ['Drift 3'] })).ok).toBe(false)
  })

  test('a baselined name that is no longer a gate is stale too', () => {
    expect(measureCoverage(inputs({ baseline: ['Retired Gate'] })).stale).toEqual(['Retired Gate'])
  })

  test('a step written in check-quality.ts but missing from the names module fails', () => {
    const outcome = runGateContractCoverage(inputs({ qualitySourceNames: [...STEPS, 'New Step'] }))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('written but not listed: New Step')
  })
})

describe('a broken instrument throws rather than passing', () => {
  test('an empty drift list', () => {
    expect(() => measureCoverage(inputs({ driftNames: [] }))).toThrow(/below the floor/)
  })

  test('an unread contracts document', () => {
    expect(() => measureCoverage(inputs({ contracts: '' }))).toThrow(/below the floor/)
  })

  test('a step-name parse that matched nothing', () => {
    expect(() => measureCoverage(inputs({ qualitySourceNames: [] }))).toThrow(/below the floor/)
  })
})

describe('the real tree', () => {
  test('passes against its committed baseline', () => {
    const outcome = runGateContractCoverage()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })
})
