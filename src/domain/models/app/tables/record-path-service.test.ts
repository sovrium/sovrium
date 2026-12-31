/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readRecordPath } from './record-path-service'

describe('readRecordPath', () => {
  test('walks a dotted name, and prefers a key spelled that way', () => {
    expect(readRecordPath({ record: { id: 7 } }, 'record.id')).toBe(7)
    expect(readRecordPath({ 'record.id': 'flat', record: { id: 7 } }, 'record.id')).toBe('flat')
  })

  test('answers nothing past a value that is not an object', () => {
    expect(readRecordPath({ record: null }, 'record.id')).toBeUndefined()
    expect(readRecordPath({ record: [1] }, 'record.0')).toBeUndefined()
    expect(readRecordPath({ name: 'Ada' }, 'other')).toBeUndefined()
  })
})
