/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CryptoActionSchema } from './crypto-action'
import { CryptoHashActionSchema } from './hash'
import { CryptoHmacActionSchema } from './hmac'
import { CryptoSignActionSchema } from './sign'
import { CryptoVerifyActionSchema } from './verify'

describe('CryptoActionSchema', () => {
  test('should union exactly the declared crypto operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = CryptoActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(4)
    expect(arms[0]).toBe(CryptoHashActionSchema.ast)
    expect(arms[1]).toBe(CryptoHmacActionSchema.ast)
    expect(arms[2]).toBe(CryptoSignActionSchema.ast)
    expect(arms[3]).toBe(CryptoVerifyActionSchema.ast)
  })
})
