/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  resolveColorToken,
  resolveEasingToken,
  resolveTokenReference,
} from './theme-token-resolver'
import type { Design } from '@/domain/models/app/design'

describe('Design Token Resolver', () => {
  describe('resolveColorToken', () => {
    test('resolves existing color token', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
          secondary: '#8b5cf6',
        },
      }

      expect(resolveColorToken('primary', design)).toBe('#3b82f6')
      expect(resolveColorToken('secondary', design)).toBe('#8b5cf6')
    })

    test('returns undefined for non-existent color token', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      expect(resolveColorToken('nonexistent', design)).toBeUndefined()
    })

    test('returns undefined when design is undefined', () => {
      expect(resolveColorToken('primary', undefined)).toBeUndefined()
    })

    test('returns undefined when design has no colors', () => {
      const design: Design = {}

      expect(resolveColorToken('primary', design)).toBeUndefined()
    })

    test('handles empty string color value', () => {
      const design: Design = {
        colors: {
          empty: '',
        },
      }

      expect(resolveColorToken('empty', design)).toBeUndefined()
    })

    test('converts non-string color values to strings', () => {
      const design: Design = {
        colors: {
          numeric: 123 as unknown as string,
        },
      }

      expect(resolveColorToken('numeric', design)).toBe('123')
    })
  })

  describe('resolveEasingToken', () => {
    test('resolves existing easing token', () => {
      const design: Design = {
        motion: {
          easings: {
            smooth: 'cubic-bezier(0.4, 0, 0.2, 1)',
            bounce: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
          },
        },
      }

      expect(resolveEasingToken('smooth', design)).toBe('cubic-bezier(0.4, 0, 0.2, 1)')
      expect(resolveEasingToken('bounce', design)).toBe('cubic-bezier(0.68, -0.55, 0.265, 1.55)')
    })

    test('returns undefined for non-existent easing token', () => {
      const design: Design = { motion: { easings: { smooth: 'cubic-bezier(0.4, 0, 0.2, 1)' } } }

      expect(resolveEasingToken('nonexistent', design)).toBeUndefined()
    })

    test('returns undefined when design is undefined', () => {
      expect(resolveEasingToken('smooth', undefined)).toBeUndefined()
    })

    test('returns undefined when design has no animations', () => {
      const design: Design = {}

      expect(resolveEasingToken('smooth', design)).toBeUndefined()
    })

    test('returns undefined when animations has no easing', () => {
      const design: Design = { motion: {} }

      expect(resolveEasingToken('smooth', design)).toBeUndefined()
    })

    test('returns undefined when easing is not an object', () => {
      const design: Design = {
        motion: {
          easings: 'not-an-object' as unknown as Record<string, string>,
        },
      }

      expect(resolveEasingToken('smooth', design)).toBeUndefined()
    })

    test('handles empty string easing value', () => {
      const design: Design = { motion: { easings: { empty: '' } } }

      expect(resolveEasingToken('empty', design)).toBeUndefined()
    })
  })

  describe('resolveTokenReference', () => {
    test('resolves color token reference', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
          accent: '#10b981',
        },
      }

      expect(resolveTokenReference('$colors.primary', design)).toBe('#3b82f6')
      expect(resolveTokenReference('$colors.accent', design)).toBe('#10b981')
    })

    test('resolves easing token reference', () => {
      const design: Design = { motion: { easings: { smooth: 'cubic-bezier(0.4, 0, 0.2, 1)' } } }

      expect(resolveTokenReference('$easing.smooth', design)).toBe('cubic-bezier(0.4, 0, 0.2, 1)')
    })

    test('returns original value for non-token strings', () => {
      expect(resolveTokenReference('plain-value', undefined)).toBe('plain-value')
      expect(resolveTokenReference('#ff5733', undefined)).toBe('#ff5733')
      expect(resolveTokenReference('500ms', undefined)).toBe('500ms')
    })

    test('returns original value for malformed token references', () => {
      expect(resolveTokenReference('$colors', undefined)).toBe('$colors')
      expect(resolveTokenReference('$colors.', undefined)).toBe('$colors.')
      expect(resolveTokenReference('$.primary', undefined)).toBe('$.primary')
      expect(resolveTokenReference('colors.primary', undefined)).toBe('colors.primary')
    })

    test('returns original value when token not found', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      expect(resolveTokenReference('$colors.nonexistent', design)).toBe('$colors.nonexistent')
    })

    test('returns original value for unknown token category', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      expect(resolveTokenReference('$spacing.large', design)).toBe('$spacing.large')
      expect(resolveTokenReference('$unknown.value', design)).toBe('$unknown.value')
    })

    test('converts non-string values to strings', () => {
      expect(resolveTokenReference(42, undefined)).toBe('42')
      expect(resolveTokenReference(true, undefined)).toBe('true')
      expect(resolveTokenReference(null, undefined)).toBe('null')
      expect(resolveTokenReference(undefined, undefined)).toBe('undefined')
    })

    test('handles nested token resolution with fallback', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
        motion: { easings: { smooth: 'ease-in-out' } },
      }

      // Valid color token
      expect(resolveTokenReference('$colors.primary', design)).toBe('#3b82f6')

      // Valid easing token
      expect(resolveTokenReference('$easing.smooth', design)).toBe('ease-in-out')

      // Invalid color token - returns original
      expect(resolveTokenReference('$colors.invalid', design)).toBe('$colors.invalid')

      // Invalid easing token - returns original
      expect(resolveTokenReference('$easing.invalid', design)).toBe('$easing.invalid')
    })

    test('handles case sensitivity', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      // Exact match works
      expect(resolveTokenReference('$colors.primary', design)).toBe('#3b82f6')

      // Case mismatch returns original (no token found)
      expect(resolveTokenReference('$colors.Primary', design)).toBe('$colors.Primary')
      expect(resolveTokenReference('$Colors.primary', design)).toBe('$Colors.primary')
    })
  })
})
