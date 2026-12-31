/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { addressDomain, claimFor, claimsDomains } from './domains-service'

const auth = { domains: [{ domain: 'atelier-marceau.example', role: 'contributor' }] }

describe('addressDomain', () => {
  test('reads the part after the last @, in lower case, without a trailing dot', () => {
    expect(addressDomain('Elise@Atelier-Marceau.EXAMPLE')).toBe('atelier-marceau.example')
    expect(addressDomain('"a@b"@atelier-marceau.example.')).toBe('atelier-marceau.example')
    expect(addressDomain('a@b@Atelier-Marceau.example ')).toBe('atelier-marceau.example')
    expect(addressDomain('no-at-sign')).toBeUndefined()
    expect(addressDomain('trailing@')).toBeUndefined()
  })
})

describe('claimFor', () => {
  test('matches the claimed domain in any case', () => {
    expect(claimFor(auth, 'elise@ATELIER-MARCEAU.example')?.role).toBe('contributor')
  })

  test('never matches a subdomain or a look-alike', () => {
    for (const address of [
      'a@paris.atelier-marceau.example',
      'a@atelier-marceau.example.example.net',
      'a@notatelier-marceau.example',
      'atelier-marceau.example@evil.example',
    ]) {
      expect(claimFor(auth, address), address).toBeUndefined()
    }
  })

  test('matches nothing without claims or without an address', () => {
    expect(claimFor({}, 'a@atelier-marceau.example')).toBeUndefined()
    expect(claimFor(auth, undefined)).toBeUndefined()
    expect(claimsDomains(auth)).toBe(true)
    expect(claimsDomains(undefined)).toBe(false)
  })
})
