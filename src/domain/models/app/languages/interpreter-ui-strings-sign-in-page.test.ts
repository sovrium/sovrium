/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { SIGN_IN_PAGE_UI_STRINGS } from './interpreter-ui-strings-sign-in-page'

describe('SIGN_IN_PAGE_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(SIGN_IN_PAGE_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key sits under signInPage and ships English and French', () => {
    const incomplete = Object.entries(SIGN_IN_PAGE_UI_STRINGS)
      .filter(
        ([key, catalog]) => !key.startsWith('signInPage.') || !catalog['en'] || !catalog['fr']
      )
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('the mailed-link button names the link, so it never reads as the password sign-in', () => {
    expect(SIGN_IN_PAGE_UI_STRINGS['signInPage.sendLink']?.['en']).toMatch(/link/i)
    expect(SIGN_IN_PAGE_UI_STRINGS['signInPage.sendLink']?.['en']).not.toMatch(/^sign in$/i)
  })
})
