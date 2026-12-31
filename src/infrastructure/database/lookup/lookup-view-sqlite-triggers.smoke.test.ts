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
 * Smoke test for the SQLite **INSTEAD OF** trigger emission.
 *
 * Without these triggers, any SQLite table carrying a computed field (lookup /
 * rollup / count) is read-only when implemented as a VIEW: the first
 * `INSERT INTO <view>` fails with `cannot modify <view> because it is a view`.
 *
 * This test pins the contract end-to-end:
 *
 *   1. The view exists in `sqlite_master` (already covered upstream by the
 *      schema-initializer SQLite smoke test).
 *   2. Three sibling `<view>_{insert,update,delete}_trigger` rows exist in
 *      `sqlite_master` after boot — the emitter ran on the SQLite branch.
 *   3. `INSERT INTO <view>` succeeds and the writable column propagates to
 *      the underlying `<view>_base` row (the redirect target).
 *   4. `SELECT * FROM <view>` returns the inserted row with the computed
 *      count column evaluated against the related-records subquery.
 *   5. `UPDATE <view>` rewrites the writable column on the base row.
 *   6. `DELETE FROM <view>` removes the base row (and the view stops
 *      returning it).
 *
 * The check on `executeSQLStatements` (which is what `createLookupViewsEffect`
 * calls with the trigger statement list) is implicit — if the executor
 * throws on the SQLite-flavored trigger DDL, `initializeSchema` rejects and
 * the test fails at the `Effect.runPromise(initializeSchema(...))` line.
 */

let priorDatabaseUrl: string | undefined
let tempDir: string
let dbPath: string

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-lookup-view-sqlite-triggers-'))
  dbPath = join(tempDir, 'lookup-view-sqlite-triggers.db')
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

/**
 * Minimal two-table schema with a `count` field on the parent. The parent
 * becomes a VIEW (because `task_count` is a computed field); the child
 * remains a plain table. Triggers should make the parent writable.
 */
const app: App = {
  name: 'sqlite-instead-of-triggers-smoke',
  tables: [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        {
          name: 'tasks',
          type: 'relationship',
          relatedTable: 'tasks',
          relationType: 'one-to-many',
          foreignKey: 'project_id',
        },
        {
          name: 'task_count',
          type: 'count',
          relationshipField: 'tasks',
        },
      ],
    },
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        {
          name: 'project_id',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
} as unknown as App

