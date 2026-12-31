/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isMeteredAiProvider,
  resolveChatMaxMessageLength,
  resolveUserChatRateLimit,
} from './ai-chat-caps'

describe('isMeteredAiProvider', () => {
  test('a hosted provider is metered, openai-compatible included', () => {
    expect(isMeteredAiProvider({ AI_PROVIDER: 'openai' })).toBe(true)
    expect(isMeteredAiProvider({ AI_PROVIDER: 'openai-compatible' })).toBe(true)
  })

  test('ollama and no provider are not', () => {
    expect(isMeteredAiProvider({ AI_PROVIDER: 'ollama' })).toBe(false)
    expect(isMeteredAiProvider({})).toBe(false)
  })
})

describe('resolveUserChatRateLimit', () => {
  test('defaults to 60 on a hosted provider when unset or blank', () => {
    expect(resolveUserChatRateLimit({ AI_PROVIDER: 'openai' })).toBe(60)
    expect(resolveUserChatRateLimit({ AI_PROVIDER: 'openai', AI_CHAT_RATE_LIMIT: ' ' })).toBe(60)
  })

  test('stays unlimited on ollama or with no provider', () => {
    expect(resolveUserChatRateLimit({ AI_PROVIDER: 'ollama' })).toBeUndefined()
    expect(resolveUserChatRateLimit({})).toBeUndefined()
  })

  test('an explicit 0 lifts the limit', () => {
    expect(resolveUserChatRateLimit({ AI_PROVIDER: 'openai', AI_CHAT_RATE_LIMIT: '0' })).toBe(
      undefined
    )
  })

  test('a positive value always wins', () => {
    expect(resolveUserChatRateLimit({ AI_PROVIDER: 'openai', AI_CHAT_RATE_LIMIT: '5' })).toBe(5)
    expect(resolveUserChatRateLimit({ AI_PROVIDER: 'ollama', AI_CHAT_RATE_LIMIT: '5' })).toBe(5)
  })
})

describe('resolveChatMaxMessageLength', () => {
  test('defaults to 10000 on a hosted provider', () => {
    expect(resolveChatMaxMessageLength({ AI_PROVIDER: 'anthropic' })).toBe(10_000)
  })

  test('stays unlimited on ollama, and 0 lifts it on a hosted provider', () => {
    expect(resolveChatMaxMessageLength({ AI_PROVIDER: 'ollama' })).toBeUndefined()
    expect(
      resolveChatMaxMessageLength({ AI_PROVIDER: 'openai', AI_CHAT_MAX_MESSAGE_LENGTH: '0' })
    ).toBeUndefined()
  })

  test('a positive value wins', () => {
    expect(
      resolveChatMaxMessageLength({ AI_PROVIDER: 'ollama', AI_CHAT_MAX_MESSAGE_LENGTH: '200' })
    ).toBe(200)
  })
})
