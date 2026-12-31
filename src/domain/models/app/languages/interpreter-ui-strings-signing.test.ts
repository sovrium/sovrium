/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { SIGNING_UI_STRINGS } from './interpreter-ui-strings-signing'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('SIGNING_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(SIGNING_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(SIGNING_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('no word claims what a signature is worth in law', () => {
    const claims = Object.entries(SIGNING_UI_STRINGS)
      .filter(([, c]) =>
        /legal|binding|compliant|eIDAS|juridique|conforme/i.test(Object.values(c).join(' '))
      )
      .map(([key]) => key)
    expect(claims).toEqual([])
  })

  test('every placeholder the English names, the French names too', () => {
    const drifted = Object.entries(SIGNING_UI_STRINGS)
      .filter(([, c]) => placeholders(c['en'] ?? '').join() !== placeholders(c['fr'] ?? '').join())
      .map(([key]) => key)
    expect(drifted).toEqual([])
  })
})
