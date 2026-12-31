/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_SETTINGS,
  answerText,
  describeSent,
  endpointOf,
  readAnswer,
  requestBody,
  sentSettings,
  toNativeMessages,
  type Wire,
} from './eval-wire'

const HISTORY = [
  { role: 'system', content: 'system' },
  { role: 'user', content: 'Rename room.' },
  {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: 'harness_1_0',
        type: 'function',
        function: { name: 'studio_rename_label', arguments: '{"entity":"bookings"}' },
      },
    ],
  },
  { role: 'tool', tool_call_id: 'harness_1_0', content: '{"status":"done"}' },
]

describe('what each wire carries', () => {
  test('Ollama native carries context, thinking and temperature; the defaults are 16k, off, 0.1', () => {
    expect(DEFAULT_SETTINGS).toEqual({ numCtx: 16_384, think: false, temperature: 0.1 })
    const body = JSON.parse(
      requestBody({
        wire: 'ollama-native',
        model: 'qwen2.5:7b',
        messages: HISTORY,
        tools: [],
        settings: DEFAULT_SETTINGS,
      })
    ) as Record<string, unknown>
    expect(body['think']).toBe(false)
    expect(body['stream']).toBe(false)
    expect(body['options']).toEqual({ num_ctx: 16_384, temperature: 0.1 })
    expect(body['temperature']).toBeUndefined()
    expect(endpointOf('ollama-native', 'http://127.0.0.1:11434')).toBe(
      'http://127.0.0.1:11434/api/chat'
    )
  })

  test('the OpenAI wire carries the temperature only, and says so', () => {
    const body = JSON.parse(
      requestBody({
        wire: 'openai',
        model: 'm',
        messages: HISTORY,
        tools: [],
        settings: { numCtx: 32_768, think: true, temperature: 0.1 },
      })
    ) as Record<string, unknown>
    expect(body['temperature']).toBe(0.1)
    expect(body['options']).toBeUndefined()
    expect(body['think']).toBeUndefined()
    expect(body['messages']).toEqual(HISTORY)
    expect(sentSettings('openai', DEFAULT_SETTINGS)).toEqual({ temperature: 0.1 })
    expect(describeSent('openai', { temperature: 0.1 })).toContain('carries neither')
  })
})

const { temperature: _refused, ...NONE } = DEFAULT_SETTINGS

const bodyWithNone = (wire: Wire) =>
  JSON.parse(
    requestBody({ wire, model: 'm', messages: HISTORY, tools: [], settings: NONE })
  ) as Record<string, unknown>

describe('a model that refuses a temperature', () => {
  test('is sent none on either wire: no key, not a null one', () => {
    expect(Object.keys(bodyWithNone('openai'))).toEqual(['model', 'messages', 'tools'])
    expect(bodyWithNone('ollama-native')['options']).toEqual({ num_ctx: 16_384 })
  })

  test('has a sent line that says so, unlike any temperature, so no cached run is shared', () => {
    const line = describeSent('openai', sentSettings('openai', NONE))
    expect(line).toContain('no temperature')
    expect(line).not.toContain('undefined')
    expect(line).not.toBe(describeSent('openai', sentSettings('openai', DEFAULT_SETTINGS)))
  })
})

describe('Ollama native messages', () => {
  test('call arguments go as objects, with no ids, and a tool result names its tool', () => {
    const native = toNativeMessages(HISTORY)
    expect(native[2]).toEqual({
      role: 'assistant',
      content: '',
      tool_calls: [
        { function: { name: 'studio_rename_label', arguments: { entity: 'bookings' } } },
      ],
    })
    expect(native[3]).toEqual({
      role: 'tool',
      content: '{"status":"done"}',
      tool_name: 'studio_rename_label',
    })
  })

  test('a malformed argument string is sent back as written', () => {
    const native = toNativeMessages([
      {
        role: 'assistant',
        tool_calls: [{ id: 'a', function: { name: 'x', arguments: '{"path": "app.y' } }],
      },
    ])
    expect(native[0]?.['tool_calls']).toEqual([
      { function: { name: 'x', arguments: '{"path": "app.y' } },
    ])
  })

  test('an answer becomes the loop shape: string arguments, harness ids, the stated counts', () => {
    const answer = readAnswer(
      'ollama-native',
      {
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{ function: { name: 'studio_where_is', arguments: { name: 'room' } } }],
        },
        prompt_eval_count: 5200,
        eval_count: 40,
        done_reason: 'stop',
      },
      'harness_2'
    )
    expect(answer).toEqual({
      message: {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'harness_2_0',
            type: 'function',
            function: { name: 'studio_where_is', arguments: '{"name":"room"}' },
          },
        ],
      },
      promptTokens: 5200,
      completionTokens: 40,
    })
  })

  test('a body with no message is no answer', () => {
    expect(readAnswer('ollama-native', { error: 'model not found' }, 'h')).toBeUndefined()
    expect(readAnswer('openai', { choices: [] }, 'h')).toBeUndefined()
  })
})

