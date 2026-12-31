/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the start and the end of a run send the database. An app serving no
 * organisations sends nothing about them: not a statement more, not a word more.
 * One that does reads whether one of them is being erased in one more returned
 * column, and that column is the whole difference.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { drizzle as drizzlePostgres } from 'drizzle-orm/pg-proxy'
import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { Database, dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { applySqlitePragmas } from '@/infrastructure/database/sql/sqlite-pragmas'
import { AutomationRunRepositoryLive } from './repositories/automations/automation-run-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const OWNER = { name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa' }
const AT = new Date(1_700_000_000_000)

type Runs = AutomationRunRepository['Service']
type Flag = { readonly forgetsErased?: true }

const STEP = { actionName: 'count', stepIndex: 0, status: 'completed', output: { n: 2 } }
const REFS = [{ table: 'projects', record: '7' }]

/** The writes measured: a start, a start held with what it was handed, and the ends of a run. */
const WRITES: Readonly<
  Record<string, (runs: Runs, flag: Flag) => Effect.Effect<unknown, unknown>>
> = {
  'a run started': (runs) =>
    runs.create({ automationId: 'nightly', status: 'queued', triggerData: { a: 1 } }),
  'a run held': (runs, flag) =>
    runs.create({ automationId: 'nightly', status: 'held', triggerData: {}, refs: REFS, ...flag }),
  'a run ended with what it read': (runs, flag) =>
    runs.finaliseRun({
      ...{ id: 'run', status: 'completed', completedAt: AT, durationMs: 5 },
      ...{ steps: [STEP], refs: REFS, ...flag },
    } as Parameters<Runs['finaliseRun']>[0]),
  'a run ended with nothing': (runs, flag) =>
    runs.finaliseRun({ id: 'run', status: 'cancelled', completedAt: AT, ...flag }),
}

/** What each engine is sent, statement by statement, and the texts it has been sent so far. */
const engines = () => {
  const texts: string[] = []
  const seen = (text: string) => void texts.push(text.replaceAll(/\s+/g, ' ').trim())
  const sqlite = new SqliteDatabase(':memory:')
  applySqlitePragmas(sqlite)
  migrate(drizzle({ client: sqlite }), {
    migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite'),
  })
  sqlite.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('nightly', 'nightly', '{}', '[]', 0, 0)`
  )
  // PostgreSQL answers one row of nothing to all: only what it is sent is read here.
  const postgres = drizzlePostgres(async (text) => {
    seen(text)
    return { rows: [Array.from({ length: 80 }, () => null)] }
  })
  const inPlace = { transaction: (work: (tx: unknown) => unknown) => work(postgres) }
  const databases: Readonly<Record<string, DatabaseService>> = {
    sqlite: {
      client: makeSerializedSqliteClient(sqlite, { logQuery: seen }) as unknown as PortableDb,
      dialect: dialectOf('sqlite'),
    },
    postgres: {
      client: Object.assign(postgres, inPlace) as unknown as PortableDb,
      dialect: dialectOf('postgres'),
    },
  }
  const sent = async (engine: string, write: string, flag: Flag): Promise<readonly string[]> => {
    sqlite.run(`DELETE FROM system_automation_runs`)
    sqlite.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES ('run', 'nightly', 'running', 0)`
    )
    texts.length = 0
    await Effect.runPromise(
      AutomationRunRepository.use((runs) => WRITES[write]!(runs, flag)).pipe(
        Effect.provide(AutomationRunRepositoryLive),
        Effect.provideService(Database, databases[engine]!),
        Effect.provideService(RunOwner, OWNER)
      )
    )
    return [...texts]
  }
  return { sent, close: () => sqlite.close() }
}

/** Those of `texts` that write the run itself. */
const writing = (texts: readonly string[]) => texts.filter((text) => /automation_runs/.test(text))

describe.each(['sqlite', 'postgres'])('what a run sends %s', (engine) => {
  const { sent, close } = engines()
  afterAll(close)

  test('says nothing of organisations in an app serving none', async () => {
    for (const write of Object.keys(WRITES)) {
      const texts = await sent(engine, write, {})
      expect(texts.length, write).toBeGreaterThan(0)
      expect(texts.join('\n'), write).not.toMatch(
        /erasing_since|erased_at"? >=|"organization"|_auth_/
      )
    }
  })

  test('differs by one returned column in an app that serves them', async () => {
    for (const write of [
      'a run held',
      'a run ended with what it read',
      'a run ended with nothing',
    ]) {
      const [without, asked] = [
        writing(await sent(engine, write, {})),
        writing(await sent(engine, write, { forgetsErased: true })),
      ]
      expect(asked.length, write).toBe(without.length)
      expect(asked[0]!.length, write).toBeGreaterThan(without[0]!.length)
      expect(asked[0]!.slice(0, without[0]!.length), write).toBe(without[0]!)
      expect(asked[0]!.slice(without[0]!.length), write).toStartWith(', EXISTS (')
    }
  })
})
