/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getDocsChromeLabels } from './docs-chrome-labels'

describe('getDocsChromeLabels', () => {
  test('should return English for the English short code', () => {
    expect(getDocsChromeLabels('en').onThisPage).toBe('On this page')
    expect(getDocsChromeLabels('en').editThisPage).toBe('Edit this page')
  })

  test('should return French for the French short code', () => {
    expect(getDocsChromeLabels('fr').onThisPage).toBe('Sur cette page')
    expect(getDocsChromeLabels('fr').editThisPage).toBe('Modifier cette page')
  })

  test('should name the sidebar docs search in the request language', () => {
    expect(getDocsChromeLabels('en').searchDocs).toBe('Search the docs')
    expect(getDocsChromeLabels('fr').searchDocs).toBe('Rechercher')
  })

  test('should name the outline, the breadcrumb and the pager in the request language', () => {
    expect(getDocsChromeLabels('en').outline).toBe('Table of contents')
    expect(getDocsChromeLabels('fr').outline).toBe('Table des matières')
    expect(getDocsChromeLabels('fr').breadcrumb).toBe('Fil d’Ariane')
    expect(getDocsChromeLabels('fr').previous).toBe('Précédent')
    expect(getDocsChromeLabels('en').next).toBe('Next')
  })

  test('should take the app own words for the engine keys it renames', () => {
    const languages = {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: {
        en: { 'sovrium.docs.pager.previous': 'Newer', 'sovrium.docs.search': 'Find a page' },
        fr: { 'sovrium.docs.outline': 'Dans cet article' },
      },
    } as const
    expect(getDocsChromeLabels('en', languages).previous).toBe('Newer')
    expect(getDocsChromeLabels('en', languages).searchDocs).toBe('Find a page')
    expect(getDocsChromeLabels('fr', languages).outline).toBe('Dans cet article')
    // An English-only override leaves the French page its built-in word.
    expect(getDocsChromeLabels('fr', languages).previous).toBe('Précédent')
  })

  test('should resolve a regional tag through its primary subtag', () => {
    // Unreachable on today's docs path — `markdown.lang` is a 2-letter
    // `supported[].code` — but kept identical to the three other chrome maps so
    // this one does not become the odd one out if that source ever widens.
    expect(getDocsChromeLabels('fr-FR').onThisPage).toBe('Sur cette page')
    expect(getDocsChromeLabels('fr-CA').lastUpdated).toBe('Dernière mise à jour')
    expect(getDocsChromeLabels('FR-fr').home).toBe('Accueil')
  })

  test('should fall back to English for an unmapped language', () => {
    expect(getDocsChromeLabels('de').onThisPage).toBe('On this page')
    expect(getDocsChromeLabels('de-DE').previous).toBe('Previous')
  })

  test('should fall back to English for undefined (no /:lang/ prefix)', () => {
    expect(getDocsChromeLabels(undefined).onThisPage).toBe('On this page')
    expect(getDocsChromeLabels(undefined).reportAnIssue).toBe('Report an issue')
  })

  test('should answer every label, never a partial record', () => {
    // A caller reads every one; a map miss must not leave one undefined.
    const keys = [
      'home',
      'previous',
      'next',
      'onThisPage',
      'viewAsMarkdown',
      'copyAsMarkdown',
      'editThisPage',
      'reportAnIssue',
      'lastUpdated',
      'menu',
      'table',
      'searchDocs',
      'outline',
      'breadcrumb',
      'menuClose',
    ] as const

    const langs: ReadonlyArray<string | undefined> = ['en', 'fr', 'fr-FR', 'de', undefined]

    const incomplete = langs.flatMap((lang) => {
      const labels = getDocsChromeLabels(lang)
      return keys
        .filter((key) => typeof labels[key] !== 'string' || labels[key] === '')
        .map((key) => `${lang ?? 'undefined'}.${key}`)
    })

    expect(incomplete).toEqual([])
  })
})
