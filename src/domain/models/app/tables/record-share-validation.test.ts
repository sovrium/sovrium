/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRecordSharing } from './record-share-validation'

const budgets = (permissions: Readonly<Record<string, unknown>>) => ({
  name: 'budgets',
  permissions: { read: ['admin', 'member', 'reviewer'], ...permissions },
})

const sheetPage = (share: boolean) => ({
  name: 'budgets',
  components: [{ type: 'sheet', id: 'budget-record', dataSource: { table: 'budgets' }, share }],
})

describe('validateRecordSharing', () => {
  test('refuses a share rule open to visitors without an account', () => {
    expect(validateRecordSharing({ tables: [budgets({ share: 'all' })] })).toBe(
      "Table 'budgets' permissions.share cannot be 'all': a visitor without an account cannot share a record"
    )
  })

  test('refuses a share rule naming someone read does not admit', () => {
    expect(validateRecordSharing({ tables: [budgets({ share: ['member', 'viewer'] })] })).toBe(
      "Table 'budgets' permissions.share names 'viewer', which permissions.read does not admit"
    )
    expect(validateRecordSharing({ tables: [budgets({ share: 'authenticated' })] })).toBe(
      "Table 'budgets' permissions.share names 'authenticated', which permissions.read does not admit"
    )
  })

  test('accepts a share rule within read, and admin always', () => {
    expect(validateRecordSharing({ tables: [budgets({ share: ['admin', 'member'] })] })).toBe(
      undefined
    )
    expect(
      validateRecordSharing({
        tables: [{ name: 't', permissions: { read: 'authenticated', share: 'authenticated' } }],
      })
    ).toBe(undefined)
  })

  test('refuses a sheet drawing Share over a table that declares no share rule', () => {
    expect(validateRecordSharing({ tables: [budgets({})], pages: [sheetPage(true)] })).toBe(
      "Sheet 'budget-record' has share: true, but table 'budgets' declares no permissions.share"
    )
  })

  test('accepts the sheet over a table that shares, and a sheet without the button', () => {
    expect(
      validateRecordSharing({ tables: [budgets({ share: ['member'] })], pages: [sheetPage(true)] })
    ).toBe(undefined)
    expect(validateRecordSharing({ tables: [budgets({})], pages: [sheetPage(false)] })).toBe(
      undefined
    )
  })
})
