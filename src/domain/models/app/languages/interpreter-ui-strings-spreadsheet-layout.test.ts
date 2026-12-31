/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SPREADSHEET_UI_STRINGS } from './interpreter-ui-strings-spreadsheet'
import { SPREADSHEET_LAYOUT_UI_STRINGS } from './interpreter-ui-strings-spreadsheet-layout'

describe('SPREADSHEET_LAYOUT_UI_STRINGS', () => {
  test('is part of the spreadsheet catalogue, entry for entry', () => {
    const missing = Object.entries(SPREADSHEET_LAYOUT_UI_STRINGS)
      .filter(([key, catalog]) => SPREADSHEET_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French, the French with typographic apostrophes', () => {
    const entries = Object.entries(SPREADSHEET_LAYOUT_UI_STRINGS)
    expect(entries.filter(([, catalog]) => !catalog['en'] || !catalog['fr'])).toEqual([])
    expect(entries.filter(([, catalog]) => /'| :/.test(catalog['fr'] ?? ''))).toEqual([])
  })
})
