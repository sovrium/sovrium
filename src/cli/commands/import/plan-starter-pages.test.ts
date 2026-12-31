/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { starterPageFor } from '@/domain/models/import/starter-page-service'
import { planTables } from '@/domain/models/import/table-mapper-service'
import { adaptTabularGrid } from '@/domain/models/import/tabular-adapter-service'
import { planStarterPages, starterPagesOf } from './plan-starter-pages'

const tables = planTables(
  adaptTabularGrid('csv', 'contacts', [['Full name'], ['Inès Moreau']]).base,
  { tool: 'csv', into: EMPTY_APP }
).tables

describe('planStarterPages', () => {
  test('writes a page per table and reports it', () => {
    const part = planStarterPages(tables, { existingPages: [], migratedPages: [] })
    expect(part.pages.map((page) => page['path'])).toEqual(['/contacts'])
    expect(part.starterPages).toEqual([{ table: 'contacts', path: '/contacts' }])
    expect(part.unmapped).toEqual([])
  })

  test('skips a path the config already answers, with an unmapped page note', () => {
    const part = planStarterPages(tables, {
      existingPages: [{ name: 'directory', path: '/contacts' }],
      migratedPages: [],
    })
    expect(part.pages).toEqual([])
    expect(part.starterPages).toEqual([])
    expect(part.unmapped).toEqual([
      expect.objectContaining({
        kind: 'page',
        domain: 'tables',
        source: 'contacts page (/contacts)',
      }),
    ])
  })

  test('skips a path a migrated page takes', () => {
    const part = planStarterPages(tables, {
      existingPages: [],
      migratedPages: [{ name: 'home', path: '/contacts' }],
    })
    expect(part.pages).toEqual([])
  })

  test('says nothing when the config already holds the same page (a re-run)', () => {
    const same = starterPageFor(tables[0]!)
    const part = planStarterPages(tables, {
      existingPages: [same],
      migratedPages: [],
    })
    expect(part).toEqual({ pages: [], unmapped: [], starterPages: [] })
  })
})

describe('starterPagesOf', () => {
  test('adds nothing and no report key without --pages', () => {
    const run = starterPagesOf({ parsed: {} }, tables, [])
    expect(run.section).toEqual({})
    const additions = { tables: [tables[0]!.entry], pages: [] }
    expect(run.extend(additions)).toEqual(additions)
  })

  test('adds the pages and never widens the read of a table', () => {
    const run = starterPagesOf({ pages: true, parsed: { auth: {} } }, tables, [])
    const extended = run.extend({ tables: [tables[0]!.entry], pages: [] })
    expect(extended.tables[0]?.['permissions']).toBeUndefined()
    expect(extended.pages).toHaveLength(1)
    expect(run.pages[0]?.['access']).toBe('authenticated')
    expect(run.section).toEqual({ starterPages: [{ table: 'contacts', path: '/contacts' }] })
  })
})
