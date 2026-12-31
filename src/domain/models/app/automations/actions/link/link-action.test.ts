/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { LinkCreateActionSchema } from './create'
import { LinkDeleteActionSchema } from './delete'
import { LinkActionSchema } from './link-action'
import { LinkUpdateActionSchema } from './update'

describe('LinkActionSchema', () => {
  test('should union exactly the declared link operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = LinkActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(3)
    expect(arms[0]).toBe(LinkCreateActionSchema.ast)
    expect(arms[1]).toBe(LinkUpdateActionSchema.ast)
    expect(arms[2]).toBe(LinkDeleteActionSchema.ast)
  })
})
