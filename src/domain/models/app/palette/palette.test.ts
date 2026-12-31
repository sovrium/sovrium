/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { PaletteSchema } from '.'

describe('PaletteSchema', () => {
  describe('Valid configurations', () => {
    test('should accept an empty object (all fields optional)', () => {
      // GIVEN: an empty command-palette config
      const config = {}

      // WHEN: validated against the schema
      const result = Schema.decodeSync(PaletteSchema)(config)

      // THEN: it is accepted with no fields set (palette defaults to enabled)
      expect(result).toEqual({})
    })

    test('should accept enabled: false to opt out of the platform palette', () => {
      // GIVEN: a disabled config (app ships its own Cmd+K overlay)
      const config = { enabled: false }

      // WHEN: validated
      const result = Schema.decodeSync(PaletteSchema)(config)

      // THEN: enabled is preserved
      expect(result.enabled).toBe(false)
    })

    test('should accept enabled: true (explicit opt-in)', () => {
      // GIVEN: an explicit enabled config
      const config = { enabled: true }

      // WHEN: validated
      const result = Schema.decodeSync(PaletteSchema)(config)

      // THEN: enabled is preserved
      expect(result.enabled).toBe(true)
    })
  })

  describe('Invalid configurations', () => {
    test('should reject a non-boolean enabled value', () => {
      // GIVEN: a non-boolean enabled value
      const config = { enabled: 'no' }

      // WHEN/THEN: validation throws
      expect(() => Schema.decodeUnknownSync(PaletteSchema)(config)).toThrow()
    })
  })
})
