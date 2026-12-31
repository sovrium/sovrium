/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { AI_REVIEW_UI_STRINGS } from './interpreter-ui-strings-ai-review'
import { resolveInterpreterStringOverrides } from './translation-resolver'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('AI_REVIEW_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(AI_REVIEW_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French, with the same placeholders', () => {
    const uneven = Object.entries(AI_REVIEW_UI_STRINGS)
      .filter(
        ([, catalog]) =>
          !catalog['en'] ||
          !catalog['fr'] ||
          placeholders(catalog['en']).join() !== placeholders(catalog['fr']).join()
      )
      .map(([key]) => key)
    expect(uneven).toEqual([])
  })
})

/** An app whose only language is English, with an author's words. */
const english = (words: Readonly<Record<string, string>>) => ({
  default: 'en',
  supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
  translations: { en: words },
})

describe('the grid’s proposal words', () => {
  test('an author’s renamed label is what the grid is sent', () => {
    const sent = resolveInterpreterStringOverrides(
      ['datatable.'],
      'en-US',
      english({ 'sovrium.datatable.aiReview.accept': 'Take it' })
    )
    expect(sent?.['datatable.aiReview.accept']).toBe('Take it')
  })

  test('a French page is sent the French words, an English one none of them', () => {
    const french = resolveInterpreterStringOverrides(['datatable.'], 'fr-FR')
    expect(french?.['datatable.aiReview.dismiss']).toBe('Ignorer la suggestion')
    const plain = resolveInterpreterStringOverrides(['datatable.'], 'en-US')
    expect(plain?.['datatable.aiReview.accept']).toBeUndefined()
  })
})
