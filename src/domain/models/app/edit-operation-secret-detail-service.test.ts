/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSecretDetail,
  isSecretName,
  renamedSecretWords,
  secretDetailsWords,
} from './edit-operation-secret-detail-service'

describe('isSecretName', () => {
  test('a password, a passcode or a mot de passe, as a whole word', () => {
    for (const name of ['Portal password', 'PASSCODE', 'Mot de passe Wi-Fi', 'wifi_password'])
      expect(isSecretName(name)).toBe(true)
  })

  test('plurals, hyphens, separators and joined words', () => {
    for (const name of [
      'Passwords',
      'Wi-Fi passwords',
      'Passcodes',
      'Mots de passe',
      'Mot-de-passe',
      'MotDePasse',
      'portalPassword',
      'vault.password',
      'site/password',
    ])
      expect(isSecretName(name)).toBe(true)
  })

  test('a word that only holds the letters is an ordinary name', () => {
    for (const name of ['Passport number', 'Passwordless note', 'Passe-partout', 'Compass'])
      expect(isSecretName(name)).toBe(false)
  })

  test('the closed list leaves other words alone', () => {
    for (const name of [
      'Passage',
      'Season pass',
      'mdp',
      'pwd',
      'pw',
      'Passphrase',
      'Secret',
      'PIN',
    ])
      expect(isSecretName(name)).toBe(false)
  })
})

describe('isSecretDetail', () => {
  test('only a text detail is stored write-only', () => {
    expect(isSecretDetail({ name: 'Portal password', kind: 'text' })).toBe(true)
    expect(isSecretDetail({ name: 'Portal password', kind: 'long-text' })).toBe(true)
    expect(isSecretDetail({ name: 'Password changed on', kind: 'date' })).toBe(false)
  })
})

describe('secretDetailsWords', () => {
  test('names each detail kept from every reader, and says nothing of none', () => {
    expect(secretDetailsWords([])).toBe('')
    expect(secretDetailsWords(['Portal password'])).toBe(
      ' Portal password is stored and never shown back, to anyone. People who sign in to the app already have their own password, built in.'
    )
    expect(secretDetailsWords(['A', 'B', 'C'])).toStartWith(
      ' A, B and C are stored and never shown back, to anyone.'
    )
  })
})

describe('renamedSecretWords', () => {
  test('says the values already kept stay stored and are no longer shown', () => {
    const words = renamedSecretWords(['Portal password'])
    expect(words).toContain('Portal password is now stored and never shown back')
    expect(words).toContain('the values already kept stay stored')
    expect(words).toContain('already have their own password')
    expect(renamedSecretWords(['Password', 'Passcode'])).toStartWith(
      ' Password and Passcode are now stored'
    )
  })
})
