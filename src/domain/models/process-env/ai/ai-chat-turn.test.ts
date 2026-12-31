/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  resolveChatMemoryContextMessages,
  resolveChatMemoryMaxAgeDays,
  resolveChatStreamTimeoutMs,
} from './ai-chat-turn'

describe('chat turn windows', () => {
  test('a positive whole number is read as it is', () => {
    expect(resolveChatMemoryMaxAgeDays({ AI_MEMORY_MAX_AGE_DAYS: '30' })).toBe(30)
    expect(resolveChatMemoryContextMessages({ AI_MEMORY_CONTEXT_MESSAGES: '4' })).toBe(4)
    expect(resolveChatStreamTimeoutMs({ AI_CHAT_STREAM_TIMEOUT: '1500' })).toBe(1500)
  })

  test('a leading number is read, its suffix ignored', () => {
    expect(resolveChatMemoryMaxAgeDays({ AI_MEMORY_MAX_AGE_DAYS: '30d' })).toBe(30)
    expect(resolveChatStreamTimeoutMs({ AI_CHAT_STREAM_TIMEOUT: ' 200 ' })).toBe(200)
  })

  test('unset, blank, zero, negative or unreadable means unset', () => {
    expect(resolveChatMemoryMaxAgeDays({})).toBeUndefined()
    expect(resolveChatMemoryContextMessages({ AI_MEMORY_CONTEXT_MESSAGES: ' ' })).toBeUndefined()
    expect(resolveChatStreamTimeoutMs({ AI_CHAT_STREAM_TIMEOUT: '0' })).toBeUndefined()
    expect(resolveChatMemoryMaxAgeDays({ AI_MEMORY_MAX_AGE_DAYS: '-3' })).toBeUndefined()
    expect(resolveChatStreamTimeoutMs({ AI_CHAT_STREAM_TIMEOUT: 'soon' })).toBeUndefined()
  })
})
