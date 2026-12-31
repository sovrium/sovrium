/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { Effect } from 'effect'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { makeAuthHookPolicies } from '@/infrastructure/server/auth-hook-policies'
import { createAuthInstance } from './auth'
import type { Auth } from '@/domain/models/app/auth'

/**
 * End-to-end SQLite smoke test for the **dialect-aware Better Auth
 * adapter**.
 *
 * `createAuthInstance()` wires Better Auth's `drizzleAdapter` against the
 * active database dialect. An adapter hard-coded to `provider: 'pg'` with the
 * pg-core auth schema map cannot authenticate anyone on SQLite. This test is
 * the proof the dialect-aware adapter works:
 *
 *   1. opens a real temp-file SQLite database,
 *   2. applies the Drizzle SQLite migration set (creating `auth_user`,
 *      `auth_session`, `auth_account`, … the adapter reads/writes),
 *   3. builds the auth instance via `createAuthInstance()`,
 *   4. drives a full email/password sign-up + sign-in through the Better Auth
 *      API,
 *   5. asserts a user row landed in `auth_user`, an account row in
 *      `auth_account`, and a session token was returned.
 *
 * With `DATABASE_URL=file:<temp file>`, `parseDatabaseDialectConfig()`
 * resolves to the SQLite dialect, so
 * `buildAuthDatabaseAdapter()` selects `provider: 'sqlite'` and the sqlite-core
 * auth schema map. The memoised client resolves to the `bun-sqlite` Drizzle client
 * over the same file.
 */

let priorDatabaseUrl: string | undefined
let priorAuthSecret: string | undefined
let tempDir: string
let dbPath: string

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  priorAuthSecret = process.env.AUTH_SECRET
  // Force the SQLite dialect via a file: DATABASE_URL at a dedicated temp file.
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-auth-sqlite-'))
  dbPath = join(tempDir, 'auth-smoke.db')
  process.env.DATABASE_URL = `file:${dbPath}`
  // Better Auth requires a secret for password hashing / session signing.
  process.env.AUTH_SECRET = randomBytes(32).toString('hex')
  // The memoised client memoizes its client on the FIRST `getDb()` call across the
  // whole Bun test process. An earlier test (e.g. server.test.ts starting a
  // server) freezes that memo to the default-path SQLite client, so without
  // resetting it createAuthInstance() below would write to the wrong database
  // and this test's direct read of `dbPath` would see 0 rows. Drop the memo so
  // the next `getDb()` re-resolves against the DATABASE_URL set above.
  resetDbCache()
})

afterAll(() => {
  if (priorDatabaseUrl !== undefined) {
    process.env.DATABASE_URL = priorDatabaseUrl
  } else {
    delete process.env.DATABASE_URL
  }
  if (priorAuthSecret !== undefined) {
    process.env.AUTH_SECRET = priorAuthSecret
  } else {
    delete process.env.AUTH_SECRET
  }
  rmSync(tempDir, { recursive: true, force: true })
  // Restore isolation for subsequent test files: drop the memoized client that
  // now points at the just-deleted temp file so the next `getDb()` re-resolves
  // against the restored DATABASE_URL.
  resetDbCache()
})

/** Minimal auth config enabling the email/password strategy, sign-up open. */
const authConfig: Auth = {
  allowSignUp: true,
  strategies: [{ type: 'emailAndPassword' }],
} as Auth

/** Count rows of a SQLite table by a single equality predicate. */
const countWhere = (db: Readonly<Database>, table: string, column: string, value: string): number =>
  (db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(value) as { n: number }).n

describe('better-auth — SQLite provider smoke test', () => {
  test('sign-up + sign-in work on a real SQLite database', async () => {
    // 1. Apply the Drizzle SQLite migration set — creates the auth_* tables the
    //    adapter reads/writes (auth_user, auth_session, auth_account, …).
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))

    // 2. Build the auth instance. With DATABASE_URL=file:<temp file>,
    //    buildAuthDatabaseAdapter() resolves the SQLite dialect and constructs
    //    drizzleAdapter(db, { provider: 'sqlite', schema: <sqlite auth map> }).
    const database = unownedDatabase()
    const auth = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })

    const email = `sqlite-smoke-${randomBytes(6).toString('hex')}@example.com`
    const password = randomBytes(16).toString('hex') // 32-char strong password
    const name = 'SQLite Smoke User'

    // 3. SIGN-UP via the Better Auth API — exercises the adapter's create path
    //    against auth_user + auth_account.
    const signUpResult = await auth.api.signUpEmail({
      body: { email, password, name },
    })
    expect(signUpResult.user.email).toBe(email)
    expect(signUpResult.user.name).toBe(name)
    expect(signUpResult.user.id).toBeTruthy()

    // 4. SIGN-IN via the Better Auth API — exercises the adapter's read path
    //    (password verification reads the auth_account row) and session create.
    const signInResult = await auth.api.signInEmail({
      body: { email, password },
    })
    expect(signInResult.user.email).toBe(email)
    expect(signInResult.token).toBeTruthy()

    // 5. Inspect the SQLite database directly: a user, an account (holding the
    //    password hash), and at least one session must have landed.
    const db = new Database(dbPath, { readonly: true })
    try {
      expect(countWhere(db, 'auth_user', 'email', email)).toBe(1)

      const userId = String(signUpResult.user.id)
      // The email/password account row carries the hashed credential.
      expect(countWhere(db, 'auth_account', 'user_id', userId)).toBeGreaterThanOrEqual(1)
      // sign-up auto-creates a session; sign-in creates another.
      expect(countWhere(db, 'auth_session', 'user_id', userId)).toBeGreaterThanOrEqual(1)
    } finally {
      db.close()
    }
  })
})
