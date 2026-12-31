/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The account a write holds, on PostgreSQL's own locks: two writes of one person
 * run side by side, an edit of her profile does not wait for them, and the
 * removal of her account does.
 *
 * Runs against a real PostgreSQL testcontainer, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { accountGoneIn } from '@/domain/errors/account-gone-error'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import {
  holdAddressOf,
  holdAuthor,
  holdAuthorAnd,
  holdNamedPeople,
  openWrite,
} from './account-hold'
import { executeRawOn } from './sql/dialect-execute'
import { withPromiseTransaction } from './transaction'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'account-hold.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const dialect = dialectOf('postgres')
/** A write of Mia's that no organisation owns. */
const MIA = { author: 'mia', organization: undefined }

describe.skipIf(!dockerReachable)('the account a write holds, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let shared: SQL
  let client: PortableDb

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    shared = new SQL(container.getConnectionUri(), { max: 6 })
    client = drizzle({ client: shared }) as unknown as PortableDb
    await shared.unsafe('CREATE SCHEMA IF NOT EXISTS auth')
    await shared.unsafe(
      'CREATE TABLE auth.user (id text PRIMARY KEY, name text, email text UNIQUE)'
    )
  }, 180_000)

  afterAll(async () => {
    await shared?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await shared.unsafe('DELETE FROM auth.user')
    await shared.unsafe(
      `INSERT INTO auth.user VALUES ('mia', 'Mia', 'mia@canal.example'),
                                    ('noe', 'Noe', 'noe@canal.example')`
    )
  })

  const inTransaction = <A>(body: (tx: PortableTx) => Promise<A>) =>
    Effect.runPromise(withPromiseTransaction(client, body, (cause) => cause))

  /** Run `statement`, giving up at once where it would have to wait. */
  const withoutWaiting = (statement: string) =>
    shared.begin(async (tx) => {
      await tx.unsafe("SET LOCAL lock_timeout = '200ms'")
      await tx.unsafe(statement)
    })

  test('two writes of one person, and an edit of her profile, never wait for each other', async () => {
    await inTransaction(async (first) => {
      await holdAuthor({ tx: first, dialect }, MIA)
      await inTransaction((second) => holdAuthor({ tx: second, dialect }, MIA))
      await withoutWaiting("UPDATE auth.user SET name = 'Mia Lambert' WHERE id = 'mia'")
    })
    const [row] = await shared.unsafe("SELECT name FROM auth.user WHERE id = 'mia'")
    expect(row.name).toBe('Mia Lambert')
  })

  test('the removal of an account waits for every write that holds it', async () => {
    const holds: Readonly<Record<string, (tx: PortableTx) => Promise<unknown>>> = {
      author: (tx) => holdAuthor({ tx, dialect }, MIA),
      'author who asked': (tx) => openWrite({ tx, dialect }, { ...MIA, requester: 'mia' }),
      'author and receiver': (tx) =>
        holdAuthorAnd({ tx, dialect }, 'noe', { account: 'mia', field: 'user_id' }),
      'a journal, by address': (tx) => holdNamedPeople({ tx, dialect }, ['MIA@canal.example']),
      'an entry about her': (tx) => holdAddressOf({ tx, dialect }, 'mia'),
    }
    for (const [who, hold] of Object.entries(holds)) {
      const removal = inTransaction(async (tx) => {
        await hold(tx)
        return withoutWaiting("DELETE FROM auth.user WHERE id = 'mia'").then(
          () => 'removed',
          (error: unknown) => String(error)
        )
      })
      expect(await removal, who).toContain('lock timeout')
    }
  })

  test('an entry written while her address is changing carries the new one', async () => {
    const changed = Promise.withResolvers<void>()
    const waiting = Promise.withResolvers<void>()
    const change = shared.begin(async (tx) => {
      await tx.unsafe("UPDATE auth.user SET email = 'mia@new.example' WHERE id = 'mia'")
      changed.resolve()
      await waiting.promise
    })
    await changed.promise
    const address = inTransaction((tx) => holdAddressOf({ tx, dialect }, 'mia'))
    waiting.resolve()
    await change
    expect(await address).toBe('mia@new.example')
    expect(await inTransaction((tx) => holdAddressOf({ tx, dialect }, 'zoe'))).toBeUndefined()
  })

  test('one statement names who asked and holds the author, before anything is written', async () => {
    const opened = await inTransaction(async (first) => {
      await openWrite({ tx: first, dialect }, { ...MIA, requester: 'noe' })
      // A second write of hers and an edit of her profile go on beside it.
      await inTransaction((tx) => openWrite({ tx, dialect }, { ...MIA, requester: 'mia' }))
      await withoutWaiting("UPDATE auth.user SET name = 'Mia Lambert' WHERE id = 'mia'")
      return executeRawOn(
        'postgres',
        first,
        sql`SELECT current_setting('sovrium.requester_id', true) AS requester,
                   pg_current_xact_id_if_assigned() IS NOT NULL AS held,
                   (SELECT count(*)::int FROM pg_locks WHERE pid = pg_backend_pid()
                     AND relation = 'auth.user'::regclass AND mode = 'RowShareLock') AS row_locks`
      )
    })
    expect(opened).toEqual([{ requester: 'noe', held: true, row_locks: 1 }])
    const [after] = await shared.unsafe(
      "SELECT NULLIF(current_setting('sovrium.requester_id', true), '') AS requester"
    )
    expect(after.requester).toBeNull()
  })

  test.each([
    ['held alone', (tx: PortableTx) => holdAuthor({ tx, dialect }, MIA)],
    [
      'held and named',
      (tx: PortableTx) => openWrite({ tx, dialect }, { ...MIA, requester: 'mia' }),
    ],
  ])(
    'a write that waited for the removal of its author, %s, finds no account',
    async (_how, hold) => {
      const removed = Promise.withResolvers<void>()
      const waiting = Promise.withResolvers<void>()
      const removal = shared.begin(async (tx) => {
        await tx.unsafe("DELETE FROM auth.user WHERE id = 'mia'")
        removed.resolve()
        await waiting.promise
      })
      await removed.promise
      const write = inTransaction(hold).then(
        () => 'written',
        (error: unknown) => error
      )
      waiting.resolve()
      await removal
      expect(accountGoneIn(await write)).toBe(true)
    }
  )
})
