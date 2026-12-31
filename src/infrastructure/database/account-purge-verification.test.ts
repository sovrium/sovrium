/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { storedVerificationIdentifier } from '@/infrastructure/auth/better-auth/verification-storage'
import { verificationRowsOf } from './account-purge-verification'
import { dialectOf } from './drizzle/layer'

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = originalDatabaseUrl
  }
})

const flat = (text: string): string => text.replaceAll(/\s+/g, ' ').trim()

describe('verificationRowsOf', () => {
  test('on PostgreSQL every value and prefix is bound', () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/db'
    const dialect = new PgDialect()
    const queries = verificationRowsOf(dialectOf('postgres'), 'user-42', 'Lea@Example.com').map(
      (statement) => dialect.sqlToQuery(statement)
    )

    expect(queries.map((query) => flat(query.sql))).toEqual([
      'DELETE FROM auth.verification WHERE value = $1',
      'DELETE FROM auth.verification WHERE substr("identifier", 1, length($1)) = $2 AND substr("value", 1, length($3)) = $4',
      'DELETE FROM auth.verification WHERE substr("identifier", 1, length($1)) = $2',
      'DELETE FROM auth.verification WHERE identifier IN ($1, $2, $3, $4, $5, $6, $7, $8)',
    ])
    expect(queries.map((query) => query.params)).toEqual([
      ['user-42'],
      ['invitation:', 'invitation:', '{"userId":"user-42",', '{"userId":"user-42",'],
      ['2fa-otp-user-42!', '2fa-otp-user-42!'],
      [
        'lea@example.com',
        'email-verification-otp-lea@example.com',
        'sign-in-otp-lea@example.com',
        'forget-password-otp-lea@example.com',
      ].flatMap((identifier) => [identifier, storedVerificationIdentifier(identifier)]),
    ])
  })

  test('on SQLite it targets the flat auth table', () => {
    delete process.env.DATABASE_URL
    const dialect = new SQLiteDialect()
    const [first] = verificationRowsOf(dialectOf('sqlite'), 'user-42', undefined).map((statement) =>
      dialect.sqlToQuery(statement)
    )

    expect(flat(first?.sql ?? '')).toBe('DELETE FROM auth_verification WHERE value = ?')
  })

  test('without an address, no statement matches by address', () => {
    delete process.env.DATABASE_URL
    expect(verificationRowsOf(dialectOf('postgres'), 'user-42', undefined)).toHaveLength(3)
    expect(verificationRowsOf(dialectOf('postgres'), 'user-42', '')).toHaveLength(3)
  })

  test('an id carrying quote or pattern characters is a bound value, never SQL', () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/db'
    const dialect = new PgDialect()
    const hostile = "%' OR '1'='1"
    const queries = verificationRowsOf(dialectOf('postgres'), hostile, undefined).map((statement) =>
      dialect.sqlToQuery(statement)
    )

    expect(queries.every((query) => !query.sql.includes(' OR '))).toBe(true)
    expect(queries[0]?.params).toEqual([hostile])
  })
})
