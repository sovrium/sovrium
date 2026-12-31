/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TwoFactorConfigSchema, TwoFactorRequirementSchema } from './two-factor'

describe('TwoFactorConfigSchema', () => {
  describe('valid configurations', () => {
    test('should accept boolean true', () => {
      const result = Schema.decodeSync(TwoFactorConfigSchema)(true)
      expect(result).toBe(true)
    })

    test('should accept boolean false', () => {
      const result = Schema.decodeSync(TwoFactorConfigSchema)(false)
      expect(result).toBe(false)
    })

    test('should accept empty config object', () => {
      const result = Schema.decodeSync(TwoFactorConfigSchema)({})
      expect(result).toEqual({})
    })

    test('should accept issuer', () => {
      const input = { issuer: 'MyApp' }
      const result = Schema.decodeSync(TwoFactorConfigSchema)(input)
      expect(result).toEqual({ issuer: 'MyApp' })
    })

    test('should accept backupCodes', () => {
      const input = { backupCodes: true }
      const result = Schema.decodeSync(TwoFactorConfigSchema)(input)
      expect(result).toEqual({ backupCodes: true })
    })

    test('should accept the two TOTP code lengths', () => {
      for (const digits of [6, 8] as const) {
        const result = Schema.decodeSync(TwoFactorConfigSchema)({ digits })
        expect(result).toEqual({ digits })
      }
    })

    test('should accept a second factor by text message', () => {
      const result = Schema.decodeSync(TwoFactorConfigSchema)({ phone: true })
      expect(result).toEqual({ phone: true })
    })

    test('should accept period', () => {
      const input = { period: 60 }
      const result = Schema.decodeSync(TwoFactorConfigSchema)(input)
      expect(result).toEqual({ period: 60 })
    })

    test('should accept full configuration', () => {
      const input = {
        issuer: 'MyApp',
        backupCodes: true,
        digits: 6 as const,
        period: 30,
      }
      const result = Schema.decodeSync(TwoFactorConfigSchema)(input)
      expect(result).toEqual(input)
    })
  })

  describe('invalid configurations', () => {
    test('should reject digit counts the TOTP implementation cannot honor', () => {
      // Only 6 and 8 digits are honoured; every other count, whole or not, is
      // refused.
      for (const digits of [3, 4, 5, 7, 9, 6.5]) {
        expect(() => Schema.decodeUnknownSync(TwoFactorConfigSchema)({ digits })).toThrow()
      }
    })

    test('should reject negative period', () => {
      expect(() => Schema.decodeSync(TwoFactorConfigSchema)({ period: -30 })).toThrow()
    })

    test('should reject zero period', () => {
      expect(() => Schema.decodeSync(TwoFactorConfigSchema)({ period: 0 })).toThrow()
    })

    test('should reject string input', () => {
      expect(() => Schema.decodeUnknownSync(TwoFactorConfigSchema)('true')).toThrow()
    })
  })

  describe('schema metadata', () => {
    // Annotations are a plain string-keyed bag on the node.
    const annotations: Readonly<Record<string, unknown>> =
      TwoFactorConfigSchema.ast.annotations ?? {}

    test('should have title annotation', () => {
      expect(annotations['title']).toBe('Two-Factor Authentication Configuration')
    })

    test('should have description annotation', () => {
      expect(annotations['description']).toBe(
        'Two-factor authentication: an authenticator app (TOTP), backup codes, and optionally a code texted to a confirmed phone number'
      )
    })

    test('should have examples annotation', () => {
      expect(annotations['examples']).toContain(true)
    })
  })

  describe('compulsory enrolment (required)', () => {
    const decode = Schema.decodeUnknownSync(TwoFactorConfigSchema)

    test('should accept an enrolment page alone, which covers every account', () => {
      expect(decode({ required: { enrolPage: '/security' } })).toEqual({
        required: { enrolPage: '/security' },
      })
    })

    test('should accept roles beside the enrolment page', () => {
      expect(
        decode({
          issuer: 'Atelier Marceau',
          required: { enrolPage: '/security', roles: ['admin'] },
        })
      ).toEqual({
        issuer: 'Atelier Marceau',
        required: { enrolPage: '/security', roles: ['admin'] },
      })
    })

    test('should refuse a requirement with no enrolment page', () => {
      expect(() => decode({ required: { roles: ['admin'] } })).toThrow()
    })

    test('should refuse the bare boolean form', () => {
      expect(() => decode({ required: true })).toThrow()
    })

    test('should refuse an enrolment page that is not a path on this app', () => {
      for (const enrolPage of [
        'security',
        '//evil.example/enrol',
        '/\\evil.example',
        'https://evil.example/enrol',
        '/security?next=/x',
        '/security#top',
        '/my page',
      ]) {
        expect(() => decode({ required: { enrolPage } }), enrolPage).toThrow()
      }
    })

    test('should name the refused enrolment page in the message', () => {
      expect(() => decode({ required: { enrolPage: '//evil.example' } })).toThrow(
        /enrolPage "\/\/evil\.example" must be a path on this app/
      )
    })

    test('should refuse an empty roles list, which would require nobody', () => {
      expect(() => decode({ required: { enrolPage: '/security', roles: [] } })).toThrow(
        /would require nobody/
      )
    })

    test('should refuse an empty role name', () => {
      expect(() => decode({ required: { enrolPage: '/security', roles: [''] } })).toThrow()
    })

    test('should describe the requirement for the manual', () => {
      expect(TwoFactorRequirementSchema.ast.annotations?.['title']).toBe(
        'Compulsory Two-Factor Enrolment'
      )
    })
  })
})
