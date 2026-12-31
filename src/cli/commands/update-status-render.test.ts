/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeReleaseStatus,
  networkDisabledStatus,
  type AdvisoriesRead,
  type LatestVersionLookup,
} from '@/domain/kernel/identity/release-status'
import { buildReleaseStatusDocument, renderReleaseStatusJson } from './update-status-render'
import type { ReleaseStatusAnswer } from '@/infrastructure/egress/release-status-reads'

const PUBLISHED = {
  ghsa_id: 'GHSA-r7q2-4m8x-9vfc',
  html_url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
  summary: 'Session cookie accepted after sign-out',
  severity: 'high',
  state: 'published',
  vulnerabilities: [
    {
      package: { name: 'sovrium' },
      vulnerable_version_range: '<= 0.50.0',
      patched_versions: '0.51.0',
    },
  ],
}

const latest = (version: string) => ({ kind: 'ok', version, via: 'api' }) as const
const HTTP_502 = { kind: 'http', status: 502 } as const

/** What a check of 0.50.0 comes to from these two reads. */
const answer = (
  newest: LatestVersionLookup,
  advisories: AdvisoriesRead = { kind: 'ok', advisories: [] }
): ReleaseStatusAnswer => ({
  status: computeReleaseStatus({ current: '0.50.0', latest: newest, advisories }),
  latest: newest.kind === 'ok' ? newest.version : undefined,
  listed: advisories.kind === 'ok' ? advisories.advisories : [],
})

const HEAD = { format: 'sovrium-release-status', schemaVersion: 1, current: '0.50.0' } as const

describe('buildReleaseStatusDocument', () => {
  test('advisories read with none applying are an empty list', () => {
    expect(buildReleaseStatusDocument(answer(latest('0.50.0')))).toEqual({
      ...HEAD,
      status: 'up-to-date',
      latest: '0.50.0',
      advisories: [],
      failure: null,
    })
    expect(buildReleaseStatusDocument(answer(latest('0.51.0')))).toMatchObject({
      status: 'update-available',
      advisories: [],
      failure: null,
    })
  })

  test('a covering advisory says whether the version compared with fixes it', () => {
    const listed = { kind: 'ok', advisories: [PUBLISHED] } as const
    const fixed = buildReleaseStatusDocument(answer(latest('0.51.0'), listed))
    expect(fixed).toEqual({
      ...HEAD,
      status: 'security-update',
      latest: '0.51.0',
      advisories: [
        {
          id: 'GHSA-r7q2-4m8x-9vfc',
          severity: 'high',
          summary: 'Session cookie accepted after sign-out',
          url: PUBLISHED.html_url,
          fixedIn: '0.51.0',
          fixedByLatest: true,
        },
      ],
      failure: null,
    })
    const unfixed = {
      ...PUBLISHED,
      vulnerabilities: PUBLISHED.vulnerabilities.map((entry) => ({
        ...entry,
        patched_versions: null,
      })),
    }
    const open = { kind: 'ok', advisories: [unfixed] } as const
    expect(buildReleaseStatusDocument(answer(latest('0.51.0'), open)).advisories).toMatchObject([
      { fixedIn: null, fixedByLatest: false },
    ])
  })

  test('advisories that were not read are null, with the read that failed', () => {
    const failure = { read: 'advisories', message: 'the API answered HTTP 502' } as const
    expect(buildReleaseStatusDocument(answer(latest('0.51.0'), HTTP_502))).toEqual({
      ...HEAD,
      status: 'update-available',
      latest: '0.51.0',
      advisories: null,
      failure,
    })
    expect(buildReleaseStatusDocument(answer(latest('0.50.0'), HTTP_502))).toEqual({
      ...HEAD,
      status: 'unknown',
      latest: '0.50.0',
      advisories: null,
      failure,
    })
  })

  test('an unread newest release is named first, and no version is claimed', () => {
    expect(buildReleaseStatusDocument(answer(HTTP_502, HTTP_502))).toMatchObject({
      status: 'unknown',
      latest: null,
      advisories: null,
      failure: { read: 'latest', message: 'the API answered HTTP 502' },
    })
  })

  test('a disabled network keeps the version that was given', () => {
    const status = networkDisabledStatus('0.50.0')
    expect(buildReleaseStatusDocument({ status, latest: '0.51.0', listed: [] })).toEqual({
      ...HEAD,
      status: 'unknown',
      latest: '0.51.0',
      advisories: null,
      failure: { read: 'network', message: 'network access is disabled' },
    })
  })
})

test('the output is the document, its keys in order, and a closing newline', () => {
  const text = renderReleaseStatusJson(answer(latest('0.51.0')))
  expect(text.endsWith('}\n')).toBe(true)
  expect(Object.keys(JSON.parse(text))).toEqual([
    'format',
    'schemaVersion',
    'status',
    'current',
    'latest',
    'advisories',
    'failure',
  ])
})
