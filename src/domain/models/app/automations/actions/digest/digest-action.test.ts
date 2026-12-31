/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DigestCollectActionSchema } from './collect'
import { DigestActionSchema } from './digest-action'
import { DigestReleaseActionSchema } from './release'

describe('DigestActionSchema', () => {
  test('should union exactly the declared digest operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = DigestActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(2)
    expect(arms[0]).toBe(DigestCollectActionSchema.ast)
    expect(arms[1]).toBe(DigestReleaseActionSchema.ast)
  })
})
