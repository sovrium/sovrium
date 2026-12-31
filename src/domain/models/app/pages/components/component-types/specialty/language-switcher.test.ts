/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LanguageSwitcherTypeLiteral, languageSwitcherFields } from './language-switcher'

describe('LanguageSwitcherTypeLiteral', () => {
  test('decodes the literal value "language-switcher"', () => {
    const result = Schema.decodeSync(LanguageSwitcherTypeLiteral)('language-switcher')
    expect(result).toBe('language-switcher')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(LanguageSwitcherTypeLiteral)('other')).toThrow()
  })
})

describe('languageSwitcherFields', () => {
  test('decodes props, visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(languageSwitcherFields))
    expect(
      decode({ props: { className: 'ml-auto' }, visibility: { when: 'authenticated' } })
    ).toEqual({ props: { className: 'ml-auto' }, visibility: { when: 'authenticated' } })
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(languageSwitcherFields))({ content: 'Language' })
    ).toEqual({})
  })
})

describe('languageSwitcherFields.triggerLabel', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(languageSwitcherFields))

  test('accepts name and code', () => {
    expect(decode({ triggerLabel: 'code' })).toEqual({ triggerLabel: 'code' })
    expect(decode({ triggerLabel: 'name' })).toEqual({ triggerLabel: 'name' })
  })

  test('is optional', () => {
    expect(decode({})).toEqual({})
  })

  test('refuses any other value', () => {
    expect(() => decode({ triggerLabel: 'code-and-name' })).toThrow('at ["triggerLabel"]')
  })
})
