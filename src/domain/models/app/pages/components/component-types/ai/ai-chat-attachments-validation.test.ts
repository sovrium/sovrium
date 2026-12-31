/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chatAttachmentPolicyOf,
  DEFAULT_CHAT_ATTACHMENT_ACCEPT,
  DEFAULT_CHAT_ATTACHMENT_MAX_SIZE_MB,
  judgeChatUpload,
  tooLargeMessage,
  validateChatAttachmentBuckets,
} from './ai-chat-attachments-validation'

const chat = (extra: Readonly<Record<string, unknown>>) => ({ type: 'ai-chat', ...extra })

describe('chatAttachmentPolicyOf', () => {
  test('reads the block, and fills the defaults', () => {
    const attachments = { bucket: 'uploads', accept: ['text/csv'], maxSizeMb: 1 }
    expect(chatAttachmentPolicyOf(chat({ attachments }))).toEqual(attachments)
    expect(chatAttachmentPolicyOf(chat({ attachments: { bucket: 'b' } }))).toEqual({
      bucket: 'b',
      accept: DEFAULT_CHAT_ATTACHMENT_ACCEPT,
      maxSizeMb: DEFAULT_CHAT_ATTACHMENT_MAX_SIZE_MB,
    })
  })

  test('a chat without an attachments block has no policy', () => {
    expect(chatAttachmentPolicyOf(chat({ allowAttachments: true }))).toBeUndefined()
  })
})

describe('judgeChatUpload', () => {
  const policy = { bucket: 'b', accept: ['text/csv'], maxSizeMb: 1 }

  test('size is judged before type', () => {
    expect(judgeChatUpload({ size: 2 * 1024 * 1024, detected: undefined, policy })).toEqual({
      _tag: 'TooLarge',
      maxSizeMb: 1,
    })
  })

  test('an unrecognised or unaccepted type is refused; an accepted one is kept', () => {
    expect(judgeChatUpload({ size: 10, detected: undefined, policy })._tag).toBe('UnsupportedType')
    expect(judgeChatUpload({ size: 10, detected: 'image/png', policy })._tag).toBe(
      'UnsupportedType'
    )
    expect(judgeChatUpload({ size: 10, detected: 'text/csv', policy })).toEqual({
      _tag: 'Accepted',
      mediaType: 'text/csv',
    })
  })

  test('the size refusal names the limit', () => {
    expect(tooLargeMessage(5)).toBe('This file is larger than 5 MB')
  })
})

describe('validateChatAttachmentBuckets', () => {
  const declared = ['system', 'chat-uploads']

  test('refuses an undeclared bucket, naming the chat and the bucket', () => {
    const app = {
      pages: [
        { components: [chat({ id: 'assistant-chat', attachments: { bucket: 'chat-inbox' } })] },
      ],
    }
    const [message] = validateChatAttachmentBuckets(app, declared)
    expect(message).toContain('"assistant-chat"')
    expect(message).toContain('"chat-inbox"')
    expect(message).toContain('"chat-uploads"')
  })

  test('walks templates too, and accepts a declared bucket', () => {
    const app = {
      components: [{ name: 't', ...chat({ attachments: { bucket: 'nope' } }) }],
      pages: [{ components: [chat({ id: 'ok', attachments: { bucket: 'chat-uploads' } })] }],
    }
    expect(validateChatAttachmentBuckets(app, declared)).toHaveLength(1)
    expect(validateChatAttachmentBuckets({ pages: app.pages }, declared)).toEqual([])
  })
})
