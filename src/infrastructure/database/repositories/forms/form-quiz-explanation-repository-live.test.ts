/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { keptExplanationsSql } from './form-quiz-explanation-repository-live'

/** A trainer's explanations table holding many rows, drafts and older kept ones among them. */
const seeded = () => {
  const db = new Database(':memory:')
  db.run(
    'CREATE TABLE quiz_explanations (id INTEGER PRIMARY KEY, question TEXT, explanation TEXT, kept INTEGER, updated_at TEXT, deleted_at TEXT)'
  )
  const insert = db.prepare(
    'INSERT INTO quiz_explanations (id, question, explanation, kept, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
  Array.from({ length: 200 }, (_, index) =>
    insert.run(index + 1, 'exit_route', `older ${index}`, 1, '2026-11-13T09:00:00Z', null)
  )
  insert.run(501, 'exit_route', 'latest kept', 1, '2026-11-13T12:00:00Z', null)
  insert.run(502, 'exit_route', 'a newer draft', 0, '2026-11-13T13:00:00Z', null)
  insert.run(503, 'exit_route', 'a newer deleted row', 1, '2026-11-13T14:00:00Z', '2026-11-13')
  insert.run(601, 'assembly_point', 'lower id', 1, '2026-11-13T10:00:00Z', null)
  insert.run(602, 'assembly_point', 'higher id', 1, '2026-11-13T10:00:00Z', null)
  insert.run(701, 'not_graded', 'never read', 1, '2026-11-13T10:00:00Z', null)
  return db
}

describe('keptExplanationsSql', () => {
  test('returns one row per graded question: the latest kept, then the highest id, never a draft', () => {
    const db = seeded()
    const query = new SQLiteDialect().sqlToQuery(
      keptExplanationsSql(beyondOrganizations(dialectOf('sqlite')), {
        table: 'quiz_explanations',
        questionColumn: 'question',
        textColumn: 'explanation',
        keptColumn: 'kept',
        questions: ['exit_route', 'assembly_point', 'extinguishers'],
      })
    )
    const rows = db.prepare(query.sql).all(...(query.params as never[])) as {
      question: string
      text: string
    }[]
    expect(rows.toSorted((a, b) => a.question.localeCompare(b.question))).toEqual([
      { question: 'assembly_point', text: 'higher id' },
      { question: 'exit_route', text: 'latest kept' },
    ])
    expect(query.params).toContain('exit_route')
    expect(query.sql).not.toContain('exit_route')
  })
})
