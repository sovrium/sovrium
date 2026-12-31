/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write that names a file, met by the two things that remove files, on
 * PostgreSQL's own locks.
 *
 * - The removal of a file nothing names waits for a write that is naming it,
 *   then keeps the file; removed together with others, it alone is kept.
 * - The erasure of the account that writes waits for the write, then erases
 *   what it stored: both take the account first.
 * - Another person's write into a record of the erased account, naming one of
 *   its files, crosses the erasure: the write holds the file and wants the
 *   record, the erasure the reverse, and the database aborts one of the two.
 *   Here it is always the erasure: it runs again, and when every attempt is
 *   aborted it fails out loud with nothing of it done and the account still
 *   due, which the next sweep finishes.
 *
 * Runs against a real PostgreSQL testcontainer migrated by the real
 * migrations, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { App } from '@/domain/models/app'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'unnamed-file-removal.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const dialect = beyondOrganizations(dialectOf('postgres'))

const APP = {
  name: 'agency',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'contracts' }],
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'contract', type: 'single-attachment', bucket: 'contracts' },
        { id: 2, name: 'created_by', type: 'created-by' },
      ],
    },
  ],
} as unknown as App

const KEY = 'bail.pdf'

/** Anna writes a record of her own; Ben writes into the one Anna already has. */
const STATEMENT = {
  anna: `INSERT INTO public.clients (contract, created_by) VALUES ($1, 'anna')`,
  ben: `UPDATE public.clients SET contract = $1 WHERE created_by = 'anna'`,
}

const ERASED = { due: 0, accounts: 1, sessions: 0, files: 0, records: 0 }

/**
 * Set in the process this file starts for itself. Some tables the erasure
 * writes are picked for one database when their module is first imported, so
 * the suite cannot share a process with a file that already did so on SQLite.
 */
const ALONE = 'SOVRIUM_TEST_FILE_REMOVAL_ALONE'

test.skipIf(!dockerReachable || process.env[ALONE] !== undefined)(
  'a write that names a file, on PostgreSQL (run in a process of its own)',
  async () => {
    const child = Bun.spawn(['bun', 'test', import.meta.path], {
      env: { ...process.env, [ALONE]: '1' },
      stdout: 'ignore',
      stderr: 'pipe',
    })
    const report = await new Response(child.stderr).text()
    expect(report).toContain('5 pass')
    expect(await child.exited).toBe(0)
  },
  400_000
)

