/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchDeclaredLanguage } from './declared-language-match-service'
import type { Languages } from './language'

const languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as unknown as Languages

const codeOf = (asked: string | undefined) => matchDeclaredLanguage(asked, languages)?.code

describe('matchDeclaredLanguage', () => {
  test('matches a declared code, then a declared locale in any case', () => {
    expect(codeOf('fr')).toBe('fr')
    expect(codeOf('fr-FR')).toBe('fr')
    expect(codeOf('FR-fr')).toBe('fr')
    expect(codeOf('en-US')).toBe('en')
  })

  test('matches the primary subtag of a regional variant', () => {
    expect(codeOf('fr-CA')).toBe('fr')
    expect(codeOf('en-GB')).toBe('en')
  })

  test('matches nothing for an undeclared language, an empty tag or an app without languages', () => {
    expect(codeOf('de')).toBeUndefined()
    expect(codeOf('')).toBeUndefined()
    expect(codeOf(undefined)).toBeUndefined()
    expect(matchDeclaredLanguage('fr', undefined)).toBeUndefined()
  })
})
