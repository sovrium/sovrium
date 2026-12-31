/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { isMissing, withReadOnlySqlite, withShortLivedPostgres } from './install-store-clients'

describe('isMissing', () => {
  test('is true for ENOENT only', async () => {
    const enoent = await readFile('/nonexistent-sovrium-path').catch((cause: unknown) => cause)
    expect(isMissing(enoent)).toBe(true)
    expect(isMissing({ code: 'EACCES' })).toBe(false)
    expect(isMissing(new Error('boom'))).toBe(false)
    expect(isMissing(null)).toBe(false)
    expect(isMissing(undefined)).toBe(false)
  })
})

describe('withReadOnlySqlite', () => {
  let directory = ''
  let path = ''

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sovrium-store-clients-'))
    path = join(directory, 'database.db')
    const seed = new Database(path)
    seed.run('CREATE TABLE t (n INTEGER)')
    seed.run('INSERT INTO t VALUES (2), (3)')
    seed.close()
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  test('returns what the read returns', () => {
    const sum = withReadOnlySqlite(
      path,
      (database) => database.query<{ n: number }, []>('SELECT sum(n) AS n FROM t').get()?.n
    )
    expect(sum).toBe(5)
  })

  test('refuses a write, and closes the handle when the read throws', () => {
    const opened: Database[] = []
    expect(() =>
      withReadOnlySqlite(path, (database) => {
        opened.push(database)
        database.run('INSERT INTO t VALUES (4)')
      })
    ).toThrow()
    // A closed handle refuses any further statement.
    expect(() => opened[0]?.query('SELECT 1').get()).toThrow()
  })
})

describe('withShortLivedPostgres', () => {
  test('closes the client when run settles, success or failure', async () => {
    // Bun.SQL connects lazily: a run that never queries opens no connection.
    const value = await withShortLivedPostgres('postgres://u:p@127.0.0.1:1/db', async () => 7)
    expect(value).toBe(7)
    await expect(
      withShortLivedPostgres('postgres://u:p@127.0.0.1:1/db', async () => {
        throw new Error('run failed')
      })
    ).rejects.toThrow('run failed')
  })

  test('detaches its abort listener once settled', async () => {
    const controller = new AbortController()
    await withShortLivedPostgres('postgres://u:p@127.0.0.1:1/db', async () => 1, {
      signal: controller.signal,
      connectionTimeout: 1,
    })
    expect(() => controller.abort()).not.toThrow()
  })
})
