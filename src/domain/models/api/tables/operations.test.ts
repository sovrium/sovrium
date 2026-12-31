/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SHEET_REFUSAL_CODES } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-working-copy-service'
import {
  sheetCeilingCodeSchema,
  sheetOperationsConflictSchema,
  sheetOperationsRequestSchema,
  sheetOperationsResponseSchema,
} from './operations'

describe('sheet operations wire schemas', () => {
  test('a batch carries the version it was made on and its operations', () => {
    const batch = {
      version: 4,
      operations: [
        { op: 'setCells', sheet: 'costs', cells: { B2: { value: 2400 } } },
        { op: 'insertRows', sheet: 'costs', at: 3, count: 1 },
      ],
    } as const
    expect(Schema.decodeSync(sheetOperationsRequestSchema)(batch)).toEqual(batch)
  })

  test('a batch of no operation, or of more than 5000, is refused', () => {
    const decode = Schema.decodeUnknownSync(sheetOperationsRequestSchema)
    expect(() => decode({ version: 0, operations: [] })).toThrow()
    const one = { op: 'clearRange', sheet: 'costs', range: 'A1' } as const
    expect(() =>
      decode({ version: 0, operations: Array.from({ length: 5001 }, () => one) })
    ).toThrow()
    expect(
      decode({ version: 0, operations: Array.from({ length: 5000 }, () => one) }).operations
    ).toHaveLength(5000)
  })

  test('a stored batch answers the new version and the cells it reached, an emptied one as null', () => {
    const answer = {
      version: 5,
      rebased: true,
      cells: { costs: { B2: { v: 2400 }, D3: null } },
    } as const
    expect(Schema.decodeSync(sheetOperationsResponseSchema)(answer)).toEqual(answer)
  })

  test('the refusal code lists every code the server refuses a batch with, in the manual’s order', () => {
    expect([...sheetCeilingCodeSchema.literals]).toEqual([...SHEET_REFUSAL_CODES])
    const decode = Schema.decodeUnknownSync(sheetCeilingCodeSchema)
    expect(decode('sheet-max-steps')).toBe('sheet-max-steps')
    expect(decode('sheet-formula-references')).toBe('sheet-formula-references')
    expect(decode('sheet-name-spaces')).toBe('sheet-name-spaces')
    expect(() => decode('sheet-unknown')).toThrow()
  })

  test('a conflict answers the current version', () => {
    const conflict = {
      success: false,
      code: 'CONFLICT',
      message: 'The sheet changed since this edit was made',
      version: 7,
    } as const
    expect(Schema.decodeSync(sheetOperationsConflictSchema)(conflict)).toEqual(conflict)
  })
})
