/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect } from 'effect'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import { challengeStandingOn, insertChallengeOn } from './signature-challenge-queries'
import type { PortableDb } from './drizzle/db'

/**
 * A signer's code standing on a real SQLite database, migrated by the real
 * migrations: a code whose delivery failed is recorded expired at birth, and
 * dates her cooldown without spending one of her codes.
 */

const dialect = dialectOf('sqlite')
const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-codes-'))
let sqlite: BunSqlite
let db: PortableDb

beforeAll(async () => {
  const path = join(dir, 'codes.db')
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  sqlite = new BunSqlite(path)
  db = drizzle({ client: sqlite }) as unknown as PortableDb
})

afterAll(() => {
  sqlite?.close()
  rmSync(dir, { recursive: true, force: true })
})

const SIGNER = 'signer-1'
const VALIDITY_MS = 10 * 60 * 1000

const issue = (id: string, nowMs: number, expiresAtMs: number) =>
  insertChallengeOn(db as never, dialect, {
    ...{ id, signerId: SIGNER, channel: 'sms', codeHmac: 'f'.repeat(64) },
    ...{ documentHash: 'a'.repeat(64), nowMs, expiresAtMs },
  })

const standing = async () => {
  const [row] = await challengeStandingOn(db as never, dialect, {
    signerId: SIGNER,
    channel: 'sms',
  })
  return { issued: Number(row?.['issued']), lastIssuedAt: Number(row?.['last_issued_at']) }
}

describe('the code standing of a signer', () => {
  test('counts no code before the first one', async () => {
    expect((await standing()).issued).toBe(0)
  })

  test('counts a delivered code, and dates the cooldown from it', async () => {
    await issue('code-1', 1000, 1000 + VALIDITY_MS)
    expect(await standing()).toEqual({ issued: 1, lastIssuedAt: 1000 })
  })

  test('does not count a code whose delivery failed, but dates the cooldown from it', async () => {
    await issue('code-2', 90_000, 90_000)
    expect(await standing()).toEqual({ issued: 1, lastIssuedAt: 90_000 })
  })
})
