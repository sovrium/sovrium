/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { SPREADSHEET_UI_STRINGS } from './interpreter-ui-strings-spreadsheet'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('SPREADSHEET_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(SPREADSHEET_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(SPREADSHEET_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('every placeholder the English names, the French names too', () => {
    const drifted = Object.entries(SPREADSHEET_UI_STRINGS)
      .filter(([, c]) => placeholders(c['en'] ?? '').join() !== placeholders(c['fr'] ?? '').join())
      .map(([key]) => key)
    expect(drifted).toEqual([])
  })

  test('every word the grid says ships English and French, the French saying vous', () => {
    const keys = [
      'spreadsheet.saving',
      'spreadsheet.saved',
      'spreadsheet.readOnly',
      'spreadsheet.formulaLock',
      'spreadsheet.notSaved',
      'spreadsheet.saveFailed',
      'spreadsheet.unavailable',
      'spreadsheet.unavailableHint',
      'spreadsheet.unreadable',
      'spreadsheet.unreadableHint',
      'spreadsheet.partial',
    ]
    for (const key of keys) {
      expect(SPREADSHEET_UI_STRINGS[key]?.['en']).toBeTruthy()
      expect(SPREADSHEET_UI_STRINGS[key]?.['fr']).toBeTruthy()
    }
    const tutoiement = Object.values(SPREADSHEET_UI_STRINGS).filter((catalog) =>
      // letters on either side, accented ones included, make another word: `en-tête` is not `te`
      /(?<!\p{L})(tu|te|ton|ta|tes|toi)(?!\p{L})/iu.test(catalog['fr'] ?? '')
    )
    expect(tutoiement).toEqual([])
  })

  test('the editor’s own two faults have no word', () => {
    expect(SPREADSHEET_UI_STRINGS).not.toHaveProperty(['spreadsheet.refused.sheet-not-a-range'])
    expect(SPREADSHEET_UI_STRINGS).not.toHaveProperty(['spreadsheet.refused.sheet-id-taken'])
  })
})
