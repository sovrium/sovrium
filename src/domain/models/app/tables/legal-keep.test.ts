/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableLegalKeepSchema } from './legal-keep'

const decode = Schema.decodeUnknownSync(TableLegalKeepSchema)

describe('TableLegalKeepSchema', () => {
  test('accepts a number of years, counted from a field or not', () => {
    expect(decode({ years: 10, field: 'issued_on' })).toEqual({ years: 10, field: 'issued_on' })
    expect(decode({ years: 5 })).toEqual({ years: 5 })
  })

  test('refuses a missing, partial or out-of-range number of years', () => {
    expect(() => decode({})).toThrow('["years"]')
    for (const years of [0, -1, 2.5, 101]) expect(() => decode({ years })).toThrow('["years"]')
  })

  test('refuses an empty field name', () => {
    expect(() => decode({ years: 10, field: '' })).toThrow('["field"]')
  })
})
