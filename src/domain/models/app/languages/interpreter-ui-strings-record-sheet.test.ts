/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { RECORD_SHEET_UI_STRINGS } from './interpreter-ui-strings-record-sheet'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('RECORD_SHEET_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(RECORD_SHEET_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(RECORD_SHEET_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('the place in the list names its position and its count', () => {
    expect(RECORD_SHEET_UI_STRINGS['recordDrawer.position']).toEqual({
      en: '{position} of {count}',
      fr: '{position} sur {count}',
    })
  })

  test('every placeholder the English names, the French names too', () => {
    const drifted = Object.entries(RECORD_SHEET_UI_STRINGS)
      .filter(([, c]) => placeholders(c['en'] ?? '').join() !== placeholders(c['fr'] ?? '').join())
      .map(([key]) => key)
    expect(drifted).toEqual([])
  })
})
