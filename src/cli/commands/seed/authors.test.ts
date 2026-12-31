/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { insertSession, sessionBatches, splitAuthor } from './authors'
import type { SeedTableConfig } from '@/application/use-cases/seed/seed-config'

const tables: readonly SeedTableConfig[] = [
  {
    name: 'apps',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'author', type: 'created-by' },
      { name: 'updated_by', type: 'updated-by' },
    ],
  },
]

describe('splitAuthor', () => {
  test('takes the created-by field out of the row as its author, whatever its name', () => {
    expect(splitAuthor(tables, 'apps', { name: 'Atelier', author: 'user-1' })).toEqual({
      fields: { name: 'Atelier' },
      authorId: 'user-1',
    })
  })

  test('names no author when the row writes none', () => {
    expect(splitAuthor(tables, 'apps', { name: 'Kiosk' })).toEqual({
      fields: { name: 'Kiosk' },
      authorId: undefined,
    })
  })
})

describe('insertSession', () => {
  const run = buildSystemSession()

  test("is the run's session when the row names no author", () => {
    expect(insertSession(run, undefined)).toBe(run)
  })

  test("names the author's account when the row names one", () => {
    expect(insertSession(run, 'user-1').userId).toBe('user-1')
  })
})

describe('sessionBatches', () => {
  test('groups the rows by the session that writes them, in first-seen order', () => {
    const run = buildSystemSession()
    const rows = [{ name: 'a' }, { name: 'b' }, { name: 'c' }]
    const batches = sessionBatches(rows, (row) =>
      row['name'] === 'b' ? insertSession(run, 'user-1') : run
    )
    expect(batches.map((batch) => [batch.session.userId, batch.rows])).toEqual([
      [run.userId, [{ name: 'a' }, { name: 'c' }]],
      ['user-1', [{ name: 'b' }]],
    ])
  })
})
