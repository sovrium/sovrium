/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { messageContentText, partsText, textMessages } from './content-text'

describe('messageContentText', () => {
  test('a string content is read as is', () => {
    expect(messageContentText('hello', 'm')).toEqual({ ok: true, text: 'hello' })
  })

  test('null and absent content read as empty (an assistant turn that only calls tools)', () => {
    expect(messageContentText(null, 'm')).toEqual({ ok: true, text: '' })
    expect(messageContentText(undefined, 'm')).toEqual({ ok: true, text: '' })
  })

  test('an OpenAI parts array keeps its text parts and skips the image part', () => {
    const content = [
      { type: 'text', text: 'What is in this picture?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      { type: 'text', text: 'Be brief.' },
    ]
    expect(messageContentText(content, 'm')).toEqual({
      ok: true,
      text: 'What is in this picture?\nBe brief.',
    })
  })

  test('an image-only parts array reads as empty, never as [object Object]', () => {
    const content = [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }]
    expect(messageContentText(content, 'm')).toEqual({ ok: true, text: '' })
  })

  test('an Anthropic block array keeps text blocks and skips image and tool blocks', () => {
    const content = [
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      { type: 'tool_result', tool_use_id: 't1', content: 'ignored' },
      { type: 'text', text: 'Describe it.' },
    ]
    expect(messageContentText(content, 'm')).toEqual({ ok: true, text: 'Describe it.' })
  })

  test('a number or an object content is refused with a reason naming where', () => {
    expect(messageContentText(42, 'messages[0].content')).toEqual({
      ok: false,
      reason: 'messages[0].content must be a string, an array of content parts or null, got number',
    })
    expect(messageContentText({ text: 'x' }, 'c').ok).toBe(false)
  })
})

describe('partsText', () => {
  test('Gemini parts carry no type: text parts are read, inlineData and functionCall skipped', () => {
    const parts = [
      { text: 'Look at this:' },
      { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
      { functionCall: { name: 'f', args: {} } },
      { text: 'and answer.' },
    ]
    expect(partsText(parts, 'parts')).toEqual({ ok: true, text: 'Look at this:\nand answer.' })
  })

  test('a part that is not an object is refused with its index', () => {
    expect(partsText([{ text: 'a' }, null], 'contents[0].parts')).toEqual({
      ok: false,
      reason: 'contents[0].parts[1] must be an object, got null',
    })
    expect(partsText(['raw'], 'p').ok).toBe(false)
  })
})

describe('textMessages', () => {
  test('absent messages read as none', () => {
    expect(textMessages(undefined)).toEqual({ ok: true, messages: [] })
  })

  test('keeps every other key: tool calls, tool call ids and Ollama images survive', () => {
    const toolCalls = [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }]
    const result = textMessages([
      { role: 'assistant', content: null, tool_calls: toolCalls },
      { role: 'tool', tool_call_id: 'c1', content: '{"ok":true}' },
      { role: 'user', content: 'what is this?', images: ['AAAA'] },
    ])
    expect(result).toEqual({
      ok: true,
      messages: [
        { role: 'assistant', content: '', tool_calls: toolCalls },
        { role: 'tool', tool_call_id: 'c1', content: '{"ok":true}' },
        { role: 'user', content: 'what is this?', images: ['AAAA'] },
      ],
    })
  })

  test('does not mutate the request it reads', () => {
    const raw = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    textMessages(raw)
    expect(raw[0]?.content).toEqual([{ type: 'text', text: 'hi' }])
  })

  test('refuses a messages that is not an array, a message without a role, a bad content', () => {
    expect(textMessages('hi')).toEqual({
      ok: false,
      reason: 'messages must be an array, got string',
    })
    expect(textMessages([{ content: 'x' }])).toEqual({
      ok: false,
      reason: 'messages[0].role must be a string, got undefined',
    })
    expect(textMessages([{ role: 'user', content: 7 }])).toEqual({
      ok: false,
      reason: 'messages[0].content must be a string, an array of content parts or null, got number',
    })
    expect(textMessages([null]).ok).toBe(false)
  })
})
