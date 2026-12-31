/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the scan-outcome classification — fed synthetic
 * `impeccable detect` runs, including the exact shape a navigation timeout
 * produces (`Error:` on stderr, exit 0, empty stdout), which must never print as
 * "0 findings".
 */

import { describe, expect, test } from 'bun:test'
import {
  classifyScannerRun,
  formatInvalidLine,
  formatPageTally,
  reviewExitCode,
  scannerTimedOut,
  toPageResult,
  withDocumentStatus,
  type Finding,
  type PageResult,
} from './design-review-outcome'

const finding = (antipattern: string): Finding => ({
  antipattern,
  name: antipattern,
  description: '',
  severity: 'warning',
  file: 'http://127.0.0.1:1/',
  line: 0,
  snippet: '',
})

const TIMEOUT_STDERR = 'Error: Navigation timeout of 30000 ms exceeded\n'

describe('classifyScannerRun — a run that did not look is INVALID', () => {
  test('the navigation timeout Impeccable reports with exit 0 is unsettled, not clean', () => {
    const outcome = classifyScannerRun({ exitCode: 0, stdout: '', stderr: TIMEOUT_STDERR })
    expect(outcome).toEqual({
      kind: 'invalid',
      cause: 'unsettled',
      reason: 'Navigation timeout of 30000 ms exceeded',
    })
  })

  test('a refused connection is a navigation failure too', () => {
    const outcome = classifyScannerRun({
      exitCode: 0,
      stdout: '',
      stderr: 'Error: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/\n',
    })
    expect(outcome.kind === 'invalid' && outcome.cause).toBe('unsettled')
  })

  test('any other Error line is a scanner failure', () => {
    const outcome = classifyScannerRun({
      exitCode: 0,
      stdout: '',
      stderr: 'Error: puppeteer is required for URL scanning.\n',
    })
    expect(outcome.kind === 'invalid' && outcome.cause).toBe('scanner')
  })

  test('an Error line wins even when stdout carries findings', () => {
    const stdout = JSON.stringify([finding('line-length')])
    expect(classifyScannerRun({ exitCode: 2, stdout, stderr: TIMEOUT_STDERR }).kind).toBe('invalid')
  })

  test('an unexpected exit code is invalid and quotes stderr', () => {
    expect(classifyScannerRun({ exitCode: 1, stdout: '', stderr: 'boom\nmore' })).toEqual({
      kind: 'invalid',
      cause: 'scanner',
      reason: 'impeccable exited 1: boom',
    })
  })

  test('unparsable or non-array stdout is invalid', () => {
    expect(classifyScannerRun({ exitCode: 2, stdout: '{nope', stderr: '' }).kind).toBe('invalid')
    expect(classifyScannerRun({ exitCode: 0, stdout: '{}', stderr: '' }).kind).toBe('invalid')
  })

  test('exit 2 with no findings printed is invalid', () => {
    expect(classifyScannerRun({ exitCode: 2, stdout: '[]', stderr: '' }).kind).toBe('invalid')
  })

  test('the scanner running past its deadline is unsettled', () => {
    expect(scannerTimedOut(120_000)).toEqual({
      kind: 'invalid',
      cause: 'unsettled',
      reason: 'scanner did not finish within 120000 ms',
    })
  })
})

describe('classifyScannerRun — a run that looked', () => {
  test('exit 0 with empty stdout is a genuinely clean page', () => {
    expect(classifyScannerRun({ exitCode: 0, stdout: '', stderr: '' })).toEqual({
      kind: 'scanned',
      findings: [],
    })
  })

  test('exit 2 with findings returns them', () => {
    const findings = [finding('line-length'), finding('nested-cards')]
    const outcome = classifyScannerRun({
      exitCode: 2,
      stdout: JSON.stringify(findings),
      stderr: '',
    })
    expect(outcome).toEqual({ kind: 'scanned', findings })
  })

  test('a Warning line on stderr is not a failure', () => {
    const outcome = classifyScannerRun({ exitCode: 0, stdout: '', stderr: 'Warning: slow\n' })
    expect(outcome.kind).toBe('scanned')
  })
})

describe('formatInvalidLine', () => {
  test('prints the exact SCAN INVALID line', () => {
    expect(
      formatInvalidLine({ cause: 'unsettled', reason: 'Navigation timeout of 30000 ms exceeded' })
    ).toBe('SCAN INVALID — page did not settle (Navigation timeout of 30000 ms exceeded)')
    expect(formatInvalidLine({ cause: 'scanner', reason: 'impeccable exited 1' })).toBe(
      'SCAN INVALID — scanner failed (impeccable exited 1)'
    )
  })
})

describe('results, tally and exit code', () => {
  const url = 'http://localhost:5002/'
  const target = { page: url, route: '/', url }
  const clean = toPageResult(target, { kind: 'scanned', findings: [] })
  const dirty = toPageResult(target, { kind: 'scanned', findings: [finding('line-length')] })
  const invalid = toPageResult(
    target,
    classifyScannerRun({ exitCode: 0, stdout: '', stderr: TIMEOUT_STDERR })
  )

  test('an invalid result carries its reason and no findings; a scanned one carries no invalid key', () => {
    expect(invalid.findings).toEqual([])
    expect(invalid.invalid?.cause).toBe('unsettled')
    expect('invalid' in clean).toBe(false)
  })

  test('the tally counts looked-at pages and invalid pages separately', () => {
    const results: PageResult[] = [clean, dirty, invalid]
    expect(formatPageTally(results)).toBe('pages scanned 2 / invalid 1')
    expect(formatPageTally([clean])).toBe('pages scanned 1 / invalid 0')
  })

  test('an invalid page fails the review with or without --strict', () => {
    expect(reviewExitCode([clean, invalid], false, new Set())).toBe(1)
    expect(reviewExitCode([clean, invalid], true, new Set())).toBe(1)
  })

  test('findings fail only under --strict, and benign ones never do', () => {
    expect(reviewExitCode([dirty], false, new Set())).toBe(0)
    expect(reviewExitCode([dirty], true, new Set())).toBe(1)
    expect(reviewExitCode([dirty], true, new Set(['line-length']))).toBe(0)
    expect(reviewExitCode([clean], true, new Set())).toBe(0)
  })
})

describe('withDocumentStatus — an error page is not the page', () => {
  const scanned = { kind: 'scanned', findings: [] } as const
  test('a 4xx/5xx document makes a scanned outcome invalid', () => {
    expect(withDocumentStatus(scanned, 502)).toEqual({
      kind: 'invalid',
      cause: 'unsettled',
      reason: 'page answered HTTP 502',
    })
    expect(withDocumentStatus(scanned, 404).kind).toBe('invalid')
  })
  test('2xx, 3xx and an unknown status pass through', () => {
    expect(withDocumentStatus(scanned, 200)).toBe(scanned)
    expect(withDocumentStatus(scanned, 302)).toBe(scanned)
    expect(withDocumentStatus(scanned, undefined)).toBe(scanned)
  })
  test('an already-invalid outcome keeps its own reason', () => {
    const timedOut = scannerTimedOut(1)
    expect(withDocumentStatus(timedOut, 500)).toBe(timedOut)
  })
})
