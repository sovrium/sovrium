/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveForLanguage } from './locale-lookup-service'

const EN = 'Built with Sovrium'
const FR = 'Construit avec Sovrium'

/** The shape every platform-chrome map has: short codes, English default. */
const LABELS: Readonly<Record<string, string>> = { en: EN, fr: FR }

describe('resolveForLanguage', () => {
  test('should match a short code exactly', () => {
    expect(resolveForLanguage(LABELS, 'fr', EN)).toBe(FR)
    expect(resolveForLanguage(LABELS, 'en', EN)).toBe(EN)
  })

  test('should fall back to the primary subtag of a regional tag', () => {
    // The case this function exists for: `resolvePageLanguage` answers `fr-FR`
    // from `meta.lang` and from the persisted language preference.
    expect(resolveForLanguage(LABELS, 'fr-FR', EN)).toBe(FR)
  })

  test('should treat the primary subtag case-insensitively', () => {
    // BCP-47 is case-insensitive: `FR-fr` and `fr-FR` name one language.
    expect(resolveForLanguage(LABELS, 'FR-fr', EN)).toBe(FR)
    expect(resolveForLanguage(LABELS, 'FR', EN)).toBe(FR)
  })

  test('should resolve a region the table has no entry for via its language', () => {
    expect(resolveForLanguage(LABELS, 'fr-CA', EN)).toBe(FR)
    expect(resolveForLanguage(LABELS, 'fr-BE', EN)).toBe(FR)
  })

  test('should fall back to English for an unmapped language', () => {
    expect(resolveForLanguage(LABELS, 'de', EN)).toBe(EN)
    expect(resolveForLanguage(LABELS, 'de-DE', EN)).toBe(EN)
    expect(resolveForLanguage(LABELS, 'ja', EN)).toBe(EN)
  })

  test('should fall back to English for undefined or empty input', () => {
    expect(resolveForLanguage(LABELS, undefined, EN)).toBe(EN)
    expect(resolveForLanguage(LABELS, '', EN)).toBe(EN)
  })

  test('should never throw on a malformed tag', () => {
    // A lone separator, a trailing one, and whitespace all reach `fallback`
    // rather than the caller's error boundary — chrome that throws on an
    // unexpected locale would take the whole document with it.
    expect(resolveForLanguage(LABELS, '-', EN)).toBe(EN)
    expect(resolveForLanguage(LABELS, '-FR', EN)).toBe(EN)
    expect(resolveForLanguage(LABELS, '   ', EN)).toBe(EN)
    expect(resolveForLanguage(LABELS, 'fr-', EN)).toBe(FR)
  })

  test('should prefer an exact full-tag entry over its primary subtag', () => {
    // Keeps a future `pt-BR` entry reachable rather than shadowed by `pt`.
    const regional: Readonly<Record<string, string>> = { pt: 'Portugues', 'pt-BR': 'Brasileiro' }
    expect(resolveForLanguage(regional, 'pt-BR', EN)).toBe('Brasileiro')
    expect(resolveForLanguage(regional, 'pt-PT', EN)).toBe('Portugues')
  })

  test('should carry object values, not only strings', () => {
    // The dev-mode notice maps a locale to a whole copy record, functions included.
    const enCopy = { summary: 'Demo', title: (name?: string) => name ?? 'Sovrium' }
    const frCopy = { summary: 'Demo FR', title: (name?: string) => name ?? 'Sovrium FR' }
    const copy: Readonly<Record<string, typeof enCopy>> = { en: enCopy, fr: frCopy }

    expect(resolveForLanguage(copy, 'fr-FR', enCopy)).toBe(frCopy)
    expect(resolveForLanguage(copy, 'de', enCopy)).toBe(enCopy)
  })
})
