/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_INTERPRETER_LANG, INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'

const placeholdersOf = (text: string): readonly string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).toSorted()

describe('INTERPRETER_UI_STRINGS', () => {
  const entries = Object.entries(INTERPRETER_UI_STRINGS)

  test('every key ships the English default and the French built-in', () => {
    const incomplete = entries
      .filter(([, catalog]) => !catalog[DEFAULT_INTERPRETER_LANG] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('a translation carries exactly the placeholders of its English default', () => {
    const mismatched = entries
      .filter(
        ([, catalog]) =>
          placeholdersOf(catalog['fr'] ?? '').join() !==
          placeholdersOf(catalog[DEFAULT_INTERPRETER_LANG] ?? '').join()
      )
      .map(([key]) => key)
    expect(mismatched).toEqual([])
  })

  test('English stays the platform default language', () => {
    expect(DEFAULT_INTERPRETER_LANG).toBe('en')
  })
})
