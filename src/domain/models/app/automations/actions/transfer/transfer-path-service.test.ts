/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  confineTransferPath,
  isRetryableTransferFailure,
  matchesTransferPattern,
  redactTransferPaths,
  redactTransferSecrets,
  remoteDirectoryOf,
  remoteNameOf,
  temporaryUploadPath,
  transferBaseDirectory,
} from './transfer-path-service'

describe('confineTransferPath', () => {
  test('joins a relative path under the base directory, as given', () => {
    expect(confineTransferPath('/carrier', "outbox/Relevé d'août 2026.csv")).toEqual({
      ok: true,
      remote: "/carrier/outbox/Relevé d'août 2026.csv",
    })
    expect(confineTransferPath('/', 'a.csv')).toEqual({ ok: true, remote: '/a.csv' })
    expect(confineTransferPath('/inbox/', 'a.csv')).toEqual({ ok: true, remote: '/inbox/a.csv' })
  })

  test.each([
    ['../etc/passwd'],
    ['outbox/../../etc'],
    ['./a.csv'],
    ['/etc/passwd'],
    ['outbox\\a.csv'],
    ['outbox/report\u0007.csv'],
    ['a\u0000b'],
    ['a\nb'],
    ['a\u007fb'],
    ['outbox//a.csv'],
    ['outbox/'],
    [''],
    ['x'.repeat(1025)],
  ])('refuses %j', (path) => {
    const confined = confineTransferPath('/carrier', path)
    expect(confined.ok).toBe(false)
  })

  test('accepts a path of exactly 1024 characters', () => {
    expect(confineTransferPath('/', 'x'.repeat(1024)).ok).toBe(true)
  })
})

describe('remote names', () => {
  test('the temporary upload name sits beside the target', () => {
    expect(temporaryUploadPath('/carrier/outbox/a.csv', '0123456789abcdef')).toBe(
      '/carrier/outbox/a.csv.sovrium-0123456789abcdef.part'
    )
  })

  test('directory, name and base directory', () => {
    expect(remoteDirectoryOf('/carrier/outbox/a.csv')).toBe('/carrier/outbox')
    expect(remoteDirectoryOf('/a.csv')).toBe('/')
    expect(remoteNameOf('/carrier/outbox/a.csv')).toBe('a.csv')
    expect(transferBaseDirectory(undefined)).toBe('/')
    expect(transferBaseDirectory('/carrier/')).toBe('/carrier')
  })
})

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

