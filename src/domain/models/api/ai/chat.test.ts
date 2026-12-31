/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  chatRequestSchema,
  chatActionSchema,
  pendingConfirmationSchema,
  chatResponseSchema,
  chatAttachmentUploadQuerySchema,
  chatAttachmentUploadResponseSchema,
  chatMessagePartSchema,
  chatCitationSchema,
  chatCitationsSchema,
  chatPendingApprovalSchema,
  MAX_CHAT_MESSAGE_PARTS,
  elicitationAnswerSchema,
  CHAT_TOOL_PREVIEW_MAX_CHARS,
  chatToolCallEventSchema,
  chatToolResultEventSchema,
} from './chat'

describe('chatRequestSchema', () => {
  test('accepts minimal valid request', () => {
    const result = decodeOrThrow(chatRequestSchema)({ message: 'Hello' })
    expect(result.message).toBe('Hello')
  })

  test('accepts full request with context', () => {
    const result = decodeOrThrow(chatRequestSchema)({
      message: 'Show records',
      sessionId: 'sess-1',
      context: { table: 'users', recordId: '123' },
      confirmationToken: 'tok-abc',
    })
    expect(result.context?.table).toBe('users')
  })

  test('carries the message a turn follows, and refuses an empty one', () => {
    const result = decodeOrThrow(chatRequestSchema)({ message: 'Hi', parentId: 'msg-1' })
    expect(result.parentId).toBe('msg-1')
    expect(() => decodeOrThrow(chatRequestSchema)({ message: 'Hi', parentId: '' })).toThrow()
  })

  test('rejects empty message', () => {
    expect(() => decodeOrThrow(chatRequestSchema)({ message: '' })).toThrow()
  })

  test('a message alone decodes without parts, as before', () => {
    const result = decodeOrThrow(chatRequestSchema)({ message: 'Hello', sessionId: 's1' })
    expect(result).toEqual({ message: 'Hello', sessionId: 's1' })
  })

  test('refuses a body with neither message nor parts', () => {
    expect(() => decodeOrThrow(chatRequestSchema)({ sessionId: 's1' })).toThrow(
      /Either message or parts is required/
    )
  })

  test('accepts parts alone; the decoded message is the text of the parts', () => {
    const result = decodeOrThrow(chatRequestSchema)({
      parts: [
        { type: 'text', text: 'Does this price list match our 2026 rates?' },
        { type: 'file', attachmentId: 'att_1' },
      ],
    })
    expect(result.message).toBe('Does this price list match our 2026 rates?')
    expect(result.parts).toEqual([
      { type: 'text', text: 'Does this price list match our 2026 rates?' },
      { type: 'file', attachmentId: 'att_1' },
    ])
  })

  test('joins several text parts with a blank line, in order', () => {
    const result = decodeOrThrow(chatRequestSchema)({
      parts: [
        { type: 'text', text: 'Compare these two.' },
        { type: 'image', attachmentId: 'att_1' },
        { type: 'text', text: 'Which is cheaper?' },
      ],
    })
    expect(result.message).toBe('Compare these two.\n\nWhich is cheaper?')
  })

  test('when message and text parts are both sent, the parts are the message', () => {
    const result = decodeOrThrow(chatRequestSchema)({
      message: 'Review this quote',
      parts: [
        { type: 'text', text: 'Review this quote' },
        { type: 'file', attachmentId: 'att_1' },
      ],
    })
    expect(result.message).toBe('Review this quote')
    expect(result.parts?.map((part) => part.type)).toEqual(['text', 'file'])
  })

  test('a message sent beside parts without text becomes the leading text part', () => {
    const result = decodeOrThrow(chatRequestSchema)({
      message: 'Summarise this file',
      parts: [{ type: 'file', attachmentId: 'att_1' }],
    })
    expect(result.message).toBe('Summarise this file')
    expect(result.parts).toEqual([
      { type: 'text', text: 'Summarise this file' },
      { type: 'file', attachmentId: 'att_1' },
    ])
  })

  test('a message made of a file alone decodes with an empty message', () => {
    const result = decodeOrThrow(chatRequestSchema)({
      parts: [{ type: 'file', attachmentId: 'att_1' }],
    })
    expect(result.message).toBe('')
    expect(result.parts).toEqual([{ type: 'file', attachmentId: 'att_1' }])
  })

  test('refuses an empty parts list', () => {
    expect(() => decodeOrThrow(chatRequestSchema)({ parts: [] })).toThrow()
  })

  test(`refuses more than ${MAX_CHAT_MESSAGE_PARTS} parts`, () => {
    const parts = Array.from({ length: MAX_CHAT_MESSAGE_PARTS + 1 }, (_, i) => ({
      type: 'file',
      attachmentId: `att_${String(i)}`,
    }))
    expect(() => decodeOrThrow(chatRequestSchema)({ parts })).toThrow()
    expect(
      decodeOrThrow(chatRequestSchema)({ parts: parts.slice(0, MAX_CHAT_MESSAGE_PARTS) }).parts
    ).toHaveLength(MAX_CHAT_MESSAGE_PARTS)
  })

  test('refuses an empty text part', () => {
    expect(() =>
      decodeOrThrow(chatRequestSchema)({ parts: [{ type: 'text', text: '' }] })
    ).toThrow()
  })
})

