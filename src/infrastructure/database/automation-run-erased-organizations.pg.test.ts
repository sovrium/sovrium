/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cases of `automation-run-erased-organizations-cases.test.ts` on a real PostgreSQL testcontainer
 * migrated by the real migrations, with `RUN_PG_MIGRATION_TESTS=1`, and the end
 * of a run against the mark of an erasure on PostgreSQL's own locks, both sides
 * held open: whichever is first, nothing of the organisation is left in the run.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { everyOrganizationSince } from '@/domain/models/app/automations/run-named-people-service'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import {
  erasedOrganizationCases,
  historyWith,
} from './automation-run-erased-organizations-cases.test'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-erased-organizations.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'the runs that read an organisation being erased, on PostgreSQL',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL
    /** Beside the pool, so that it answers while every connection of the pool waits. */
    let watcher: SQL
    let priorDatabaseUrl: string | undefined

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      const url = container.getConnectionUri()
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
      // The modules under test pick their tables by dialect when they are imported.
      priorDatabaseUrl = process.env['DATABASE_URL']
      process.env['DATABASE_URL'] = url
      client = new SQL(url)
      watcher = new SQL(url, { max: 1 })
      await client.unsafe(
        `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('nightly', 'nightly', '{}'::jsonb, '[]'::jsonb)`
      )
    }, 180_000)

    afterAll(async () => {
      if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
      else process.env['DATABASE_URL'] = priorDatabaseUrl
      await watcher?.close()
      await client?.close()
      await container?.stop()
    })

    const databaseOf = (): DatabaseService => ({
      client: drizzle({ client }) as unknown as PortableDb,
      dialect: dialectOf('postgres'),
    })

    erasedOrganizationCases(databaseOf)

    describe('the end of a run and the mark of an erasure at once', () => {
      const h = historyWith(databaseOf)

      /** Settles once another connection waits for a lock; fails when none ever does. */
      const somebodyWaits = async (until = Date.now() + 10_000): Promise<void> => {
        const [row] = await watcher.unsafe(
          'SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted'
        )
        if (row.n > 0) return
        if (Date.now() > until) throw new Error('Nobody waited for a lock')
        await somebodyWaits(until)
      }

      /** The database, whose transactions wait for `commit` once their body has run. */
      const committingOn = (commit: Promise<void>) => {
        const reached = Promise.withResolvers<void>()
        const database = databaseOf()
        const held = {
          transaction: (body: (tx: PortableTx) => Promise<unknown>) =>
            database.client.transaction(async (tx) => {
              const result = await body(tx as unknown as PortableTx)
              reached.resolve()
              await commit
              return result
            }),
        } as unknown as PortableDb
        return { held: { ...database, client: held }, reached: reached.promise }
      }

      beforeEach(async () => {
        await h.clear()
        await h.underWay('nightly-run')
      })

      test('the erasure waits for a run ending under it, whose reads it then finds', async () => {
        const commit = Promise.withResolvers<void>()
        const { held, reached } = committingOn(commit.promise)
        const ended = h.end('nightly-run', ['florist', 'bakery'], {}, held)
        await reached
        const erased = h.erase('bakery')
        await somebodyWaits()
        commit.resolve()
        await Promise.all([ended, erased])
        expect(await h.look('nightly-run')).toEqual({ status: 'completed', kept: 0 })
      })

      test('a run ending while the mark is made waits for it, and forgets', async () => {
        const commit = Promise.withResolvers<void>()
        const { held, reached } = committingOn(commit.promise)
        const marked = h.mark('bakery', held)
        await reached
        const ended = h.end('nightly-run', ['florist', 'bakery'])
        await somebodyWaits()
        commit.resolve()
        await Promise.all([marked, ended])
        expect(await h.look('nightly-run')).toEqual({ status: 'completed', kept: 0 })
      })

      test('a run another start closes while the mark is made waits for it, and forgets', async () => {
        await h.underWay('left', { from: 'bakery' })
        const commit = Promise.withResolvers<void>()
        const { held, reached } = committingOn(commit.promise)
        const marked = h.mark('bakery', held)
        await reached
        const closed = h.restart()
        await somebodyWaits()
        commit.resolve()
        await Promise.all([marked, closed])
        expect(await h.look('left')).toEqual({ status: 'failed', kept: 0 })
      })

      const everyone = [everyOrganizationSince(Date.now() - 1000)]

      test('a run that read every organisation and ends just before the erasure begins is found by it', async () => {
        const commit = Promise.withResolvers<void>()
        const { held, reached } = committingOn(commit.promise)
        const ended = h.end('nightly-run', everyone, {}, held)
        await reached
        const erased = h.erase('bakery')
        await somebodyWaits()
        commit.resolve()
        await Promise.all([ended, erased])
        expect(await h.look('nightly-run')).toEqual({ status: 'completed', kept: 0 })
      })

      test('a run that read every organisation and ends as the erasure ends forgets', async () => {
        await h.mark('bakery')
        await h.pass('bakery')
        const commit = Promise.withResolvers<void>()
        const { held, reached } = committingOn(commit.promise)
        const finished = h.finish('bakery', Date.now(), held)
        await reached
        await h.end('nightly-run', everyone)
        expect(await h.look('nightly-run')).toEqual({ status: 'completed', kept: 0 })
        commit.resolve()
        await finished
        await h.underWay('after')
        await h.end('after', everyone)
        expect(await h.look('after')).toEqual({ status: 'completed', kept: 0 })
      })

      test('a run that may hold anyone’s data, closed just before the erasure begins, is found by it', async () => {
        await h.underWay('handed', { relay: 'nightly-run' })
        const commit = Promise.withResolvers<void>()
        const { held, reached } = committingOn(commit.promise)
        const closed = h.close('handed', held)
        await reached
        const erased = h.erase('bakery')
        await somebodyWaits()
        commit.resolve()
        await Promise.all([closed, erased])
        expect(await h.look('handed')).toEqual({ status: 'failed', kept: 0 })
      })
    })
  }
)
