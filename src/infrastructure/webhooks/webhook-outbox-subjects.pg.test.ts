/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write whose delivery names a person somebody else has taken, on PostgreSQL's
 * own locks: her address is changing, or her account is being erased. The write
 * never waits for either. The delivery stays unless she is really gone, and an
 * erasure that succeeds leaves none that names her, whichever commits first.
 *
 * Runs against a real PostgreSQL testcontainer, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import {
  WebhookOutboxScope,
  type RecordedDeliveries,
} from '@/application/ports/services/record-webhook-dispatcher'
import { purgeAccount } from '@/infrastructure/database/account-purge'
import { liveErasureSeams } from '@/infrastructure/database/account-purge-objects'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  beyondOrganizations,
  type TenantDatabase,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { tryTransactionWithOutbox } from './webhook-outbox-queries'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'webhook-outbox-subjects.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/** What a statement that would have to wait is given before it is refused. */
const NO_WAIT = sql`SET LOCAL lock_timeout = '300ms'`

/**
 * Set in the process this file starts for itself. Some tables the erasure
 * writes are picked for one database when their module is first imported, so
 * the suite runs where PostgreSQL is named from the start.
 */
const ALONE = 'SOVRIUM_TEST_OUTBOX_SUBJECTS_ALONE'

test.skipIf(!dockerReachable || process.env[ALONE] !== undefined)(
  'a delivery naming someone, on PostgreSQL (run in a process of its own)',
  async () => {
    const child = Bun.spawn(['bun', 'test', import.meta.path], {
      env: { ...process.env, [ALONE]: '1', DATABASE_URL: 'postgres://named-by-the-suite/unused' },
      stdout: 'ignore',
      stderr: 'pipe',
    })
    const report = await new Response(child.stderr).text()
    expect(report).toContain('7 pass')
    expect(await child.exited).toBe(0)
  },
  400_000
)

