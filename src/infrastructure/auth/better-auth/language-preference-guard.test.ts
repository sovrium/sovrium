/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import {
  acceptedPreferenceLanguages,
  applyLanguagePreferenceGuard,
} from './language-preference-guard'
import type { Languages } from '@/domain/models/app/languages/language'

/**
 * The guard reads only `ctx.path` and `ctx.body`, so a structural stand-in is
 * enough — and is deliberately used INSTEAD of `mock.module()`, which
 * contaminates Bun's process-global module cache for every other test file in
 * the run. Same reasoning as `avatar-url-guard.test.ts`.
 */
const ctx = (path: string, body?: unknown) =>
  ({ path, body }) as unknown as Parameters<typeof applyLanguagePreferenceGuard>[0]

const bilingual: Languages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
}

/** Assert the guard refuses, and that it refuses with a 400 specifically. */
const expectRefused = (path: string, body: unknown, languages = bilingual) => {
  try {
    applyLanguagePreferenceGuard(ctx(path, body), languages)
    throw new Error('guard did not throw')
  } catch (error) {
    expect(error).toBeInstanceOf(APIError)
    expect((error as APIError).status).toBe('BAD_REQUEST')
  }
}

const expectAllowed = (path: string, body: unknown, languages = bilingual) => {
  expect(() => applyLanguagePreferenceGuard(ctx(path, body), languages)).not.toThrow()
}

/** The four endpoints a client can reach the column through, and where it sits. */
const BODY_PATHS = ['/sign-up/email', '/update-user']
const DATA_PATHS = ['/admin/create-user', '/admin/update-user']

const rows = (paths: readonly string[]): [string][] => paths.map((path) => [path])

describe('applyLanguagePreferenceGuard', () => {
  describe('refuses an undeclared language on every path that writes the column', () => {
    test.each(rows(BODY_PATHS))('%s — top-level body', (path) => {
      expectRefused(path, { language: 'de' })
    })

    test.each(rows(DATA_PATHS))('%s — nested under data', (path) => {
      expectRefused(path, { data: { language: 'de' } })
    })
  })

  describe('accepts a language the app declares, by either spelling', () => {
    test.each(rows(BODY_PATHS))('%s — short code and locale', (path) => {
      expectAllowed(path, { language: 'fr' })
      expectAllowed(path, { language: 'fr-FR' })
    })

    test.each(rows(DATA_PATHS))('%s — short code and locale', (path) => {
      expectAllowed(path, { data: { language: 'fr' } })
      expectAllowed(path, { data: { language: 'fr-FR' } })
    })
  })

  test('lets an absent field through — the request is not about the language', () => {
    // The clause that keeps an ordinary name change working. Without it the
    // guard would refuse every `/update-user` call ever made.
    expectAllowed('/update-user', { name: 'Ada' })
    expectAllowed('/admin/update-user', { data: { name: 'Ada' } })
  })

  test('lets an explicit null through — clearing a preference is always allowed', () => {
    // How a person returns to the default. Refusing it would make the choice
    // one-way.
    expectAllowed('/update-user', { language: null })
  })

  test('ignores every path that cannot write the column', () => {
    expectRefused('/update-user', { language: 'de' })
    expectAllowed('/sign-in/email', { language: 'de' })
    expectAllowed('/change-email', { language: 'de' })
  })

  test('refuses a non-string value rather than storing it', () => {
    expectRefused('/update-user', { language: 42 })
    expectRefused('/update-user', { language: { code: 'fr' } })
  })

  test('refuses everything when the app declares no languages at all', () => {
    // Not a special case — the same rule. An app declaring no languages
    // declares no language, so nothing could ever honour the value.
    //
    // Called directly rather than through `expectRefused`: passing `undefined`
    // to a parameter that HAS a default selects the default, so the helper
    // would have quietly tested the bilingual app again and passed.
    try {
      applyLanguagePreferenceGuard(ctx('/update-user', { language: 'fr' }), undefined)
      throw new Error('guard did not throw')
    } catch (error) {
      expect(error).toBeInstanceOf(APIError)
      expect((error as APIError).status).toBe('BAD_REQUEST')
    }
  })

  test('ignores a malformed data payload rather than throwing on it', () => {
    expectAllowed('/admin/update-user', { data: 'not-an-object' })
    expectAllowed('/admin/update-user', {})
  })
})

describe('acceptedPreferenceLanguages — the host plus the mounted console', () => {
  const englishHost: Languages = {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
  }
  // The console's own declaration: English and French.
  const consoleLanguages = bilingual

  test('a single-language host accepts the console’s French', () => {
    const accepted = acceptedPreferenceLanguages(englishHost, consoleLanguages)
    expectAllowed('/update-user', { language: 'fr-FR' }, accepted)
    expectAllowed('/update-user', { language: 'fr' }, accepted)
    expectAllowed('/update-user', { language: 'en' }, accepted)
  })

  test('a language neither declares is still refused', () => {
    expectRefused(
      '/update-user',
      { language: 'de-DE' },
      acceptedPreferenceLanguages(englishHost, consoleLanguages)
    )
  })

  test('a host with no languages block accepts exactly the console’s', () => {
    const accepted = acceptedPreferenceLanguages(undefined, consoleLanguages)
    expectAllowed('/update-user', { language: 'fr-FR' }, accepted)
    expectRefused('/update-user', { language: 'de-DE' }, accepted)
  })

  test('without a mounted console the host’s vocabulary is unchanged', () => {
    expect(acceptedPreferenceLanguages(englishHost, undefined)).toBe(englishHost)
    expectRefused(
      '/update-user',
      { language: 'fr-FR' },
      acceptedPreferenceLanguages(englishHost, undefined)
    )
  })
})
