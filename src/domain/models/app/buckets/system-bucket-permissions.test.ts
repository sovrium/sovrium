/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BUCKET_FILE_ACTIONS } from './permissions'
import { deriveSystemBucketPermissions } from './system-bucket-permissions'
import type { Bucket } from './bucket'

/**
 * Unit coverage for the rule that stops the built-in `system` bucket
 * out-ranking a declared one. The end-to-end proof is
 * the buckets perm specs; this file pins the lattice decisions that are
 * cheap here and expensive over HTTP — which rungs tighten, which deliberately
 * do not, and what a multi-bucket disagreement resolves to.
 */

const bucket = (name: string, permissions?: Bucket['permissions']): Bucket =>
  (permissions === undefined ? { name } : { name, permissions }) as Bucket

describe('deriveSystemBucketPermissions', () => {
  test('returns undefined when the app declares no buckets at all', () => {
    // The compatibility case the system bucket exists for: nothing declared,
    // so nothing can be out-ranked and the posture must not change.
    expect(deriveSystemBucketPermissions(undefined)).toBeUndefined()
    expect(deriveSystemBucketPermissions([])).toBeUndefined()
  })

  test('returns undefined when declared buckets state no role array', () => {
    // A bucket with no permissions block is exactly as permissive as the
    // system one, so it must leave it alone — this is what keeps anonymous
    // form uploads working on a no-auth app that declares a bucket
    expect(deriveSystemBucketPermissions([bucket('vault')])).toBeUndefined()
    expect(
      deriveSystemBucketPermissions([bucket('open', { upload: 'all', download: 'all' })])
    ).toBeUndefined()
  })

  test("'authenticated' does not tighten the system bucket", () => {
    // Same rung as undeclared on an auth-enabled app; on a no-auth app it would
    // deny everyone, since no session can exist there. Excluded on purpose.
    expect(
      deriveSystemBucketPermissions([bucket('docs', { download: 'authenticated' })])
    ).toBeUndefined()
  })

  test('a declared role array propagates to the system bucket', () => {
    expect(deriveSystemBucketPermissions([bucket('invoices', { delete: ['admin'] })])).toEqual({
      delete: ['admin'],
    })
  })

  test('only the actions a role array names are tightened', () => {
    // `upload` stays undeclared so the fallback keeps working for the actions
    // nobody restricted.
    const derived = deriveSystemBucketPermissions([
      bucket('ledger', { download: ['admin'], upload: 'authenticated' }),
    ])
    expect(derived).toEqual({ download: ['admin'] })
    expect(derived?.upload).toBeUndefined()
  })

  test('several role arrays for one action resolve to their intersection', () => {
    // The object behind a flat key may belong to either bucket, so the system
    // bucket has to satisfy both at once.
    expect(
      deriveSystemBucketPermissions([
        bucket('a', { download: ['admin', 'editor'] }),
        bucket('b', { download: ['editor', 'viewer'] }),
      ])
    ).toEqual({ download: ['editor'] })
  })

  test('a disjoint intersection is empty, not a fallback to the loosest list', () => {
    // Fail closed: no role matches, and only the `admin` override still passes.
    // The alternative — picking one list — would grant a role that one of the
    // declared buckets refuses.
    expect(
      deriveSystemBucketPermissions([
        bucket('a', { delete: ['admin'] }),
        bucket('b', { delete: ['editor'] }),
      ])
    ).toEqual({ delete: [] })
  })

  test('a bucket declaring nothing does not loosen a sibling role array', () => {
    // Strictest wins: an undeclared action is looser, so it must not dilute the
    // restriction its sibling states.
    expect(
      deriveSystemBucketPermissions([bucket('open'), bucket('closed', { delete: ['admin'] })])
    ).toEqual({ delete: ['admin'] })
  })

  test('signing actions are never inherited', () => {
    // An undeclared `sign` is admin-only, so propagating `sign: ['member']`
    // would LOOSEN the system bucket — the inversion this function exists to
    // prevent. Asserted through the derived action list so a newly classified
    // signing action cannot silently join.
    expect(BUCKET_FILE_ACTIONS).not.toContain('sign')
    expect(BUCKET_FILE_ACTIONS).not.toContain('signUpload')
    expect(
      deriveSystemBucketPermissions([
        bucket('signed', { sign: ['member'], signUpload: ['member'] }),
      ])
    ).toBeUndefined()
  })

  test('every file action is reachable by the rule', () => {
    // Guards against a file action being added to the schema and quietly left
    // out of the tightening — the omission failure BUCKET_ACTION_KIND exists to
    // make impossible at the type level, asserted here at runtime too.
    const derived = deriveSystemBucketPermissions([
      bucket('all-actions', { upload: ['admin'], download: ['admin'], delete: ['admin'] }),
    ])
    for (const action of BUCKET_FILE_ACTIONS) {
      expect(derived?.[action]).toEqual(['admin'])
    }
  })
})
