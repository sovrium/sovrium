/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ListItemTypeLiteral, listItemFields } from './list-item'

describe('ListItemTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(ListItemTypeLiteral)

  test('should accept "item"', () => {
    expect(decode('item')).toBe('item')
  })

  test('should reject other values', () => {
    expect(() => decode('list-item')).toThrow()
  })
})

describe('listItemFields', () => {
  test('decodes content, i18n and refuses a non-string translation', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(listItemFields))
    expect(
      decode({ content: 'Invoice #12', i18n: { 'fr-FR': { content: 'Facture n°12' } } })
    ).toEqual({ content: 'Invoice #12', i18n: { 'fr-FR': { content: 'Facture n°12' } } })
    expect(() => decode({ i18n: { 'fr-FR': { content: 12 } } })).toThrow(
      'at ["i18n"]["fr-FR"]["content"]'
    )
  })

  test('drops responsive overrides, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(listItemFields))({
        responsive: { md: { props: { className: 'h-96' } } },
      })
    ).toEqual({})
  })

  test('title, description, itemVariant and itemSize decode; unknown variants are refused', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(listItemFields))
    expect(decode({ title: 'Contract', itemVariant: 'outline', itemSize: 'sm' }).itemSize).toBe(
      'sm'
    )
    expect(() => decode({ itemVariant: 'ghost' })).toThrow()
    expect(() => decode({ itemSize: 'lg' })).toThrow()
  })
})
