/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CommentActionSchema } from './comment-action'
import { CommentCreateActionSchema } from './create'
import { CommentDeleteActionSchema } from './delete'
import { CommentListActionSchema } from './list'
import { CommentModerateActionSchema } from './moderate'
import { CommentUpdateActionSchema } from './update'

describe('CommentActionSchema', () => {
  test('should union exactly the declared comment operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = CommentActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from — a
    // dropped or added one changes what the engine decodes and what the
    // published JSON Schema advertises
    expect(arms).toHaveLength(5)
    expect(arms[0]).toBe(CommentCreateActionSchema.ast)
    expect(arms[1]).toBe(CommentListActionSchema.ast)
    expect(arms[2]).toBe(CommentDeleteActionSchema.ast)
    expect(arms[3]).toBe(CommentUpdateActionSchema.ast)
    expect(arms[4]).toBe(CommentModerateActionSchema.ast)
  })
})
