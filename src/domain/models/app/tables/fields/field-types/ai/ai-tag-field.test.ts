/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiTagFieldSchema } from './ai-tag-field'

describe('AiTagFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(AiTagFieldSchema)

  const minimal = {
    name: 'topics',
    type: 'ai-tag',
    sourceFields: ['title', 'body'],
    tags: ['technology', 'science'],
    computeOn: 'both',
  }

  test('accepts minimal valid config', () => {
    const result = decode(minimal)
    expect(result.type).toBe('ai-tag')
    expect(result.tags).toEqual(['technology', 'science'])
  })

  test('accepts config with maxTags', () => {
    const result = decode({ ...minimal, maxTags: 3 })
    expect(result.maxTags).toBe(3)
  })

  test('rejects fewer than 2 tags', () => {
    expect(() => decode({ ...minimal, tags: ['only-one'] })).toThrow()
  })

  test('rejects empty sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: [] })).toThrow()
  })

  test('rejects non-positive maxTags', () => {
    expect(() => decode({ ...minimal, maxTags: 0 })).toThrow()
  })

  test('rejects duplicate tags', () => {
    expect(() => decode({ ...minimal, tags: ['tech', 'science', 'tech'] })).toThrow(
      /duplicate.*tags|tags.*unique/i
    )
  })

  test.each(['temperature', 'maxTokens'])(
    'refuses `%s`: a structured answer is always asked with temperature 0 and a budget sized from its shape',
    (key) => {
      expect(() =>
        Schema.decodeUnknownSync(AiTagFieldSchema)(
          { ...minimal, [key]: 1 },
          { onExcessProperty: 'error' }
        )
      ).toThrow(key)
    }
  )
})
