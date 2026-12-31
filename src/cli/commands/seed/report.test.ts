/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dryRunLines, seedTableResultsOf } from './report'
import type { SeedPlan } from '@/application/use-cases/seed/seed-plan'

const plan: SeedPlan = {
  order: ['programmes'],
  tables: [
    {
      name: 'programmes',
      fileName: 'programmes.yaml',
      records: [
        { key: 'a', fields: { code: { kind: 'literal', value: 'A' } } },
        { key: 'b', fields: { code: { kind: 'literal', value: 'B' } } },
      ],
      mergeOn: ['code'],
      manyToManyFields: [],
      inScope: true,
    },
  ],
}

describe('dryRunLines', () => {
  test('upsert says "would write" and names the mode, never "would create"', () => {
    expect(dryRunLines(plan, 'upsert')).toEqual([
      '[dry-run] programmes: would write 2 records (mode: upsert)',
    ])
  })

  test('the inserting modes still say "would create"', () => {
    expect(dryRunLines(plan, 'if-empty')).toEqual(['[dry-run] programmes: would create 2 records'])
    expect(dryRunLines(plan, 'replace')).toEqual(['[dry-run] programmes: would create 2 records'])
  })

  test('a table named in the order but absent from the plan prints nothing', () => {
    expect(dryRunLines({ ...plan, order: ['missing'] }, 'upsert')).toEqual([])
  })
})

describe('dryRunLines under if-empty with row counts', () => {
  test('a table that holds rows is reported as the skip the real run would make', () => {
    expect(dryRunLines(plan, 'if-empty', new Map([['programmes', 3]]))).toEqual([
      '[dry-run] programmes: would skip (3 rows already present)',
    ])
  })

  test('counts change nothing under the other modes', () => {
    expect(dryRunLines(plan, 'replace', new Map([['programmes', 3]]))).toEqual([
      '[dry-run] programmes: would create 2 records',
    ])
  })
})

describe('seedTableResultsOf', () => {
  test('reads one entry per table of the order, from every line shape the run prints', () => {
    const order = ['a', 'b', 'c', 'd', 'e', 'f']
    const lines = [
      'a: created 2 records',
      'b: created 1, updated 4',
      'c: skipped (5 rows already present)',
      '[dry-run] d: would create 3 records',
      '[dry-run] e: would write 6 records (mode: upsert)',
      '[dry-run] f: would skip (1 rows already present)',
      '[dry-run] no changes written',
    ]
    expect(seedTableResultsOf(order, lines)).toEqual([
      { table: 'a', outcome: 'seeded', created: 2, updated: 0 },
      { table: 'b', outcome: 'seeded', created: 1, updated: 4 },
      { table: 'c', outcome: 'skipped', created: 0, updated: 0, present: 5 },
      { table: 'd', outcome: 'seeded', created: 3, updated: 0 },
      { table: 'e', outcome: 'seeded', created: 6, updated: 0 },
      { table: 'f', outcome: 'skipped', created: 0, updated: 0, present: 1 },
    ])
  })

  test('a table called accounts is read from its own line, not the accounts line', () => {
    const lines = [
      'accounts: created 1, invited 0, 0 already present',
      'accounts: created 4 records',
    ]
    expect(seedTableResultsOf(['accounts'], lines)).toEqual([
      { table: 'accounts', outcome: 'seeded', created: 4, updated: 0 },
    ])
  })

  test('a table with no line of its own has no entry', () => {
    expect(seedTableResultsOf(['ghost'], ['other: created 1 records'])).toEqual([])
  })
})
