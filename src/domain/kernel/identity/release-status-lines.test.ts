/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { releaseNoticeText, releaseStatusLines } from './release-status-lines'
import type { ReleaseAdvisory } from './release-status'

const fixed: ReleaseAdvisory = {
  id: 'GHSA-r7q2-4m8x-9vfc',
  severity: 'high',
  summary: 'Session cookie accepted after sign-out',
  url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
  fixedIn: '0.49.0',
}
const unfixed: ReleaseAdvisory = {
  id: 'GHSA-m3x7-w9rq-c2jh',
  severity: 'high',
  summary: 'Uploaded SVG served with an executable content type',
  url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-m3x7-w9rq-c2jh',
  fixedIn: undefined,
}

describe('releaseStatusLines', () => {
  test('up to date is one line', () => {
    expect(
      releaseStatusLines({ level: 'up-to-date', current: '0.49.0', latest: '0.49.0' }, 'binary')
    ).toEqual(['Up to date: Sovrium v0.49.0 is the latest release.'])
  })

  test('an update closes with the install method’s own upgrade line', () => {
    const update = { level: 'update-available', current: '0.48.2', latest: '0.49.0' } as const
    expect(releaseStatusLines(update, 'homebrew')).toEqual([
      'Update available: Sovrium v0.49.0 (you run v0.48.2).',
      'To upgrade: brew upgrade sovrium/tap/sovrium',
    ])
    expect(releaseStatusLines(update, 'desktop').at(-1)).toBe(
      'To upgrade: open the Sovrium app and use its update check.'
    )
  })

  test('unread advisories are said, never read as none', () => {
    expect(
      releaseStatusLines(
        {
          level: 'update-available',
          current: '0.48.2',
          latest: '0.49.0',
          advisoriesUnread: { kind: 'http', status: 502 },
        },
        'scoop'
      )
    ).toEqual([
      'Update available: Sovrium v0.49.0 (you run v0.48.2).',
      'Security advisories could not be checked: the API answered HTTP 502.',
      'To upgrade: scoop update sovrium',
    ])
  })

  test('a security update lists each advisory with its fix', () => {
    expect(
      releaseStatusLines(
        { level: 'security-update', current: '0.48.2', latest: '0.49.0', advisories: [fixed] },
        'binary'
      )
    ).toEqual([
      'Security update: Sovrium v0.48.2 is affected by 1 published advisory.',
      '  GHSA-r7q2-4m8x-9vfc (high): Session cookie accepted after sign-out — fixed in v0.49.0',
      'To upgrade: sovrium update',
    ])
  })

  test('with no fixed release, the advisory page closes the answer instead', () => {
    expect(
      releaseStatusLines(
        { level: 'security-update', current: '0.50.0', latest: '0.50.0', advisories: [unfixed] },
        'binary'
      )
    ).toEqual([
      'Security update: Sovrium v0.50.0 is affected by 1 published advisory.',
      '  GHSA-m3x7-w9rq-c2jh (high): Uploaded SVG served with an executable content type — no fixed release yet',
      `Advisory: ${unfixed.url}`,
    ])
  })

  test('two advisories are counted in the plural', () => {
    const lines = releaseStatusLines(
      {
        level: 'security-update',
        current: '0.48.2',
        latest: '0.49.0',
        advisories: [fixed, unfixed],
      },
      'binary'
    )
    expect(lines[0]).toBe('Security update: Sovrium v0.48.2 is affected by 2 published advisories.')
    expect(lines.at(-1)).toBe('To upgrade: sovrium update')
  })

  test('unknown says why', () => {
    expect(
      releaseStatusLines(
        { level: 'unknown', current: '0.48.2', cause: { kind: 'network-disabled' } },
        'binary'
      )
    ).toEqual(['Release status unknown: network access is disabled.'])
    expect(
      releaseStatusLines(
        {
          level: 'unknown',
          current: '0.48.2',
          cause: { kind: 'latest-unread', failure: { kind: 'rate-limited', reset: undefined } },
        },
        'binary'
      )[0]
    ).toMatch(/^Release status unknown: .*rate limit/)
  })
})

describe('releaseNoticeText', () => {
  test('an update is set apart by blank lines; good news and a failed check say nothing', () => {
    const update = { level: 'update-available', current: '0.48.2', latest: '0.49.0' } as const
    expect(releaseNoticeText(update, 'binary')).toBe(
      '\nUpdate available: Sovrium v0.49.0 (you run v0.48.2).\nTo upgrade: sovrium update\n\n'
    )
    expect(
      releaseNoticeText({ level: 'up-to-date', current: '0.49.0', latest: '0.49.0' }, 'binary')
    ).toBeUndefined()
    expect(
      releaseNoticeText(
        { level: 'unknown', current: '0.49.0', cause: { kind: 'network-disabled' } },
        'binary'
      )
    ).toBeUndefined()
  })
})