describe.skipIf(process.env[ALONE] === undefined)('a write that names a file', () => {
  let container: StartedPostgreSqlContainer
  let watcher: SQL
  let shared: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // Before the erasure is imported: it picks its tables by the database in use.
    process.env['DATABASE_URL'] = url
    watcher = new SQL(url, { max: 2 })
    // Long enough for the write to close the cycle before the erasure looks for one.
    await watcher.unsafe(`ALTER DATABASE "${container.getDatabase()}" SET deadlock_timeout = '2s'`)
    // No foreign key on `created_by`, as the engine creates it.
    await watcher.unsafe(
      `CREATE TABLE public.clients (
         id serial PRIMARY KEY,
         contract text,
         created_by text NOT NULL,
         deleted_at timestamptz
       )`
    )
    shared = new SQL(url, { max: 8 })
  }, 180_000)

  afterAll(async () => {
    await watcher?.close()
    await shared?.close()
    await container?.stop()
  })

  /** Ben, and Anna: due for erasure, signed in, with one file and one record that names nothing. */
  beforeEach(async () => {
    await watcher.unsafe(`DELETE FROM public.clients`)
    await watcher.unsafe(`DELETE FROM system.file_storage_metadata`)
    await watcher.unsafe(`DELETE FROM auth.user`)
    await watcher.unsafe(
      `INSERT INTO auth.user (id, name, email, email_verified, "scheduledErasureAt")
       VALUES ('anna', 'Anna', 'anna@agency.example', true, now() - interval '1 day'),
              ('ben', 'Ben', 'ben@agency.example', true, NULL)`
    )
    await watcher.unsafe(
      `INSERT INTO auth.session (id, token, user_id, expires_at)
       VALUES ('s1', 't1', 'anna', now() + interval '1 day')`
    )
    await watcher.unsafe(
      `INSERT INTO system.file_storage_metadata
         (key, filename, mime_type, size, storage_provider, bucket, uploaded_by_id)
       VALUES ($1, $1, 'application/pdf', 1, 'bytea', 'contracts', 'anna')`,
      [KEY]
    )
    await watcher.unsafe(`INSERT INTO public.clients (created_by) VALUES ('anna')`)
  })

  const database = () => ({ client: drizzle({ client: shared }) as unknown as PortableDb, dialect })

  const counts = async () => {
    const [row] = await watcher.unsafe(
      `SELECT (SELECT count(*)::int FROM auth.user WHERE "scheduledErasureAt" <= now()) AS due,
              (SELECT count(*)::int FROM auth.user) AS accounts,
              (SELECT count(*)::int FROM auth.session) AS sessions,
              (SELECT count(*)::int FROM system.file_storage_metadata) AS files,
              (SELECT count(*)::int FROM public.clients) AS records`
    )
    return row as Readonly<Record<string, number>>
  }

  /** Resolves once some statement waits on a lock `pid` holds. */
  const somethingWaitsOn = async (pid: number, until = Date.now() + 20_000): Promise<void> => {
    const [row] = await watcher.unsafe(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`,
      [pid]
    )
    if ((row as { n: number }).n > 0) return
    if (Date.now() > until) throw new Error('nothing waited on the write')
    await Bun.sleep(20)
    return somethingWaitsOn(pid, until)
  }

  /**
   * A record write by `writer` naming the file: the file confirmed and held as
   * every write holds it, then, once `turn` comes and something waits on it,
   * the record itself. It never gives up on a deadlock first, so the other side
   * is the one aborted.
   */
  const writeNaming = async (
    writer: keyof typeof STATEMENT,
    turn: Promise<unknown> = Promise.resolve()
  ) => {
    const { confirmReferences } =
      await import('./table-queries/mutation-helpers/reference-confirmation')
    const { holdAuthor } = await import('./account-hold')
    const held = Promise.withResolvers<void>()
    const written = shared
      .begin(async (sql) => {
        await sql.unsafe(`SET LOCAL deadlock_timeout = '60s'`)
        const [me] = await sql.unsafe(`SELECT pg_backend_pid() AS pid`)
        const tx = drizzle({ client: sql as unknown as SQL }) as unknown as PortableTx
        const file = { names: 'file', field: 'contract', ids: [KEY] } as const
        await holdAuthor({ tx, dialect }, { author: writer, organization: undefined })
        await confirmReferences({ tx, dialect }, 'clients', [file])
        held.resolve()
        await turn
        await somethingWaitsOn(Number((me as { pid: number }).pid))
        await sql.unsafe(STATEMENT[writer], [KEY])
      })
      .catch((error: unknown) => {
        held.reject(error)
        throw error
      })
    await held.promise
    return { written }
  }

  /** The sweep that erases every account due, with what it warned the operator of. */
  const sweep = async () => {
    const { purgeDueAccounts } = await import('./account-purge-sweep')
    const { resolvePurgeTableAuthorship } = await import('./account-purge-authorship')
    const warned: string[] = []
    const erased = purgeDueAccounts(
      database(),
      [resolvePurgeTableAuthorship(APP.tables, 'clients')],
      { name: APP.name, auth: APP.auth, runs: undefined },
      {
        warn: (message) => void warned.push(message),
        retryOwedDeletes: () => Promise.resolve(),
      }
    )
    return { erased, warned }
  }

  test('the removal waits for the write, then keeps the file it names', async () => {
    const { removeFileUnlessNamed } = await import('./unnamed-file-removal')
    const { written } = await writeNaming('ben')
    const removal = Effect.runPromise(
      removeFileUnlessNamed(database())(APP, { key: KEY, bucket: 'contracts' })
    )
    await written
    expect(await removal).toBe('named')
    expect((await counts())['files']).toBe(1)
  }, 60_000)

  test('several files removed together wait for the write, and only the one it names is kept', async () => {
    const { removeFilesUnlessNamed } = await import('./unnamed-file-removal')
    await watcher.unsafe(
      `INSERT INTO system.file_storage_metadata
         (key, filename, mime_type, size, storage_provider, bucket)
       SELECT key, key, 'application/pdf', 1, 'bytea', 'contracts'
       FROM unnest(ARRAY['avenant.pdf', 'plan.pdf']) AS key`
    )
    const { written } = await writeNaming('ben')
    const removal = Effect.runPromise(
      removeFilesUnlessNamed(database())(
        APP,
        ['plan.pdf', KEY, 'avenant.pdf'].map((key) => ({ key, bucket: 'contracts' }))
      )
    )
    await written
    expect(await removal).toEqual(['removed', 'named', 'removed'])
    expect((await counts())['files']).toBe(1)
  }, 60_000)

  test('an erasure waits for a write of the account it erases, and erases that too', async () => {
    const { written } = await writeNaming('anna')
    const { erased, warned } = await sweep()
    await written
    expect(await erased).toBe(1)
    expect(warned).toEqual([])
    expect(await counts()).toEqual(ERASED)
  }, 60_000)

  test('an erasure aborted once by another person’s write runs again and finishes', async () => {
    const { written } = await writeNaming('ben')
    const { erased, warned } = await sweep()
    await written
    expect(await erased).toBe(1)
    expect(warned).toEqual([])
    expect(await counts()).toEqual(ERASED)
  }, 60_000)

  test('an erasure aborted every time changes nothing, says so, and is finished later', async () => {
    // Three writes hold the file; each lets one attempt start waiting, then aborts it.
    const one = await writeNaming('ben')
    const two = await writeNaming('ben', one.written)
    const three = await writeNaming('ben', two.written)
    const { erased, warned } = await sweep()
    const failed = erased.then(
      () => undefined,
      (error: unknown) => error
    )
    await three.written

    const { transactionConflictOf } = await import('@/domain/errors/transaction-conflict-error')
    expect(transactionConflictOf(await failed)).toBe('40P01')
    expect(warned).toEqual([
      '[account-purge] an erasure failed: this database still holds the account as it was; it is tried again at the next sweep',
    ])
    expect(await counts()).toEqual({ due: 1, accounts: 2, sessions: 1, files: 1, records: 1 })

    expect(await (await sweep()).erased).toBe(1)
    expect(await counts()).toEqual(ERASED)
  }, 90_000)
})
