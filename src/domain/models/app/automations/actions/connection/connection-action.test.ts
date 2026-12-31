/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ConnectionCallActionSchema } from './call'
import { ConnectionActionSchema } from './connection-action'

describe('ConnectionActionSchema', () => {
  test('unions exactly the declared connection operators', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = ConnectionActionSchema.ast

    // THEN: one operator, `call`
    expect(arms).toHaveLength(1)
    expect(arms[0]).toBe(ConnectionCallActionSchema.ast)
  })
})
