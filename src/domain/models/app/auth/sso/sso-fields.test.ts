/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailDomainSchema, SsoProviderIdSchema, claimName, httpUrl } from './sso-fields'

describe('sso-fields', () => {
  test('SsoProviderIdSchema accepts callback-safe ids only', () => {
    expect(Schema.decodeSync(SsoProviderIdSchema)('entra-id')).toBe('entra-id')
    expect(() => Schema.decodeSync(SsoProviderIdSchema)('1okta')).toThrow()
  })

  test('EmailDomainSchema accepts a lowercase domain only', () => {
    expect(Schema.decodeSync(EmailDomainSchema)('eu.acme.example')).toBe('eu.acme.example')
    expect(() => Schema.decodeSync(EmailDomainSchema)('acme')).toThrow()
  })

  test('httpUrl and claimName carry their description and refuse bad input', () => {
    expect(() => Schema.decodeSync(httpUrl('A URL.', []))('ftp://x')).toThrow()
    expect(() => Schema.decodeSync(claimName('A claim.'))('')).toThrow()
    expect(Schema.decodeSync(claimName('A claim.'))('groups')).toBe('groups')
  })
})
