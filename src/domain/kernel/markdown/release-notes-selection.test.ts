/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  breakingChanges,
  compareVersions,
  findRelease,
  nearestReleases,
  normalizeVersion,
  releasesBetween,
  sectionCounts,
} from './release-notes-selection'
import type { ReleaseNotes } from './release-notes'

const release = (version: string, sections: ReleaseNotes['sections'] = []): ReleaseNotes => ({
  version,
  date: '2026-09-23',
  compareUrl: `https://github.com/sovrium/sovrium/compare/v0.0.0...v${version}`,
  sections,
})

const RELEASES: readonly ReleaseNotes[] = [
  release('0.10.0', [
    { kind: 'breaking', heading: 'BREAKING CHANGES', entries: [{ scope: 'cli', text: 'b10' }] },
    { kind: 'fixes', heading: 'Bug Fixes', entries: [{ scope: null, text: 'f10' }] },
  ]),
  release('0.9.1'),
  release('0.9.0', [
    { kind: 'breaking', heading: 'BREAKING CHANGES', entries: [{ scope: null, text: 'b9' }] },
  ]),
  release('0.2.0'),
]

describe('normalizeVersion', () => {
  test('accepts a bare version and its tag spelling', () => {
    expect(normalizeVersion('0.27.0')).toBe('0.27.0')
    expect(normalizeVersion('v0.27.0')).toBe('0.27.0')
    expect(normalizeVersion(' V1.2.3-rc.1 ')).toBe('1.2.3-rc.1')
  })

  test('rejects anything that is not a version', () => {
    expect(normalizeVersion('latest')).toBeUndefined()
    expect(normalizeVersion('0.27')).toBeUndefined()
    expect(normalizeVersion('')).toBeUndefined()
  })
})

describe('compareVersions', () => {
  test('compares numerically, not as text', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0)
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
  })

  test('sorts a pre-release before its release', () => {
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0-rc.1', '1.0.0-rc.2')).toBeLessThan(0)
  })
})

describe('findRelease / nearestReleases', () => {
  test('finds a carried release by exact version', () => {
    expect(findRelease(RELEASES, '0.9.1')?.version).toBe('0.9.1')
    expect(findRelease(RELEASES, '0.9.2')).toBeUndefined()
  })

  test('names the carried versions either side of a missing one', () => {
    expect(nearestReleases(RELEASES, '0.9.5')).toEqual({ older: '0.9.1', newer: '0.10.0' })
    expect(nearestReleases(RELEASES, '0.1.0')).toEqual({ newer: '0.2.0' })
    expect(nearestReleases(RELEASES, '9.0.0')).toEqual({ older: '0.10.0' })
  })
})

describe('releasesBetween', () => {
  test('keeps releases after `since` up to the running one, newest first', () => {
    const versions = releasesBetween(RELEASES, '0.2.0', '0.9.1').map((r) => r.version)
    expect(versions).toEqual(['0.9.1', '0.9.0'])
  })
})

describe('breakingChanges', () => {
  test('lists every breaking entry with its version, in release order', () => {
    expect(breakingChanges(RELEASES)).toEqual([
      { version: '0.10.0', scope: 'cli', text: 'b10' },
      { version: '0.9.0', scope: null, text: 'b9' },
    ])
  })
})

describe('sectionCounts', () => {
  test('counts entries per section in print order', () => {
    expect(sectionCounts(RELEASES[0] as ReleaseNotes)).toEqual([
      { kind: 'breaking', count: 1 },
      { kind: 'fixes', count: 1 },
    ])
  })

  test('is empty for a release with no user-facing changes', () => {
    expect(sectionCounts(release('0.1.0'))).toEqual([])
  })

  test('merges two sections of the same kind', () => {
    const twoOther = release('0.1.0', [
      { kind: 'other', heading: 'Reverts', entries: [{ scope: null, text: 'a' }] },
      { kind: 'other', heading: 'Notes', entries: [{ scope: null, text: 'b' }] },
    ])
    expect(sectionCounts(twoOther)).toEqual([{ kind: 'other', count: 2 }])
  })
})
