/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, describe } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { applySqlitePragmas } from '@/infrastructure/database/sql/sqlite-pragmas'
import { rebuildCases } from './admin-search-rebuild-erased-cases.test'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

describe('a rebuild of the search index as an account is erased, on SQLite', () => {
  const sqlite = new SqliteDatabase(':memory:')
  applySqlitePragmas(sqlite)
  migrate(drizzle({ client: sqlite }), {
    migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite'),
  })
  sqlite.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'note', '{}', '[]', 0, 0)`
  )
  const database: DatabaseService = {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
  afterAll(() => sqlite.close())
  rebuildCases(() => database)
})
