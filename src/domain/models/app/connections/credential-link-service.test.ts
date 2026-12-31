/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  credentialLinkLanguage,
  idTokenAccount,
  MAX_ACCOUNT_LABEL_LENGTH,
} from './credential-link-service'

const jwt = (claims: object): string =>
  [
    Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url'),
    Buffer.from(JSON.stringify(claims)).toString('base64url'),
    'signature-not-read',
  ].join('.')

describe('credentialLinkLanguage', () => {
  test.each([
    ['fr', 'fr'],
    ['fr-FR,fr;q=0.9,en;q=0.5', 'fr'],
    ['fr-CA', 'fr'],
    ['FR-fr', 'fr'],
    ['en-GB,en;q=0.9,fr;q=0.8', 'en'],
    ['de-DE,fr;q=0.9', 'en'],
    ['french', 'en'],
    ['*', 'en'],
    ['', 'en'],
  ] as const)('%p reads as %p', (header, language) => {
    expect(credentialLinkLanguage(header)).toBe(language)
  })

  test('no header reads as English', () => {
    expect(credentialLinkLanguage(undefined)).toBe('en')
  })
})

describe('idTokenAccount', () => {
  test('names the email, else the preferred username', () => {
    expect(
      idTokenAccount(jwt({ email: 'clara@client.example', preferred_username: 'clara' }))
    ).toBe('clara@client.example')
    expect(idTokenAccount(jwt({ preferred_username: 'clara.dupont' }))).toBe('clara.dupont')
  })

  test('keeps the label as plain text of at most 320 characters', () => {
    const long = `${'a'.repeat(400)}@client.example`
    expect(idTokenAccount(jwt({ email: long }))).toHaveLength(MAX_ACCOUNT_LABEL_LENGTH)
    expect(idTokenAccount(jwt({ email: 'clara\n@client.example\u0007' }))).toBe(
      'clara@client.example'
    )
    expect(idTokenAccount(jwt({ email: { nested: 'x' } }))).toBeUndefined()
  })

  test('names nothing for no token, an unreadable one, or one naming neither', () => {
    expect(idTokenAccount(undefined)).toBeUndefined()
    expect(idTokenAccount(42)).toBeUndefined()
    expect(idTokenAccount('not-a-jwt')).toBeUndefined()
    expect(idTokenAccount('a.!!!.c')).toBeUndefined()
    expect(idTokenAccount(jwt({ sub: 'client-4411' }))).toBeUndefined()
    expect(idTokenAccount(jwt({ email: '  ' }))).toBeUndefined()
    expect(idTokenAccount(`a.${Buffer.from('[1]').toString('base64url')}.c`)).toBeUndefined()
  })

  test('reads no token longer than its bound', () => {
    expect(idTokenAccount(jwt({ email: 'x@y.z', padding: 'p'.repeat(20_000) }))).toBeUndefined()
  })
})
