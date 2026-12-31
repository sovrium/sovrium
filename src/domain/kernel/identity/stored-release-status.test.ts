/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { storedReleaseStatus } from './stored-release-status'
import type { ReleaseReadFailure, ReleaseStatus } from './release-status'

/** A status as the kept file holds it. */
const kept = (status: unknown): unknown => JSON.parse(JSON.stringify(status))

const SECURITY: ReleaseStatus = {
  level: 'security-update',
  current: '0.48.2',
  latest: '0.49.0',
  advisories: [
    {
      id: 'GHSA-r7q2-4m8x-9vfc',
      severity: 'high',
      summary: 'Session cookie accepted after sign-out',
      url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
      fixedIn: '0.49.0',
    },
    {
      id: 'GHSA-m3x7-w9rq-c2jh',
      severity: 'high',
      summary: 'Uploaded SVG served with an executable content type',
      url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-m3x7-w9rq-c2jh',
      fixedIn: undefined,
    },
  ],
}
const UPDATE = { level: 'update-available', current: '0.48.2', latest: '0.49.0' } as const

const FAILURES: readonly ReleaseReadFailure[] = [
  { kind: 'network' },
  { kind: 'rate-limited', reset: 1_893_506_820 },
  { kind: 'rate-limited', reset: undefined },
  { kind: 'http', status: 502 },
  { kind: 'unreadable', status: 200, contentType: 'text/html' },
]

describe('storedReleaseStatus', () => {
  test('reads all four levels back as they were found', () => {
    const statuses: readonly ReleaseStatus[] = [
      { level: 'up-to-date', current: '0.49.0', latest: '0.49.0' },
      UPDATE,
      SECURITY,
      { level: 'unknown', current: '0.48.2', cause: { kind: 'network-disabled' } },
    ]
    for (const status of statuses) expect(storedReleaseStatus(kept(status))).toEqual(status)
  })

  test('keeps why a read gave no answer, under an update and under unknown', () => {
    for (const failure of FAILURES) {
      const update: ReleaseStatus = { ...UPDATE, advisoriesUnread: failure }
      expect(storedReleaseStatus(kept(update))).toEqual(update)
      for (const kind of ['latest-unread', 'advisories-unread'] as const) {
        const unknown: ReleaseStatus = {
          level: 'unknown',
          current: '0.48.2',
          cause: { kind, failure },
        }
        expect(storedReleaseStatus(kept(unknown))).toEqual(unknown)
      }
    }
  })

  test('a damaged status reads as none, never as a better one', () => {
    const damaged: readonly unknown[] = [
      undefined,
      1_765_000_000_000,
      { level: 'up-to-date', current: '0.49.0' },
      { ...UPDATE, latest: 'latest' },
      // Unread advisories whose reason is lost must not come back as read.
      { ...UPDATE, advisoriesUnread: 'yes' },
      { ...UPDATE, advisoriesUnread: { kind: 'http', status: 'refused' } },
      { level: 'security-update', current: '0.48.2', latest: '0.49.0' },
      { ...SECURITY, advisories: [{ id: 'GHSA-r7q2-4m8x-9vfc' }] },
      { level: 'unknown', current: '0.48.2' },
      { level: 'unknown', current: '0.48.2', cause: { kind: 'latest-unread' } },
      { level: 'degraded', current: '0.48.2', latest: '0.49.0' },
      // Longer than anything a check keeps.
      { ...UPDATE, latest: `0.49.0-${'a'.repeat(1000)}` },
      { ...SECURITY, advisories: Array.from({ length: 101 }, () => SECURITY.advisories[0]) },
    ]
    for (const status of damaged) expect(storedReleaseStatus(status)).toBeUndefined()
  })

  test('a stored advisory is read back printable, as a fresh one is', () => {
    const read = storedReleaseStatus({
      ...SECURITY,
      advisories: [
        {
          id: 'GHSA-r7q2-4m8x-9vfc',
          severity: 'high',
          summary: 'Cookie\u001b[31m accepted',
          url: 'https://evil.example\u001b[0m',
        },
      ],
    })
    const [advisory] = read?.level === 'security-update' ? read.advisories : []
    expect(advisory?.summary).toBe('Cookie\\x1b[31m accepted')
    expect(advisory?.url).toBe(
      'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc'
    )
  })
})
