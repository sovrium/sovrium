/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { alternateOrder, parseAlternateArgs, renderAlternateSummary } from './perf-alternate'

describe('alternateOrder', () => {
  test('two pairs run A, B, B, A', () => {
    expect(alternateOrder(2)).toEqual(['A', 'B', 'B', 'A'])
  })

  test('each pair is reversed from the last', () => {
    expect(alternateOrder(3)).toEqual(['A', 'B', 'B', 'A', 'A', 'B'])
  })
})

describe('parseAlternateArgs', () => {
  test('takes two refs and passes every other flag to perf:check, values kept with their flag', () => {
    const parsed = parseAlternateArgs([
      'main',
      'perf/branch',
      '--shape',
      'load-people',
      '--dialects',
      'postgres',
      '--timed',
      '--wait',
      '--load-max',
      '8',
    ])
    expect(parsed).toEqual({
      plan: {
        refA: 'main',
        refB: 'perf/branch',
        runs: 2,
        outDir: 'perf-results/alternate',
        loadMax: 8,
        checkArgs: [
          '--shape',
          'load-people',
          '--dialects',
          'postgres',
          '--timed',
          '--wait',
          '--load-max',
          '8',
        ],
      },
    })
  })

  test('keeps --runs and --out for itself', () => {
    const parsed = parseAlternateArgs(['a', 'b', '--runs', '3', '--out', 'x'])
    expect('plan' in parsed && parsed.plan.runs).toBe(3)
    expect('plan' in parsed && parsed.plan.outDir).toBe('x')
    expect('plan' in parsed && parsed.plan.checkArgs).toEqual([])
  })

  test('refuses anything but two refs, and a bad count', () => {
    expect(parseAlternateArgs(['main'])).toHaveProperty('error')
    expect(parseAlternateArgs(['a', 'b', 'c'])).toHaveProperty('error')
    expect(parseAlternateArgs(['a', 'b', '--runs', '0'])).toHaveProperty('error')
    expect(parseAlternateArgs(['a', 'b', '--load-max', 'high'])).toHaveProperty('error')
  })
})

const row = (value: number | null, unit = 'ms') => ({
  shape: 'load-people',
  scenario: 's5-200-people@100000',
  dialect: 'postgres',
  metric: 'first-content-p95',
  value,
  unit,
})

describe('renderAlternateSummary', () => {
  test('puts each row of each run side by side, unknowns said as such', () => {
    const plan = { refA: 'main', refB: 'b', runs: 1, outDir: 'o', loadMax: 10, checkArgs: [] }
    const summary = renderAlternateSummary(plan, [
      { label: '1-A', commit: 'aaa', loadAverage: { start: 4, end: 5 }, rows: [row(6000)] },
      { label: '2-B', commit: 'bbb', loadAverage: { start: 3, end: 4 }, rows: [row(null, 'n/a')] },
    ])
    expect(summary).toContain(
      '| load-people | postgres | s5-200-people@100000 | first-content-p95 | 6000 ms | n/a |'
    )
    expect(summary).toContain('- 1-A: commit `aaa`, load 4 at start, 5 at end')
  })
})
