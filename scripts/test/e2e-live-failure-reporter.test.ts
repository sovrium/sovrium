/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import E2eLiveFailureReporter, {
  type AttemptView,
  ERROR_LINE_LIMIT,
  classifyAttempt,
  errorExcerpt,
  formatFailureBlock,
  formatFlakyLine,
  formatTitlePath,
  grepArgument,
  reproduceCommand,
  toAttemptView,
} from './e2e-live-failure-reporter'
import type { TestCase, TestResult } from '@playwright/test/reporter'

const attempt = (overrides: Partial<AttemptView> = {}): AttemptView => ({
  file: 'specs/tables/records.spec.ts',
  line: 42,
  titlePath: ['', 'chromium', 'tables/records.spec.ts', 'Records', 'APP-REC-001: lists rows'],
  title: 'APP-REC-001: lists rows',
  status: 'failed',
  expectedStatus: 'passed',
  retry: 0,
  retries: 2,
  errorMessage: '\u001b[31mError: expect(locator).toBeVisible() failed\u001b[39m\n\nLocator: x',
  ...overrides,
})

describe('classifyAttempt', () => {
  test('a failure with retries left is not final', () => {
    expect(classifyAttempt(attempt({ retry: 1 }))).toBe('failed')
  })

  test('a failure on the last retry is final', () => {
    expect(classifyAttempt(attempt({ retry: 2 }))).toBe('final-failure')
  })

  test('a timeout counts as a failure', () => {
    expect(classifyAttempt(attempt({ status: 'timedOut', retry: 2 }))).toBe('final-failure')
  })

  test('a failure the test expected (test.fail) is silent', () => {
    expect(classifyAttempt(attempt({ expectedStatus: 'failed' }))).toBe('silent')
  })

  test('a pass on a retry is flaky, a first-attempt pass is silent', () => {
    expect(classifyAttempt(attempt({ status: 'passed', retry: 1 }))).toBe('flaky')
    expect(classifyAttempt(attempt({ status: 'passed', retry: 0 }))).toBe('silent')
  })

  test('skipped and interrupted are silent', () => {
    expect(classifyAttempt(attempt({ status: 'skipped' }))).toBe('silent')
    expect(classifyAttempt(attempt({ status: 'interrupted' }))).toBe('silent')
  })
})

describe('errorExcerpt', () => {
  test('strips ANSI and blank lines', () => {
    expect(errorExcerpt('\u001b[31mError: boom\u001b[39m\n\n  at x')).toEqual([
      'Error: boom',
      '  at x',
    ])
  })

  test('keeps the first lines and says how many were cut', () => {
    const message = Array.from({ length: ERROR_LINE_LIMIT + 3 }, (_, i) => `line ${i}`).join('\n')
    const excerpt = errorExcerpt(message)
    expect(excerpt).toHaveLength(ERROR_LINE_LIMIT + 1)
    expect(excerpt.at(-1)).toBe('(3 more line(s) in the end-of-run report)')
  })

  test('clips an overlong line', () => {
    const [line] = errorExcerpt('x'.repeat(500))
    expect(line).toHaveLength(200)
    expect(line?.endsWith('...')).toBe(true)
  })

  test('names a missing message rather than printing nothing', () => {
    expect(errorExcerpt(undefined)).toEqual(['(no error message recorded)'])
  })
})

