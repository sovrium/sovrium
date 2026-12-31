/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { Effect } from 'effect'
import { runMigrations } from '../drizzle/migrate'
import { initializeSchema } from '../schema/schema-initializer'
import type { App } from '@/domain/models/app'

/**
 * A declared table view must not stop a migration that changes ANOTHER table.
 *
 * `assets` carries a lookup field, so it is view-backed and its declared view
 * reads the engine's lookup view. The migration drops lookup views before any
 * table DDL; a declared view left standing then names a missing relation, and
 * SQLite re-validates every view when a column is renamed or dropped (and, with
 * `legacy_alter_table` off, when a table is renamed at the end of a rebuild;
 * `applySqlitePragmas` pins it ON). The boot would then fail on `locations`
 * with `error in view register_by_category: no such table: main.assets`.
 */

let priorDatabaseUrl: string | undefined
let tempDir: string
let dbPath: string

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-views-across-table-ddl-'))
  dbPath = join(tempDir, 'views-across-table-ddl.db')
  process.env.DATABASE_URL = `file:${dbPath}`
})

afterAll(() => {
  if (priorDatabaseUrl !== undefined) {
    process.env.DATABASE_URL = priorDatabaseUrl
  } else {
    delete process.env.DATABASE_URL
  }
  rmSync(tempDir, { recursive: true, force: true })
})

const appWithLocationField = (locationFieldName: string): App =>
  ({
    name: 'views-across-table-ddl',
    tables: [
      {
        id: 1,
        name: 'locations',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true },
          { id: 2, name: locationFieldName, type: 'long-text' },
        ],
      },
      {
        id: 2,
        name: 'assets',
        fields: [
          { id: 1, name: 'asset_tag', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'location',
            type: 'relationship',
            relatedTable: 'locations',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'location_name',
            type: 'lookup',
            relationshipField: 'location',
            relatedField: 'name',
          },
        ],
        views: [
          {
            id: 'register_by_tag',
            name: 'Register by tag',
            sorts: [{ field: 'asset_tag', direction: 'asc' }],
          },
        ],
      },
    ],
  }) as unknown as App

describe('declared table views across a migration of another table', () => {
  test('a field renamed on a table the view does not read keeps the boot and the view', async () => {
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
    await Effect.runPromise(initializeSchema(appWithLocationField('address')))

    const seed = new Database(dbPath)
    try {
      seed.run(`INSERT INTO locations (name, address) VALUES ('Storeroom', 'Back office')`)
      seed.run(`INSERT INTO assets (asset_tag, location) VALUES ('B-2', 1), ('A-1', 1)`)
    } finally {
      seed.close()
    }

    await Effect.runPromise(initializeSchema(appWithLocationField('street_address')))

    const db = new Database(dbPath, { readonly: true })
    try {
      const rows = db.query('SELECT asset_tag, location_name FROM register_by_tag').all() as {
        asset_tag: string
        location_name: string
      }[]
      expect(rows).toEqual([
        { asset_tag: 'A-1', location_name: 'Storeroom' },
        { asset_tag: 'B-2', location_name: 'Storeroom' },
      ])
      const location = db.query('SELECT name, street_address FROM locations').get()
      expect(location).toEqual({ name: 'Storeroom', street_address: 'Back office' })
    } finally {
      db.close()
    }
  })
})
