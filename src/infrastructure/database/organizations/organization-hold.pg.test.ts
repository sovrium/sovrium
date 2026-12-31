/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write in a customer organisation against the mark of its erasure, on
 * PostgreSQL's own locks, both sides held open: whichever comes first, the write
 * is saved before the erasure deletes, or it is refused.
 *
 * Runs against a real PostgreSQL testcontainer, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { accountGoneIn } from '@/domain/errors/account-gone-error'
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { holdAuthor, openWrite } from '../account-hold'
import { executeRawOn } from '../sql/dialect-execute'
import { withPromiseTransaction } from '../transaction'
import { markErasing } from './organization-hold'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'organization-hold.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const dialect = dialectOf('postgres')
const AT = new Date('2026-12-25T18:00:00.000Z')

/** The ways a write opens: a job of the engine's own, a person, and a person named to the triggers. */
const OPENINGS: readonly (readonly [string, (tx: PortableTx) => Promise<void>])[] = [
  [
    'for the engine',
    (tx) => holdAuthor({ tx, dialect }, { author: undefined, organization: 'studio' }),
  ],
  ['for a person', (tx) => holdAuthor({ tx, dialect }, { author: 'mia', organization: 'studio' })],
  [
    'for a person who asked',
    (tx) => openWrite({ tx, dialect }, { author: 'mia', organization: 'studio', requester: 'mia' }),
  ],
]

