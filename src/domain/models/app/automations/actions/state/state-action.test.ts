/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { StateDeleteActionSchema } from './delete'
import { StateFilterNewActionSchema } from './filter-new'
import { StateGetActionSchema } from './get'
import { StateIncrementActionSchema } from './increment'
import { StateListActionSchema } from './list'
import { StateSetActionSchema } from './set'
import { StateActionSchema } from './state-action'

describe('StateActionSchema', () => {
  test('should union exactly the declared state operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = StateActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(6)
    expect(arms[0]).toBe(StateGetActionSchema.ast)
    expect(arms[1]).toBe(StateSetActionSchema.ast)
    expect(arms[2]).toBe(StateIncrementActionSchema.ast)
    expect(arms[3]).toBe(StateDeleteActionSchema.ast)
    expect(arms[4]).toBe(StateListActionSchema.ast)
    expect(arms[5]).toBe(StateFilterNewActionSchema.ast)
  })
})
