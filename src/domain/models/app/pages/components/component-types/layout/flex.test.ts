/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FlexTypeLiteral, flexFields } from './flex'

describe('flex', () => {
  test('FlexTypeLiteral decodes "flex"', () => {
    const decode = Schema.decodeUnknownSync(FlexTypeLiteral)
    expect(decode('flex')).toBe('flex')
  })

  test('FlexTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(FlexTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes props, responsive and refuses an invalid responsive', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(flexFields))
    expect(
      decode({
        props: { className: 'gap-4' },
        responsive: { md: { props: { className: 'h-96' } } },
      })
    ).toEqual({
      props: { className: 'gap-4' },
      responsive: { md: { props: { className: 'h-96' } } },
    })
    expect(() => decode({ responsive: { md: 'row' } })).toThrow('at ["responsive"]["md"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(flexFields))({ content: 'Row' })).toEqual({})
  })

  test('flexFields contains props from core', () => {
    expect('props' in flexFields).toBe(true)
  })
})
