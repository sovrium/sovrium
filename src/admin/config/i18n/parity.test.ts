/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { splitLeadingTranslationKey } from '@/domain/models/app/languages/translation-resolver'
import app from '../../app'

// The console is bilingual, and its only real i18n failure mode is a stale
// half: a key added in English and never in French renders the English
// fallback under a French console, silently. These checks read the MERGED
// tables exactly as `app.ts` ships them, so a key placed in the wrong file
// still counts, and a new area file left out of either merge is caught.

const tables = app.languages.translations as Readonly<
  Record<'en' | 'fr', Readonly<Record<string, string>>>
>
const en = tables.en
const fr = tables.fr

/** Every `$t:` key the config references, read off the resolved pages. */
const referencedKeys = (): ReadonlySet<string> => {
  const keys = new Set<string>()
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      const split = splitLeadingTranslationKey(value)
      if (split !== undefined) keys.add(split.key)
      return
    }
    if (Array.isArray(value)) {
      value.forEach(walk)
      return
    }
    if (value !== null && typeof value === 'object') Object.values(value).forEach(walk)
  }
  walk(app.pages)
  walk(app.components)
  return keys
}

/** The `{placeholder}` names a value fills in at render time. */
const placeholders = (value: string): readonly string[] =>
  [...value.matchAll(/\{([a-zA-Z]+)\}/g)].map((match) => match[1] ?? '').sort()

/** The `$record.x` / `$param.x` / `$window.x` tokens a value carries through. */
const tokens = (value: string): readonly string[] =>
  [...value.matchAll(/\$(?:record|param|window|session|app)\.[a-zA-Z.]+/g)]
    .map((match) => match[0].replace(/\.$/, ''))
    .sort()

describe('console translation parity', () => {
  test('English and French hold the same key set', () => {
    const missingInFrench = Object.keys(en).filter((key) => !(key in fr))
    const missingInEnglish = Object.keys(fr).filter((key) => !(key in en))
    expect(missingInFrench).toEqual([])
    expect(missingInEnglish).toEqual([])
  })

  test('no value is empty in either language', () => {
    const empty = [
      ...Object.entries(en).map(([key, value]) => ['en', key, value] as const),
      ...Object.entries(fr).map(([key, value]) => ['fr', key, value] as const),
    ]
      .filter(([, , value]) => value.trim() === '')
      .map(([lang, key]) => `${lang}:${key}`)
    expect(empty).toEqual([])
  })

  test('every key the config references exists in both languages', () => {
    const referenced = [...referencedKeys()]
    expect(referenced.length).toBeGreaterThan(500)
    expect(referenced.filter((key) => !(key in en))).toEqual([])
    expect(referenced.filter((key) => !(key in fr))).toEqual([])
  })

  test('a French value fills the same placeholders and tokens as its English', () => {
    const drift = Object.entries(en)
      .filter(([key]) => key in fr)
      .filter(([key, value]) => {
        const french = fr[key] ?? ''
        return (
          placeholders(value).join() !== placeholders(french).join() ||
          tokens(value).join() !== tokens(french).join()
        )
      })
      .map(([key]) => key)
    expect(drift).toEqual([])
  })
})
