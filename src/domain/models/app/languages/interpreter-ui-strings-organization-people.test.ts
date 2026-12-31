/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { ORGANIZATION_PEOPLE_UI_STRINGS } from './interpreter-ui-strings-organization-people'

describe('ORGANIZATION_PEOPLE_UI_STRINGS', () => {
  const entries = Object.entries(ORGANIZATION_PEOPLE_UI_STRINGS)

  test('is part of the interpreter catalogue, entry for entry', () => {
    expect(entries.length).toBeGreaterThan(70)
    expect(entries.filter(([key, words]) => INTERPRETER_UI_STRINGS[key] !== words)).toEqual([])
  })

  test('a wait of one minute has a sentence of its own, without a number to fill', () => {
    const waits = ['organizations.invite.addressWait', 'organizations.invite.inviterWait.body']
    for (const key of waits) {
      expect(ORGANIZATION_PEOPLE_UI_STRINGS[key]?.['en']).toContain('{minutes}')
      expect(ORGANIZATION_PEOPLE_UI_STRINGS[`${key}One`]?.['en']).toContain('1 minute')
      expect(ORGANIZATION_PEOPLE_UI_STRINGS[`${key}One`]?.['fr']).not.toContain('{')
    }
  })
})
