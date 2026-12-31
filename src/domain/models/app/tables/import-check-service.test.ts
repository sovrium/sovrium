/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isImportCheck } from './import-check-service'

describe('isImportCheck', () => {
  test('names the two questions asked before an import, never the import nor another method', () => {
    expect(isImportCheck('POST', '/api/tables/contacts/records/import/check')).toBe(true)
    expect(isImportCheck('post', '/api/tables/3/records/import/check')).toBe(true)
    expect(isImportCheck('POST', '/api/tables/contacts/records/import/columns')).toBe(true)
    expect(isImportCheck('POST', '/api/tables/contacts/records/import')).toBe(false)
    expect(isImportCheck('GET', '/api/tables/contacts/records/import/check')).toBe(false)
    expect(isImportCheck('POST', '/api/tables/contacts/records/import/check/more')).toBe(false)
  })
})
