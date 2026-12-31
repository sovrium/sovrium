/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SingleLineTextFieldSchema } from './single-line-text-field'

describe('SingleLineTextFieldSchema', () => {
  test('should accept valid single-line text field configuration', () => {
    // Given: A valid single-line text field configuration with all properties
    const field = {
      id: 1,
      name: 'title',
      type: 'single-line-text' as const,
      required: true,
      unique: false,
      default: 'Untitled',
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(SingleLineTextFieldSchema)(field)

    // Then: Validation succeeds and returns the field unchanged
    expect(result).toEqual(field)
  })

  test('should accept minimal single-line text field configuration', () => {
    // Given: A minimal single-line text field configuration (required properties only)
    const field = {
      id: 1,
      name: 'first_name',
      type: 'single-line-text' as const,
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(SingleLineTextFieldSchema)(field)

    // Then: Validation succeeds and returns the field unchanged
    expect(result).toEqual(field)
  })

  test('should reject missing required property: name', () => {
    // Given: A field configuration missing the name property
    const field = {
      id: 1,
      type: 'single-line-text' as const,
    }

    // When: The field is validated against the schema
    // Then: Validation should throw an error
    expect(() => {
      // @ts-expect-error - Testing missing required property: name
      Schema.decodeSync(SingleLineTextFieldSchema)(field)
    }).toThrow()
  })

  test('should reject missing required property: type', () => {
    // Given: A field configuration missing the type property
    const field = {
      id: 1,
      name: 'title',
    }

    // When: The field is validated against the schema
    // Then: Validation should throw an error
    expect(() => {
      // @ts-expect-error - Testing missing required property: type
      Schema.decodeSync(SingleLineTextFieldSchema)(field)
    }).toThrow()
  })

  test('should reject wrong type value', () => {
    // Given: A field configuration with incorrect type value
    const field = {
      id: 1,
      name: 'title',
      type: 'long-text' as const,
    }

    // When: The field is validated against the schema
    // Then: Validation should throw an error
    expect(() => {
      // @ts-expect-error - Testing wrong type value
      Schema.decodeSync(SingleLineTextFieldSchema)(field)
    }).toThrow()
  })

  test('should reject invalid id (not a positive integer)', () => {
    // Given: A field configuration with negative id
    const field = {
      id: -1,
      name: 'title',
      type: 'single-line-text' as const,
    }

    // When: The field is validated against the schema
    // Then: Validation should throw an error
    expect(() => {
      Schema.decodeSync(SingleLineTextFieldSchema)(field)
    }).toThrow()
  })

  test('should reject invalid name (uppercase letters)', () => {
    // Given: A field configuration with uppercase letters in name
    const field = {
      id: 1,
      name: 'Title',
      type: 'single-line-text' as const,
    }

    // When: The field is validated against the schema
    // Then: Validation should throw an error
    expect(() => {
      Schema.decodeSync(SingleLineTextFieldSchema)(field)
    }).toThrow()
  })

  test('should accept default value as empty string', () => {
    // Given: A field configuration with empty string as default
    const field = {
      id: 1,
      name: 'title',
      type: 'single-line-text' as const,
      default: '',
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(SingleLineTextFieldSchema)(field)

    // Then: The default value should be accepted as empty string
    expect(result.default).toBe('')
  })

  test('should accept default value as string with content', () => {
    // Given: A field configuration with non-empty default value
    const field = {
      id: 1,
      name: 'title',
      type: 'single-line-text' as const,
      default: 'Default Title',
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(SingleLineTextFieldSchema)(field)

    // Then: The default value should be accepted
    expect(result.default).toBe('Default Title')
  })

  test('should accept writeOnly on a secret-holding field', () => {
    // Given: A field that keeps a client secret out of every answer
    const field = {
      id: 7,
      name: 'sso_client_secret',
      type: 'single-line-text' as const,
      writeOnly: true,
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(SingleLineTextFieldSchema)(field)

    // Then: The flag survives decoding
    expect(result.writeOnly).toBe(true)
  })

  test('should reject a non-boolean writeOnly', () => {
    // Given: A writeOnly written as a string
    const field = {
      id: 7,
      name: 'sso_client_secret',
      type: 'single-line-text' as const,
      writeOnly: 'yes',
    }

    // When/Then: Decoding refuses it
    expect(() => Schema.decodeUnknownSync(SingleLineTextFieldSchema)(field)).toThrow()
  })

  test('should accept translatable with a per-language default', () => {
    // Given: A product name kept in English and French, with a default in each
    const field = {
      id: 2,
      name: 'name',
      type: 'single-line-text' as const,
      required: true,
      translatable: true,
      default: { en: 'Untitled product', fr: 'Produit sans nom' },
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(SingleLineTextFieldSchema)(field)

    // Then: The flag and the map survive decoding unchanged
    expect(result.translatable).toBe(true)
    expect(result.default).toEqual({ en: 'Untitled product', fr: 'Produit sans nom' })
  })

  test('should accept a string default on a translatable field', () => {
    // Given: A translatable field whose default names the default-language value only
    const field = {
      id: 2,
      name: 'name',
      type: 'single-line-text' as const,
      translatable: true,
      default: 'Untitled product',
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(SingleLineTextFieldSchema)(field)

    // Then: The string is kept as written
    expect(result.default).toBe('Untitled product')
  })

  test('should reject a non-boolean translatable', () => {
    // Given: translatable written as a list of languages
    const field = {
      id: 2,
      name: 'name',
      type: 'single-line-text' as const,
      translatable: ['en', 'fr'],
    }

    // When/Then: Decoding refuses it
    expect(() => Schema.decodeUnknownSync(SingleLineTextFieldSchema)(field)).toThrow()
  })

  test('should reject a per-language default holding a non-string value', () => {
    // Given: A map default whose French value is a number
    const field = {
      id: 2,
      name: 'name',
      type: 'single-line-text' as const,
      translatable: true,
      default: { en: 'Untitled product', fr: 42 },
    }

    // When/Then: Decoding refuses it
    expect(() => Schema.decodeUnknownSync(SingleLineTextFieldSchema)(field)).toThrow()
  })
})
