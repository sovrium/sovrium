/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { storedLinksValueOf } from '@/domain/models/app/tables/stored-links-filter-service'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import { storedLinksDdlCondition } from '../views/stored-links-condition'
import { linkedRecordsFragment } from './linked-records-fragment'
import { beyondOrganizations } from './statement/tenant-relation'
import type { SQL } from 'drizzle-orm'

/**
 * Articles 1 to 5 linked to labels: 1 to nothing, 2 to [7], 3 to [8], 4 to
 * [7, 8], 5 to [8, 9]. Each condition run on SQLite, bound and as a view
 * definition spells it.
 */
const ends = { sourceTable: 'articles', relatedTable: 'labels', linkTable: 'articles_labels' }
const database = new Database(':memory:')
database.run('CREATE TABLE articles (id INTEGER PRIMARY KEY)')
database.run('INSERT INTO articles (id) VALUES (1), (2), (3), (4), (5)')
database.run('CREATE TABLE articles_labels (article_id INTEGER, label_id INTEGER)')
database.run('INSERT INTO articles_labels VALUES (2, 7), (3, 8), (4, 7), (4, 8), (5, 8), (5, 9)')
afterAll(() => database.close())

const idsWhere = (where: string, params: readonly string[] = []) =>
  database
    .query<{ id: number }, string[]>(`SELECT id FROM articles WHERE ${where} ORDER BY id`)
    .all(...params)
    .map((row) => row.id)

const onSqlite = beyondOrganizations({ kind: 'sqlite', sql: dialectSqlStrategyFor('sqlite') })

const bound = (value: Parameters<typeof linkedRecordsFragment>[1]) => {
  const query = new SQLiteDialect().sqlToQuery(linkedRecordsFragment(onSqlite, value) as SQL)
  return idsWhere(query.sql, query.params as string[])
}

describe('a condition on the links as stored', () => {
  test.each([
    ['equals', '7', [2, 4]],
    ['in', ['7', '9'], [2, 4, 5]],
    ['in', [], []],
    ['notEquals', '7', [3, 5]],
    ['notIn', ['7', '9'], [3]],
    ['notIn', [], [2, 3, 4, 5]],
    ['notEquals', null, []],
    ['notEquals', "7') OR ('1' = '1", [2, 3, 4, 5]],
  ])('%s %p keeps %p', (operator, value, kept) => {
    const links = storedLinksValueOf(ends, operator, value)!
    expect(bound(links)).toEqual(kept)
    expect(idsWhere(storedLinksDdlCondition(links, '"id"'))).toEqual(kept)
    expect(idsWhere(storedLinksDdlCondition(links, 'articles."id"'))).toEqual(kept)
  })
})

describe('a condition a reader sends', () => {
  test('notEquals and notIn also keep a row linked to nothing', () => {
    expect(bound({ operator: 'notEquals', ...ends, ids: ['7'] })).toEqual([1, 3, 5])
    expect(bound({ operator: 'notIn', ...ends, ids: ['7', '9'] })).toEqual([1, 3])
    expect(bound({ operator: 'notIn', ...ends, ids: [] })).toEqual([1, 2, 3, 4, 5])
  })
})
