/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthAllowedEmailDomainsSchema, AuthDomainsSchema, PUBLIC_MAIL_DOMAINS } from './domains'

const decode = Schema.decodeUnknownSync(AuthDomainsSchema)

describe('AuthDomainsSchema', () => {
  test('accepts a claimed domain with its role', () => {
    expect(decode([{ domain: 'atelier-marceau.example', role: 'member' }])).toEqual([
      { domain: 'atelier-marceau.example', role: 'member' },
    ])
  })

  test('accepts subdomains, punycode and any letter case', () => {
    expect(() =>
      decode([
        { domain: 'paris.atelier-marceau.example', role: 'member' },
        { domain: 'xn--bcher-kva.example', role: 'member' },
        { domain: 'Atelier-Marceau.EXAMPLE', role: 'viewer' },
      ])
    ).not.toThrow()
  })

  test('refuses what is not a bare domain, naming it', () => {
    for (const domain of [
      'elise@atelier-marceau.example',
      '@atelier-marceau.example',
      '*.atelier-marceau.example',
      'https://atelier-marceau.example',
      'atelier-marceau.example/team',
      'localhost',
      'atelier marceau.example',
      '-atelier.example',
      '',
    ]) {
      expect(() => decode([{ domain, role: 'member' }]), domain).toThrow(/is not a domain/)
    }
  })

  test('refuses a public mail provider, in any letter case', () => {
    for (const domain of ['gmail.com', 'Outlook.com', 'proton.me', 'orange.fr']) {
      expect(() => decode([{ domain, role: 'member' }]), domain).toThrow(/public mail provider/)
    }
    expect(PUBLIC_MAIL_DOMAINS.has('gmail.com')).toBe(true)
  })

  test('refuses a domain claimed twice, whatever its case', () => {
    expect(() =>
      decode([
        { domain: 'atelier-marceau.example', role: 'member' },
        { domain: 'ATELIER-MARCEAU.example', role: 'viewer' },
      ])
    ).toThrow(/claims "ATELIER-MARCEAU.example" twice/)
  })

  test('refuses a claim without a role', () => {
    expect(() => decode([{ domain: 'atelier-marceau.example' }])).toThrow()
    expect(() => decode([{ domain: 'atelier-marceau.example', role: '' }])).toThrow()
  })
})

const decodeAllowed = Schema.decodeUnknownSync(AuthAllowedEmailDomainsSchema)

describe('AuthAllowedEmailDomainsSchema', () => {
  test('accepts a list of domains in any letter case, a public provider included', () => {
    expect(
      decodeAllowed(['atelier-marceau.example', 'Marceau-Studio.example', 'gmail.com'])
    ).toEqual(['atelier-marceau.example', 'Marceau-Studio.example', 'gmail.com'])
  })

  test('refuses an empty list', () => {
    expect(() => decodeAllowed([])).toThrow('lists no domain')
  })

  test('refuses an entry that is not a bare domain, naming it', () => {
    for (const entry of [
      '@atelier-marceau.example',
      '*.atelier-marceau.example',
      'https://atelier-marceau.example',
    ]) {
      expect(() => decodeAllowed([entry])).toThrow(
        `auth.allowedEmailDomains: ${JSON.stringify(entry)}`
      )
    }
  })

  test('refuses a domain listed twice, whatever its letter case', () => {
    expect(() => decodeAllowed(['atelier-marceau.example', 'ATELIER-MARCEAU.EXAMPLE'])).toThrow(
      'twice'
    )
  })

  test('refuses a domain holding a character outside ASCII, giving its xn-- form', () => {
    expect(() => decodeAllowed(['crème-reliure.example'])).toThrow('xn--crme-reliure-ydb.example')
  })
})
