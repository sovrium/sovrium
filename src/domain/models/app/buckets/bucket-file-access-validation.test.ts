/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  bucketPermissionNeedsRole,
  isPublicBucketFile,
  isSharedCacheableBucket,
  permitsBucketFileAction,
  permitsBucketFileDelete,
  permitsBucketFileRead,
} from './bucket-file-access-validation'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'

const app = { name: 'staff-office' } as App

describe('bucketPermissionNeedsRole', () => {
  test('only a role list reads the role', () => {
    expect(bucketPermissionNeedsRole(['admin'])).toBe(true)
    expect(bucketPermissionNeedsRole('all')).toBe(false)
    expect(bucketPermissionNeedsRole('authenticated')).toBe(false)
    expect(bucketPermissionNeedsRole(undefined)).toBe(false)
  })
})

describe('permitsBucketFileAction', () => {
  test('an undeclared permission follows the grant the action gets by default', () => {
    expect(permitsBucketFileAction(undefined, {}, { undeclaredGrant: true, app })).toBe(true)
    expect(permitsBucketFileAction(undefined, {}, { undeclaredGrant: false, app })).toBe(false)
  })

  test('a role list admits its roles and the admin, never an unresolved role', () => {
    expect(
      permitsBucketFileAction(['member'], { role: 'member' }, { undeclaredGrant: true, app })
    ).toBe(true)
    expect(
      permitsBucketFileAction(['member'], { role: 'admin' }, { undeclaredGrant: true, app })
    ).toBe(true)
    expect(
      permitsBucketFileAction(['member'], { role: 'viewer' }, { undeclaredGrant: true, app })
    ).toBe(false)
    expect(permitsBucketFileAction(['member'], {}, { undeclaredGrant: true, app })).toBe(false)
  })

  test('nobody signed in passes only `all`', () => {
    expect(permitsBucketFileAction('all', undefined, { undeclaredGrant: false, app })).toBe(true)
    expect(
      permitsBucketFileAction('authenticated', undefined, { undeclaredGrant: false, app })
    ).toBe(false)
    expect(permitsBucketFileAction(['member'], undefined, { undeclaredGrant: false, app })).toBe(
      false
    )
  })
})

describe('isPublicBucketFile', () => {
  test('a public bucket, or a key marked public, is public', () => {
    const payroll = { name: 'payroll', public: false } as Bucket
    expect(isPublicBucketFile({ name: 'logos', public: true } as Bucket, false)).toBe(true)
    expect(isPublicBucketFile(payroll, true)).toBe(true)
    expect(isPublicBucketFile(payroll, false)).toBe(false)
  })
})

describe('permitsBucketFileRead', () => {
  const payroll = { name: 'payroll', public: false, permissions: { download: ['admin'] } } as Bucket
  const rota = { name: 'rota', public: false } as Bucket
  const input = { app, keyIsPublic: false }

  test('a declared download admits its roles and the admin only', () => {
    expect(permitsBucketFileRead(payroll, { role: 'admin' }, input)).toBe(true)
    expect(permitsBucketFileRead(payroll, { role: 'member' }, input)).toBe(false)
  })

  test('an undeclared download asks for a session', () => {
    expect(permitsBucketFileRead(rota, { role: 'member' }, input)).toBe(true)
    expect(permitsBucketFileRead(rota, undefined, input)).toBe(false)
  })

  test('a public bucket or a public key skips the download permission', () => {
    const open = { ...payroll, public: true } as Bucket
    expect(permitsBucketFileRead(open, undefined, input)).toBe(true)
    expect(permitsBucketFileRead(payroll, undefined, { app, keyIsPublic: true })).toBe(true)
  })
})

describe('permitsBucketFileDelete', () => {
  const archive = { name: 'archive', public: false, permissions: { delete: ['admin'] } } as Bucket
  const exports = {
    name: 'exports',
    public: true,
    permissions: { delete: 'authenticated' },
  } as Bucket
  const rota = { name: 'rota', public: true } as Bucket
  const withAuth = { ...app, auth: { strategies: [{ type: 'emailAndPassword' }] } } as App

  test('a declared delete admits its roles and the admin only, whatever download says', () => {
    expect(permitsBucketFileDelete(archive, { role: 'admin' }, { app })).toBe(true)
    expect(permitsBucketFileDelete(archive, { role: 'member' }, { app })).toBe(false)
    expect(permitsBucketFileDelete(exports, { role: 'member' }, { app })).toBe(true)
    expect(permitsBucketFileDelete(exports, undefined, { app })).toBe(false)
  })

  test('an undeclared delete asks for a session, and public confers no write with sign-in', () => {
    expect(permitsBucketFileDelete(rota, { role: 'member' }, { app: withAuth })).toBe(true)
    expect(permitsBucketFileDelete(rota, undefined, { app: withAuth })).toBe(false)
  })

  test('on an app without sign-in, an undeclared delete admits no visitor, public or not', () => {
    expect(permitsBucketFileDelete(rota, undefined, { app })).toBe(false)
    expect(permitsBucketFileDelete({ ...rota, public: false }, undefined, { app })).toBe(false)
  })

  test('on an app without sign-in, only a declared delete all lets a visitor delete', () => {
    const dropBox = { name: 'drop-box', public: true, permissions: { delete: 'all' } } as Bucket
    expect(permitsBucketFileDelete(dropBox, undefined, { app })).toBe(true)
    expect(permitsBucketFileDelete(exports, undefined, { app })).toBe(false)
    expect(permitsBucketFileDelete(archive, undefined, { app })).toBe(false)
  })

  test('the built-in system bucket of an app without sign-in admits no visitor delete', () => {
    const system = { name: 'system', public: true } as Bucket
    const tightened = { ...system, permissions: { delete: ['admin'] } } as Bucket
    expect(permitsBucketFileDelete(system, undefined, { app })).toBe(false)
    expect(permitsBucketFileDelete(tightened, undefined, { app })).toBe(false)
  })
})

describe('isSharedCacheableBucket', () => {
  test('a public bucket, or one anyone may download from, may be kept by a shared cache', () => {
    expect(isSharedCacheableBucket({ name: 'gallery', public: true } as Bucket)).toBe(true)
    expect(
      isSharedCacheableBucket({ name: 'press', permissions: { download: 'all' } } as Bucket)
    ).toBe(true)
  })

  test('a bucket open to all but judging each file by a condition may not', () => {
    expect(
      isSharedCacheableBucket({
        name: 'drafts',
        permissions: {
          download: 'all',
          fileRules: {
            download: { when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } },
          },
        },
      } as Bucket)
    ).toBe(false)
  })

  test('a bucket that checks who reads its files may not', () => {
    expect(isSharedCacheableBucket({ name: 'system' } as Bucket)).toBe(false)
    expect(
      isSharedCacheableBucket({
        name: 'contracts',
        permissions: { download: 'authenticated' },
      } as Bucket)
    ).toBe(false)
    expect(
      isSharedCacheableBucket({ name: 'hr', permissions: { download: ['admin'] } } as Bucket)
    ).toBe(false)
  })
})
