/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { applySqlitePragmas } from '@/infrastructure/database/sql/sqlite-pragmas'
import {
  erasedOrganizationCases,
  historyWith,
} from './automation-run-erased-organizations-cases.test'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** The lines about an emptied run that `work` logs, without their time and level. */
const toldBy = async (work: () => Promise<unknown>): Promise<readonly string[]> => {
  const spy = spyOn(process.stdout, 'write').mockImplementation(() => true)
  try {
    await work()
    return spy.mock.calls
      .map(([line]) => String(line).trim())
      .filter((line) => line.includes('Emptied the run'))
      .map((line) => line.slice(line.indexOf('Emptied')))
  } finally {
    spy.mockRestore()
  }
}

describe('the runs that read an organisation being erased, on SQLite', () => {
  const sqlite = new SqliteDatabase(':memory:')
  applySqlitePragmas(sqlite)
  migrate(drizzle({ client: sqlite }), {
    migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite'),
  })
  sqlite.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('nightly', 'nightly', '{}', '[]', 0, 0)`
  )
  const database: DatabaseService = {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
  afterAll(() => sqlite.close())
  erasedOrganizationCases(() => database)

  describe('the log says which run was emptied, and why', () => {
    const h = historyWith(() => database)
    beforeEach(() => h.clear())

    test('once for each run emptied at its own end', async () => {
      await h.erase('bakery')
      for (const id of ['hers', 'theirs']) await h.underWay(id)
      const told = await toldBy(async () => {
        await h.end('hers', ['bakery'])
        await h.end('theirs', ['florist'])
      })
      expect(told).toEqual([
        'Emptied the run hers: it read a customer organisation that is erased or being erased',
      ])
    })

    test('once for each run emptied after another server closed it', async () => {
      await h.erase('bakery')
      await h.underWay('hers', { from: 'bakery' })
      await h.underWay('theirs', { from: 'florist' })
      expect(await toldBy(() => h.restart())).toEqual([
        'Emptied the run hers: whose data it read was not recorded, and it may hold some of a customer organisation that is erased or being erased',
      ])
    })
  })
})
