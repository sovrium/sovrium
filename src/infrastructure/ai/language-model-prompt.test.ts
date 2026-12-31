/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { toPrompt } from './language-model-prompt'
import type { ChatToolCall } from '@/application/ports/services/ai-service'

const attached = { google: { thought_signature: 'c2lnbmF0dXJl' } }

/** The tool-call parts a turn that made `calls` sends back to the provider. */
const partsOf = (calls: readonly ChatToolCall[]) => {
  const [message] = Effect.runSync(toPrompt([{ role: 'assistant', content: '', toolCalls: calls }]))
  const content = Array.isArray(message?.content) ? message.content : []
  return content.filter((part) => part.type === 'tool-call')
}

describe('toPrompt: what a provider attached to a tool call', () => {
  test('goes back with that call, unchanged, and with no other', () => {
    const [signed, plain] = partsOf([
      { id: 'call_quote', name: 'record.create', arguments: { table: 'tasks' }, attached },
      { id: 'call_invoice', name: 'record.create', arguments: { table: 'tasks' } },
    ])

    expect(signed).toEqual({
      type: 'tool-call',
      id: 'call_quote',
      name: 'record.create',
      params: { table: 'tasks' },
      options: { 'openai-compat': { extraContent: attached } },
    })
    expect(plain).not.toHaveProperty('options')
  })
})
