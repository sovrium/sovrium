/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { FULL_SUITE_ENV } from '../../scripts/dev/e2e-run'
import {
  CI_GLOBAL_TIMEOUT_MS,
  FULL_REGRESSION_ENV,
  FULL_REGRESSION_GLOBAL_TIMEOUT_MS,
  LOCAL_GLOBAL_TIMEOUT_MS,
  PERF_LOAD_GLOBAL_TIMEOUT_MS,
  PERF_LOAD_RUN_ENV,
  describeSuiteBudget,
  resolveSuiteBudget,
} from './suite-budget'

describe('resolveSuiteBudget', () => {
  test('a plain local run (one file, a domain sweep) keeps the 60-minute wall', () => {
    expect(resolveSuiteBudget({})).toEqual({ kind: 'local', globalTimeoutMs: 3_600_000 })
  })

  test('the release-only full suite gets its own, larger budget', () => {
    expect(resolveSuiteBudget({ SOVRIUM_FULL_REGRESSION: '1' })).toEqual({
      kind: 'full-regression',
      globalTimeoutMs: 9_000_000,
    })
  })

  test('only the exact value 1 opens the full-suite budget, as the e2e-run guard reads it', () => {
    expect(resolveSuiteBudget({ SOVRIUM_FULL_REGRESSION: 'true' }).kind).toBe('local')
    expect(resolveSuiteBudget({ SOVRIUM_FULL_REGRESSION: '' }).kind).toBe('local')
  })

  test('a CI shard keeps 55 minutes, the innermost of the three nested CI caps', () => {
    expect(resolveSuiteBudget({ CI: 'true' })).toEqual({ kind: 'ci', globalTimeoutMs: 3_300_000 })

    const ci = Bun.YAML.parse(
      readFileSync(join(import.meta.dir, '../../.github/workflows/ci.yml'), 'utf8')
    ) as { jobs: { e2e: Record<string, unknown> & { steps: readonly Record<string, unknown>[] } } }
    const { e2e } = ci.jobs
    const run = e2e.steps.find((step) => step['name'] === 'Run the E2E tests')
    expect(CI_GLOBAL_TIMEOUT_MS / 60_000).toBeLessThan(Number(run?.['timeout-minutes']))
    expect(Number(run?.['timeout-minutes'])).toBeLessThan(Number(e2e['timeout-minutes']))
  })

  test('CI wins over the full-suite variable, so it can never invert the CI cap chain', () => {
    expect(resolveSuiteBudget({ CI: 'true', SOVRIUM_FULL_REGRESSION: '1' }).globalTimeoutMs).toBe(
      CI_GLOBAL_TIMEOUT_MS
    )
  })

  test('the full suite budget exceeds the CI one and the local wall', () => {
    expect(FULL_REGRESSION_GLOBAL_TIMEOUT_MS).toBeGreaterThan(CI_GLOBAL_TIMEOUT_MS)
    expect(FULL_REGRESSION_GLOBAL_TIMEOUT_MS).toBeGreaterThan(LOCAL_GLOBAL_TIMEOUT_MS)
  })

  test('a perf:check run of load shapes only gets 180 minutes; CI still wins', () => {
    expect(resolveSuiteBudget({ [PERF_LOAD_RUN_ENV]: '1' })).toEqual({
      kind: 'perf-load',
      globalTimeoutMs: PERF_LOAD_GLOBAL_TIMEOUT_MS,
    })
    expect(PERF_LOAD_GLOBAL_TIMEOUT_MS).toBe(10_800_000)
    expect(resolveSuiteBudget({ [PERF_LOAD_RUN_ENV]: 'true' }).kind).toBe('local')
    expect(resolveSuiteBudget({ CI: 'true', [PERF_LOAD_RUN_ENV]: '1' }).kind).toBe('ci')
  })

  test('the variable is the one the e2e-run guard reads', () => {
    expect(FULL_REGRESSION_ENV).toBe(FULL_SUITE_ENV)
  })
})

describe('describeSuiteBudget', () => {
  test('names the seconds Playwright will print on a timeout, the kind of run and the file', () => {
    expect(describeSuiteBudget(resolveSuiteBudget({ SOVRIUM_FULL_REGRESSION: '1' }))).toBe(
      '[e2e] globalTimeout 9000s (150 min, full-regression run) — specs/fixtures/suite-budget.ts'
    )
  })
})