describe('chatMessagePartSchema', () => {
  test('accepts the three part types', () => {
    expect(decodeOrThrow(chatMessagePartSchema)({ type: 'text', text: 'Hi' }).type).toBe('text')
    expect(decodeOrThrow(chatMessagePartSchema)({ type: 'image', attachmentId: 'att_1' })).toEqual({
      type: 'image',
      attachmentId: 'att_1',
    })
    expect(decodeOrThrow(chatMessagePartSchema)({ type: 'file', attachmentId: 'att_2' })).toEqual({
      type: 'file',
      attachmentId: 'att_2',
    })
  })

  test('refuses an image sent as inline bytes instead of an upload reference', () => {
    expect(() =>
      decodeOrThrow(chatMessagePartSchema)({
        type: 'image',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
        mediaType: 'image/png',
      })
    ).toThrow()
  })

  test('drops anything beside the reference: a bucket or key a client adds never decodes', () => {
    expect(
      decodeOrThrow(chatMessagePartSchema)({
        type: 'file',
        attachmentId: 'att_1',
        bucket: 'other-bucket',
        key: 'ai-chat/someone-else',
      })
    ).toEqual({ type: 'file', attachmentId: 'att_1' })
  })

  test('refuses an empty attachment id and an unknown part type', () => {
    expect(() => decodeOrThrow(chatMessagePartSchema)({ type: 'file', attachmentId: '' })).toThrow()
    expect(() =>
      decodeOrThrow(chatMessagePartSchema)({ type: 'audio', attachmentId: 'att_1' })
    ).toThrow()
  })
})

describe('chatActionSchema', () => {
  test('accepts valid action', () => {
    const result = decodeOrThrow(chatActionSchema)({
      type: 'create',
      table: 'users',
      description: 'Created a user',
    })
    expect(result.type).toBe('create')
  })

  test('rejects invalid action type', () => {
    expect(() =>
      decodeOrThrow(chatActionSchema)({ type: 'invalid', description: 'test' })
    ).toThrow()
  })
})

describe('pendingConfirmationSchema', () => {
  test('accepts valid confirmation', () => {
    const result = decodeOrThrow(pendingConfirmationSchema)({
      action: 'delete',
      table: 'users',
      affectedCount: 5,
      description: 'Delete 5 users',
      confirmationToken: 'tok-123',
    })
    expect(result.affectedCount).toBe(5)
  })

  test('rejects zero affectedCount', () => {
    expect(() =>
      decodeOrThrow(pendingConfirmationSchema)({
        action: 'delete',
        table: 'users',
        affectedCount: 0,
        description: 'test',
        confirmationToken: 'tok',
      })
    ).toThrow()
  })
})

describe('chatResponseSchema', () => {
  test('accepts valid response', () => {
    const result = decodeOrThrow(chatResponseSchema)({
      reply: 'Done!',
      actions: [],
      sessionId: 'sess-1',
    })
    expect(result.reply).toBe('Done!')
  })

  test('accepts response with pending confirmation', () => {
    const result = decodeOrThrow(chatResponseSchema)({
      reply: 'Are you sure?',
      actions: [],
      sessionId: 'sess-1',
      pendingConfirmation: {
        action: 'delete',
        table: 'users',
        affectedCount: 3,
        description: 'Delete 3 users',
        confirmationToken: 'tok-abc',
      },
    })
    expect(result.pendingConfirmation?.confirmationToken).toBe('tok-abc')
  })

  test('answers an empty pendingApprovals list when the turn held no write', () => {
    const result = decodeOrThrow(chatResponseSchema)({
      reply: 'Filed.',
      actions: [],
      sessionId: 'sess-1',
    })
    expect(result.pendingApprovals).toEqual([])
  })

  test('carries each held record write with its approval id, table, operation and expiry', () => {
    const held = {
      id: 'a1b2c3',
      tool: 'record.update',
      table: 'expenses',
      operation: 'update' as const,
      expiresAt: '2026-11-09T11:00:00.000Z',
    }
    const result = decodeOrThrow(chatResponseSchema)({
      reply: 'Waiting for your approval.',
      actions: [],
      sessionId: 'sess-1',
      pendingApprovals: [held],
    })
    expect(result.pendingApprovals).toEqual([held])
  })
})

describe('chatPendingApprovalSchema', () => {
  test('refuses an operation that is not a record write', () => {
    const result = decodeSafe(chatPendingApprovalSchema)({
      id: 'a1b2c3',
      tool: 'email.send',
      table: 'clients',
      operation: 'send',
      expiresAt: '2026-11-09T11:00:00.000Z',
    })
    expect(result.success).toBe(false)
  })
})

describe('chatAttachmentUploadQuerySchema', () => {
  test('accepts a chat id', () => {
    expect(decodeOrThrow(chatAttachmentUploadQuerySchema)({ chat: 'assistant-chat' }).chat).toBe(
      'assistant-chat'
    )
  })

  test('rejects a missing or empty chat id', () => {
    expect(() => decodeOrThrow(chatAttachmentUploadQuerySchema)({})).toThrow()
    expect(() => decodeOrThrow(chatAttachmentUploadQuerySchema)({ chat: '' })).toThrow()
  })
})

