/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { ORGANIZATION_PAGES_UI_STRINGS } from './interpreter-ui-strings-organization-pages'

const placeholdersOf = (text: string | undefined): readonly string[] =>
  [...(text ?? '').matchAll(/\{\w+\}/g)].map(([found]) => found).toSorted()

describe('ORGANIZATION_PAGES_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(ORGANIZATION_PAGES_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key sits under organizations and ships English and French', () => {
    const incomplete = Object.entries(ORGANIZATION_PAGES_UI_STRINGS)
      .filter(
        ([key, catalog]) => !key.startsWith('organizations.') || !catalog['en'] || !catalog['fr']
      )
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('both languages fill in the same parts', () => {
    const uneven = Object.entries(ORGANIZATION_PAGES_UI_STRINGS)
      .filter(
        ([, catalog]) =>
          placeholdersOf(catalog['en']).join() !== placeholdersOf(catalog['fr']).join()
      )
      .map(([key]) => key)
    expect(uneven).toEqual([])
  })
})
