/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { interactionFields } from './interaction'

describe('interactionFields', () => {
  test('decodes interactions and refuses an invalid interactions', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(interactionFields))
    expect(
      decode({ interactions: { hover: { transform: 'scale(1.05)', duration: '200ms' } } })
    ).toEqual({ interactions: { hover: { transform: 'scale(1.05)', duration: '200ms' } } })
    expect(() => decode({ interactions: 'hover' })).toThrow('at ["interactions"]')
  })

  test('contains interactions field key', () => {
    expect(interactionFields).toHaveProperty('interactions')
  })
})
