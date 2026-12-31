/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { DatabaseEnvSchema } from './database'

describe('DatabaseEnvSchema', () => {
  test('should accept valid PostgreSQL connection string', () => {
    const config = { databaseUrl: 'postgresql://user:pass@localhost:5432/mydb' }
    const result = Schema.decodeSync(DatabaseEnvSchema)(config)
    expect(result.databaseUrl).toBe('postgresql://user:pass@localhost:5432/mydb')
  })

  test('should accept undefined databaseUrl (optional)', () => {
    const config = {}
    const result = Schema.decodeSync(DatabaseEnvSchema)(config)
    expect(result.databaseUrl).toBeUndefined()
  })

  test('should reject non-PostgreSQL connection string', () => {
    const config = { databaseUrl: 'mysql://user:pass@localhost:3306/mydb' }
    expect(() => Schema.decodeSync(DatabaseEnvSchema)(config)).toThrow()
  })

  test('should reject empty string', () => {
    const config = { databaseUrl: '' }
    expect(() => Schema.decodeSync(DatabaseEnvSchema)(config)).toThrow()
  })
})
