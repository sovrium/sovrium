/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect, Layer } from 'effect'
import { CellColorsRepository } from '@/application/ports/repositories/tables/cell-colors-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { CellColorsRepositoryLive } from './cell-colors-repository-live'
import type { Table } from '@/domain/models/app/tables'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The colour write answers each record it wrote, as an `update` of the table
 * holding the row before and after, so the program can announce it.
 */

const TABLE = {
  id: 1,
  name: 'expenses',
  fields: [{ id: 1, name: 'spent', type: 'number' }],
} as unknown as Table

let sqlite: BunSqlite
let layer: Layer.Layer<CellColorsRepository>

beforeAll(() => {
  sqlite = new BunSqlite(':memory:')
  sqlite.run('CREATE TABLE expenses (id INTEGER PRIMARY KEY, spent REAL, _cell_colors TEXT)')
  sqlite.run('INSERT INTO expenses (id, spent) VALUES (1, 60)')
  const db = drizzle({ client: sqlite }) as unknown as PortableDb
  layer = CellColorsRepositoryLive.pipe(
    Layer.provide(Layer.succeed(Database, { client: db, dialect: dialectOf('sqlite') }))
  )
})

afterAll(() => sqlite?.close())

describe('CellColorsRepositoryLive.apply', () => {
  test('answers each record it coloured with its row before and after, and skips an unknown id', async () => {
    const written = await Effect.runPromise(
      CellColorsRepository.use((repository) =>
        repository.apply({
          table: TABLE,
          entries: [
            { id: '1', colors: { spent: '#bfdbfe' } },
            { id: '99', colors: { spent: '#bfdbfe' } },
          ],
        })
      ).pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
    )
    expect(written).toHaveLength(1)
    const [change] = written
    expect(change).toMatchObject({ tableName: 'expenses', event: 'update', recordId: '1' })
    expect(change?.previous).toMatchObject({ id: 1, spent: 60, _cell_colors: null })
    expect(change?.row).toMatchObject({ id: 1, spent: 60 })
    expect(String(change?.row?.['_cell_colors'])).toContain('#bfdbfe')
  })
})
