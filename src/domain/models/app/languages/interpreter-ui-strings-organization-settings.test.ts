/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { ORGANIZATION_SETTINGS_UI_STRINGS } from './interpreter-ui-strings-organization-settings'

describe('ORGANIZATION_SETTINGS_UI_STRINGS', () => {
  const entries = Object.entries(ORGANIZATION_SETTINGS_UI_STRINGS)

  test('is part of the interpreter catalogue, entry for entry', () => {
    expect(entries.length).toBeGreaterThan(20)
    expect(entries.filter(([key, words]) => INTERPRETER_UI_STRINGS[key] !== words)).toEqual([])
  })

  test('closing it for one person counts nobody', () => {
    const words = ORGANIZATION_SETTINGS_UI_STRINGS
    expect(words['organizations.close.stops']?.['en']).toContain('{count}')
    expect(words['organizations.close.stopsOne']?.['en']).not.toContain('{')
    expect(words['organizations.close.stopsOne']?.['fr']).not.toContain('{')
  })
})
