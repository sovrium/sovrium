/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ORGANIZATIONS_PER_PERSON_VAR,
  parseOrganizationsPerPerson,
} from './organizations-per-person'

describe('parseOrganizationsPerPerson', () => {
  test('unset or blank is no limit', () => {
    expect(parseOrganizationsPerPerson({})).toBeUndefined()
    expect(parseOrganizationsPerPerson({ [ORGANIZATIONS_PER_PERSON_VAR]: '  ' })).toBeUndefined()
  })

  test('a whole number above zero is the limit', () => {
    expect(parseOrganizationsPerPerson({ [ORGANIZATIONS_PER_PERSON_VAR]: '3' })).toBe(3)
  })

  test('anything else is refused, naming the variable and the value', () => {
    for (const value of ['0', '-1', '2.5', 'two']) {
      expect(() => parseOrganizationsPerPerson({ [ORGANIZATIONS_PER_PERSON_VAR]: value })).toThrow(
        `AUTH_ORGANIZATIONS_PER_PERSON must be a whole number of organisations above zero; "${value}" is not one.`
      )
    }
  })
})
