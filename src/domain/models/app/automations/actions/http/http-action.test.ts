/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { HttpDeleteActionSchema } from './delete'
import { HttpGetActionSchema } from './get'
import { HttpActionSchema } from './http-action'
import { HttpPatchActionSchema } from './patch'
import { HttpPostActionSchema } from './post'
import { HttpPutActionSchema } from './put'
import { HttpReadFeedActionSchema } from './read-feed'
import { HttpReadPageActionSchema } from './read-page'
import { HttpRequestActionSchema } from './request'
import { HttpSearchActionSchema } from './search'

describe('HttpActionSchema', () => {
  test('should union exactly the declared http operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    // `HttpActionSchema` is annotated with an explicit `Schema.Codec<…>` type
    // (the deep-instantiation guard), which erases the union node from its
    // `ast` type. The runtime node is still a `Union`.
    const { types: arms } = HttpActionSchema.ast as unknown as {
      readonly types: readonly unknown[]
    }

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(9)
    expect(arms[0]).toBe(HttpGetActionSchema.ast)
    expect(arms[1]).toBe(HttpPostActionSchema.ast)
    expect(arms[2]).toBe(HttpPutActionSchema.ast)
    expect(arms[3]).toBe(HttpPatchActionSchema.ast)
    expect(arms[4]).toBe(HttpDeleteActionSchema.ast)
    expect(arms[5]).toBe(HttpRequestActionSchema.ast)
    expect(arms[6]).toBe(HttpSearchActionSchema.ast)
    expect(arms[7]).toBe(HttpReadPageActionSchema.ast)
    expect(arms[8]).toBe(HttpReadFeedActionSchema.ast)
  })
})
