/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SheetFieldSchema } from './sheet-field'

describe('SheetFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(SheetFieldSchema)

  test('accepts a sheet field with no ceiling of its own', () => {
    const field = { id: 2, name: 'workbook', type: 'sheet' } as const
    expect(decode(field)).toEqual(field)
  })

  test('accepts the ceilings at their highest', () => {
    const field = {
      id: 2,
      name: 'workbook',
      type: 'sheet',
      maxCells: 200_000,
      maxBytes: 10 * 1024 * 1024,
    } as const
    expect(decode(field)).toEqual(field)
  })

  test('refuses maxCells above 200000 or below 1', () => {
    expect(() => decode({ id: 2, name: 'workbook', type: 'sheet', maxCells: 200_001 })).toThrow()
    expect(() => decode({ id: 2, name: 'workbook', type: 'sheet', maxCells: 0 })).toThrow()
  })

  test('refuses maxBytes above 10 MB or below 1 KB', () => {
    expect(() =>
      decode({ id: 2, name: 'workbook', type: 'sheet', maxBytes: 10 * 1024 * 1024 + 1 })
    ).toThrow()
    expect(() => decode({ id: 2, name: 'workbook', type: 'sheet', maxBytes: 1023 })).toThrow()
  })

  test('refuses a fractional ceiling', () => {
    expect(() => decode({ id: 2, name: 'workbook', type: 'sheet', maxCells: 10.5 })).toThrow()
  })
})
