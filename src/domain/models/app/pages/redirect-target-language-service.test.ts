/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { redirectTargetInRequestLanguage } from './redirect-target-language-service'

const languages = { supported: [{ code: 'en' }, { code: 'fr' }] }

describe('redirectTargetInRequestLanguage', () => {
  test('sends a prefixed request to the same page under its own prefix', () => {
    const app = { languages, pages: [{ path: '/apps/sign-in' }] }
    expect(redirectTargetInRequestLanguage(app, '/apps/sign-in', '/fr/apps/submit')).toBe(
      '/fr/apps/sign-in'
    )
  })

  test("uses the request language's own slug for a page declaring a path per language", () => {
    const app = { languages, pages: [{ path: { en: '/sign-in', fr: '/connexion' } }] }
    expect(redirectTargetInRequestLanguage(app, '/sign-in', '/fr/compte')).toBe('/fr/connexion')
  })

  test('keeps the query of the redirect target', () => {
    const app = { languages, pages: [{ path: '/login' }] }
    expect(redirectTargetInRequestLanguage(app, '/login?next=1', '/en/x')).toBe('/en/login?next=1')
  })

  test('leaves a request with no language prefix as written', () => {
    const app = { languages, pages: [{ path: '/login' }] }
    expect(redirectTargetInRequestLanguage(app, '/login', '/profile')).toBe('/login')
  })

  test('leaves a target that already names a language as written', () => {
    const app = { languages, pages: [{ path: '/login' }] }
    expect(redirectTargetInRequestLanguage(app, '/en/login', '/fr/profile')).toBe('/en/login')
  })

  test('leaves a target naming no page as written', () => {
    const app = { languages, pages: [{ path: '/login' }] }
    expect(redirectTargetInRequestLanguage(app, '/elsewhere', '/fr/profile')).toBe('/elsewhere')
  })

  test('leaves a target whose page has no version in the request language as written', () => {
    const app = { languages, pages: [{ path: { en: '/sign-in' } }] }
    expect(redirectTargetInRequestLanguage(app, '/sign-in', '/fr/profile')).toBe('/sign-in')
  })

  test('changes nothing in an app without languages', () => {
    const app = { pages: [{ path: '/login' }] }
    expect(redirectTargetInRequestLanguage(app, '/login', '/fr/profile')).toBe('/login')
  })
})
