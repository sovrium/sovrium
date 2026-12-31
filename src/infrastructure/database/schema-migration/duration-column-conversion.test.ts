/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findIntervalDurationColumns,
  intervalDurationSubcommands,
  isIntervalDurationConversion,
} from './duration-column-conversion'
import type { Fields } from '@/domain/models/app/tables/fields'

const prep = { id: 2, name: 'prep_time', type: 'duration' } as unknown as Fields[number]
const rest = {
  id: 3,
  name: 'rest_time',
  type: 'duration',
  default: 600,
} as unknown as Fields[number]
const title = { id: 4, name: 'title', type: 'single-line-text' } as unknown as Fields[number]

describe('findIntervalDurationColumns', () => {
  test('names the duration columns still stored as an interval, and nothing else', () => {
    const live = new Map([
      ['prep_time', 'interval'],
      ['rest_time', 'integer'],
      ['title', 'interval'],
    ])
    expect(findIntervalDurationColumns([prep, rest, title], live)).toEqual(['prep_time'])
  })

  test('names nothing when the catalog is empty, as on SQLite', () => {
    expect(findIntervalDurationColumns([prep, rest], new Map())).toEqual([])
  })
})

describe('isIntervalDurationConversion', () => {
  test('is only the interval → integer move of a duration field', () => {
    expect(isIntervalDurationConversion(prep, 'interval', 'integer')).toBe(true)
    expect(isIntervalDurationConversion(prep, 'text', 'integer')).toBe(false)
    expect(isIntervalDurationConversion(title, 'interval', 'integer')).toBe(false)
  })
})

describe('intervalDurationSubcommands', () => {
  test('restores a numeric default after the cast, and only then', () => {
    expect(intervalDurationSubcommands(rest, 'rest_time')).toContain(
      'ALTER COLUMN rest_time SET DEFAULT 600'
    )
    expect(intervalDurationSubcommands(prep, 'prep_time')).not.toContain('SET DEFAULT')
  })
})
