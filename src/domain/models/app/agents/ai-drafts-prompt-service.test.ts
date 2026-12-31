/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { draftsChatInput } from './ai-drafts-prompt-service'

describe('draftsChatInput', () => {
  test('describes the fields, ends with her words, and offers no tools', () => {
    const input = draftsChatInput({
      agent: { name: 'copywriter', systemPrompt: 'You write warm posts for a bakery.' },
      tableName: 'blog_posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'tone', type: 'single-select', options: ['warm', 'brief'] },
      ],
      prompt: 'Two posts about the rye loaf',
      count: 2,
    })
    expect('tools' in input).toBe(false)
    expect(input.messages[0]?.content).toContain('- tone (single-select, one of: warm, brief)')
    expect(input.messages[0]?.content).toContain(
      "Write 2 draft record(s) of the table 'blog_posts'."
    )
    expect(input.messages.at(-1)).toEqual({ role: 'user', content: 'Two posts about the rye loaf' })
  })
})
