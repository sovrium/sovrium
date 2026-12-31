/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Effect } from 'effect'
import { readLiveOwner } from './live-owner-address'

const state = { dir: '' }

const dbPath = (): string => join(state.dir, 'accounts.db')

const owner = async () => Effect.runPromise(readLiveOwner({ dialect: 'sqlite', path: dbPath() }))

const withAccounts = (rows: readonly string[]): void => {
  const db = new Database(dbPath())
  db.run(
    'CREATE TABLE auth_user (id TEXT PRIMARY KEY, email TEXT, role TEXT, banned INTEGER, type TEXT, created_at INTEGER)'
  )
  rows.forEach((row) => db.run(`INSERT INTO auth_user VALUES (${row})`))
  db.close()
}

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-owner-unit-'))
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('readLiveOwner', () => {
  test('is the oldest administrator, whoever joined first', async () => {
    withAccounts([
      "'a', 'late@studio.example', 'admin', 0, NULL, 30",
      "'b', 'first@studio.example', 'admin', NULL, NULL, 20",
      "'c', 'member@studio.example', 'member', 0, NULL, 10",
    ])
    expect(await owner()).toEqual({ kind: 'address', address: 'first@studio.example' })
  })

  test('is never an account shut out, nor an agent of the app', async () => {
    withAccounts([
      "'a', 'out@studio.example', 'admin', 1, NULL, 10",
      "'b', 'agent@studio.example', 'admin', 0, 'agent', 20",
    ])
    expect(await owner()).toEqual({ kind: 'none' })
  })

  test('is nobody without a database, without accounts, or without an administrator', async () => {
    expect(await owner()).toEqual({ kind: 'none' })
    new Database(dbPath()).run('CREATE TABLE clients (id INTEGER)')
    expect(await owner()).toEqual({ kind: 'none' })
    withAccounts(["'c', 'member@studio.example', 'member', 0, NULL, 10"])
    expect(await owner()).toEqual({ kind: 'none' })
  })

  test('is unknown, not nobody, when the accounts cannot be read, and no address is logged', async () => {
    const warned = spyOn(console, 'warn').mockImplementation(() => undefined)
    await Bun.write(dbPath(), 'not a database at all, long enough to be read as a header by SQLite')
    expect(await owner()).toEqual({ kind: 'unknown' })
    warned.mockRestore()
  })
})
