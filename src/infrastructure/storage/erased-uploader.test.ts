/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SQLite } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect, Result } from 'effect'
import { StorageError, type StorageMembers } from '@/application/ports/services/storage-service'
import { accountGoneIn } from '@/domain/errors/account-gone-error'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { namingErasedUploader } from './erased-uploader'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

let sqlite: SQLite
let asked: string[]

/** The storage under test, over a store that stores or refuses. */
const storing = (outcome: Effect.Effect<void, StorageError>) =>
  namingErasedUploader(
    {
      client: drizzle({
        client: sqlite,
        logger: { logQuery: (query) => asked.push(query) },
      }) as unknown as PortableDb,
      dialect: dialectOf('sqlite'),
    },
    { upload: () => outcome } as unknown as StorageMembers
  )

const REFUSED = new StorageError({ cause: new Error('disk full') })

/** What an upload recorded under `uploadedById` fails with, or `undefined`. */
const failureOf = async (outcome: Effect.Effect<void, StorageError>, uploadedById?: string) => {
  const target = uploadedById === undefined ? 'photos' : { bucket: 'photos', uploadedById }
  const upload = storing(outcome).upload('lock.png', new Uint8Array(1), 'image/png', target)
  const result = await Effect.runPromise(Effect.result(upload))
  return Result.isFailure(result) ? result.failure : undefined
}

beforeEach(() => {
  asked = []
  sqlite = new SQLite(':memory:')
  sqlite.run('CREATE TABLE auth_user (id TEXT PRIMARY KEY, email TEXT)')
  sqlite.run("INSERT INTO auth_user VALUES ('mia', 'mia@canal.example')")
})

afterEach(() => sqlite.close())

describe('namingErasedUploader', () => {
  test('a file that is stored asks nothing', async () => {
    expect(await failureOf(Effect.void, 'mia')).toBeUndefined()
    expect(asked).toEqual([])
  })

  test('an upload that failed under an account that is gone says so', async () => {
    const failure = await failureOf(Effect.fail(REFUSED), 'lea')
    expect(failure).toBeInstanceOf(StorageError)
    expect(accountGoneIn(failure)).toBe(true)
  })

  test('any other failed upload keeps the failure of the store', async () => {
    expect(await failureOf(Effect.fail(REFUSED), 'mia')).toBe(REFUSED)
    expect(await failureOf(Effect.fail(REFUSED))).toBe(REFUSED)
  })

  test('a database that cannot say leaves the failure of the store', async () => {
    sqlite.run('DROP TABLE auth_user')
    expect(await failureOf(Effect.fail(REFUSED), 'mia')).toBe(REFUSED)
  })
})
