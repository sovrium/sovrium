/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { ORGANIZATION_API_KEYS_UI_STRINGS } from './interpreter-ui-strings-organization-api-keys'

describe('ORGANIZATION_API_KEYS_UI_STRINGS', () => {
  const entries = Object.entries(ORGANIZATION_API_KEYS_UI_STRINGS)

  test('is part of the interpreter catalogue, entry for entry', () => {
    expect(entries.length).toBeGreaterThan(20)
    expect(entries.filter(([key, words]) => INTERPRETER_UI_STRINGS[key] !== words)).toEqual([])
  })

  test('ending a key of somebody else names its holder, and one of her own nobody', () => {
    const words = ORGANIZATION_API_KEYS_UI_STRINGS
    expect(words['organizations.apiKeys.revokeAsk.body']?.['en']).toContain('{name}')
    expect(words['organizations.apiKeys.revokeAsk.bodyMine']?.['en']).not.toContain('{')
  })
})
