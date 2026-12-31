/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOrganizationCreation } from './organizations-validation'

describe('validateOrganizationCreation', () => {
  test('says nothing without organisations, or when staff or members open them', () => {
    expect(validateOrganizationCreation({})).toBeUndefined()
    expect(validateOrganizationCreation({ organizations: {} })).toBeUndefined()
    expect(validateOrganizationCreation({ organizations: { creation: 'members' } })).toBeUndefined()
  })

  test('refuses opening at sign-up unless sign-up is open', () => {
    const organizations = { creation: 'sign-up' }
    expect(validateOrganizationCreation({ organizations })).toContain('Set allowSignUp: true')
    expect(validateOrganizationCreation({ organizations, allowSignUp: false })).toBeDefined()
    expect(validateOrganizationCreation({ organizations, allowSignUp: true })).toBeUndefined()
  })
})
