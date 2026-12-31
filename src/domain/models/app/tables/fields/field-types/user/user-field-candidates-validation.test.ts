/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateUserFieldCandidates } from './user-field-candidates-validation'
import type { App } from '@/domain/models/app'

const desk = (roles: readonly string[]) =>
  ({
    name: 'desk',
    auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'engineer', level: 40 }] },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [{ id: 1, name: 'lead_engineer', type: 'user', candidates: { roles } }],
      },
    ],
  }) as unknown as App

describe('validateUserFieldCandidates', () => {
  test('accepts built-in roles and the roles the app declares', () => {
    expect(validateUserFieldCandidates(desk(['admin', 'engineer']))).toBe(true)
  })

  test('refuses a role the app does not have, naming the table, the field and the role', () => {
    const verdict = validateUserFieldCandidates(desk(['admin', 'enginer']))
    expect(verdict).toContain('"projects"')
    expect(verdict).toContain('"lead_engineer"')
    expect(verdict).toContain('"enginer"')
  })

  test('an app with no candidates anywhere passes', () => {
    expect(validateUserFieldCandidates({ name: 'x' } as unknown as App)).toBe(true)
  })
})
