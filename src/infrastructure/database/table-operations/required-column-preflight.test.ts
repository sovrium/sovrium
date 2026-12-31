/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addsRequiredColumnWithoutDefault,
  formatRequiredWithoutDefaultRefusal,
} from './required-column-preflight'
import type { Table } from '@/domain/models/app/tables'

type Field = Table['fields'][number]

const field = (extra: Record<string, unknown>): Field =>
  ({ id: 2, name: 'summary', type: 'long-text', ...extra }) as Field

describe('addsRequiredColumnWithoutDefault', () => {
  test('a required field with no default leaves existing rows without a value', () => {
    const summary = field({ required: true })
    expect(addsRequiredColumnWithoutDefault(summary, [summary], 'sqlite')).toBe(true)
  })

  test('a required field with a default fills existing rows', () => {
    const summary = field({ required: true, default: 'No summary yet' })
    expect(addsRequiredColumnWithoutDefault(summary, [summary], 'sqlite')).toBe(false)
  })

  test('an optional field is added nullable', () => {
    const summary = field({})
    expect(addsRequiredColumnWithoutDefault(summary, [summary], 'sqlite')).toBe(false)
  })

  test('a required field whose type implies a default fills existing rows', () => {
    const progress = field({ name: 'done', type: 'progress', required: true })
    expect(addsRequiredColumnWithoutDefault(progress, [progress], 'sqlite')).toBe(false)
  })
})

describe('formatRequiredWithoutDefaultRefusal', () => {
  test('names the table, the field, the row count and the way out', () => {
    expect(
      formatRequiredWithoutDefaultRefusal({ tableName: 'notes', column: 'summary', rowCount: 1 })
    ).toBe(
      [
        '`notes.summary` is `required` and the table holds 1 row; give it a `default`, or add it optional and make it required once every row has a value.',
        'Nothing has been changed.',
      ].join('\n')
    )
  })

  test('pluralises the row count', () => {
    expect(
      formatRequiredWithoutDefaultRefusal({ tableName: 'notes', column: 'summary', rowCount: 3 })
    ).toContain('the table holds 3 rows;')
  })
})
