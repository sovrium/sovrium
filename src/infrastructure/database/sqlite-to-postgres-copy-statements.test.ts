/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { selectStatement, type ColumnPlan } from './sqlite-to-postgres-copy-statements'

const title: ColumnPlan = { name: 'title', type: 'text', kind: 'text', notNull: false }

describe('selectStatement: rows read in the order they were written', () => {
  test('reads by rowid, whatever the ids, a filter kept', () => {
    expect(selectStatement('entries', [title], '"id"', '"kept" = 1')).toBe(
      'SELECT "title", CAST("id" AS TEXT) AS "__row_id" FROM "entries" WHERE "kept" = 1 ORDER BY rowid'
    )
  })

  test('a history written out of id order is read back as written', () => {
    const sqlite = new Database(':memory:')
    sqlite.run('CREATE TABLE entries (id TEXT PRIMARY KEY, title TEXT)')
    const written: ReadonlyArray<readonly [string, string]> = [
      ['ffff', 'Draft'],
      ['0000', 'Reviewed'],
      ['8888', 'Approved'],
    ]
    for (const [id, text] of written) {
      sqlite.run('INSERT INTO entries (id, title) VALUES (?, ?)', [id, text])
    }
    // An update rewrites a row in place: it keeps its place in the written order.
    sqlite.run("UPDATE entries SET title = 'Draft, edited' WHERE id = 'ffff'")
    const rows = sqlite
      .query<{ readonly title: string }, []>(selectStatement('entries', [title], '"id"'))
      .all()
    expect(rows.map((row) => row.title)).toEqual(['Draft, edited', 'Reviewed', 'Approved'])
  })
})
