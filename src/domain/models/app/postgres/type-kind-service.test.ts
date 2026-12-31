/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refusedTypeKind } from './type-kind-service'

describe('refusedTypeKind', () => {
  test("names a table's row type, a composite type, a pseudo-type and an object identifier type", () => {
    expect(refusedTypeKind({ kind: 'c', name: 'members', tableRow: true })).toBe(
      "a table's row type"
    )
    expect(refusedTypeKind({ kind: 'c', name: 'address', tableRow: false })).toBe(
      'a composite type'
    )
    expect(refusedTypeKind({ kind: 'p', name: 'record', tableRow: false })).toBe('a pseudo-type')
    expect(refusedTypeKind({ kind: 'b', name: 'oid', tableRow: false })).toBe(
      'an object identifier type'
    )
    expect(refusedTypeKind({ kind: 'b', name: 'regclass', tableRow: false })).toBe(
      'an object identifier type'
    )
  })

  test.each([
    ['b', 'citext'],
    ['e', 'ticket_priority'],
    ['d', 'positive_amount'],
    ['r', 'tstzrange'],
    ['m', 'tstzmultirange'],
    ['b', 'regular_name'],
  ])('accepts kind %p (%p)', (kind, name) => {
    expect(refusedTypeKind({ kind, name, tableRow: false })).toBeUndefined()
  })
})
