/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { breakCycles } from './lookup-cycles-service'
import type { BaseIndex, FieldDecision } from './field-decision-service'
import type { Decided } from './table-report-service'

const index: BaseIndex = {
  tool: 'airtable',
  tableNames: new Map(),
  fieldNames: new Map(),
  sourceNames: new Map(),
  links: new Map(),
  accounts: true,
}

const row = (field: string, type: string, decision: Partial<FieldDecision>) => ({
  field: { sourceId: field, name: field, sourceType: type },
  name: field,
  decision: { outcome: 'mapped', settings: {}, seeded: true, ...decision } as FieldDecision,
})

const table = (name: string, other: string, reads: string): Decided => {
  return {
    name,
    table: { sourceId: name, name, fields: [], views: [], records: [] },
    rows: [
      row('link', 'multipleRecordLinks', { type: 'relationship', relatedTable: other }),
      row('seen', 'multipleLookupValues', {
        type: 'lookup',
        settings: { relationshipField: 'link', relatedField: reads },
      }),
    ],
  } as Decided
}

const typesOf = (decided: readonly Decided[]) =>
  decided.map((one) => one.rows.map((row) => row.decision.type))

describe('breakCycles', () => {
  test('leaves tables that do not read each other as they are', () => {
    const decided = [table('deals', 'people', 'name'), table('people', 'deals', 'name')]
    expect(breakCycles(index, decided)).toBe(decided)
  })

  test('keeps the last values of the later table’s field when two read each other', () => {
    const broken = breakCycles(index, [
      table('deals', 'people', 'seen'),
      table('people', 'deals', 'seen'),
    ])
    expect(typesOf(broken)[0]).toEqual(['relationship', 'lookup'])
    expect(typesOf(broken)[1]?.[1]).not.toBe('lookup')
  })
})
