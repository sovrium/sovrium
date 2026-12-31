/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { EMAIL_EXPORT_UI_STRINGS } from './interpreter-ui-strings-email-export'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('EMAIL_EXPORT_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(EMAIL_EXPORT_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French, with the same placeholders', () => {
    const uneven = Object.entries(EMAIL_EXPORT_UI_STRINGS)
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
