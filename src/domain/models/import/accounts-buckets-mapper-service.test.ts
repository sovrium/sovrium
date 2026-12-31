/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { authSectionOf, bucketNameOf, planBuckets } from './accounts-buckets-mapper-service'
import type { CanonicalBase } from './canonical-base'

const ASSET = `assets/${'b'.repeat(64)}.pdf`

const BASE: CanonicalBase = {
  tool: 'supabase',
  sourceId: 'supabase',
  name: 'Supabase',
  tables: [],
  users: [
    { email: 'leo@tasks.example', name: 'Léo Martin', state: 'unclaimed' },
    { email: 'maya@tasks.example', name: 'Maya Chen', state: 'unclaimed' },
    { email: 'nora@tasks.example', name: 'nora', state: 'invited' },
  ],
  skippedUsers: [{ reason: 'anonymous', count: 1 }],
  buckets: [
    {
      sourceId: 'Invoices 2026',
      name: 'Invoices 2026',
      public: false,
      maxFileSize: 1024,
      objects: [
        { path: '2026/INV-0042.pdf', asset: ASSET },
        { path: '../escape.pdf', asset: ASSET },
        { path: 'not-downloaded.pdf' },
      ],
    },
  ],
  neverImportable: [],
}

describe('authSectionOf', () => {
  test('counts the accounts and the invitations, and says no password came across', () => {
    const section = authSectionOf(BASE)
    expect(section).toMatchObject({
      accounts: 2,
      invitations: 1,
      skipped: [{ reason: 'anonymous', count: 1 }],
      passwords: 'not-imported',
    })
    expect(section?.message).toMatch(/no password/i)
    expect(section?.message).toMatch(/2 accounts/)
  })

  test('is absent for a source with no accounts of its own', () => {
    const { skippedUsers: _skipped, ...withoutAccounts } = BASE
    expect(authSectionOf(withoutAccounts)).toBeUndefined()
  })
})

describe('bucketNameOf', () => {
  test('makes a Sovrium bucket name: lower case, hyphens, a letter first', () => {
    expect(bucketNameOf('avatars')).toBe('avatars')
    expect(bucketNameOf('Invoices 2026')).toBe('invoices-2026')
    expect(bucketNameOf('2026_files')).toBe('bucket-2026-files')
    expect(bucketNameOf('system')).toBe('system-import')
    expect(bucketNameOf('x'.repeat(80))).toHaveLength(63)
  })
})

describe('planBuckets', () => {
  test('writes one entry per bucket with its settings, and each downloaded file at its path', () => {
    const plan = planBuckets(BASE, ['Owners upload'])
    expect(plan?.entries).toEqual([{ name: 'invoices-2026', public: false, maxFileSize: 1024 }])
    expect(plan?.files).toEqual([
      { from: ASSET, bucket: 'invoices-2026', path: '2026/INV-0042.pdf' },
    ])
    expect(plan?.section).toEqual({
      created: [
        { name: 'invoices-2026', source: 'Invoices 2026', public: false, files: 1, skipped: 2 },
      ],
      storagePolicies: ['Owners upload'],
    })
  })

  test('is absent for a source with no buckets', () => {
    const { buckets: _buckets, ...withoutBuckets } = BASE
    expect(planBuckets(withoutBuckets, [])).toBeUndefined()
  })
})
