/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentEmbedSchema } from './embed'

describe('AgentEmbedSchema', () => {
  test('accepts an embed with a title and a greeting', () => {
    const embed = Schema.decodeSync(AgentEmbedSchema)({
      enabled: true,
      title: 'Ask the bakery',
      greeting: 'Hello! Ask me about our opening hours.',
    })
    expect(embed.enabled).toBe(true)
    expect(embed.title).toBe('Ask the bakery')
  })

  test('requires enabled', () => {
    expect(() => Schema.decodeUnknownSync(AgentEmbedSchema)({ title: 'Ask the bakery' })).toThrow()
  })

  test('refuses a title over 60 characters and an empty greeting', () => {
    const decode = Schema.decodeUnknownSync(AgentEmbedSchema)
    expect(() => decode({ enabled: true, title: 'x'.repeat(61) })).toThrow()
    expect(() => decode({ enabled: true, greeting: '' })).toThrow()
  })
})
