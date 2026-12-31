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
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { runMigrations } from '../drizzle/migrate'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { initializeSchema } from './schema-initializer'
import {
  canonicalSqliteDefinition,
  findStaleViewDefinition,
  probeStatementOf,
  triggerFunctionOf,
} from './view-definition-drift'
import type { App } from '@/domain/models/app'

describe('canonicalSqliteDefinition', () => {
  test('folds whitespace, a trailing semicolon and the case of the leading keywords', () => {
    expect(canonicalSqliteDefinition('  create view projects AS\n  SELECT  1;\n')).toBe(
      canonicalSqliteDefinition('CREATE VIEW projects AS SELECT 1')
    )
  })

  test('tells two different bodies apart', () => {
    expect(canonicalSqliteDefinition('CREATE VIEW p AS SELECT 1')).not.toBe(
      canonicalSqliteDefinition('CREATE VIEW p AS SELECT 2')
    )
  })
})

describe('probeStatementOf', () => {
  test('rewrites a generated view into the temporary probe', () => {
    expect(probeStatementOf('CREATE OR REPLACE VIEW projects AS\n  SELECT 1')).toBe(
      'CREATE TEMPORARY VIEW sovrium_view_definition_probe AS\n  SELECT 1'
    )
  })

  test('answers nothing for a statement of another shape', () => {
    expect(probeStatementOf('DROP VIEW projects')).toBeUndefined()
  })
})

describe('triggerFunctionOf', () => {
  test('reads a PostgreSQL trigger function as its name and the body pg_proc keeps', () => {
    expect(
      triggerFunctionOf(
        'CREATE OR REPLACE FUNCTION notes_instead_of_delete()\nRETURNS TRIGGER AS $$\nBEGIN\n  DELETE FROM notes_base WHERE id = OLD.id;\n  RETURN OLD;\nEND;\n$$ LANGUAGE plpgsql'
      )
    ).toEqual({
      name: 'notes_instead_of_delete',
      body: '\nBEGIN\n  DELETE FROM notes_base WHERE id = OLD.id;\n  RETURN OLD;\nEND;\n',
    })
  })

  test('answers nothing for a trigger or a view', () => {
    expect(triggerFunctionOf('CREATE TRIGGER t INSTEAD OF DELETE ON notes')).toBeUndefined()
    expect(triggerFunctionOf('CREATE OR REPLACE VIEW notes AS SELECT 1')).toBeUndefined()
  })
})

/**
 * The fast path must not mistake a view the migration just wrote for a stale
 * one — or every boot would migrate. Lookups through a link to one record and
 * through many, a rollup, a count and a formula over a lookup, on SQLite, then
 * a view replaced by hand. (PostgreSQL's probe is covered by the E2E specs.)
 */