const LIMITED = { ...DEFAULT_SETTINGS, answerLimit: 4096 }

const limitedBody = (wire: Wire) =>
  JSON.parse(
    requestBody({ wire, model: 'm', messages: HISTORY, tools: [], settings: LIMITED })
  ) as Record<string, unknown>

describe('the answer limit', () => {
  test('goes as max_tokens on the OpenAI wire and num_predict on the native one, as the builder sends it', () => {
    expect(limitedBody('openai')['max_tokens']).toBe(4096)
    expect(limitedBody('ollama-native')['options']).toEqual({
      num_ctx: 16_384,
      temperature: 0.1,
      num_predict: 4096,
    })
  })

  test('is said on the sent line, which the cache key holds; without one, nothing is sent or said', () => {
    for (const wire of ['openai', 'ollama-native'] as const) {
      expect(describeSent(wire, sentSettings(wire, LIMITED))).toContain('answer limit 4096')
      expect(describeSent(wire, sentSettings(wire, DEFAULT_SETTINGS))).not.toContain('answer limit')
    }
    const body = requestBody({
      wire: 'openai',
      model: 'm',
      messages: HISTORY,
      tools: [],
      settings: DEFAULT_SETTINGS,
    })
    expect(Object.keys(JSON.parse(body) as object)).toEqual([
      'model',
      'messages',
      'tools',
      'temperature',
    ])
  })

  test('an answer cut at it is marked, on either wire', () => {
    const message = { role: 'assistant', content: 'I will' }
    const openai = (reason: string) =>
      readAnswer('openai', { choices: [{ message, finish_reason: reason }] }, 'h')
    expect(openai('length')?.cut).toBe(true)
    expect(openai('stop')?.cut).toBeUndefined()
    expect(readAnswer('ollama-native', { message, done_reason: 'length' }, 'h')?.cut).toBe(true)
    expect(readAnswer('ollama-native', { message, done_reason: 'stop' }, 'h')?.cut).toBeUndefined()
  })
})

// Shapes from https://docs.mistral.ai/inference/conversations/reasoning.
describe('answerText', () => {
  test('a plain string is returned as it is; no content is no text', () => {
    expect(answerText('  Done.\n')).toBe('  Done.\n')
    expect(answerText('')).toBe('')
    expect(answerText(null)).toBe('')
    expect(answerText(undefined)).toBe('')
  })

  test('a list of parts gives its text parts in order, never the reasoning', () => {
    expect(
      answerText([
        { type: 'thinking', thinking: [{ type: 'text', text: 'Which field is it?' }] },
        { type: 'text', text: 'Done: each email ' },
        { type: 'text', text: 'is now unique.' },
      ])
    ).toBe('Done: each email is now unique.')
  })

  test('a list with reasoning alone has no text', () => {
    expect(
      answerText([{ type: 'thinking', thinking: [{ type: 'text', text: 'Hmm.' }], closed: false }])
    ).toBe('')
  })

  test('an unknown or malformed part is skipped, never a crash', () => {
    expect(
      answerText([
        { type: 'reference', reference_ids: [1] },
        { type: 'a-part-of-tomorrow', text: 'not an answer' },
        { type: 'text' },
        { type: 'text', text: 7 },
        null,
        'loose',
        ['nested'],
        { type: 'text', text: 'Done.' },
      ])
    ).toBe('Done.')
    expect(answerText({ type: 'text', text: 'not a list' })).toBe('')
  })
})
