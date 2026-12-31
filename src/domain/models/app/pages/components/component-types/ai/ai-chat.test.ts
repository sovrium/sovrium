/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiChatTypeLiteral, aiChatFields } from './ai-chat'

describe('AiChatTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(AiChatTypeLiteral)

  test('should accept "ai-chat"', () => {
    expect(decode('ai-chat')).toBe('ai-chat')
  })

  test('should reject other values', () => {
    expect(() => decode('chat')).toThrow()
  })
})

describe('aiChatFields', () => {
  test('should include agent field', () => {
    expect(aiChatFields.agent).toBeDefined()
  })

  test('should include placeholder field', () => {
    expect(aiChatFields.placeholder).toBeDefined()
  })
})

describe('aiChatFields.showUsage', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(aiChatFields))

  test('is off unless the chat opts in: an absent key stays absent', () => {
    expect(decode({ agent: 'bookkeeper' }).showUsage).toBeUndefined()
  })

  test('accepts an opt-in and an explicit opt-out', () => {
    expect(decode({ showUsage: true }).showUsage).toBe(true)
    expect(decode({ showUsage: false }).showUsage).toBe(false)
  })

  test('rejects anything but a boolean', () => {
    expect(() => decode({ showUsage: 'percent' })).toThrow()
    expect(() => decode({ showUsage: 1 })).toThrow()
  })
})

describe('aiChatFields.voiceInput', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(aiChatFields))

  test('accepts push-to-talk in draft mode with a French hint', () => {
    const decoded = decode({ voiceInput: { mode: 'draft', language: 'fr' } })
    expect(decoded.voiceInput).toEqual({ mode: 'draft', language: 'fr' })
  })

  test('accepts an empty object: every key has a documented default', () => {
    expect(decode({ voiceInput: {} }).voiceInput).toEqual({})
  })

  test('accepts send mode', () => {
    expect(decode({ voiceInput: { mode: 'send' } }).voiceInput).toEqual({ mode: 'send' })
  })

  test('rejects an unknown mode', () => {
    expect(() => decode({ voiceInput: { mode: 'stream' } })).toThrow()
  })

  test('rejects a language that is not a two-letter ISO 639-1 code', () => {
    expect(() => decode({ voiceInput: { language: 'fra' } })).toThrow()
  })

  test.each(['quality', 'maxDurationSeconds'])(
    "refuses `%s`: the tier and the length of a dictation are the engine's",
    (key) => {
      const input: unknown = { voiceInput: { [key]: key === 'quality' ? 'fast' : 120 } }
      expect(() =>
        Schema.decodeUnknownSync(Schema.Struct(aiChatFields))(input, { onExcessProperty: 'error' })
      ).toThrow(key)
    }
  )
})

describe('aiChatFields.attachments', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(aiChatFields))

  test('accepts an id and an attachments block naming a bucket, types and a size', () => {
    const decoded = decode({
      id: 'assistant-chat',
      attachments: { bucket: 'chat-uploads', accept: ['text/csv', 'image/*'], maxSizeMb: 5 },
    })
    expect(decoded.id).toBe('assistant-chat')
    expect(decoded.attachments?.accept).toEqual(['text/csv', 'image/*'])
  })

  test('accepts a block naming only its bucket', () => {
    expect(decode({ attachments: { bucket: 'chat-uploads' } }).attachments?.maxSizeMb).toBe(
      undefined
    )
  })

  test('refuses a block without a bucket, an empty id, and a size out of range', () => {
    expect(() => decode({ attachments: {} })).toThrow()
    expect(() => decode({ id: '' })).toThrow()
    expect(() => decode({ attachments: { bucket: 'b', maxSizeMb: 0 } })).toThrow()
    expect(() => decode({ attachments: { bucket: 'b', maxSizeMb: 101 } })).toThrow()
  })

  test('keeps allowAttachments working beside it', () => {
    expect(decode({ allowAttachments: true }).allowAttachments).toBe(true)
  })
})

describe('aiChatFields.conversations', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(aiChatFields))

  test('accepts the switch on and off', () => {
    expect(decode({ conversations: true }).conversations).toBe(true)
    expect(decode({ conversations: false }).conversations).toBe(false)
  })

  test('is absent unless declared: a chat placed today draws no list', () => {
    expect(decode({}).conversations).toBeUndefined()
  })

  test('rejects anything but a boolean', () => {
    expect(() => decode({ conversations: 'yes' })).toThrow()
  })
})

describe('aiChatFields.draftParam', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(aiChatFields))

  test('accepts a query parameter name', () => {
    expect(decode({ draftParam: 'q' }).draftParam).toBe('q')
    expect(decode({ draftParam: 'ask_words' }).draftParam).toBe('ask_words')
  })

  test('is absent unless declared: a chat placed today reads nothing from the address', () => {
    expect(decode({}).draftParam).toBeUndefined()
  })

  test('refuses an empty name and a name that is not a plain parameter', () => {
    expect(() => decode({ draftParam: '' })).toThrow()
    expect(() => decode({ draftParam: '?q' })).toThrow('lowercase query parameter name')
    expect(() => decode({ draftParam: 'Q' })).toThrow()
  })
})

describe('aiChatFields.showNames', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(aiChatFields))

  test('is optional', () => {
    expect(decode({ agent: 'bookkeeper' }).showNames).toBeUndefined()
  })

  test('accepts a boolean', () => {
    expect(decode({ showNames: true }).showNames).toBe(true)
    expect(decode({ showNames: false }).showNames).toBe(false)
  })

  test('refuses a name list in its place', () => {
    expect(() => decode({ showNames: ['Assistant'] })).toThrow()
  })
})
