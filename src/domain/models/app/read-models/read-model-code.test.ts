/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { readModelCodeFields } from './read-model-code'

const CodeFields = Schema.Struct(readModelCodeFields)

describe('readModelCodeFields', () => {
  test('accepts the tables read and the code', () => {
    // GIVEN: code reading two tables
    const code = {
      reads: ['tickets', 'accounts'],
      code: 'async function execute(context) { return { open: 3 } }',
    }

    // WHEN / THEN
    expect(Schema.decodeSync(CodeFields)(code)).toEqual(code)
  })

  test('refuses empty code and an empty table name', () => {
    expect(() => Schema.decodeSync(CodeFields)({ reads: ['tickets'], code: '' })).toThrow()
    expect(() =>
      Schema.decodeSync(CodeFields)({ reads: [''], code: 'async function execute() {}' })
    ).toThrow()
  })

  test('has no timeout or freshness key: the engine owns both', () => {
    // GIVEN / WHEN: the keys a code read model takes
    const keys = Object.keys(readModelCodeFields)

    // THEN: only what the read is, never how it is run or cached
    expect(keys).toEqual(['reads', 'code'])
  })
})
