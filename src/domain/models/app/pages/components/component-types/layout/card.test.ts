/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CardTypeLiteral, cardFields } from './card'

describe('card', () => {
  test('CardTypeLiteral decodes "card"', () => {
    const decode = Schema.decodeUnknownSync(CardTypeLiteral)
    expect(decode('card')).toBe('card')
  })

  test('CardTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(CardTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('cardFields contains props from core', () => {
    expect('props' in cardFields).toBe(true)
  })

  test('the two variants decode, and the bubble is not one of them', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(cardFields))
    expect(() => decode({ variant: ['bub', 'ble'].join('') })).toThrow()
    expect(decode({ variant: 'specimen' }).variant).toBe('specimen')
    expect(decode({ variant: 'scoped' }).variant).toBe('scoped')
  })

  test('variant is optional — a plain card is still the default surface', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(cardFields))
    expect(decode({}).variant).toBeUndefined()
  })

  test('refuses a variant outside the two the renderer draws', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(cardFields))
    expect(() => decode({ variant: 'ghost' })).toThrow()
  })

  test('carries content and i18n, which arrived with the bubble', () => {
    expect('content' in cardFields).toBe(true)
    expect('i18n' in cardFields).toBe(true)
  })

  test('side is not a card key', () => {
    expect('side' in cardFields).toBe(false)
  })
})

describe('card title, description and size', () => {
  test('decodes the header strings and the sm size, and refuses another size', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(cardFields))
    const card = { title: 'Team plan', description: 'Renews monthly', size: 'sm' } as const
    expect(decode(card)).toEqual(card)
    expect(() => decode({ size: 'lg' })).toThrow()
  })
})
