/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ButtonGroupTypeLiteral, buttonGroupFields } from './button-group'

describe('button-group', () => {
  test('ButtonGroupTypeLiteral decodes "button-group"', () => {
    const decode = Schema.decodeUnknownSync(ButtonGroupTypeLiteral)
    expect(decode('button-group')).toBe('button-group')
  })

  test('ButtonGroupTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(ButtonGroupTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes props, visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(buttonGroupFields))
    expect(
      decode({ props: { 'aria-label': 'Text alignment' }, visibility: { when: 'authenticated' } })
    ).toEqual({ props: { 'aria-label': 'Text alignment' }, visibility: { when: 'authenticated' } })
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(buttonGroupFields))({ content: 'Align' })
    ).toEqual({})
  })

  test('buttonGroupFields contains props from core', () => {
    expect('props' in buttonGroupFields).toBe(true)
  })
})

describe('button-group orientation', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(buttonGroupFields))

  test('decodes a vertical group and refuses an unknown orientation', () => {
    expect(decode({ orientation: 'vertical' })).toEqual({ orientation: 'vertical' })
    expect(() => decode({ orientation: 'diagonal' })).toThrow()
  })
})
