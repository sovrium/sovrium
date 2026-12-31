/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PEOPLE_PER_ORGANIZATION_VAR, parsePeoplePerOrganization } from './people-per-organization'

describe('parsePeoplePerOrganization', () => {
  test('unset or blank is no limit', () => {
    expect(parsePeoplePerOrganization({})).toBeUndefined()
    expect(parsePeoplePerOrganization({ [PEOPLE_PER_ORGANIZATION_VAR]: '  ' })).toBeUndefined()
  })

  test('a whole number above zero is the limit', () => {
    expect(parsePeoplePerOrganization({ [PEOPLE_PER_ORGANIZATION_VAR]: '3' })).toBe(3)
  })

  test('anything else is refused, naming the variable and the value', () => {
    for (const value of ['0', '-1', '2.5', 'two']) {
      expect(() => parsePeoplePerOrganization({ [PEOPLE_PER_ORGANIZATION_VAR]: value })).toThrow(
        `AUTH_PEOPLE_PER_ORGANIZATION must be a whole number of people above zero; "${value}" is not one.`
      )
    }
  })
})
