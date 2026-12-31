/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isOutgoingEmailConfigured,
  parseEmailTransport,
  resolveEmailTransport,
} from './email-transport'

describe('parseEmailTransport', () => {
  test('is smtp when EMAIL_PROVIDER is unset or blank', () => {
    expect(parseEmailTransport({})).toEqual({ kind: 'smtp' })
    expect(parseEmailTransport({ EMAIL_PROVIDER: '  ' })).toEqual({ kind: 'smtp' })
  })

  test('never selects a transport from a key alone', () => {
    expect(parseEmailTransport({ BREVO_API_KEY: 'xkeysib-1', RESEND_API_KEY: 're_1' })).toEqual({
      kind: 'smtp',
    })
  })

  test('resolves brevo with its key and default base address', () => {
    expect(parseEmailTransport({ EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'xkeysib-1' })).toEqual({
      kind: 'brevo',
      apiKey: 'xkeysib-1',
      baseUrl: 'https://api.brevo.com/v3',
    })
  })

  test('resolves resend, honouring EMAIL_API_URL without its trailing slash', () => {
    expect(
      parseEmailTransport({
        EMAIL_PROVIDER: 'Resend',
        RESEND_API_KEY: 're_1',
        EMAIL_API_URL: 'https://relay.example.com/resend/',
      })
    ).toEqual({ kind: 'resend', apiKey: 're_1', baseUrl: 'https://relay.example.com/resend' })
  })

  test('resolves ses with the regional endpoint by default', () => {
    expect(
      parseEmailTransport({
        EMAIL_PROVIDER: 'ses',
        EMAIL_SES_REGION: 'eu-west-3',
        EMAIL_SES_ACCESS_KEY_ID: 'AKID',
        EMAIL_SES_SECRET_ACCESS_KEY: 'secret',
      })
    ).toEqual({
      kind: 'ses',
      region: 'eu-west-3',
      accessKeyId: 'AKID',
      secretAccessKey: 'secret',
      baseUrl: 'https://email.eu-west-3.amazonaws.com',
    })
  })

  test('refuses an unknown transport, naming the variable, the value and the accepted ones', () => {
    expect(() => parseEmailTransport({ EMAIL_PROVIDER: 'postmark' })).toThrow(
      /EMAIL_PROVIDER="postmark"[\s\S]*smtp, brevo, resend, ses/
    )
  })

  test('refuses a selected transport whose credentials are missing, naming each one', () => {
    expect(() => parseEmailTransport({ EMAIL_PROVIDER: 'brevo' })).toThrow(
      /BREVO_API_KEY is not set/
    )
    expect(() =>
      parseEmailTransport({ EMAIL_PROVIDER: 'ses', EMAIL_SES_REGION: 'eu-west-3' })
    ).toThrow(/EMAIL_SES_ACCESS_KEY_ID and EMAIL_SES_SECRET_ACCESS_KEY are not set/)
  })
})

describe('resolveEmailTransport', () => {
  test('reports a refusal instead of throwing', () => {
    const resolution = resolveEmailTransport({ EMAIL_PROVIDER: 'resend' })
    expect(resolution.ok).toBe(false)
    expect(resolution.ok ? '' : resolution.message).toContain('RESEND_API_KEY')
  })
})

describe('isOutgoingEmailConfigured', () => {
  test('is the presence of SMTP_HOST for the default transport', () => {
    expect(isOutgoingEmailConfigured({})).toBe(false)
    expect(isOutgoingEmailConfigured({ SMTP_HOST: 'smtp.example.com' })).toBe(true)
  })

  test('is true for a fully configured HTTP transport without SMTP_HOST', () => {
    expect(isOutgoingEmailConfigured({ EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'xkeysib-1' })).toBe(
      true
    )
  })

  test('is false for a misconfigured selector, even with SMTP_HOST set', () => {
    expect(
      isOutgoingEmailConfigured({ EMAIL_PROVIDER: 'brevo', SMTP_HOST: 'smtp.example.com' })
    ).toBe(false)
    expect(isOutgoingEmailConfigured({ EMAIL_PROVIDER: 'postmark' })).toBe(false)
  })
})
