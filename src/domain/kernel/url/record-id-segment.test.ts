/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeRecordId } from './record-id-segment'

describe('decodeRecordId', () => {
  test('decodes a well-formed segment and keeps a plain one', () => {
    expect(decodeRecordId('42')).toBe('42')
    expect(decodeRecordId('a%20b')).toBe('a b')
  })

  test('answers undefined for a broken percent-encoding', () => {
    expect(decodeRecordId('%E0%A4%A')).toBeUndefined()
    expect(decodeRecordId('%')).toBeUndefined()
  })
})