describe('grepArgument', () => {
  test('escapes regex metacharacters and shell specials', () => {
    expect(grepArgument('a.b (c) $HOME "q"')).toBe('"a\\\\.b \\\\(c\\\\) \\\\\\$HOME \\"q\\""')
  })

  test('the escaped pattern, unquoted by a shell, matches only the literal title', () => {
    const title = 'APP-1: price is $5.00 (net) [eu] | a*b?'
    // What a POSIX shell hands Playwright from inside double quotes.
    const shellUnquoted = grepArgument(title)
      .slice(1, -1)
      .replace(/\\([\\"$`])/g, '$1')
    const pattern = new RegExp(shellUnquoted)
    expect(pattern.test(title)).toBe(true)
    expect(pattern.test('APP-1: price is $5X00 (net) [eu] | a*b?')).toBe(false)
  })

  test('reproduceCommand goes through the scoped wrapper', () => {
    expect(reproduceCommand('specs/a.spec.ts', 'APP-A-001: x')).toBe(
      'bun test:e2e -- specs/a.spec.ts --grep "APP-A-001: x"'
    )
  })
})

describe('formatTitlePath', () => {
  test('brackets the project and joins the rest', () => {
    expect(formatTitlePath(['', 'chromium', 'a.spec.ts', 'D', 't'])).toBe(
      '[chromium] › a.spec.ts › D › t'
    )
  })
})

describe('formatFailureBlock', () => {
  test('a final failure carries the marker, location, title path, error and reproduce line', () => {
    expect(formatFailureBlock(attempt({ retry: 2 }))).toBe(
      [
        'E2E FAILED (final, retry 2/2) specs/tables/records.spec.ts:42',
        '  [chromium] › tables/records.spec.ts › Records › APP-REC-001: lists rows',
        '  Error: expect(locator).toBeVisible() failed',
        '  Locator: x',
        '  Reproduce: bun test:e2e -- specs/tables/records.spec.ts --grep "APP-REC-001: lists rows"',
      ].join('\n')
    )
  })

  test('a non-final failure has no reproduce line and no final label', () => {
    const block = formatFailureBlock(attempt({ retry: 0, status: 'timedOut' }))
    expect(block?.split('\n')[0]).toBe(
      'E2E FAILED (retry 0/2, timed out) specs/tables/records.spec.ts:42'
    )
    expect(block).not.toContain('Reproduce:')
  })

  test('a passing attempt yields no block', () => {
    expect(formatFailureBlock(attempt({ status: 'passed' }))).toBeUndefined()
  })
})

describe('formatFlakyLine', () => {
  test('one line for a pass on a retry', () => {
    expect(formatFlakyLine(attempt({ status: 'passed', retry: 1 }))).toBe(
      'E2E FLAKY (passed on retry 1/2) specs/tables/records.spec.ts:42 [chromium] › tables/records.spec.ts › Records › APP-REC-001: lists rows'
    )
  })

  test('nothing for a failure', () => {
    expect(formatFlakyLine(attempt())).toBeUndefined()
  })
})

const fakeCase = (): TestCase =>
  ({
    title: 'APP-REC-001: lists rows',
    location: { file: '/repo/specs/tables/records.spec.ts', line: 42, column: 3 },
    titlePath: () => ['', 'chromium', 'tables/records.spec.ts', 'APP-REC-001: lists rows'],
    expectedStatus: 'passed',
    retries: 1,
  }) as unknown as TestCase

const fakeResult = (status: TestResult['status'], retry: number): TestResult =>
  ({
    status,
    retry,
    errors: status === 'passed' ? [] : [{ message: 'Error: boom' }],
  }) as unknown as TestResult

describe('toAttemptView', () => {
  test('makes the file repository-relative and reads the first error', () => {
    const view = toAttemptView(fakeCase(), fakeResult('failed', 1), '/repo')
    expect(view.file).toBe('specs/tables/records.spec.ts')
    expect(view.errorMessage).toBe('Error: boom')
    expect(classifyAttempt(view)).toBe('final-failure')
  })
})

const capture = (run: () => void): string => {
  const original = process.stdout.write.bind(process.stdout)
  let written = ''
  process.stdout.write = ((chunk: string | Uint8Array) => {
    written += String(chunk)
    return true
  }) as typeof process.stdout.write
  try {
    run()
  } finally {
    process.stdout.write = original
  }
  return written
}

describe('E2eLiveFailureReporter', () => {
  test('prints a block for a failure and nothing for a first-attempt pass', () => {
    const reporter = new E2eLiveFailureReporter()
    expect(capture(() => reporter.onTestEnd(fakeCase(), fakeResult('passed', 0)))).toBe('')
    const out = capture(() => reporter.onTestEnd(fakeCase(), fakeResult('failed', 0)))
    expect(out.startsWith('\nE2E FAILED (retry 0/1) ')).toBe(true)
    expect(out.endsWith('\n')).toBe(true)
  })

  test('never throws into the runner on a malformed result', () => {
    const reporter = new E2eLiveFailureReporter()
    const broken = { location: undefined } as unknown as TestCase
    const out = capture(() => reporter.onTestEnd(broken, fakeResult('failed', 0)))
    expect(out).toContain('e2e-live-failure-reporter could not format a result')
  })
})
