/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SPECIMEN_TABLE_NAME } from '@/domain/models/app/design/specimen-fixture'
import {
  DESIGN_SYSTEM_SPECIMENS_TABLE,
  isReservedTableName,
  RESERVED_TABLE_NAMES,
  USER_ACCESS_TABLE,
} from './reserved-table-names'

describe('reserved table names', () => {
  test('admits the engine-managed access junction', () => {
    expect(isReservedTableName(USER_ACCESS_TABLE)).toBe(true)
  })

  test('admits the design-system catalogue fixture', () => {
    expect(isReservedTableName(DESIGN_SYSTEM_SPECIMENS_TABLE)).toBe(true)
  })

  /**
   * The literal is written out in this module rather than imported, so that a
   * validator asking a question about a string does not pull in the 30-row
   * fixture. That choice is only safe while something pins the two together —
   * a rename on one side would otherwise leave every catalogue binding
   * rejected at config load with nothing failing here.
   */
  test('agrees with the fixture module it deliberately does not import', () => {
    expect(DESIGN_SYSTEM_SPECIMENS_TABLE).toBe(SPECIMEN_TABLE_NAME)
  })

  test('refuses an ordinary table name', () => {
    expect(isReservedTableName('contacts')).toBe(false)
  })

  /**
   * The namespace is CLOSED. It is not a general escape hatch for a name a
   * validator finds inconvenient, so the set is asserted by value: adding an
   * entry has to be a deliberate edit here, beside the route that serves it.
   */
  test('is closed — exactly the two names the platform serves itself', () => {
    expect([...RESERVED_TABLE_NAMES].toSorted()).toEqual(['design_system_specimens', 'user_access'])
  })
})
