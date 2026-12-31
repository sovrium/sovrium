/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { firstUnreadArgument } from '@/cli/runtime/flag-schema'
import { updateFlags } from './update'
import { refusalOfUnread } from './update-unread'

/** What the refusal of this command line names, or undefined when all of it is read. */
const namedIn = (argv: readonly string[]) => {
  const unread = firstUnreadArgument(updateFlags, argv)
  if (unread === undefined) return undefined
  return /does not read (.*), so nothing was changed\.$/s.exec(
    refusalOfUnread(unread, false).headline
  )?.[1]
}

/** The same, for `sovrium update` followed by `argv`. */
const unreadOf = (...argv: readonly string[]) => namedIn(['update', ...argv])

describe('what the update command does not read', () => {
  test('its own flags, and a version after --latest, are read', () => {
    expect(unreadOf()).toBeUndefined()
    expect(unreadOf('--insecure-skip-checksum')).toBeUndefined()
    expect(unreadOf('--check', '--json', '--latest', '0.51.0')).toBeUndefined()
    expect(unreadOf('--check=false', '--json=true', '--latest=0.51.0')).toBeUndefined()
    expect(unreadOf('--check', '--latest', '--json')).toBeUndefined()
    expect(unreadOf('-h')).toBeUndefined()
    expect(unreadOf('--help=true')).toBeUndefined()
  })

  test('a flag of its own may come before the command word', () => {
    expect(namedIn(['--check', 'update'])).toBeUndefined()
    expect(namedIn(['--latest', '0.51.0', 'update'])).toBeUndefined()
    expect(namedIn(['--force', 'update'])).toBe('--force')
  })

  test('any other flag is named, without the value it carries', () => {
    expect(unreadOf('--dry-run')).toBe('--dry-run')
    expect(unreadOf('-w')).toBe('-w')
    expect(unreadOf('--check', '--not-a-flag=x')).toBe('--not-a-flag')
    expect(unreadOf('--api-key=sk-secret')).toBe('--api-key')
    expect(unreadOf('--api-key', 'sk-secret')).toBe('--api-key')
  })

  test('a flag is named alone, however the rest is joined to it', () => {
    expect(unreadOf('-psk-secret')).toBe('-p')
    expect(unreadOf('-p=sk-secret')).toBe('-p')
    expect(unreadOf('--token:sk-secret')).toBe('--token')
    expect(unreadOf('--token_sk-secret')).toBe('--token')
    expect(unreadOf('--dry-run')).toBe('--dry-run')
    expect(unreadOf('-y')).toBe('-y')
    expect(unreadOf('--')).toBe('--')
    expect(unreadOf('-')).toBe('-')
  })

  test('a word is quoted, the word update given again included', () => {
    expect(unreadOf('0.49.0')).toBe('"0.49.0"')
    expect(unreadOf('update')).toBe('"update"')
    expect(unreadOf('')).toBe('""')
    expect(unreadOf('--latest=0.51.0', '0.49.0')).toBe('"0.49.0"')
    expect(unreadOf('--latest', '0.51.0', '0.49.0')).toBe('"0.49.0"')
  })

  test('the consent is taken bare: a value on it, joined or after it, is not read', () => {
    expect(unreadOf('--insecure-skip-checksum=false')).toBe('a value on --insecure-skip-checksum')
    expect(unreadOf('--insecure-skip-checksum', 'false')).toBe('"false"')
  })

  test('what is quoted is printable and short', () => {
    expect(unreadOf('0.49.0\u001b[2J')).toBe('"0.49.0\\x1b[2J"')
    expect(unreadOf(`--${'x'.repeat(5000)}`)?.length).toBeLessThan(100)
  })
})

describe('the refusal', () => {
  const dryRun = { kind: 'flag', name: '--dry-run' } as const

  test('exits 1, or 3 beside --check, and says what did not happen', () => {
    expect(refusalOfUnread(dryRun, false)).toMatchObject({
      headline: 'sovrium update does not read --dry-run, so nothing was changed.',
      exitCode: 1,
    })
    expect(refusalOfUnread(dryRun, true)).toMatchObject({
      headline: 'sovrium update does not read --dry-run, so nothing was checked.',
      exitCode: 3,
    })
    expect(refusalOfUnread(dryRun, false).guidance).toContain('sovrium update --help')
  })
})
