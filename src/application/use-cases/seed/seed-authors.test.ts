/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withoutSkippedAuthorValues } from './seed-authors'
import type { PlannedSeedTable } from './seed-checks'
import type { SeedTableConfig } from './seed-config'

const tables: readonly SeedTableConfig[] = [
  {
    name: 'apps',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'created_by', type: 'created-by' },
      { name: 'updated_by', type: 'updated-by' },
    ],
  },
]

const planned = (
  fields: PlannedSeedTable['records'][number]['fields'],
  inScope = true
): PlannedSeedTable => ({
  name: 'apps',
  fileName: 'apps.yaml',
  records: [{ key: 'atelier', fields }],
  mergeOn: [],
  manyToManyFields: [],
  inScope,
})

describe('withoutSkippedAuthorValues', () => {
  test("keeps '@user:<email>' on a created-by field, and warns about nothing", () => {
    const fields = {
      name: { kind: 'literal', value: 'Atelier booking' },
      created_by: { kind: 'user', email: 'camille@studio.example' },
    } as const
    const outcome = withoutSkippedAuthorValues([planned(fields)], tables)
    expect(outcome.warnings).toEqual([])
    expect(outcome.tables[0]?.records[0]?.fields).toEqual(fields)
  })

  test('skips a plain created-by value and any updated-by value, one warning each', () => {
    const outcome = withoutSkippedAuthorValues(
      [
        planned({
          name: { kind: 'literal', value: 'Atelier booking' },
          created_by: { kind: 'literal', value: 'Camille Laurent' },
          updated_by: { kind: 'user', email: 'ines@studio.example' },
        }),
      ],
      tables
    )
    expect(outcome.tables[0]?.records[0]?.fields).toEqual({
      name: { kind: 'literal', value: 'Atelier booking' },
    })
    expect(outcome.warnings).toHaveLength(2)
    for (const [warning, field] of outcome.warnings.map((w, i) => [
      w,
      ['created_by', 'updated_by'][i],
    ])) {
      expect(warning).toContain('apps.yaml (key "atelier")')
      expect(warning).toContain(`field "${field}" skipped`)
    }
  })

  test('leaves a table outside the run untouched', () => {
    const fields = { created_by: { kind: 'literal', value: 'Camille Laurent' } } as const
    const outcome = withoutSkippedAuthorValues([planned(fields, false)], tables)
    expect(outcome.warnings).toEqual([])
    expect(outcome.tables[0]?.records[0]?.fields).toEqual(fields)
  })
})
