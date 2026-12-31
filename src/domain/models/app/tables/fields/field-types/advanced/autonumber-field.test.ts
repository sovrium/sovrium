/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { AutonumberFieldSchema } from './autonumber-field'

describe('AutonumberFieldSchema', () => {
  test('should accept valid autonumber field', () => {
    // Given: A valid input
    const field = {
      id: 1,
      name: 'invoice_num',
      type: 'autonumber' as const,

      // When: The value is validated against the schema
      // Then: Validation succeeds and the value is accepted
    }
    const result = Schema.decodeSync(AutonumberFieldSchema)(field)
    expect(result).toEqual(field)
  })

  test('should reject the removed prefix / startFrom / digits options', () => {
    // Given: A field carrying an option no code path would read
    const field = { id: 1, name: 'invoice_num', type: 'autonumber', startFrom: 1000 }

    // When: Decoded with excess-property checking (as `sovrium validate` does)
    // Then: The excess key is reported rather than silently dropped
    expect(() =>
      Schema.decodeUnknownSync(AutonumberFieldSchema, { onExcessProperty: 'error' })(field)
    ).toThrow()
  })
})
