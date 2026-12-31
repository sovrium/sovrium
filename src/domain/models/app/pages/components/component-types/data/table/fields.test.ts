/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableTypeLiteral } from './fields'

describe('TableTypeLiteral', () => {
  test('should decode `table` and refuse the folded-away `static-table`', () => {
    // GIVEN: a table draws either the rows written in the config or the records
    // its `dataSource` binds, and the binding is what chooses
    // WHEN / THEN: only `table` decodes, `static-table` does not
    expect(Schema.decodeSync(TableTypeLiteral)('table')).toBe('table')
    expect(() => Schema.decodeUnknownSync(TableTypeLiteral)('static-table')).toThrow()
  })
})
