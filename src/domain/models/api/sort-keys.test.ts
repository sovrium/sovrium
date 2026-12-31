/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { sortKeysSchema } from './sort-keys'

describe('sortKeysSchema', () => {
  test('decodes the keys an endpoint orders by', () => {
    expect(Schema.decodeSync(sortKeysSchema)(['email', 'name'])).toEqual(['email', 'name'])
  })

  test('refuses anything but a list of names', () => {
    expect(() => Schema.decodeUnknownSync(sortKeysSchema)('email')).toThrow()
    expect(() => Schema.decodeUnknownSync(sortKeysSchema)([1])).toThrow()
  })
})