describe('chatAttachmentUploadResponseSchema', () => {
  test('accepts a stored file', () => {
    const stored = {
      attachmentId: 'att_1',
      name: 'quote.csv',
      size: 42,
      mimeType: 'text/csv',
      bucket: 'chat-uploads',
    }
    expect(decodeOrThrow(chatAttachmentUploadResponseSchema)(stored)).toEqual(stored)
  })

  test('rejects a negative or fractional size', () => {
    const base = { attachmentId: 'a', name: 'n', mimeType: 'text/plain', bucket: 'b' }
    expect(() => decodeOrThrow(chatAttachmentUploadResponseSchema)({ ...base, size: -1 })).toThrow()
    expect(() =>
      decodeOrThrow(chatAttachmentUploadResponseSchema)({ ...base, size: 1.5 })
    ).toThrow()
  })
})

describe('chatCitationSchema', () => {
  test('accepts a document citation', () => {
    const citation = decodeOrThrow(chatCitationSchema)({
      index: 1,
      source: '/knowledge/product-manual.md',
      label: 'Product Manual',
      excerpt: 'The maximum file upload size is 50MB.',
    })
    expect(citation.label).toBe('Product Manual')
  })

  test('rejects a citation numbered below 1', () => {
    expect(() =>
      decodeOrThrow(chatCitationSchema)({ index: 0, source: 's', label: 'l', excerpt: 'e' })
    ).toThrow()
  })
})

describe('chatCitationsSchema', () => {
  test('accepts an empty list', () => {
    expect(decodeOrThrow(chatCitationsSchema)([])).toEqual([])
  })
})

describe('elicitationAnswerSchema', () => {
  test('accepts an answer with its values', () => {
    const result = decodeOrThrow(elicitationAnswerSchema)({
      action: 'accept',
      content: { service: 'Site survey', people: 2, lift: false },
    })
    expect(result.content).toEqual({ service: 'Site survey', people: 2, lift: false })
  })

  test('accepts a declined question with no content', () => {
    expect(decodeOrThrow(elicitationAnswerSchema)({ action: 'decline' }).content).toBeUndefined()
  })

  test('rejects an unknown action and a nested value', () => {
    expect(() => decodeOrThrow(elicitationAnswerSchema)({ action: 'skip' })).toThrow()
    expect(() =>
      decodeOrThrow(elicitationAnswerSchema)({ action: 'accept', content: { a: { b: 1 } } })
    ).toThrow()
  })
})

describe('chatToolCallEventSchema', () => {
  test('carries the arguments and their preview for the reader', () => {
    const event = decodeOrThrow(chatToolCallEventSchema)({
      id: 'call-1',
      name: 'record.list',
      arguments: { table: 'invoices' },
      input: '{\n  "table": "invoices"\n}',
    })
    expect(event.input).toContain('"table": "invoices"')
    expect(event.inputTruncated).toBeUndefined()
  })

  test('documents arguments as the reader may read them', () => {
    const { annotations } = chatToolCallEventSchema.fields.arguments.ast
    expect((annotations as { description?: string } | undefined)?.description).toBe(
      'The arguments the model wrote for the call, without the value of any field the reader may not read'
    )
  })

  test('refuses a preview longer than the cap', () => {
    const result = decodeSafe(chatToolCallEventSchema)({
      id: 'call-1',
      name: 'record.list',
      arguments: {},
      input: 'x'.repeat(CHAT_TOOL_PREVIEW_MAX_CHARS + 1),
    })
    expect(result.success).toBe(false)
  })

  test('marks a cut preview with true only', () => {
    expect(
      decodeSafe(chatToolCallEventSchema)({
        id: 'call-1',
        name: 'record.list',
        arguments: {},
        input: '{}',
        inputTruncated: false,
      }).success
    ).toBe(false)
  })
})

describe('chatToolResultEventSchema', () => {
  test('carries the outcome, the model content and the reader output', () => {
    const event = decodeOrThrow(chatToolResultEventSchema)({
      id: 'call-1',
      name: 'record.list',
      ok: true,
      outcome: 'ok',
      content: '{"records":[]}',
      output: '{\n  "records": []\n}',
      outputTruncated: true,
    })
    expect(event.outcome).toBe('ok')
    expect(event.outputTruncated).toBe(true)
  })

  test('refuses an outcome the runtime never streams', () => {
    expect(
      decodeSafe(chatToolResultEventSchema)({
        id: 'call-1',
        name: 'record.list',
        ok: false,
        outcome: 'forbidden',
        content: '',
        output: '',
      }).success
    ).toBe(false)
  })

  test('requires the output preview', () => {
    expect(
      decodeSafe(chatToolResultEventSchema)({
        id: 'call-1',
        name: 'record.list',
        ok: true,
        outcome: 'ok',
        content: '{}',
      }).success
    ).toBe(false)
  })
})
