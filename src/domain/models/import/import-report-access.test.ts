/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  importAuthSectionSchema,
  importBucketsSectionSchema,
  importPermissionsSectionSchema,
} from './import-report-access'

const decode =
  <S extends Schema.Top>(schema: S) =>
  (value: unknown): string =>
    Schema.decodeUnknownResult(schema as never, { onExcessProperty: 'error' })(value)._tag

describe('importPermissionsSectionSchema', () => {
  const closedTable = {
    table: 'audit_events',
    source: 'audit_events',
    rowSecurity: 'disabled',
    operations: [
      { operation: 'read', outcome: 'closed' },
      { operation: 'create', outcome: 'closed' },
      { operation: 'update', outcome: 'closed' },
      { operation: 'delete', outcome: 'closed' },
    ],
    policies: [],
  }

  test('decodes a table closed because row-level security was off', () => {
    expect(decode(importPermissionsSectionSchema)({ tables: [closedTable] })).toBe('Success')
  })

  test('refuses a grant other than all or authenticated', () => {
    const bad = {
      ...closedTable,
      operations: [{ operation: 'read', outcome: 'translated', grant: 'anon' }],
    }
    expect(decode(importPermissionsSectionSchema)({ tables: [bad] })).toBe('Failure')
  })
})

describe('importAuthSectionSchema', () => {
  const auth = {
    accounts: 2,
    invitations: 1,
    skipped: [{ reason: 'no-email', count: 1 }],
    passwords: 'not-imported',
    message: 'No password was carried over: each person sets one by resetting it.',
  }

  test('decodes accounts, invitations and skipped accounts', () => {
    expect(decode(importAuthSectionSchema)(auth)).toBe('Success')
  })

  test('refuses a skip reason outside the three', () => {
    const bad = { ...auth, skipped: [{ reason: 'banned', count: 1 }] }
    expect(decode(importAuthSectionSchema)(bad)).toBe('Failure')
  })
})

describe('importBucketsSectionSchema', () => {
  test('decodes a bucket with its files and the storage policies left untranslated', () => {
    expect(
      decode(importBucketsSectionSchema)({
        created: [{ name: 'invoices', source: 'invoices', public: false, files: 1, skipped: 0 }],
        storagePolicies: [],
      })
    ).toBe('Success')
  })

  test('refuses a negative file count', () => {
    expect(
      decode(importBucketsSectionSchema)({
        created: [{ name: 'invoices', source: 'invoices', public: false, files: -1, skipped: 0 }],
        storagePolicies: [],
      })
    ).toBe('Failure')
  })
})
