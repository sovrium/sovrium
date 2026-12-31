/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveMarkdownTranslations } from './markdown-i18n'
import type { Languages } from '@/domain/models/app/languages'

// A small fixture covering: a present key, a missing-in-fr key (falls back),
// a recursion-bait value (`$t:other` as a literal translation), and a
// suspicious `<script>` value to assert we do NOT sanitise here — the
// sanitiser sits one layer downstream.
const fixture: Languages = {
  default: 'en',
  fallback: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
  translations: {
    en: {
      'docs.cta': 'Get Started',
      'docs.note': 'Note',
      'recursive.key': '$t:docs.cta',
      'xss.bait': '<script>window.__pwn=1</script>',
    },
    fr: {
      'docs.cta': 'Commencer',
      // docs.note intentionally missing — falls back to en
    },
  },
}

describe('resolveMarkdownTranslations', () => {
  test('returns source verbatim when languages is undefined', () => {
    const source = '# Docs\n\nReady? $t:docs.cta now.\n'
    expect(resolveMarkdownTranslations(source, 'en', undefined)).toBe(source)
  })

  test('returns source verbatim when currentLang is undefined', () => {
    const source = '# Docs\n\nReady? $t:docs.cta now.\n'
    expect(resolveMarkdownTranslations(source, undefined, fixture)).toBe(source)
  })

  test('resolves a single $t:key in the active language', () => {
    const out = resolveMarkdownTranslations('Action: $t:docs.cta', 'en', fixture)
    expect(out).toBe('Action: Get Started')
  })

  test('renders the per-language translation at /fr', () => {
    const out = resolveMarkdownTranslations('Action: $t:docs.cta', 'fr', fixture)
    expect(out).toBe('Action: Commencer')
  })

  test('falls back to the default language when a key is missing in the active language', () => {
    const out = resolveMarkdownTranslations('$t:docs.note: read carefully.', 'fr', fixture)
    expect(out).toBe('Note: read carefully.')
  })

  test('leaves unknown keys verbatim (resolver returns the key)', () => {
    const out = resolveMarkdownTranslations('Hello $t:unknown.key world', 'en', fixture)
    expect(out).toBe('Hello unknown.key world')
  })

  test('resolves tokens nested inside emphasis and list items', () => {
    const source = '# Docs\n\n**$t:docs.cta**\n\n- $t:docs.note\n'
    const expected = '# Docs\n\n**Get Started**\n\n- Note\n'
    expect(resolveMarkdownTranslations(source, 'en', fixture)).toBe(expected)
  })

  test('is a single-pass substitution (no recursive expansion of $t: in values)', () => {
    // `recursive.key` → literal string `$t:docs.cta`; we must NOT then
    // resolve that to `Get Started` (infinite-loop DoS via cyclic data).
    const out = resolveMarkdownTranslations('Value: $t:recursive.key', 'en', fixture)
    expect(out).toBe('Value: $t:docs.cta')
  })

  test('does NOT sanitise translation values — sanitisation lives one layer downstream', () => {
    // S2 defense-in-depth: this pre-pass returns the raw translation value
    // verbatim. The markdown-it parser (html:false) + sanitizeRichTextHTML
    // pipeline that runs AFTER block parsing is responsible for neutralising
    // any `<script>` tags. Asserting verbatim passthrough here pins the
    // boundary and lets the integration test (regression spec) verify the
    // downstream sanitiser does its job.
    const out = resolveMarkdownTranslations('XSS: $t:xss.bait', 'en', fixture)
    expect(out).toBe('XSS: <script>window.__pwn=1</script>')
  })

  test('handles multiple occurrences of the same and different keys', () => {
    const source = '$t:docs.cta is also $t:docs.cta, and $t:docs.note.'
    expect(resolveMarkdownTranslations(source, 'en', fixture)).toBe(
      'Get Started is also Get Started, and Note.'
    )
  })

  test('does not capture trailing punctuation into the key', () => {
    // `$t:docs.cta now.` must capture `docs.cta`, not `docs.cta` plus
    // surrounding punctuation. A greedy regex would resolve a non-existent
    // key (returning the broken key verbatim) — assert against that.
    const out = resolveMarkdownTranslations('Ready? $t:docs.cta now.', 'en', fixture)
    expect(out).toBe('Ready? Get Started now.')
  })
})
