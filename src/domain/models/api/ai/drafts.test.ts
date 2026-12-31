/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { aiDraftsRequestSchema, aiDraftsResponseSchema } from './drafts'

describe('aiDraftsRequestSchema', () => {
  test('accepts a prompt and a count', () => {
    const body = Schema.decodeSync(aiDraftsRequestSchema)({
      table: 'blog_posts',
      agent: 'copywriter',
      prompt: 'Three posts announcing the spring opening hours',
      count: 3,
    })
    expect(body.count).toBe(3)
  })

  test('refuses an empty prompt and a count of zero', () => {
    const decode = Schema.decodeUnknownSync(aiDraftsRequestSchema)
    expect(() =>
      decode({ table: 'blog_posts', agent: 'copywriter', prompt: '', count: 1 })
    ).toThrow()
    expect(() =>
      decode({ table: 'blog_posts', agent: 'copywriter', prompt: 'x', count: 0 })
    ).toThrow()
  })
})

describe('aiDraftsResponseSchema', () => {
  test('decodes drafts keyed by field name', () => {
    const answer = Schema.decodeSync(aiDraftsResponseSchema)({
      drafts: [{ fields: { title: 'Spring hours', summary: 'Open from 7 am.' } }],
      agent: 'copywriter',
    })
    expect(answer.drafts[0]?.fields['title']).toBe('Spring hours')
  })
})
