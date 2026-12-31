/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import { users, sessions, accounts, verifications, twoFactors } from './schema'

/** Each foreign key as `[columns, referenced table, referenced columns, onDelete]`. */
const foreignKeys = (table: PgTable) =>
  getTableConfig(table).foreignKeys.map((fk) => {
    const ref = fk.reference()
    return [
      ref.columns.map((c) => c.name),
      getTableConfig(ref.foreignTable).name,
      ref.foreignColumns.map((c) => c.name),
      fk.onDelete,
    ]
  })

/** Each index as `[name, unique, columns]`. */
const indexes = (table: PgTable) =>
  getTableConfig(table).indexes.map((index) => [
    index.config.name,
    index.config.unique,
    index.config.columns.map((c) => ('name' in c ? c.name : '?')),
  ])

describe('the auth schema isolates Better Auth tables', () => {
  test('every table lives in the dedicated `auth` schema under its Better Auth name', () => {
    // Schema isolation is what keeps an app table called `user` or `session`
    // from colliding with the authentication tables.
    expect(
      [users, sessions, accounts, verifications, twoFactors].map((t) => {
        const config = getTableConfig(t)
        return `${config.schema}.${config.name}`
      })
    ).toEqual(['auth.user', 'auth.session', 'auth.account', 'auth.verification', 'auth.two_factor'])
  })
})

describe('users table', () => {
  test('email is required and unique; email_verified defaults to false', () => {
    expect(users.email.notNull).toBe(true)
    expect(users.email.isUnique).toBe(true)
    expect(users.emailVerified.name).toBe('email_verified')
    expect(users.emailVerified.notNull).toBe(true)
    expect(users.emailVerified.default).toBe(false)
  })

  test('carries the nullable interface-language column', () => {
    // The column backs the per-account language preference. Nullable because
    // "has chosen nothing" is the common state, and is what leaves the
    // browser's remembered preference — then the app default — deciding.
    expect(users.language.notNull).toBe(false)
  })

  test('both notification switches are on unless the account turns them off', () => {
    expect(users.notifyAutomationAlerts.default).toBe(true)
    expect(users.notifyWeeklyDigest.default).toBe(true)
  })
})

describe('tables owned by a user are erased with it', () => {
  // GDPR erasure hard-deletes the user row; every dependent row must go with
  // it through ON DELETE CASCADE rather than be left orphaned.
  test.each([
    ['session', sessions],
    ['account', accounts],
    ['two_factor', twoFactors],
  ] as const)('%s.user_id cascades from user.id', (_name, table) => {
    expect(foreignKeys(table)).toEqual([[['user_id'], 'user', ['id'], 'cascade']])
  })

  test('verification rows reference no user — they are keyed by identifier', () => {
    expect(foreignKeys(verifications)).toEqual([])
    expect(indexes(verifications)).toEqual([['verification_identifier_idx', false, ['identifier']]])
  })
})

describe('session and account lookups', () => {
  test('a session token is unique and sessions are indexed by user', () => {
    expect(sessions.token.isUnique).toBe(true)
    expect(sessions.token.notNull).toBe(true)
    expect(indexes(sessions)).toEqual([['session_userId_idx', false, ['user_id']]])
  })

  test('an account is unique per (issuer, account_id)', () => {
    expect(indexes(accounts)).toContainEqual([
      'account_issuer_accountId_uidx',
      true,
      ['issuer', 'account_id'],
    ])
  })
})
