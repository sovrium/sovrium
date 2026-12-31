/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { normalizeTemplatedWriteValuesIn } from '@/domain/models/app/tables/templated-write-value-service'
import { withAbsentValuesEmpty } from './events'

const tables = [
  {
    name: 'issues',
    fields: [
      { name: 'ref', type: 'single-line-text' },
      { name: 'label', type: 'single-line-text' },
      { name: 'points', type: 'integer' },
    ],
  },
]

describe('withAbsentValuesEmpty', () => {
  test('an absent value is filled in as the empty value a template gives', () => {
    expect(withAbsentValuesEmpty({ ref: 'ISS-1', label: undefined })).toEqual({
      ref: 'ISS-1',
      label: '',
    })
  })

  test('no undefined value survives into the fields an update is sent', () => {
    const sent = normalizeTemplatedWriteValuesIn(
      tables,
      'issues',
      withAbsentValuesEmpty({ ref: 'ISS-1', label: undefined, points: undefined })
    )
    expect(Object.values(sent)).not.toContain(undefined)
    expect(sent).toEqual({ ref: 'ISS-1', label: '', points: null })
  })

  test('null, empty and present values are kept as they are', () => {
    const fields = { ref: 'ISS-2', label: null, points: 0, note: '' }
    expect(withAbsentValuesEmpty(fields)).toBe(fields)
  })
})
