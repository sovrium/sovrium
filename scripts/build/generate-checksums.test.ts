/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the release checksum generator's matching half.
 *
 * The property that matters is the one a hard-coded pattern silently broke: a
 * pattern matching NOTHING must be reported by name, not folded into a union
 * that happens to be non-empty because a different pattern matched. That is how
 * a release publishes five desktop installers and a checksum file listing only
 * the tarballs.
 */

import { describe, expect, test } from 'bun:test'
import {
  checksumTargets,
  DEFAULT_PATTERNS,
  emptyPatterns,
  matchPatterns,
  repeatedFlag,
} from './generate-checksums'

const RELEASE_DIR = [
  'sovrium-0.25.0-darwin-arm64.tar.gz',
  'sovrium-0.25.0-linux-x64.tar.gz',
  'Sovrium-mac-arm64.dmg',
  'Sovrium-windows-x64-setup.exe',
  'Sovrium-linux-x64.AppImage',
  'sovrium-linux-amd64.deb',
  'latest.json',
]

describe('matchPatterns', () => {
  test('the default still matches exactly the binary tarballs', () => {
    const matches = matchPatterns(RELEASE_DIR, DEFAULT_PATTERNS)
    expect(checksumTargets(matches)).toEqual([
      'sovrium-0.25.0-darwin-arm64.tar.gz',
      'sovrium-0.25.0-linux-x64.tar.gz',
    ])
  })

  test('the desktop installer shapes are reachable', () => {
    const matches = matchPatterns(RELEASE_DIR, [
      'Sovrium-*.dmg',
      'Sovrium-*-setup.exe',
      '*.AppImage',
      '*.deb',
    ])
    expect(checksumTargets(matches)).toEqual([
      'Sovrium-linux-x64.AppImage',
      'Sovrium-mac-arm64.dmg',
      'Sovrium-windows-x64-setup.exe',
      'sovrium-linux-amd64.deb',
    ])
  })

  test('a file matched by two patterns is hashed once', () => {
    const matches = matchPatterns(RELEASE_DIR, ['*.deb', 'sovrium-*'])
    const targets = checksumTargets(matches)
    expect(targets.filter((f) => f === 'sovrium-linux-amd64.deb').length).toBe(1)
  })

  test('an empty pattern is reported BY NAME even when others matched', () => {
    // The whole point. A union would be non-empty here and the run would pass,
    // shipping a checksum file with no .dmg line in it.
    const matches = matchPatterns(RELEASE_DIR, ['sovrium-*.tar.gz', 'Sovrium-*.msi'])
    expect(checksumTargets(matches).length).toBe(2)
    expect(emptyPatterns(matches)).toEqual(['Sovrium-*.msi'])
  })

  test('an empty directory makes every pattern empty', () => {
    const matches = matchPatterns([], ['a-*', 'b-*'])
    expect(emptyPatterns(matches)).toEqual(['a-*', 'b-*'])
  })
})

describe('repeatedFlag', () => {
  test('collects every occurrence in order', () => {
    expect(repeatedFlag(['--pattern', 'a', '--dir', 'x', '--pattern', 'b'], '--pattern')).toEqual([
      'a',
      'b',
    ])
  })

  test('a trailing flag with no value is dropped rather than yielding undefined', () => {
    expect(repeatedFlag(['--pattern'], '--pattern')).toEqual([])
  })

  test('no occurrences is an empty list, which is what selects the default', () => {
    expect(repeatedFlag(['--dir', 'x'], '--pattern')).toEqual([])
  })
})
