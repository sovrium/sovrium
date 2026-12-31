/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { FORM_MESSAGE_UI_STRINGS } from './interpreter-ui-strings-form-messages'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('FORM_MESSAGE_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(FORM_MESSAGE_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French, naming the same placeholders', () => {
    const drifted = Object.entries(FORM_MESSAGE_UI_STRINGS)
      .filter(
        ([, catalog]) =>
          !catalog['en'] ||
          !catalog['fr'] ||
          placeholders(catalog['en']).join() !== placeholders(catalog['fr']).join()
      )
      .map(([key]) => key)
    expect(drifted).toEqual([])
  })
})

describe('form.colourPicker', () => {
  test('names a colour question’s picker after its label, in English and in French', () => {
    expect(FORM_MESSAGE_UI_STRINGS['form.colourPicker']).toEqual({
      en: '{label}, colour picker',
      fr: '{label}, sélecteur de couleur',
    })
  })
})
