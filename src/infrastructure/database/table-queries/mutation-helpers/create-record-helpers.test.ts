/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect, beforeAll, afterAll, mock } from 'bun:test'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { buildInsertClauses } from './create-record-helpers'

// These ask `buildInsertClauses` for PostgreSQL clauses. The SQLite CRUD path
// is covered by `sql/dialect-crud.smoke.test.ts`.

// Prevent mock pollution from crud.test.ts which mocks this module
// This file tests the REAL implementation, not mocks
beforeAll(() => {
  mock.restore()
})

afterAll(() => {
  mock.restore()
})

describe('buildInsertClauses', () => {
  test('builds columns and values for fields', () => {
    const fields = {
      name: 'Test User',
      email: 'test@example.com',
    }

    const result = buildInsertClauses(
      { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
      fields,
      {},
      NO_ENCRYPTED_COLUMNS
    )

    expect(result.columnsClause).toBeDefined()
    expect(result.valuesClause).toBeDefined()
    expect(typeof result.columnsClause).toBe('object')
    expect(typeof result.valuesClause).toBe('object')
  })

  test('handles single field', () => {
    const result = buildInsertClauses(
      { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
      { name: 'Test' },
      {},
      NO_ENCRYPTED_COLUMNS
    )

    expect(result.columnsClause).toBeDefined()
    expect(result.valuesClause).toBeDefined()
  })

  test('leaves out a column whose value is undefined rather than binding nothing', () => {
    const result = buildInsertClauses(
      { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
      { starts_at: undefined },
      {},
      NO_ENCRYPTED_COLUMNS
    )

    expect(result.columnsClause).toBeUndefined()
    expect(result.valuesClause).toBeUndefined()
  })

  describe('SQL injection prevention', () => {
    test('validates column names and throws on invalid characters', () => {
      const validFields = { valid_field: 'value1' }
      expect(() =>
        buildInsertClauses(
          { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
          validFields,
          {},
          NO_ENCRYPTED_COLUMNS
        )
      ).not.toThrow()

      const invalidFields = { 'email; DROP TABLE users;--': 'malicious' }
      expect(() =>
        buildInsertClauses(
          { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
          invalidFields,
          {},
          NO_ENCRYPTED_COLUMNS
        )
      ).toThrow('Invalid column name')
    })
  })
})