describe.skipIf(!dockerReachable)('the organisation a write holds, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let shared: SQL
  /** Beside the pool, so that it answers while every connection of the pool waits. */
  let watcher: SQL
  let client: PortableDb

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    shared = new SQL(container.getConnectionUri(), { max: 6 })
    watcher = new SQL(container.getConnectionUri(), { max: 1 })
    client = drizzle({ client: shared }) as unknown as PortableDb
    await shared.unsafe('CREATE SCHEMA IF NOT EXISTS auth')
    await shared.unsafe('CREATE TABLE auth.user (id text PRIMARY KEY, email text)')
    await shared.unsafe(
      'CREATE TABLE auth.organization (id text PRIMARY KEY, name text, erasing_since timestamptz)'
    )
    await shared.unsafe('CREATE TABLE projects (name text, organization_id text)')
  }, 180_000)

  afterAll(async () => {
    await watcher?.close()
    await shared?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await shared.unsafe('TRUNCATE auth.user, auth.organization, projects')
    await shared.unsafe("INSERT INTO auth.user VALUES ('mia', 'mia@studio.example')")
    await shared.unsafe("INSERT INTO auth.organization VALUES ('studio', 'Studio', NULL)")
  })

  /** A write of one project, opened by `open`; `beforeCommit` runs while it is still open. */
  const write = (
    open: (tx: PortableTx) => Promise<void>,
    beforeCommit: () => Promise<unknown> = async () => undefined
  ): Promise<unknown> =>
    Effect.runPromise(
      withPromiseTransaction(
        client,
        async (tx) => {
          await open(tx)
          await executeRawOn('postgres', tx, sql`INSERT INTO projects VALUES ('Sign', 'studio')`)
          await beforeCommit()
          return 'saved'
        },
        (cause) => cause
      )
    ).catch((error: unknown) => error)

  const mark = (on: PortableDb = client) => markErasing({ client: on, dialect }, 'studio', AT)

  const saved = async (): Promise<number> => {
    const [row] = await shared.unsafe('SELECT count(*)::int AS n FROM projects')
    return row.n
  }

  /** Settles once another connection waits for a lock; fails when none ever does. */
  const somebodyWaits = async (until = Date.now() + 10_000): Promise<void> => {
    const [row] = await watcher.unsafe('SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted')
    if (row.n > 0) return
    if (Date.now() > until) throw new Error('Nobody waited for a lock')
    await somebodyWaits(until)
  }

  /** The client, whose transactions wait for `commit` once their body has run. */
  const committingOn = (commit: Promise<void>) => {
    const reached = Promise.withResolvers<void>()
    const held = {
      transaction: (body: (tx: PortableTx) => Promise<unknown>) =>
        client.transaction(async (tx) => {
          const result = await body(tx as unknown as PortableTx)
          reached.resolve()
          await commit
          return result
        }),
    } as unknown as PortableDb
    return { held, reached: reached.promise }
  }

  test.each(OPENINGS)(
    'the mark waits for a write already under way, %s, whose row it then finds',
    async (_how, open) => {
      const marking = Promise.withResolvers<number>()
      const written = await write(open, async () => {
        void mark().then(async () => marking.resolve(await saved()), marking.reject)
        await somebodyWaits()
      })
      expect(written).toBe('saved')
      expect(await marking.promise).toBe(1)
      expect(organizationErasingIn(await write(open))).toBe(true)
    }
  )

  test.each(OPENINGS)(
    'a write that waited for the mark to be committed is refused, %s',
    async (_how, open) => {
      const commit = Promise.withResolvers<void>()
      const { held, reached } = committingOn(commit.promise)
      const marked = mark(held)
      await reached
      const late = write(open)
      await somebodyWaits()
      commit.resolve()
      await marked
      expect(organizationErasingIn(await late)).toBe(true)
      expect(await saved()).toBe(0)
    }
  )

  // The statement keeps the picture it had when it began, in which nothing is marked.
  test.each(OPENINGS.slice(1))(
    'a write whose statement began before the mark, and reaches the row after it, is refused, %s',
    async (_how, open) => {
      const letGo = Promise.withResolvers<void>()
      const taken = Promise.withResolvers<void>()
      const account = shared.begin(async (tx) => {
        await tx.unsafe("SELECT id FROM auth.user WHERE id = 'mia' FOR UPDATE")
        taken.resolve()
        await letGo.promise
      })
      await taken.promise
      const late = write(open)
      await somebodyWaits()
      await mark().finally(letGo.resolve)
      await account
      expect(organizationErasingIn(await late)).toBe(true)
      expect(await saved()).toBe(0)
    }
  )

  test('two writes, and a change of its name, never wait for each other', async () => {
    const [, open] = OPENINGS[2]!
    const written = await write(open, async () => {
      expect(await write(open)).toBe('saved')
      await shared.begin(async (tx) => {
        await tx.unsafe("SET LOCAL lock_timeout = '200ms'")
        await tx.unsafe("UPDATE auth.organization SET name = 'The studio' WHERE id = 'studio'")
      })
    })
    expect(written).toBe('saved')
    expect(await saved()).toBe(2)
  })

  test('a write that waited for a change of its name goes on', async () => {
    const commit = Promise.withResolvers<void>()
    const renamed = Promise.withResolvers<void>()
    const rename = shared.begin(async (tx) => {
      await tx.unsafe("UPDATE auth.organization SET name = 'The studio' WHERE id = 'studio'")
      renamed.resolve()
      await commit.promise
    })
    await renamed.promise
    expect(await write(OPENINGS[0]![1])).toBe('saved')
    commit.resolve()
    await rename
  })

  test('the first mark keeps its date, and an erased organisation takes nothing', async () => {
    await mark()
    await markErasing({ client, dialect }, 'studio', new Date('2027-01-05T18:00:00.000Z'))
    const [row] = await shared.unsafe('SELECT erasing_since FROM auth.organization')
    expect(new Date(row.erasing_since)).toEqual(AT)
    await shared.unsafe('DELETE FROM auth.organization')
    for (const [, open] of OPENINGS) expect(organizationErasingIn(await write(open))).toBe(true)
    expect(await saved()).toBe(0)
  })

  test('the account is judged first, and nothing is kept for one who is gone', async () => {
    await mark()
    await shared.unsafe('DELETE FROM auth.user')
    expect(accountGoneIn(await write(OPENINGS[1]![1]))).toBe(true)
    expect(organizationErasingIn(await write(OPENINGS[0]![1]))).toBe(true)
  })
})
