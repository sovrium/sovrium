/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the E2E failure reporter.
 *
 * The shapes asserted here are the ones measured against a real Playwright
 * `--reporter=json` document produced by this repository's own suite, not
 * invented: a nested `suites -> suites -> specs` tree, a per-test `status` that
 * is the OUTCOME rather than an attempt status, and stdio entries carrying
 * `text`.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectFailures,
  DEFAULT_TAIL_LINES,
  parseCliArgs,
  renderReport,
  tailOf,
} from './report-e2e-failures'

const attempt = (overrides: Record<string, unknown> = {}) => ({
  status: 'failed',
  duration: 12,
  workerIndex: 0,
  errors: [{ message: 'boom', stack: 'boom\n  at somewhere' }],
  attachments: [{ name: 'screenshot', path: 'test-results/x/test-failed-1.png' }],
  stdout: [{ text: 'line one\nline two\n' }],
  stderr: [],
  ...overrides,
})

describe('collectFailures', () => {
  test('descends nested suites — a two-level reader would miss every describe block', () => {
    const report = {
      suites: [
        {
          title: 'file.spec.ts',
          suites: [
            {
              title: 'describe',
              specs: [
                {
                  title: 'inner test',
                  file: 'pages/a.spec.ts',
                  line: 42,
                  tests: [{ status: 'unexpected', projectName: 'chromium', results: [attempt()] }],
                },
              ],
            },
          ],
        },
      ],
    }

    const failures = collectFailures(report)
    expect(failures).toHaveLength(1)
    expect(failures[0]?.location).toBe('pages/a.spec.ts:42')
    expect(failures[0]?.title).toBe('[chromium] › inner test')
    expect(failures[0]?.outcome).toBe('failed')
  })

  test('reports a FLAKY test, whose last attempt passed', () => {
    const report = {
      suites: [
        {
          specs: [
            {
              title: 'flaky one',
              file: 'b.spec.ts',
              line: 7,
              tests: [
                {
                  status: 'flaky',
                  results: [attempt(), attempt({ status: 'passed', errors: [] })],
                },
              ],
            },
          ],
        },
      ],
    }

    const failures = collectFailures(report)
    expect(failures).toHaveLength(1)
    expect(failures[0]?.outcome).toBe('flaky')
    expect(failures[0]?.attempts).toHaveLength(2)
  })

  test('ignores expected and skipped tests', () => {
    const report = {
      suites: [
        {
          specs: [
            {
              title: 'green',
              tests: [{ status: 'expected', results: [attempt({ status: 'passed' })] }],
            },
            { title: 'skipped', tests: [{ status: 'skipped', results: [] }] },
          ],
        },
      ],
    }

    expect(collectFailures(report)).toEqual([])
  })
})

describe('tailOf', () => {
  test('keeps the LAST lines and reports how many were dropped', () => {
    const entries = [{ text: ['a', 'b', 'c', 'd'].join('\n') }]
    expect(tailOf(entries, 2)).toEqual({ lines: ['c', 'd'], dropped: 2 })
  })

  test('decodes a base64 buffer entry', () => {
    const entries = [{ buffer: Buffer.from('hello\n').toString('base64') }]
    expect(tailOf(entries, 10).lines).toEqual(['hello'])
  })

  test('tolerates an absent stream', () => {
    expect(tailOf(undefined, 10)).toEqual({ lines: [], dropped: 0 })
  })
})

describe('renderReport', () => {
  const failures = collectFailures({
    suites: [
      {
        specs: [
          {
            title: 'a failing test',
            file: 'c.spec.ts',
            line: 3,
            tests: [{ status: 'unexpected', projectName: 'chromium', results: [attempt()] }],
          },
        ],
      },
    ],
  })

  test('prints an UNFOLDED index before the folded detail', () => {
    const lines = renderReport(failures, 'report.json', DEFAULT_TAIL_LINES)
    const indexLine = lines.findIndex((line) => line.includes('1. FAILED c.spec.ts:3'))
    const groupLine = lines.findIndex((line) => line.startsWith('::group::'))
    expect(indexLine).toBeGreaterThan(-1)
    expect(groupLine).toBeGreaterThan(indexLine)
  })

  test('balances every ::group:: with an ::endgroup::', () => {
    const lines = renderReport(failures, 'report.json', DEFAULT_TAIL_LINES)
    expect(lines.filter((line) => line.startsWith('::group::'))).toHaveLength(1)
    expect(lines.filter((line) => line === '::endgroup::')).toHaveLength(1)
  })

  test('carries the error, the attachment path and the captured stdout', () => {
    const text = renderReport(failures, 'report.json', DEFAULT_TAIL_LINES).join('\n')
    expect(text).toContain('at somewhere')
    expect(text).toContain('test-results/x/test-failed-1.png')
    expect(text).toContain('line two')
  })

  test('names the report when it truncates, so the full text is findable', () => {
    const many = collectFailures({
      suites: [
        {
          specs: [
            {
              title: 'noisy',
              file: 'd.spec.ts',
              line: 1,
              tests: [
                {
                  status: 'unexpected',
                  results: [attempt({ stdout: [{ text: ['x', 'y', 'z'].join('\n') }] })],
                },
              ],
            },
          ],
        },
      ],
    })
    const text = renderReport(many, 'the-report.json', 1).join('\n')
    expect(text).toContain('last 1 of 3 line(s); the full text is in the-report.json')
  })

  test('says so plainly when there is nothing to expand', () => {
    const text = renderReport([], 'report.json', DEFAULT_TAIL_LINES).join('\n')
    expect(text).toContain('No failed or flaky tests')
  })
})

describe('parseCliArgs', () => {
  test('defaults to the report path the workflow writes', () => {
    expect(parseCliArgs([])).toEqual({
      reportPath: 'test-results-e2e.json',
      tail: DEFAULT_TAIL_LINES,
    })
  })

  test('reads a positional path and --tail', () => {
    expect(parseCliArgs(['r.json', '--tail', '5'])).toEqual({ reportPath: 'r.json', tail: 5 })
  })

  test('falls back to the default tail on a non-numeric or non-positive value', () => {
    expect(parseCliArgs(['r.json', '--tail', 'lots']).tail).toBe(DEFAULT_TAIL_LINES)
    expect(parseCliArgs(['r.json', '--tail', '0']).tail).toBe(DEFAULT_TAIL_LINES)
  })
})