describe('findStaleViewDefinition on SQLite', () => {
  let priorDatabaseUrl: string | undefined
  let tempDir: string
  let dbPath: string

  beforeAll(() => {
    priorDatabaseUrl = process.env.DATABASE_URL
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-view-drift-'))
    dbPath = join(tempDir, 'views.db')
    process.env.DATABASE_URL = `file:${dbPath}`
  })

  afterAll(() => {
    if (priorDatabaseUrl !== undefined) process.env.DATABASE_URL = priorDatabaseUrl
    else delete process.env.DATABASE_URL
    rmSync(tempDir, { recursive: true, force: true })
  })

  const app = {
    name: 'view-drift',
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'tags',
            type: 'relationship',
            relatedTable: 'tags',
            relationType: 'many-to-many',
          },
          {
            id: 3,
            name: 'tag_names',
            type: 'lookup',
            relationshipField: 'tags',
            relatedField: 'name',
          },
        ],
      },
      {
        id: 2,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'hours', type: 'integer' },
          {
            id: 3,
            name: 'project',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'many-to-one',
          },
          {
            id: 4,
            name: 'author',
            type: 'relationship',
            relatedTable: 'authors',
            relationType: 'many-to-one',
          },
          {
            id: 5,
            name: 'project_title',
            type: 'lookup',
            relationshipField: 'project',
            relatedField: 'title',
          },
          { id: 6, name: 'label', type: 'formula', formula: 'UPPER(project_title)' },
        ],
      },
      {
        id: 3,
        name: 'tags',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'scopes', type: 'multi-select', options: ['law', 'tax'] },
          { id: 3, name: 'seen_on', type: 'date' },
          { id: 4, name: 'active', type: 'checkbox' },
          {
            id: 5,
            name: 'authors',
            type: 'relationship',
            relatedTable: 'authors',
            relationType: 'many-to-many',
          },
        ],
        views: [
          {
            id: 'law-tags',
            name: 'Law tags',
            filters: {
              and: [
                { field: 'scopes', operator: 'notIn', value: ['tax'] },
                { field: 'active', operator: 'equals', value: true },
                { field: 'authors', operator: 'notEquals', value: 2 },
                { or: [{ field: 'seen_on', operator: 'lessThan', value: '$today' }] },
              ],
            },
            sorts: [{ field: 'name', direction: 'asc' }],
            fields: ['name', 'scopes'],
          },
          { id: 'all_tags', name: 'All tags' },
          { id: 'named', name: 'Named', query: "SELECT id FROM tags WHERE name <> '';  " },
          { id: 7, name: 'Served by the records API only' },
        ],
      },
      {
        id: 4,
        name: 'authors',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'notes',
            type: 'relationship',
            relatedTable: 'notes',
            relationType: 'one-to-many',
            reciprocalField: 'author',
          },
          {
            id: 3,
            name: 'hours',
            type: 'rollup',
            relationshipField: 'notes',
            relatedField: 'hours',
            aggregation: 'sum',
          },
          { id: 4, name: 'note_count', type: 'count', relationshipField: 'notes' },
        ],
      },
    ],
  } as unknown as App

  const staleOf = async (): Promise<string | undefined> => {
    const db = new Database(dbPath)
    try {
      return await findStaleViewDefinition(sqliteTransactionLike(db), app.tables ?? [], 'sqlite')
    } finally {
      db.close()
    }
  }

  test('finds nothing stale right after the migration wrote the views', async () => {
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
    await Effect.runPromise(initializeSchema(app))
    expect(await staleOf()).toBeUndefined()
  })

  test('names a view whose installed definition was replaced', async () => {
    const db = new Database(dbPath)
    try {
      db.run('DROP VIEW projects')
      db.run('CREATE VIEW projects AS SELECT base.*, NULL AS tag_names FROM projects_base AS base')
    } finally {
      db.close()
    }
    expect(await staleOf()).toBe('projects')
  })

  test('a boot rebuilds it, and nothing is stale after', async () => {
    await Effect.runPromise(initializeSchema(app))
    expect(await staleOf()).toBeUndefined()
  })

  test('names a view that gives a stored column for a field it works out, and a boot corrects it', async () => {
    const db = new Database(dbPath)
    try {
      db.run('ALTER TABLE notes_base ADD COLUMN project_title TEXT')
      expect(await staleOf()).toBe('notes')
      await Effect.runPromise(initializeSchema(app))
      expect(await staleOf()).toBeUndefined()
      const { sql } = db.query("SELECT sql FROM sqlite_master WHERE name = 'notes'").get() as {
        sql: string
      }
      expect(sql).not.toContain('base.*')
      const held = db.query("SELECT name FROM pragma_table_info('notes_base')").all()
      expect(held).toContainEqual({ name: 'project_title' })
    } finally {
      db.close()
    }
  })

  test('names a declared view written by another version, and a boot rebuilds it', async () => {
    const db = new Database(dbPath)
    try {
      db.run('DROP VIEW "law-tags"')
      db.run(`CREATE VIEW "law-tags" AS SELECT name FROM tags WHERE "scopes" NOT IN ('tax')`)
    } finally {
      db.close()
    }
    expect(await staleOf()).toBe('law-tags')
    await Effect.runPromise(initializeSchema(app))
    expect(await staleOf()).toBeUndefined()
  })
})
