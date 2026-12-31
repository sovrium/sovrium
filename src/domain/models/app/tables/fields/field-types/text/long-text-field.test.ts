/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LongTextFieldSchema } from './long-text-field'

describe('LongTextFieldSchema', () => {
  test('should accept valid long-text field configuration', () => {
    // Given: A valid input
    const field = {
      id: 1,
      name: 'description',
      type: 'long-text' as const,
      required: true,
      default: 'Enter description here...',

      // When: The value is validated against the schema
      // Then: Validation succeeds and the value is accepted
    }

    const result = Schema.decodeSync(LongTextFieldSchema)(field)
    expect(result).toEqual(field)
  })

  test('should accept minimal long-text field configuration', () => {
    // Given: A minimal valid configuration
    const field = {
      id: 1,
      name: 'notes',
      type: 'long-text' as const,

      // When: The value is validated against the schema
      // Then: Validation succeeds and the value is accepted
    }

    const result = Schema.decodeSync(LongTextFieldSchema)(field)
    expect(result).toEqual(field)
  })

  test('should accept fullTextSearch: true', () => {
    // Given: A long-text field declared searchable by word
    const field = {
      id: 4,
      name: 'body',
      type: 'long-text' as const,
      fullTextSearch: true,
    }

    // When: The value is validated against the schema
    const result = Schema.decodeSync(LongTextFieldSchema)(field)

    // Then: The declaration is kept as given
    expect(result).toEqual(field)
  })

  test('should reject a non-boolean fullTextSearch', () => {
    // Given: fullTextSearch written as a string
    const field = {
      id: 4,
      name: 'body',
      type: 'long-text' as const,
      fullTextSearch: 'yes',
    }

    // When / Then: Validation refuses it
    expect(() => {
      // @ts-expect-error - Testing an invalid fullTextSearch value
      Schema.decodeSync(LongTextFieldSchema)(field)
    }).toThrow()
  })

  test('should reject missing required property: type', () => {
    // Given: A configuration missing a required property
    const field = {
      id: 1,
      name: 'description',

      // When: The value is validated against the schema
      // Then: Validation should throw an error
    }

    expect(() => {
      // @ts-expect-error - Testing missing required property: type
      Schema.decodeSync(LongTextFieldSchema)(field)
    }).toThrow()
  })

  test('should reject wrong type value', () => {
    // Given: A configuration with wrong type
    const field = {
      id: 1,
      name: 'description',
      type: 'single-line-text' as const,

      // When: The value is validated against the schema
      // Then: Validation should throw an error
    }

    expect(() => {
      // @ts-expect-error - Testing wrong type value
      Schema.decodeSync(LongTextFieldSchema)(field)
    }).toThrow()
  })

  test('should accept multi-line default value', () => {
    // Given: A configuration with default value
    const field = {
      id: 1,
      name: 'description',
      type: 'long-text' as const,
      default: 'Line 1\nLine 2\nLine 3',

      // When: The value is validated against the schema
      // Then: Validation succeeds and the value is accepted
    }

    const result = Schema.decodeSync(LongTextFieldSchema)(field)
    expect(result.default).toBe('Line 1\nLine 2\nLine 3')
  })

  test('should accept writeOnly on a private-key field', () => {
    // Given: A multi-line secret (a PEM private key) that no role reads back
    const field = {
      id: 3,
      name: 'signing_key',
      type: 'long-text' as const,
      writeOnly: true,
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(LongTextFieldSchema)(field)

    // Then: The flag survives decoding
    expect(result.writeOnly).toBe(true)
  })

  test('should accept translatable on an article body', () => {
    // Given: An article body written in English and French
    const field = {
      id: 4,
      name: 'body',
      type: 'long-text' as const,
      translatable: true,
      default: { en: 'Write the article here.', fr: 'Rédigez l’article ici.' },
    }

    // When: The field is validated against the schema
    const result = Schema.decodeSync(LongTextFieldSchema)(field)

    // Then: The flag and the per-language default survive decoding
    expect(result.translatable).toBe(true)
    expect(result.default).toEqual({
      en: 'Write the article here.',
      fr: 'Rédigez l’article ici.',
    })
  })

  test('should reject a non-boolean translatable', () => {
    // Given: translatable written as a string
    const field = {
      id: 4,
      name: 'body',
      type: 'long-text' as const,
      translatable: 'true',
    }

    // When/Then: Decoding refuses it
    expect(() => Schema.decodeUnknownSync(LongTextFieldSchema)(field)).toThrow()
  })
})

describe('LongTextFieldSchema encrypted', () => {
  const secret = { id: 4, name: 'secret_value', type: 'long-text' as const, writeOnly: true }

  test('should accept migrating and true', () => {
    expect(
      Schema.decodeSync(LongTextFieldSchema)({ ...secret, encrypted: 'migrating' }).encrypted
    ).toBe('migrating')
    expect(Schema.decodeSync(LongTextFieldSchema)({ ...secret, encrypted: true }).encrypted).toBe(
      true
    )
  })

  test('should leave encrypted absent when it is not declared', () => {
    expect(Schema.decodeSync(LongTextFieldSchema)(secret)).not.toHaveProperty('encrypted')
  })

  test('should reject false and any other word', () => {
    const decode = Schema.decodeUnknownSync(LongTextFieldSchema)
    expect(() => decode({ ...secret, encrypted: false })).toThrow()
    expect(() => decode({ ...secret, encrypted: 'yes' })).toThrow()
  })
})
