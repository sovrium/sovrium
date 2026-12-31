/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { SURFACE_UI_STRINGS } from './interpreter-ui-strings-surfaces'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('SURFACE_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(SURFACE_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(SURFACE_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('every placeholder the English names, the French names too', () => {
    const drifted = Object.entries(SURFACE_UI_STRINGS)
      .filter(([, c]) => placeholders(c['en'] ?? '').join() !== placeholders(c['fr'] ?? '').join())
      .map(([key]) => key)
    expect(drifted).toEqual([])
  })

  test('keeps the English words the surfaces drew before the keys existed', () => {
    expect(SURFACE_UI_STRINGS['datatable.fillHandle']?.['en']).toBe('Drag to fill')
    expect(SURFACE_UI_STRINGS['chart.other']?.['en']).toBe('Other')
    expect(SURFACE_UI_STRINGS['toast.dismiss']).toEqual({ en: 'Dismiss', fr: 'Fermer' })
    expect(SURFACE_UI_STRINGS['datatable.addRow.pick']?.['en']).toBe('Pick {label}…')
    expect(SURFACE_UI_STRINGS['picker.loadMoreCount']?.['en']).toBe('Load {count} more')
    expect(SURFACE_UI_STRINGS['richText.overLimit']?.['en']).toBe(
      'Content exceeds maximum of {max} characters'
    )
    expect(SURFACE_UI_STRINGS['forms.limitReached']?.['en']).toBe(
      'This form has reached its submission limit'
    )
  })

  test('says in both languages that a refused session ended', () => {
    expect(SURFACE_UI_STRINGS['auth.sessionEnded']).toEqual({
      en: 'Your session ended — sign in to continue.',
      fr: 'Votre session a pris fin — connectez-vous pour continuer.',
    })
  })
})