describe('lookup-view-generators — SQLite INSTEAD OF triggers', () => {
  test('emits three sibling INSTEAD OF triggers for each VIEW-backed table', async () => {
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
    await Effect.runPromise(initializeSchema(app))

    const db = new Database(dbPath, { readonly: true })
    try {
      // 1. The `projects` table is implemented as a VIEW (because of `task_count`).
      const viewRows = db
        .query(`SELECT name FROM sqlite_master WHERE type = 'view' AND name = 'projects'`)
        .all() as { name: string }[]
      expect(viewRows).toHaveLength(1)

      // 2. Three sibling INSTEAD OF triggers exist on that view.
      const triggerRows = db
        .query(
          `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'projects' ORDER BY name`
        )
        .all() as { name: string }[]
      const triggerNames = triggerRows.map((row) => row.name)
      expect(triggerNames).toContain('projects_insert_trigger')
      expect(triggerNames).toContain('projects_update_trigger')
      expect(triggerNames).toContain('projects_delete_trigger')

      // 3. The trigger bodies route to `projects_base` (the underlying
      //    physical table holding writable columns).
      const insertSql = (
        db
          .query(
            `SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'projects_insert_trigger'`
          )
          .get() as { sql: string } | null
      )?.sql
      expect(insertSql).toBeDefined()
      expect(insertSql).toContain('INSTEAD OF INSERT ON projects')
      expect(insertSql).toContain('INSERT INTO projects_base')
    } finally {
      db.close()
    }
  })

  test('INSERT through the view succeeds and the computed count evaluates', async () => {
    const db = new Database(dbPath)
    try {
      // INSERT through the VIEW (which SQLite refuses on its own with "cannot
      // modify projects because it is a view"); INSTEAD OF INSERT trigger reroutes
      // to projects_base.
      db.run(`INSERT INTO projects (name) VALUES ('Website Redesign')`)

      // Read back through the VIEW — the row exists and `task_count` evaluates
      // to zero (no child rows yet).
      const projects = db.query(`SELECT id, name, task_count FROM projects`).all() as {
        id: number
        name: string
        task_count: number
      }[]
      expect(projects).toHaveLength(1)
      expect(projects[0]!.name).toBe('Website Redesign')
      // count returns 0 when no children — SQLite returns the integer 0; pg
      // returns the string '0'. Both .toEqual(0) and .toBe(0) work for the
      // number form, so assert through Number() to stay dialect-agnostic.
      expect(Number(projects[0]!.task_count)).toBe(0)

      // Insert two child tasks, then re-read through the view: the count
      // recomputes (the count subquery sees the new children).
      const projectId = projects[0]!.id
      db.run(`INSERT INTO tasks (title, project_id) VALUES ('Design', ?), ('Code', ?)`, [
        projectId,
        projectId,
      ])
      const afterChildren = db
        .query(`SELECT task_count FROM projects WHERE id = ?`)
        .get(projectId) as {
        task_count: number
      } | null
      expect(afterChildren).not.toBeNull()
      expect(Number(afterChildren!.task_count)).toBe(2)
    } finally {
      db.close()
    }
  })

  test('UPDATE through the view rewrites the writable column', async () => {
    const db = new Database(dbPath)
    try {
      // The row inserted in the prior test is still there (DB is reused
      // within the describe block).
      db.run(`UPDATE projects SET name = 'Website Redesign v2' WHERE name = 'Website Redesign'`)

      const renamed = db
        .query(`SELECT name FROM projects WHERE name = 'Website Redesign v2'`)
        .all() as { name: string }[]
      expect(renamed).toHaveLength(1)

      // The base row was rewritten too (proving the trigger redirected the
      // UPDATE to projects_base, not just the view layer).
      const baseRow = db
        .query(`SELECT name FROM projects_base WHERE name = 'Website Redesign v2'`)
        .all() as { name: string }[]
      expect(baseRow).toHaveLength(1)
    } finally {
      db.close()
    }
  })

  test('DELETE through the view removes the underlying base row', async () => {
    const db = new Database(dbPath)
    try {
      // Insert a throwaway row to delete.
      db.run(`INSERT INTO projects (name) VALUES ('Throwaway')`)
      const before = db.query(`SELECT COUNT(*) as count FROM projects_base`).get() as {
        count: number
      }
      const baseCountBefore = Number(before.count)

      db.run(`DELETE FROM projects WHERE name = 'Throwaway'`)

      // Row gone from both the view and the base table.
      const viewAfter = db
        .query(`SELECT name FROM projects WHERE name = 'Throwaway'`)
        .all() as unknown[]
      expect(viewAfter).toHaveLength(0)

      const after = db.query(`SELECT COUNT(*) as count FROM projects_base`).get() as {
        count: number
      }
      expect(Number(after.count)).toBe(baseCountBefore - 1)
    } finally {
      db.close()
    }
  })

  test('direct write to projects_base still works (trigger only intercepts the view)', async () => {
    const db = new Database(dbPath)
    try {
      // The base table remains directly writable — the trigger fires only on
      // statements targeting the VIEW, not its underlying physical table.
      db.run(`INSERT INTO projects_base (name) VALUES ('Direct base insert')`)

      const direct = db
        .query(`SELECT name FROM projects WHERE name = 'Direct base insert'`)
        .all() as { name: string }[]
      expect(direct).toHaveLength(1)
    } finally {
      db.close()
    }
  })
})
