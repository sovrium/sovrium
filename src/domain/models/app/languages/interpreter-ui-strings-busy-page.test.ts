/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { BUSY_PAGE_UI_STRINGS } from './interpreter-ui-strings-busy-page'

describe('BUSY_PAGE_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(BUSY_PAGE_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key sits under busyPage and ships English and French', () => {
    const incomplete = Object.entries(BUSY_PAGE_UI_STRINGS)
      .filter(([key, catalog]) => !key.startsWith('busyPage.') || !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('the English words are the busy page every reader saw before it spoke French', () => {
    expect(BUSY_PAGE_UI_STRINGS['busyPage.heading']?.['en']).toBe('This app is busy right now.')
    expect(BUSY_PAGE_UI_STRINGS['busyPage.tryAgain']?.['en']).toBe('Try again')
  })
})
