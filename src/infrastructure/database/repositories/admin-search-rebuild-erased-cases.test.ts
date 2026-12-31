/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A rebuild of the console's search index reads its sources, then writes its
 * rows. An account erased between the two leaves no row of hers behind.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { beforeEach, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { AdminSearchRepository } from '@/application/ports/repositories/admin-search-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** How many sources a rebuild reads before it writes its first row. */
const SOURCES = 5

/** `database` whose first statement past the reads of a rebuild waits for `between`. */
export const pausedAfterReads = (
  database: DatabaseService,
  between: () => Promise<unknown>
): DatabaseService => {
  let statements = 0
  let paused: Promise<unknown> | undefined
  const run = database.dialect.kind === 'sqlite' ? 'all' : 'execute'
  return {
    ...database,
    client: new Proxy(database.client, {
      get: (target, property) => {
        const held = Reflect.get(target, property) as unknown
        if (typeof held !== 'function') return held
        const call = (held as (...args: readonly unknown[]) => unknown).bind(target)
        if (property !== run) return call
        return async (...args: readonly unknown[]) => {
          statements += 1
          if (statements > SOURCES) {
            paused ??= between()
            await paused
          }
          return call(...args)
        }
      },
    }) as PortableDb,
  }
}

/** Rebuild the index over `database`. */
export const rebuild = async (database: DatabaseService): Promise<void> => {
  const { AdminSearchRepositoryLive } = await import('./admin-search-repository-live')
  await Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* AdminSearchRepository
      yield* repository.rebuildIndex({
        extraRows: [],
        formTitles: {},
        producedKinds: ['user', 'run', 'file', 'conversation'],
        configKinds: [],
      })
    }).pipe(
      Effect.provide(AdminSearchRepositoryLive),
      Effect.provideService(Database, database),
      withinReach(NEUTRAL_REACH)
    )
  )
}

/** The index as `<kind> <id>: <title>`. */
export const indexed = async ({ client, dialect }: DatabaseService): Promise<readonly string[]> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT type, entity_id, title FROM ${dialect.sql.systemTableRef('_admin_search_index')} ORDER BY type, entity_id`
  )
  return rows.map(
    (row) => `${String(row['type'])} ${String(row['entity_id'])}: ${String(row['title'])}`
  )
}

/** Empty the tables, then write an admin, mia, a run that failed, and a file and a conversation of each. */
export const seedAccounts = async ({ client, dialect }: DatabaseService): Promise<void> => {
  const run = (query: ReturnType<typeof sql>) => executeRawOn(dialect.kind, client, query)
  const now = dialect.sql.bindInstantIso(new Date(0))
  for (const name of [
    '_admin_search_index',
    'automation_run_refs',
    'automation_runs',
    'audit_log',
    'file_storage_metadata',
    'ai_conversations',
  ])
    await run(sql`DELETE FROM ${dialect.sql.systemTableRef(name)}`)
  await run(sql`DELETE FROM ${dialect.sql.authTableRef('user')}`)
  for (const [id, role] of [
    ['boss', 'admin'],
    ['mia', 'member'],
  ])
    await run(
      sql`INSERT INTO ${dialect.sql.authTableRef('user')} (id, name, email, role, created_at, updated_at)
          VALUES (${id}, ${id}, ${`${id}@desk.example`}, ${role}, ${now}, ${now})`
    )
  await run(
    sql`INSERT INTO ${dialect.sql.systemTableRef('automation_runs')} (id, automation_id, status, error, created_at)
        VALUES ('run-1', 'a1', 'failed', 'mia@desk.example is unknown', ${now})`
  )
  for (const id of ['boss', 'mia']) {
    await run(
      sql`INSERT INTO ${dialect.sql.systemTableRef('file_storage_metadata')}
            (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, created_at)
          VALUES (${`file-${id}`}, ${`${id}.pdf`}, ${`${id}.pdf`}, 'application/pdf', 1, 'database', ${id}, ${now})`
    )
    await run(
      sql`INSERT INTO ${dialect.sql.systemTableRef('ai_conversations')} (id, user_id, title, created_at, updated_at)
          VALUES (${`chat-${id}`}, ${id}, ${`${id} asks`}, ${now}, ${now})`
    )
  }
}

/** What the index holds of the admin once nothing of mia's is left. */
const BOSS_ONLY = [
  'conversation chat-boss: boss asks',
  'file file-boss: boss.pdf',
  'run run-1: note',
  'user boss: boss@desk.example',
]

export const rebuildCases = (databaseOf: () => DatabaseService) => {
  const erase = async (userId: string) => {
    const { purgeAccount } = await import('../account-purge')
    const { liveErasureSeams } = await import('../account-purge-objects')
    const outcome = await purgeAccount(
      userId,
      [],
      {
        name: 'desk',
        auth: { strategies: [] },
        runs: { name: 'desk', tables: [], automations: [] },
        runsIndexed: true,
      } as unknown as Parameters<typeof purgeAccount>[2],
      { ...liveErasureSeams(databaseOf()), removeObjects: () => Promise.resolve() }
    )
    expect(outcome._tag).toBe('Erased')
  }

  beforeEach(() => seedAccounts(databaseOf()))

  test('every account, run, file and conversation it read is indexed', async () => {
    await rebuild(databaseOf())
    expect(await indexed(databaseOf())).toEqual([
      'conversation chat-boss: boss asks',
      'conversation chat-mia: mia asks',
      'file file-boss: boss.pdf',
      'file file-mia: mia.pdf',
      'run run-1: note',
      'user boss: boss@desk.example',
      'user mia: mia@desk.example',
    ])
  })

  test('of an account erased since it was read nothing is, whether it was indexed before or not', async () => {
    await rebuild(pausedAfterReads(databaseOf(), () => erase('mia')))
    expect(await indexed(databaseOf())).toEqual(BOSS_ONLY)

    await seedAccounts(databaseOf())
    await rebuild(databaseOf())
    await rebuild(pausedAfterReads(databaseOf(), () => erase('mia')))
    expect(await indexed(databaseOf())).toEqual(BOSS_ONLY)
  })

  test('an erasure takes out what was indexed of her, with no rebuild after it', async () => {
    await rebuild(databaseOf())
    await erase('mia')
    expect(await indexed(databaseOf())).toEqual(BOSS_ONLY)
  })

  test('a run is indexed by its automation and its status, never by the words of its error', async () => {
    const { client, dialect } = databaseOf()
    await rebuild(databaseOf())
    const rows = await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT title, body FROM ${dialect.sql.systemTableRef('_admin_search_index')} WHERE type = 'run'`
    )
    expect(rows.map((row) => ({ ...row }))).toEqual([{ title: 'note', body: 'failed' }])
  })

  test('a run emptied since it was read is not indexed', async () => {
    const { client, dialect } = databaseOf()
    await rebuild(
      pausedAfterReads(databaseOf(), async () => {
        const { scrubRuns } = await import('../account-purge-run-scrub')
        await scrubRuns({ tx: client as never, dialect }, ['run-1'])
      })
    )
    expect((await indexed(databaseOf())).filter((row) => /^(run|user) /.test(row))).toEqual([
      'user boss: boss@desk.example',
      'user mia: mia@desk.example',
    ])
  })
}
