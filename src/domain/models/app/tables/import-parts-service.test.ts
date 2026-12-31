/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { importPartsOf } from './import-parts-service'
import { planImport, type ImportToPlan } from './import-plan-service'
import type { ImportedLink } from './import-links-service'

const keyOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '')

const manager: ImportedLink = {
  field: 'manager',
  relatedTable: 'contacts',
  many: false,
  shownFields: ['name'],
}

const inputOf = (over: Partial<ImportToPlan> & Pick<ImportToPlan, 'rows'>): ImportToPlan => ({
  keyOf,
  tableName: 'contacts',
  links: [manager],
  found: new Map(),
  strategy: 'match',
  verdicts: over.rows.map(() => ({ kind: 'added' })),
  recogniser: 'name',
  refused: new Set(),
  translatable: new Set(),
  ...over,
})

describe('importPartsOf', () => {
  const rows = [{ name: 'Ana', manager: 'Bo' }, { name: 'Bo' }, { name: 'Cy' }]

  test('sends the new rows first, then the records to complete', () => {
    const plan = planImport(
      inputOf({
        rows,
        verdicts: [
          { kind: 'completed', id: '1', fills: ['manager'] },
          { kind: 'added' },
          { kind: 'added' },
        ],
      })
    )
    expect(importPartsOf(plan, 'match', 1)).toEqual([
      { strategy: 'create', rows: [1] },
      { strategy: 'create', rows: [2] },
      { strategy: 'match', rows: [0] },
    ])
  })

  test('an overwriting import sends a row after the part of the one it names', () => {
    const plan = planImport(inputOf({ rows, strategy: 'overwrite' }))
    expect(importPartsOf(plan, 'overwrite', 100)).toEqual([
      { strategy: 'overwrite', rows: [1] },
      { strategy: 'overwrite', rows: [0, 2] },
    ])
    expect(importPartsOf(planImport(inputOf({ rows: [] })), 'match', 100)).toEqual([])
  })
})
