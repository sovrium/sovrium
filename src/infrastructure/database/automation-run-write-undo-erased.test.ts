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
import { undoAfterErasureCases } from './automation-run-write-undo-erased-cases.test'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

describe('an undo giving back a person, on SQLite', () => {
  const sqlite = new SqliteDatabase(':memory:')
  applySqlitePragmas(sqlite)
  migrate(drizzle({ client: sqlite }), {
    migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite'),
  })
  sqlite.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'note', '{}', '[]', 0, 0)`
  )
  sqlite.run(
    `CREATE TABLE tasks (id INTEGER PRIMARY KEY DEFAULT 1, title TEXT,
       assignee TEXT REFERENCES auth_user(id) ON DELETE SET NULL,
       reviewer TEXT NOT NULL REFERENCES auth_user(id), watchers TEXT, edited_by TEXT, updated_at TEXT)`
  )
  const database: DatabaseService = {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
  afterAll(() => sqlite.close())
  undoAfterErasureCases(() => database)
})
