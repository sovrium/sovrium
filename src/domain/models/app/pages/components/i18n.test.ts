/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentI18nSchema } from './i18n'

describe('ComponentI18nSchema', () => {
  test('should accept valid i18n record', () => {
    const result = Schema.decodeSync(ComponentI18nSchema)({
      fr: { content: 'Bienvenue' },
      es: { content: 'Bienvenido' },
    })
    expect(result['fr']?.content).toBe('Bienvenue')
  })

  test('should accept language code with region', () => {
    const result = Schema.decodeSync(ComponentI18nSchema)({
      'en-US': { content: 'Hello' },
    })
    expect(result['en-US']?.content).toBe('Hello')
  })

  test('should accept per-language props and a per-language hidden flag', () => {
    const result = Schema.decodeSync(ComponentI18nSchema)({
      fr: { props: { className: 'text-left', alt: 'Une chemise en lin' } },
      de: { hidden: true },
    })
    expect(result['fr']?.props?.['alt']).toBe('Une chemise en lin')
    expect(result['de']?.hidden).toBe(true)
  })

  test('should refuse a hidden flag that is not a boolean', () => {
    expect(() => Schema.decodeUnknownSync(ComponentI18nSchema)({ de: { hidden: 'yes' } })).toThrow()
  })

  test('should reject null input', () => {
    expect(() => Schema.decodeUnknownSync(ComponentI18nSchema)(null)).toThrow()
  })

  test('should refuse a key that is not a language code instead of dropping it', () => {
    // GIVEN: an uppercase key beside a valid one — the classic `FR:` typo
    const input = { FR: { content: 'Bonjour' }, es: { content: 'Hola' } }

    // WHEN: decoded with the default options
    const decode = () => Schema.decodeSync(ComponentI18nSchema)(input)

    // THEN: refused, naming the key and the accepted pattern
    expect(decode).toThrow(/FR/)
    expect(decode).toThrow(/\^\[a-z\]\{2\}\(-\[A-Z\]\{2\}\)\?\$/)
  })

  test('should refuse a lowercase region under the app pipeline options', () => {
    // GIVEN: `fr-fr` (the region must be uppercase)
    const input = { 'fr-fr': { content: 'Bonjour' } }

    // WHEN: decoded the way the app config is decoded
    const decode = () =>
      Schema.decodeSync(ComponentI18nSchema)(input, {
        onExcessProperty: 'error',
        errors: 'all',
      })

    // THEN: refused with the language-code message, not an unexplained unknown key
    expect(decode).toThrow(/Language code must be two lowercase letters/)
  })

  test('should publish the key pattern as propertyNames in the JSON Schema', () => {
    // GIVEN / WHEN: the JSON Schema rendering of the record
    const document = Schema.toJsonSchemaDocument(ComponentI18nSchema)
    const rendered = JSON.stringify(document)

    // THEN: the pattern survives on propertyNames
    expect(rendered).toContain(
      '"propertyNames":{"type":"string","pattern":"^[a-z]{2}(-[A-Z]{2})?$"}'
    )
  })
})
