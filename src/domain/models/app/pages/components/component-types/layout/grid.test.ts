/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { GridTypeLiteral, gridFields } from './grid'

describe('grid', () => {
  test('GridTypeLiteral decodes "grid"', () => {
    const decode = Schema.decodeUnknownSync(GridTypeLiteral)
    expect(decode('grid')).toBe('grid')
  })

  test('GridTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(GridTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes props, responsive and refuses an invalid responsive', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(gridFields))
    expect(
      decode({
        props: { className: 'grid-cols-3' },
        responsive: { md: { props: { className: 'h-96' } } },
      })
    ).toEqual({
      props: { className: 'grid-cols-3' },
      responsive: { md: { props: { className: 'h-96' } } },
    })
    expect(() => decode({ responsive: { md: 'cols' } })).toThrow('at ["responsive"]["md"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(gridFields))({ content: 'Cells' })).toEqual({})
  })

  test('gridFields contains props from core', () => {
    expect('props' in gridFields).toBe(true)
  })
})