describe('matchesTransferPattern', () => {
  test.each([
    ['*.csv', 'a-report.csv', true],
    ['*.csv', 'notice.pdf', false],
    ['report-????-??-??.xml', 'report-2026-11-11.xml', true],
    ['report-????-??-??.xml', 'report-2026-1-11.xml', false],
    ['*', '', true],
    ['a*b*c', 'axxbyyc', true],
    ['a*b*c', 'axxbyy', false],
    ['.csv', 'a.csv', false],
    ['[a].csv', '[a].csv', true],
  ])('%s against %s is %s', (pattern, name, expected) => {
    expect(matchesTransferPattern(pattern, name)).toBe(expected)
  })

  test.each([
    ['*', 'anything', true],
    ['**', '', true],
    ['a*', 'a', true],
    ['*a', 'a', true],
    ['a*a', 'a', false],
    ['?*?', 'ab', true],
    ['?*?', 'a', false],
    ['*ab*ab*', 'xabyab', true],
    ['*ab*ab*', 'xaby', false],
    ['*.tar.gz', 'archive.tar.gz', true],
    ['*.tar.gz', 'archive.tar.gzip', false],
    ['é*', 'école', true],
  ])('%s against %s is %s (pieces between the stars)', (pattern, name, expected) => {
    expect(matchesTransferPattern(pattern, name)).toBe(expected)
  })

  test('a 1,024-character name against 50 stars answers without backtracking', () => {
    const name = 'a'.repeat(1024)
    // A backtracking matcher tries every way 50 stars can split 1,024
    // characters, which no machine finishes; each piece looked for once
    // measures about a millisecond.
    const { value, ms } = fastestRun(() => [
      matchesTransferPattern('*'.repeat(50), name),
      matchesTransferPattern(`${'*a'.repeat(50)}*c*b`, `${name}b`),
    ])
    expect(value).toEqual([true, false])
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })

  test('the time grows with the name, not with its square', () => {
    // 100,000 characters: a matcher that rescans the name per character spends
    // ten billion steps on it, well past ten seconds; the forward scan measures
    // about ten milliseconds.
    const name = `${'a'.repeat(100_000)}b`
    const { value, ms } = fastestRun(() => matchesTransferPattern(`${'*a'.repeat(10)}*c*b`, name))
    expect(value).toBe(false)
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })

  test('a pattern of many stars against a long name stays fast', () => {
    const started = performance.now()
    expect(matchesTransferPattern('*a'.repeat(100), `${'a'.repeat(250)}b`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('isRetryableTransferFailure', () => {
  test('a download or a listing is retried on any transport failure', () => {
    expect(isRetryableTransferFailure('download', 'connection-lost', true)).toBe(true)
    expect(isRetryableTransferFailure('list', 'timeout', true)).toBe(true)
  })

  test('an upload, a rename or a delete only before anything was sent', () => {
    expect(isRetryableTransferFailure('upload', 'connection-lost', true)).toBe(false)
    expect(isRetryableTransferFailure('upload', 'unreachable', false)).toBe(true)
    expect(isRetryableTransferFailure('rename', 'timeout', true)).toBe(false)
    expect(isRetryableTransferFailure('delete', 'connect', false)).toBe(true)
  })

  test.each([['refused-path'], ['too-large'], ['host-key'], ['sign-in'], ['exists']] as const)(
    '%s is never retried',
    (stage) => {
      expect(isRetryableTransferFailure('download', stage, false)).toBe(false)
    }
  )
})

describe('redactTransferSecrets', () => {
  test('a password repeated in a server banner or an error is removed', () => {
    const password = 'Cabinet-Ftp-7Qx2Rz8v'
    expect(
      redactTransferSecrets(`530 Login incorrect for user acme with ${password}`, [password])
    ).toBe('530 Login incorrect for user acme with [redacted]')
  })

  test('every line of a private key is removed, and nothing else', () => {
    const key =
      '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU\n-----END OPENSSH PRIVATE KEY-----'
    const scrubbed = redactTransferSecrets('failed near b3BlbnNzaC1rZXktdjEAAAAABG5vbmU', [
      undefined,
      key,
    ])
    expect(scrubbed).toBe('failed near [redacted]')
    expect(redactTransferSecrets('nothing secret here', [key])).toBe('nothing secret here')
  })
})

describe('redactTransferPaths', () => {
  test('the remote path, its directory and its name leave the message', () => {
    const paths = ['/carrier/outbox/payroll-claire-duval.txt', 'outbox/payroll-claire-duval.txt']
    const said = redactTransferPaths(
      "transfer.upload 'drop': the file could not be created in /carrier/outbox: refused by the server; payroll-claire-duval.txt",
      paths
    )
    expect(said).not.toContain('outbox')
    expect(said).not.toContain('payroll-claire-duval')
    expect(said).toContain('could not be created')
  })

  test('a rename names neither its source nor its target', () => {
    const said = redactTransferPaths('renaming /in/a-report.csv to /archive/a-report.csv failed', [
      '/in/a-report.csv',
      '/archive/a-report.csv',
    ])
    expect(said).not.toContain('a-report')
    expect(said).not.toContain('archive')
  })

  test('the root and pieces shorter than three characters are kept', () => {
    expect(redactTransferPaths('the file at / is gone', ['/a'])).toBe('the file at / is gone')
  })
})
