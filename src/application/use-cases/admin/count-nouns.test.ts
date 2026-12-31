/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { countNoun } from './count-nouns'

describe('countNoun', () => {
  test('English: one is singular, zero and two are plural', () => {
    expect(countNoun('sso', 1, 'en')).toBe('sign-in provider')
    expect(countNoun('sso', 2, 'en')).toBe('sign-in providers')
    expect(countNoun('page', 0, 'en')).toBe('pages')
    expect(countNoun('banned', 3, 'en')).toBe('banned')
  })

  test('French: zero and one are singular, and a compound inflects its head', () => {
    expect(countNoun('sso', 2, 'fr')).toBe('fournisseurs d’identité')
    expect(countNoun('action template', 2, 'fr')).toBe('modèles d’action')
    expect(countNoun('page', 0, 'fr')).toBe('page')
    expect(countNoun('banned', 0, 'fr')).toBe('banni')
  })

  test('a kind the table does not name reads as a setting', () => {
    expect(countNoun('auth', 1, 'en')).toBe('setting')
    expect(countNoun('auth', 2, 'fr')).toBe('réglages')
  })
})
