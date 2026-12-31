/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { canSignBucketUrl } from './bucket-sign-validation'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'

const app = { name: 'signing' } as App

describe('canSignBucketUrl', () => {
  test('an undeclared sign permission admits an admin only', () => {
    const bucket = { name: 'files' } as Bucket
    expect(canSignBucketUrl(bucket, 'download', { role: 'admin' }, app)).toBe(true)
    expect(canSignBucketUrl(bucket, 'download', { role: 'member' }, app)).toBe(false)
    expect(canSignBucketUrl(bucket, 'download', undefined, app)).toBe(false)
  })

  test('a role list admits its roles and the admin, and reads the operation it is asked', () => {
    const bucket = { name: 'files', permissions: { sign: ['member'] } } as Bucket
    expect(canSignBucketUrl(bucket, 'download', { role: 'member' }, app)).toBe(true)
    expect(canSignBucketUrl(bucket, 'download', { role: 'admin' }, app)).toBe(true)
    expect(canSignBucketUrl(bucket, 'download', { role: 'viewer' }, app)).toBe(false)
    expect(canSignBucketUrl(bucket, 'upload', { role: 'member' }, app)).toBe(false)
  })

  test('a role inside an organisation admits whoever holds it there', () => {
    const bucket = { name: 'files', permissions: { sign: ['organization:owner'] } } as Bucket
    const owner = { role: 'member', held: ['organization:owner', 'organization:member'] }
    expect(canSignBucketUrl(bucket, 'download', owner, app)).toBe(true)
    expect(canSignBucketUrl(bucket, 'download', { role: 'member' }, app)).toBe(false)
  })

  test("only the literal 'all' admits a signed-out caller", () => {
    const open = { name: 'files', permissions: { sign: 'all' } } as Bucket
    const signedIn = { name: 'files', permissions: { sign: 'authenticated' } } as Bucket
    expect(canSignBucketUrl(open, 'download', undefined, app)).toBe(true)
    expect(canSignBucketUrl(signedIn, 'download', undefined, app)).toBe(false)
  })
})
