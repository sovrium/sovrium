/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { signedOutContext, type CurrentUserContext } from '../tables/row-level-evaluator-service'
import { projectRowRule } from '../tables/row-level-rule-projection-service'
import {
  bucketFileRowRules,
  bucketFileRuleContext,
  bucketFileRuleRecord,
  declaresBucketFileRule,
  folderOfKey,
  permitsBucketFileUnderRule,
} from './bucket-file-rule-service'
import type { Bucket } from './bucket'

const member = (userId: string, role = 'member'): CurrentUserContext => ({
  userId,
  email: `${userId}@claims.example`,
  role,
  isUnrestricted: false,
  assignments: new Map(),
  heldFields: new Map(),
})

const visitor = bucketFileRuleContext(signedOutContext('guest', 'x'))

/** One of Anna's receipts stored at `key`. */
const facts = (key: string) => ({ key, uploadedBy: 'anna', mimeType: 'application/pdf' })

const ownFiles = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } as const

const receipts = (fileRules: NonNullable<Bucket['permissions']>['fileRules']): Bucket =>
  ({
    name: 'receipts',
    permissions: { download: 'authenticated', delete: 'authenticated', fileRules },
  }) as Bucket

describe('folderOfKey', () => {
  test('reads the first segment of a key', () => {
    expect(folderOfKey('receipts/2026-11-taxi.pdf')).toBe('receipts')
    expect(folderOfKey('a/b/c.pdf')).toBe('a')
  })

  test('a key without a slash has no folder', () => {
    expect(folderOfKey('7c2e-taxi.pdf')).toBeUndefined()
  })
})

describe('bucketFileRuleRecord', () => {
  test('presents the four fields a condition reads', () => {
    expect(
      bucketFileRuleRecord({ key: 'u1/taxi.pdf', uploadedBy: 'u1', mimeType: 'application/pdf' })
    ).toEqual({ uploadedBy: 'u1', folder: 'u1', key: 'u1/taxi.pdf', mimeType: 'application/pdf' })
  })
})

describe('permitsBucketFileUnderRule', () => {
  const bucket = receipts({ download: { when: ownFiles }, delete: { when: ownFiles } })
  const annasFile = { key: 'taxi.pdf', uploadedBy: 'anna', mimeType: 'application/pdf' }

  test('admits the uploader and refuses another member', () => {
    expect(permitsBucketFileUnderRule(bucket, 'download', annasFile, member('anna'))).toBe(true)
    expect(permitsBucketFileUnderRule(bucket, 'download', annasFile, member('bruno'))).toBe(false)
  })

  test('an administrator is not narrowed', () => {
    const admin = { ...member('ops', 'admin'), isUnrestricted: true }
    expect(permitsBucketFileUnderRule(bucket, 'delete', annasFile, admin)).toBe(true)
  })

  test('an action with no condition admits', () => {
    expect(permitsBucketFileUnderRule(bucket, 'upload', annasFile, member('bruno'))).toBe(true)
  })

  test('a visitor fails a condition naming the signed-in person', () => {
    expect(permitsBucketFileUnderRule(bucket, 'download', annasFile, visitor)).toBe(false)
  })

  test('a visitor is judged as written by a condition naming no one', () => {
    const pdfs = receipts({
      download: { when: { field: 'mimeType', operator: 'eq', value: 'application/pdf' } },
    })
    expect(permitsBucketFileUnderRule(pdfs, 'download', annasFile, visitor)).toBe(true)
  })

  test('a role in exemptRoles is not narrowed, another role is', () => {
    const portal = receipts({ download: { when: ownFiles, exemptRoles: ['member'] } })
    expect(permitsBucketFileUnderRule(portal, 'download', annasFile, member('emma'))).toBe(true)
    expect(
      permitsBucketFileUnderRule(portal, 'download', annasFile, member('david', 'viewer'))
    ).toBe(false)
  })

  test('a folder condition refuses a key with no folder', () => {
    const folders = receipts({
      upload: { when: { field: 'folder', operator: 'eq', value: '$currentUser.id' } },
    })
    expect(permitsBucketFileUnderRule(folders, 'upload', facts('anna/t.pdf'), member('anna'))).toBe(
      true
    )
    expect(
      permitsBucketFileUnderRule(folders, 'upload', facts('bruno/t.pdf'), member('anna'))
    ).toBe(false)
    expect(permitsBucketFileUnderRule(folders, 'upload', facts('t.pdf'), member('anna'))).toBe(
      false
    )
  })

  test('a file recording no uploader satisfies no comparison, neq included', () => {
    const notMine = receipts({
      delete: { when: { field: 'uploadedBy', operator: 'neq', value: '$currentUser.id' } },
    })
    expect(permitsBucketFileUnderRule(notMine, 'delete', { key: 'x.pdf' }, member('anna'))).toBe(
      false
    )
  })
})

describe('bucketFileRowRules', () => {
  test('maps the actions onto the row-rule operations', () => {
    const rules = bucketFileRowRules(
      receipts({ download: { when: ownFiles }, upload: { when: ownFiles } })
    )
    expect(rules?.read).toBeDefined()
    expect(rules?.create).toBeDefined()
    expect(rules?.delete).toBeUndefined()
  })

  test('a bucket with no conditions has none', () => {
    expect(bucketFileRowRules({ name: 'scratch' } as Bucket)).toBeUndefined()
    expect(declaresBucketFileRule({ name: 'scratch' } as Bucket, 'download')).toBe(false)
  })

  test('the listing projection exempts a listed role and narrows another', () => {
    const rules = bucketFileRowRules(
      receipts({ download: { when: ownFiles, exemptRoles: ['member'] } })
    )
    expect(projectRowRule(rules, 'read', member('emma'))).toEqual({ and: [] })
    expect(projectRowRule(rules, 'read', member('david', 'viewer'))).toEqual({
      or: [{ field: 'uploadedBy', operator: 'equals', value: 'david' }],
    })
  })
})