describe.skipIf(process.env[ALONE] === undefined)('a delivery naming someone', () => {
  let container: StartedPostgreSqlContainer
  let shared: SQL
  let database: TenantDatabase

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    shared = new SQL(url, { max: 8 })
    database = {
      client: drizzle({ client: shared }) as unknown as PortableDb,
      dialect: beyondOrganizations(dialectOf('postgres')),
    }
    await shared.unsafe('CREATE TABLE visits (id text PRIMARY KEY, site text)')
    await shared.unsafe('CREATE TABLE _webhook_deliveries (id serial, delivery_id text)')
  }, 180_000)

  afterAll(async () => {
    await shared?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await shared.unsafe('DELETE FROM system.webhook_outbox')
    await shared.unsafe("DELETE FROM auth.user WHERE id IN ('mia', 'noe')")
    await shared.unsafe('DELETE FROM visits')
    await shared.unsafe(
      `INSERT INTO auth.user (id, name, email, email_verified, created_at, updated_at)
       VALUES ('mia', 'Mia', 'mia@canal.example', true, now(), now()),
              ('noe', 'Noe', 'noe@canal.example', true, now(), now())`
    )
  })

  /**
   * Noe's write of one visit, owing a delivery that names him and Mia. It gives
   * up where it would have to wait; `whileOpen` runs before it commits.
   */
  const writeNamingMia = (
    id: string,
    whileOpen: (tx: Readonly<PortableTx>) => Promise<unknown> = async () => undefined
  ) => {
    const recorded: RecordedDeliveries[] = []
    const write = tryTransactionWithOutbox({
      author: 'noe',
      database,
      transaction: async (tx) => {
        await executeRawOn('postgres', tx, NO_WAIT)
        await executeRawOn('postgres', tx, sql`INSERT INTO visits VALUES (${id}, 'Lock 48')`)
        return id
      },
      changesOf: () => [{ tableName: 'visits', recordId: id, event: 'insert', row: { id } }],
      beforeCommit: async (tx) => void (await whileOpen(tx)),
      catch: (error) => error,
    })
    return Effect.runPromise(
      Effect.provideService(write, WebhookOutboxScope, {
        active: true,
        plan: () => [
          {
            ...{ id: `delivery-${id}`, tableName: 'visits', webhookName: 'crm', recordId: id },
            ...{ event: 'create', payload: { assignee: 'mia' }, subjects: ['noe', 'mia'] },
          },
        ],
        recorded: (committed) => void recorded.push(committed),
      })
    ).then(() => recorded.flatMap((committed) => committed.deliveryIds))
  }

  /** Every delivery kept, with the people it is known to name. */
  const kept = async () => {
    const rows = await shared.unsafe(
      `SELECT o.id, string_agg(s.user_id, ',' ORDER BY s.user_id) AS names
         FROM system.webhook_outbox o
         LEFT JOIN system.webhook_outbox_subjects s ON s.outbox_id = o.id
        GROUP BY o.id ORDER BY o.id`
    )
    return rows.map((row: { id: string; names: string | null }) => `${row.id}: ${row.names}`)
  }

  /** Run `statement` in a transaction of its own, `meanwhile`, then end it. */
  const around = async (
    statement: string,
    end: 'commit' | 'rollback',
    meanwhile: () => Promise<unknown>
  ) => {
    const other = await shared.reserve()
    try {
      await other.unsafe('BEGIN')
      await other.unsafe(statement)
      await meanwhile()
    } finally {
      await other.unsafe(end)
      other.release()
    }
  }

  /** Mia's erasure, stopped once its rows are deleted and before it commits. */
  const erasureOfMia = () => {
    const reached = Promise.withResolvers<void>()
    const mayCommit = Promise.withResolvers<void>()
    const live = liveErasureSeams(database)
    const answered = purgeAccount(
      'mia',
      [],
      { name: 'canal', runs: undefined },
      {
        ...live,
        inTransaction: (body) =>
          live.inTransaction(async (tx) => {
            const outcome = await body(tx)
            reached.resolve()
            await mayCommit.promise
            return outcome
          }),
      }
    )
    return { reached: reached.promise, commit: () => mayCommit.resolve(), answered }
  }

  /** Mia's account, read once whoever holds its row has ended. */
  const accountOfMiaOnceFree = async () => [
    ...(await shared.unsafe("SELECT id FROM auth.user WHERE id = 'mia' FOR KEY SHARE")),
  ]

  test.each([
    ['a change of her address, kept', 'commit'],
    ['a change of her address, given up', 'rollback'],
  ] as const)('%s, costs no delivery', async (_what, end) => {
    await around(
      "UPDATE auth.user SET email = 'mia.lambert@canal.example' WHERE id = 'mia'",
      end,
      async () => expect(await writeNamingMia('v1')).toEqual(['delivery-v1'])
    )
    expect(await kept()).toEqual(['delivery-v1: mia,noe'])
  })

  test('an erasure that rolls back costs no delivery', async () => {
    await around("DELETE FROM auth.user WHERE id = 'mia'", 'rollback', () => writeNamingMia('v1'))
    expect(await kept()).toEqual(['delivery-v1: mia,noe'])
  })

  test('a write that commits before the erasure under way leaves no delivery naming her', async () => {
    const erasure = erasureOfMia()
    await erasure.reached
    await writeNamingMia('v1')
    erasure.commit()
    expect(await erasure.answered).toEqual({ _tag: 'Erased' })
    expect(await kept()).toEqual([])
  })

  test('a write that commits after the erasure leaves none either, and never waits for it', async () => {
    const erasure = erasureOfMia()
    await erasure.reached
    const order: string[] = []
    await writeNamingMia('v1', async (tx) => {
      erasure.commit()
      void erasure.answered.then(() => order.push('erasure answered'))
      // Her account is gone while this write is still open, and it goes on writing.
      expect(await accountOfMiaOnceFree()).toEqual([])
      await executeRawOn('postgres', tx, sql`UPDATE visits SET site = 'Lock 49' WHERE id = 'v1'`)
      order.push('write ends')
    })
    expect(await erasure.answered).toEqual({ _tag: 'Erased' })
    expect(order).toEqual(['write ends', 'erasure answered'])
    expect(await kept()).toEqual([])
    expect((await shared.unsafe('SELECT site FROM visits'))[0].site).toBe('Lock 49')
  })

  test('an erasure that starts once her address has changed waits for the write to end', async () => {
    const written = Promise.withResolvers<void>()
    const mayEnd = Promise.withResolvers<void>()
    const write = Promise.withResolvers<readonly string[]>()
    await around(
      "UPDATE auth.user SET email = 'mia.lambert@canal.example' WHERE id = 'mia'",
      'commit',
      async () => {
        writeNamingMia('v1', async () => {
          written.resolve()
          await mayEnd.promise
        }).then(write.resolve, write.reject)
        await written.promise
      }
    )
    const erasure = erasureOfMia()
    await erasure.reached
    erasure.commit()
    expect(await accountOfMiaOnceFree()).toEqual([])
    mayEnd.resolve()
    expect(await write.promise).toEqual(['delivery-v1'])
    expect(await erasure.answered).toEqual({ _tag: 'Erased' })
    expect(await kept()).toEqual([])
  })

  test('a person who was gone before the write costs nothing', async () => {
    expect(
      await purgeAccount('mia', [], { name: 'canal', runs: undefined }, liveErasureSeams(database))
    ).toEqual({
      _tag: 'Erased',
    })
    await writeNamingMia('v1')
    expect(await kept()).toEqual(['delivery-v1: noe'])
  })
})
