/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  concurrentBuildStatement,
  planPaletteIndex,
  reconcileCommandSearchIndexesConcurrently,
} from './command-search-fts-concurrent'

const WANTED = 'cs_fts_tickets_ab12cd34'

describe('planPaletteIndex', () => {
  test('builds the wanted index on a table that has none', () => {
    expect(planPaletteIndex([], WANTED)).toEqual({ drops: [], create: true })
  })

  test('leaves a usable wanted index alone', () => {
    expect(planPaletteIndex([{ name: WANTED, valid: true }], WANTED)).toEqual({
      drops: [],
      create: false,
    })
  })

  test('drops a cut-off build of the wanted index and builds it again', () => {
    expect(planPaletteIndex([{ name: WANTED, valid: false }], WANTED)).toEqual({
      drops: [WANTED],
      create: true,
    })
  })

  test('drops an index of another column set, keeping a usable wanted one', () => {
    const existing = [
      { name: 'cs_fts_tickets_00000000', valid: true },
      { name: WANTED, valid: true },
    ]
    expect(planPaletteIndex(existing, WANTED)).toEqual({
      drops: ['cs_fts_tickets_00000000'],
      create: false,
    })
  })

  test('drops an index of another column set and builds the wanted one', () => {
    expect(planPaletteIndex([{ name: 'cs_fts_tickets_00000000', valid: true }], WANTED)).toEqual({
      drops: ['cs_fts_tickets_00000000'],
      create: true,
    })
  })
})

describe('concurrentBuildStatement', () => {
  test('builds the palette index concurrently, skipping a name already taken', () => {
    const statement = concurrentBuildStatement({
      queriedRelation: 'tickets',
      physicalTable: 'tickets',
      columns: ['subject'],
    })
    expect(statement).toStartWith('CREATE INDEX CONCURRENTLY IF NOT EXISTS "cs_fts_tickets_')
    expect(statement).toContain('ON "tickets" USING GIN')
  })
})

describe('reconcileCommandSearchIndexesConcurrently', () => {
  test('does nothing on SQLite, where the start builds the palette index inline', async () => {
    const tables = [
      {
        id: 1,
        name: 'tickets',
        fields: [{ id: 1, name: 'subject', type: 'single-line-text' as const }],
      },
    ]
    await expect(
      Effect.runPromise(
        reconcileCommandSearchIndexesConcurrently({ dialect: 'sqlite', path: ':memory:' }, tables)
      )
    ).resolves.toBeUndefined()
  })
})
