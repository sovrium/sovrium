/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { storedDetailNameOf, storedKindNameOf } from './edit-operation-stored-name-service'

describe('stored names', () => {
  test('a detail whose name a database keeps for itself is stored under another', () => {
    expect(storedDetailNameOf('Order', [])).toBe('order_detail')
    expect(storedDetailNameOf('Oid', [])).toBe('oid_detail')
  })

  test('a kind of thing whose name is reserved is stored as its list', () => {
    expect(storedKindNameOf('Order')).toBe('order_list')
    expect(storedKindNameOf('Steps')).toBe('steps')
  })

  test('any other name is stored as it is said', () => {
    expect(storedDetailNameOf('Due on', [])).toBe('due_on')
    expect(storedDetailNameOf('Order', ['order_detail'])).not.toBe('order_detail')
  })
})
