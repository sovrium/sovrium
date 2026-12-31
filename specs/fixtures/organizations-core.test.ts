/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  holds,
  insertRow,
  markerOf,
  memberRow,
  missingEnginePiece,
  organizationRow,
  selectRows,
  storedValue,
  tableReference,
  tablesHolding,
  unsuccessfulAnswer,
  updateRows,
  type Statement,
} from './organizations-core'

const ORGANIZATION = { id: 'org-1', name: 'First Organisation' }

/** The tables of the organisation plugin on SQLite, as the migrations declare them. */
const sqliteWithOrganizations = (): Database => {
  const db = new Database(':memory:')
  db.run(
    'CREATE TABLE auth_organization (id text PRIMARY KEY NOT NULL, name text NOT NULL, slug text NOT NULL UNIQUE, created_at integer NOT NULL)'
  )
  db.run(
    'CREATE TABLE auth_member (id text PRIMARY KEY NOT NULL, organization_id text NOT NULL, user_id text NOT NULL, role text NOT NULL, created_at integer NOT NULL)'
  )
  db.run('CREATE TABLE plans (id integer PRIMARY KEY, label text)')
  return db
}

const run = (db: Database, { sql, params }: Statement): unknown[] =>
  db.query(sql).all(...(params as string[]))

describe('tableReference', () => {
  test('writes an engine table with its schema on PostgreSQL and its prefix on SQLite', () => {
    expect(tableReference('postgres', 'auth.member')).toBe('"auth"."member"')
    expect(tableReference('sqlite', 'auth.member')).toBe('"auth_member"')
  })

  test('writes a table of the app by its bare name on both', () => {
    expect(tableReference('postgres', 'invoices')).toBe('"invoices"')
    expect(tableReference('sqlite', 'invoices')).toBe('"invoices"')
  })

  test('doubles a quote inside a name', () => {
    expect(tableReference('postgres', 'a"b')).toBe('"a""b"')
  })
})

describe('storedValue', () => {
  test('keeps a date as milliseconds on SQLite and as ISO text on PostgreSQL', () => {
    const date = new Date('2026-12-23T10:00:00.000Z')
    expect(storedValue('sqlite', date)).toBe(date.getTime())
    expect(storedValue('postgres', date)).toBe('2026-12-23T10:00:00.000Z')
  })

  test('encodes what SQLite cannot bind, and leaves PostgreSQL values alone', () => {
    expect(storedValue('sqlite', true)).toBe(1)
    expect(storedValue('sqlite', ['x'])).toBe('["x"]')
    expect(storedValue('sqlite', null)).toBeNull()
    expect(storedValue('postgres', true)).toBe(true)
  })
})

describe('statements', () => {
  test('number their PostgreSQL placeholders across the change and the condition', () => {
    expect(
      updateRows('postgres', 'auth.session', { active_organization_id: 'o' }, { user_id: 'u' })
    ).toEqual({
      sql: 'UPDATE "auth"."session" SET "active_organization_id" = $1 WHERE "user_id" = $2',
      params: ['o', 'u'],
    })
  })

  test('read every row when no condition is given', () => {
    expect(selectRows('postgres', 'plans')).toEqual({ sql: 'SELECT * FROM "plans"', params: [] })
  })

  test('insert a row and give its id back', () => {
    expect(insertRow('postgres', 'plans', { label: 'Basic' })).toEqual({
      sql: 'INSERT INTO "plans" ("label") VALUES ($1) RETURNING id',
      params: ['Basic'],
    })
  })
})

describe('the rows of an organisation, on a real SQLite', () => {
  test('are written with every value the tables require, and read back', () => {
    const db = sqliteWithOrganizations()
    run(db, organizationRow('sqlite', ORGANIZATION))
    run(db, memberRow('sqlite', { organization: ORGANIZATION, userId: 'u-1', role: 'owner' }))

    expect(run(db, selectRows('sqlite', 'auth.organization', { id: 'org-1' }))).toMatchObject([
      { id: 'org-1', name: 'First Organisation', slug: 'org-1' },
    ])
    expect(run(db, selectRows('sqlite', 'auth.member', { user_id: 'u-1' }))).toMatchObject([
      { organization_id: 'org-1', role: 'owner' },
    ])
  })

  test('tablesHolding names the tables that have the column, and no other', () => {
    const db = sqliteWithOrganizations()
    const tables = (run(db, tablesHolding('sqlite', 'organization_id')) as { table: string }[]).map(
      ({ table }) => table
    )

    expect(tables).toEqual(['auth_member'])
    expect(holds('sqlite', tables, 'auth.member')).toBe(true)
    expect(holds('sqlite', tables, 'plans')).toBe(false)
  })
})

describe('markerOf', () => {
  test('is one word, different per organisation and per table', () => {
    const markers = (['a', 'b'] as const).flatMap((key) =>
      ['invoices', 'project_files'].map((table) => markerOf(key, table))
    )
    expect(new Set(markers).size).toBe(4)
    for (const marker of markers) {
      expect(marker).toMatch(/^[a-z0-9]+$/)
      expect(markers.filter((other) => other.includes(marker))).toEqual([marker])
    }
  })
})

describe('the messages of what the engine lacks', () => {
  test('name the missing piece', () => {
    expect(missingEnginePiece('the column x').message).toContain('the column x')
  })

  test('give the status, the body and the contract of a route that did not succeed', () => {
    const { message } = unsuccessfulAnswer('POST /x', { status: 404, body: '' })
    expect(message).toContain('POST /x answered 404: (no body)')
    expect(message).toContain('ADR-185')
  })
})
