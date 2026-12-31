/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { credentialAddedEmail } from './credential-added-email'
import { emailWordsFor } from './email-words'

describe('credentialAddedEmail', () => {
  test('names the key that was added and tells the reader what to do if it was not them', () => {
    const email = credentialAddedEmail({
      kind: 'apiKey',
      appName: 'Atelier',
      userName: 'Léa',
      credentialName: 'Nightly export',
    })
    expect(email.subject).toBe('A new API key was added to your Atelier account')
    expect(email.text).toContain('Hi Léa,')
    expect(email.text).toContain('An API key named “Nightly export” was just added')
    expect(email.text).toContain('revoke it from your account settings and change your password')
    expect(email.html).toContain('Nightly export')
  })

  test('words a passkey, named or not', () => {
    const named = credentialAddedEmail({
      kind: 'passkey',
      appName: 'Atelier',
      credentialName: 'Laptop',
    })
    expect(named.subject).toBe('A new passkey was added to your Atelier account')
    expect(named.text).toContain('A passkey named “Laptop” was just added')
    const unnamed = credentialAddedEmail({ kind: 'passkey', appName: 'Atelier' })
    expect(unnamed.text).toContain('A passkey was just added to your Atelier account')
  })

  test('carries no link', () => {
    const email = credentialAddedEmail({ kind: 'apiKey', appName: 'Atelier', credentialName: 'x' })
    expect(email.text).not.toContain('http')
    expect(email.html).not.toContain('<a ')
  })

  test('escapes the names it prints into the HTML', () => {
    const email = credentialAddedEmail({
      kind: 'apiKey',
      appName: '<b>App</b>',
      credentialName: '<img src=x onerror=alert(1)>',
    })
    expect(email.html).not.toContain('<b>App</b>')
    expect(email.html).not.toContain('<img src=x')
  })

  test('speaks the reader language', () => {
    const email = credentialAddedEmail({
      kind: 'passkey',
      appName: 'Atelier',
      words: emailWordsFor('fr'),
    })
    expect(email.subject).toBe('Une nouvelle clé d’accès a été ajoutée à votre compte Atelier')
  })
})
