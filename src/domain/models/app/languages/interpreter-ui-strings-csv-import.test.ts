/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { CSV_IMPORT_UI_STRINGS } from './interpreter-ui-strings-csv-import'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('CSV_IMPORT_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(CSV_IMPORT_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(CSV_IMPORT_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('names the three steps of the wizard in both languages', () => {
    const steps = ['csvImport.stepFile', 'csvImport.stepColumns', 'csvImport.stepCheck']
    expect(steps.map((key) => CSV_IMPORT_UI_STRINGS[key]?.['en'])).toEqual([
      'File',
      'Columns',
      'Check',
    ])
    expect(steps.map((key) => CSV_IMPORT_UI_STRINGS[key]?.['fr'])).toEqual([
      'Fichier',
      'Colonnes',
      'Vérification',
    ])
  })

  test('the French says neither « tu » nor « vous »: an app chooses one, and this fits both', () => {
    const addressed = Object.entries(CSV_IMPORT_UI_STRINGS)
      .filter(([, c]) =>
        /(?<!\p{L})(?:vous|votre|vos|tu|ton|ta|tes|toi|\p{L}{2,}ez)(?!\p{L})/iu.test(c['fr'] ?? '')
      )
      .map(([key]) => key)
    expect(addressed).toEqual([])
  })

  test('every placeholder the English names, the French names too', () => {
    const drifted = Object.entries(CSV_IMPORT_UI_STRINGS)
      .filter(([, c]) => placeholders(c['en'] ?? '').join() !== placeholders(c['fr'] ?? '').join())
      .map(([key]) => key)
    expect(drifted).toEqual([])
  })
})
