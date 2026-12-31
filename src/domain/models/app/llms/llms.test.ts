/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { LlmsSchema } from '.'

describe('LlmsSchema', () => {
  describe('Valid configurations', () => {
    test('should accept an empty object (all fields optional)', () => {
      // GIVEN: an empty llms config
      const config = {}

      // WHEN: validated against the schema
      const result = Schema.decodeSync(LlmsSchema)(config)

      // THEN: it is accepted with no fields set
      expect(result).toEqual({})
    })

    test('should accept enabled: false to disable the routes', () => {
      // GIVEN: a disabled config
      const config = { enabled: false }

      // WHEN: validated
      const result = Schema.decodeSync(LlmsSchema)(config)

      // THEN: enabled is preserved
      expect(result.enabled).toBe(false)
    })

    test('should accept title and description overrides', () => {
      // GIVEN: overrides for the heading and blockquote
      const config = {
        enabled: true,
        title: 'Sovrium Docs',
        description: 'The official Sovrium documentation',
      }

      // WHEN: validated
      const result = Schema.decodeSync(LlmsSchema)(config)

      // THEN: overrides are preserved
      expect(result.title).toBe('Sovrium Docs')
      expect(result.description).toBe('The official Sovrium documentation')
    })

    test('should accept full toggle', () => {
      // GIVEN: an explicit full toggle
      const config = { enabled: true, full: false }

      // WHEN: validated
      const result = Schema.decodeSync(LlmsSchema)(config)

      // THEN: full is preserved
      expect(result.full).toBe(false)
    })

    test('should accept the config-pages opt-in', () => {
      // GIVEN: an app that lists its config pages in /llms.txt
      const config = { includeConfigPages: true }

      // WHEN: validated
      const result = Schema.decodeSync(LlmsSchema)(config)

      // THEN: the opt-in is preserved
      expect(result.includeConfigPages).toBe(true)
    })
  })

  describe('Invalid configurations', () => {
    test('should reject an empty title string', () => {
      // GIVEN: an empty title override (minLength 1)
      const config = { title: '' }

      // WHEN/THEN: validation throws
      expect(() => Schema.decodeSync(LlmsSchema)(config)).toThrow()
    })

    test('should reject a non-boolean enabled value', () => {
      // GIVEN: a non-boolean enabled value
      const config = { enabled: 'yes' }

      // WHEN/THEN: validation throws
      expect(() => Schema.decodeUnknownSync(LlmsSchema)(config)).toThrow()
    })

    test('should reject a non-boolean includeConfigPages value', () => {
      // GIVEN: a list where the opt-in expects a boolean
      const config = { includeConfigPages: ['/pricing'] }

      // WHEN/THEN: validation throws
      expect(() => Schema.decodeUnknownSync(LlmsSchema)(config)).toThrow()
    })
  })
})
