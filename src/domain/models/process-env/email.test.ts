/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { EMAIL_PROVIDERS, EmailEnvSchema } from './email'

describe('EmailEnvSchema', () => {
  test('should accept valid SMTP configuration', () => {
    const config = {
      smtpHost: 'smtp.gmail.com',
      smtpPort: '587',
      smtpSecure: 'false',
      smtpUser: 'user@example.com',
      smtpPass: 'app-password',
      smtpFrom: 'noreply@example.com',
      smtpFromName: 'My App',
    }
    const result = Schema.decodeSync(EmailEnvSchema)(config)
    expect(result.smtpHost).toBe('smtp.gmail.com')
    expect(result.smtpPort).toBe(587)
    expect(result.smtpSecure).toBe(false)
  })

  test('should accept empty config (all optional)', () => {
    const result = Schema.decodeSync(EmailEnvSchema)({})
    expect(result.smtpHost).toBeUndefined()
  })

  test('should accept smtpAllowPlaintext as a string', () => {
    const result = Schema.decodeSync(EmailEnvSchema)({ smtpAllowPlaintext: '1' })
    expect(result.smtpAllowPlaintext).toBe('1')
  })

  test('should parse smtpSecure=true as boolean', () => {
    const result = Schema.decodeSync(EmailEnvSchema)({ smtpSecure: 'true' })
    expect(result.smtpSecure).toBe(true)
  })

  test('should reject invalid port', () => {
    expect(() => Schema.decodeSync(EmailEnvSchema)({ smtpPort: '0' })).toThrow()
  })

  test('should accept each HTTP transport with its credentials', () => {
    const result = Schema.decodeSync(EmailEnvSchema)({
      emailProvider: 'ses',
      sesRegion: 'eu-west-3',
      sesAccessKeyId: 'test-access-key-id',
      sesSecretAccessKey: 'test-secret-access-key',
      emailApiUrl: 'https://email.eu-west-3.amazonaws.com',
    })
    expect(result.emailProvider).toBe('ses')
    expect(result.sesRegion).toBe('eu-west-3')
    expect(
      Schema.decodeSync(EmailEnvSchema)({ emailProvider: 'brevo', brevoApiKey: 'xkeysib-1' })
        .brevoApiKey
    ).toBe('xkeysib-1')
    expect(
      Schema.decodeSync(EmailEnvSchema)({ emailProvider: 'resend', resendApiKey: 're_1' })
        .resendApiKey
    ).toBe('re_1')
  })

  test('should reject a transport it does not know', () => {
    expect(() => Schema.decodeUnknownSync(EmailEnvSchema)({ emailProvider: 'postmark' })).toThrow()
  })

  test('should list smtp first among the transports, as the default', () => {
    expect(EMAIL_PROVIDERS).toEqual(['smtp', 'brevo', 'resend', 'ses'])
  })
})
