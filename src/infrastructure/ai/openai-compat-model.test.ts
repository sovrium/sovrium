/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Stream } from 'effect'
import {
  answerLimitOf,
  openAiCompatSettings,
  readableEvents,
  readableReply,
} from './openai-compat-model'

describe('readableReply: a null tool-call list', () => {
  test("drops Mistral's `tool_calls: null` from a plain answer and keeps the rest", () => {
    const payload = {
      id: 'x',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hi', tool_calls: null } }],
    }
    expect(readableReply(payload)).toEqual({
      id: 'x',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' } }],
    })
  })

  test('leaves a real tool-call list and a non-chat body untouched', () => {
    const calls = { choices: [{ message: { tool_calls: [{ id: 'c' }] } }] }
    expect(readableReply(calls)).toEqual(calls)
    expect(readableReply({ data: [1] })).toEqual({ data: [1] })
    expect(readableReply('text')).toBe('text')
  })
})

const thinkingPart = (text: string) => ({ type: 'thinking', thinking: [{ type: 'text', text }] })
const textPart = (text: string) => ({ type: 'text', text })

/** The message `readableReply` makes of one whose content is `content`. */
const readContent = (content: unknown): unknown => {
  const reply = readableReply({ choices: [{ message: { role: 'assistant', content } }] })
  return (reply as { choices: [{ message: unknown }] }).choices[0].message
}

describe('readableReply: the content', () => {
  test('a string is left as it came, and so is a null', () => {
    expect(readContent('[{"type":"text"}] Hi')).toEqual({
      role: 'assistant',
      content: '[{"type":"text"}] Hi',
    })
    expect(readContent(null)).toEqual({ role: 'assistant', content: null })
  })

  test('a list gives its text parts joined in order, and its thinking apart', () => {
    expect(
      readContent([
        thinkingPart('Twelve days, '),
        thinkingPart('so the 19th.'),
        textPart('On '),
        textPart('the 19th.'),
      ])
    ).toEqual({
      role: 'assistant',
      content: 'On the 19th.',
      reasoning_content: 'Twelve days, so the 19th.',
    })
  })

  test('a part of another type adds no words and breaks nothing', () => {
    expect(
      readContent([
        textPart('On '),
        { type: 'reference', reference_ids: [1], text: 'never shown' },
        'a bare string',
        { type: 'text' },
        { type: 'thinking' },
        textPart('time.'),
      ])
    ).toEqual({ role: 'assistant', content: 'On time.' })
  })

  test('a list with no text is an empty answer', () => {
    expect(readContent([])).toEqual({ role: 'assistant', content: '' })
    expect(readContent([thinkingPart('Hm.')])).toEqual({
      role: 'assistant',
      content: '',
      reasoning_content: 'Hm.',
    })
  })

  test('a tool call beside a list is kept', () => {
    const calls = [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }]
    const reply = {
      choices: [{ message: { content: [thinkingPart('Call it.')], tool_calls: calls } }],
    }
    expect(readableReply(reply)).toEqual({
      choices: [{ message: { content: '', reasoning_content: 'Call it.', tool_calls: calls } }],
    })
  })
})

/** The usage `readableReply` makes of the one a provider reported. */
const readUsage = (usage: unknown): unknown =>
  (readableReply({ choices: [], usage }) as { usage: unknown }).usage

describe('readableReply: the usage', () => {
  test('what the total holds beyond its two parts is output', () => {
    expect(readUsage({ prompt_tokens: 61, completion_tokens: 17, total_tokens: 132 })).toEqual({
      prompt_tokens: 61,
      completion_tokens: 71,
      total_tokens: 132,
    })
    expect(readUsage({ prompt_tokens: 61, total_tokens: 400 })).toEqual({
      prompt_tokens: 61,
      completion_tokens: 339,
      total_tokens: 400,
    })
  })

  test('a total that is the sum, smaller, or missing changes nothing', () => {
    for (const usage of [
      { prompt_tokens: 61, completion_tokens: 17, total_tokens: 78 },
      { prompt_tokens: 61, completion_tokens: 17, total_tokens: 0 },
      { prompt_tokens: 61, completion_tokens: 17 },
      null,
    ]) {
      expect(readUsage(usage)).toEqual(usage)
    }
  })
})

const event = (delta: unknown) => `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`

const usageEvent = (output: number) =>
  `data: ${JSON.stringify({
    choices: [],
    usage: { prompt_tokens: 61, completion_tokens: output, total_tokens: 132 },
  })}\n\n`

/** The text read from `wire` when the network cuts it every `size` bytes. */
const readInPieces = (wire: string, size: number): Promise<string> => {
  const bytes = new TextEncoder().encode(wire)
  const pieces = Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
    bytes.slice(index * size, (index + 1) * size)
  )
  return Effect.runPromise(
    Stream.fromIterable(pieces).pipe(
      Stream.rechunk(1),
      readableEvents,
      Stream.decodeText,
      Stream.mkString
    )
  )
}

describe('readableEvents', () => {
  test.each([1, 2, 7, 64, 10_000])(
    'reads each event whole when the network cuts it every %i bytes, accents included',
    async (size) => {
      const wire = [
        event({ role: 'assistant', content: '' }),
        event({ content: [thinkingPart('Réfléchir à l’été. ')] }),
        event({ content: [thinkingPart('Prêt.'), textPart('Déjà ')] }),
        event({ content: 'livré à Orléans.' }),
        'data: [DONE]\n\n',
      ].join('')
      expect(await readInPieces(wire, size)).toBe(
        [
          event({ role: 'assistant', content: '' }),
          event({ content: '', reasoning_content: 'Réfléchir à l’été. ' }),
          event({ content: 'Déjà ', reasoning_content: 'Prêt.' }),
          event({ content: 'livré à Orléans.' }),
          'data: [DONE]\n\n',
        ].join('')
      )
    }
  )

  test('a comment, a broken event and plain text that quotes a list pass unchanged', async () => {
    const wire = [
      ': keep-alive\n\n',
      'data: {"content": [broken\n\n',
      event({ content: 'He wrote "content": [1].' }),
    ].join('')
    expect(await readInPieces(wire, 10_000)).toBe(wire)
  })

  test('the usage of a streamed event is made whole, wherever the network cuts it', async () => {
    expect(await readInPieces(`${event({ content: 'Hi' })}${usageEvent(17)}`, 7)).toBe(
      `${event({ content: 'Hi' })}${usageEvent(71)}`
    )
  })

  test('a last event without a line end is still read', async () => {
    expect(await readInPieces(event({ content: [textPart('Fin')] }).trimEnd(), 5)).toBe(
      `${event({ content: 'Fin' }).trimEnd()}\n`
    )
  })
})

describe('openAiCompatSettings: the temperature', () => {
  const defaults = { temperature: 0.7, maxTokens: undefined }

  test.each([
    'claude-sonnet-4-6',
    'claude-opus-4-6',
    'claude-haiku-4-5',
    'claude-haiku-4-5-20251001',
    'claude-opus-4-1-20250805',
    'claude-sonnet-4-20250514',
    'claude-sonnet-4-0',
    'claude-3-haiku-20240307',
    'claude-3-5-sonnet-latest',
  ])('Anthropic is sent one for %s', (model) => {
    expect(openAiCompatSettings('anthropic', defaults, {}, model)).toHaveProperty(
      'temperature',
      0.7
    )
  })

  test.each([
    'claude-opus-4-7',
    'claude-opus-4-8',
    'claude-opus-4-7-20260401',
    'claude-sonnet-5',
    'claude-sonnet-5-6',
    'claude-haiku-5-5',
    'claude-sonnet-40',
    'claude-meridian-7',
  ])('Anthropic is sent none for %s, even when the call names one', (model) => {
    const settings = openAiCompatSettings('anthropic', defaults, { temperature: 0 }, model)
    expect(settings).not.toHaveProperty('temperature')
  })

  test.each(['openai', 'mistral', 'google', 'openai-compatible'] as const)(
    '%s is sent the one of the call, else the default, whatever the model',
    (provider) => {
      const model = 'claude-sonnet-5-6'
      expect(openAiCompatSettings(provider, defaults, { temperature: 0 }, model).temperature).toBe(
        0
      )
      expect(openAiCompatSettings(provider, defaults, {}, model).temperature).toBe(0.7)
    }
  )
})

describe('openAiCompatSettings: the temperature of a Mistral model', () => {
  const defaults = { temperature: 0.7, maxTokens: undefined }

  test.each([
    'mistral-5-flash',
    'mistral-5-0-flash',
    'mistral-5-nano',
    'mistral-5-0-nano',
    'mistral-5-1-large',
    'mistral-5',
  ])('%s is sent none, even when the call names one', (model) => {
    for (const input of [{}, { temperature: 0 }, { temperature: 0.1 }]) {
      expect(openAiCompatSettings('mistral', defaults, input, model)).not.toHaveProperty(
        'temperature'
      )
    }
  })

  test.each([
    'mistral-large-latest',
    'mistral-small-latest',
    'mistral-medium-2508',
    'mistral-50-large',
    'open-mistral-5-0-flash',
  ])('%s is sent the one of the call, else the default', (model) => {
    expect(openAiCompatSettings('mistral', defaults, { temperature: 0 }, model).temperature).toBe(0)
    expect(openAiCompatSettings('mistral', defaults, {}, model).temperature).toBe(0.7)
  })

  test('the same name behind another provider is still sent one', () => {
    const settings = openAiCompatSettings('openai-compatible', defaults, {}, 'mistral-5-0-flash')
    expect(settings).toHaveProperty('temperature', 0.7)
  })
})

describe('openAiCompatSettings: the answer limit', () => {
  const defaults = { temperature: 0.7, maxTokens: 2000 }

  test('OpenAI reads it as max_completion_tokens, on every model', () => {
    for (const model of ['gpt-5.4', 'gpt-4o']) {
      const settings = openAiCompatSettings('openai', defaults, {}, model)
      expect(settings).toHaveProperty('max_completion_tokens', 2000)
      expect(settings).not.toHaveProperty('max_output_tokens')
    }
  })

  test.each(['anthropic', 'mistral', 'google', 'openai-compatible'] as const)(
    '%s keeps the key the package writes as max_tokens',
    (provider) => {
      const settings = openAiCompatSettings(provider, defaults, { maxTokens: 64 }, 'any-model')
      expect(settings).toHaveProperty('max_output_tokens', 64)
      expect(settings).not.toHaveProperty('max_completion_tokens')
    }
  )
})

describe('answerLimitOf: a structured question', () => {
  const question = { maxTokens: 64, structured: true } as const

  const hosted = ['openai', 'anthropic', 'mistral', 'google'] as const
  const everyone = [...hosted, 'openai-compatible'] as const

  test.each(hosted)('%s: 12,288 tokens when the instance sets no limit', (provider) => {
    expect(answerLimitOf(provider, { maxTokens: undefined }, question)).toBe(12_288)
  })

  test('openai-compatible: the ordinary default when the instance sets no limit', () => {
    expect(answerLimitOf('openai-compatible', { maxTokens: undefined }, question)).toBe(4096)
  })

  test.each(everyone)('%s: the limit the instance sets decides, higher or lower', (provider) => {
    expect(answerLimitOf(provider, { maxTokens: 900 }, question)).toBe(900)
    expect(answerLimitOf(provider, { maxTokens: 20_000 }, question)).toBe(20_000)
  })

  test.each(everyone)("%s: its own budget when the instance's limit is smaller", (provider) => {
    expect(answerLimitOf(provider, { maxTokens: 50 }, question)).toBe(64)
  })

  test.each(everyone)('%s: any other question is sent the limit it declares', (provider) => {
    expect(answerLimitOf(provider, { maxTokens: 2000 }, { maxTokens: 60 })).toBe(60)
    expect(answerLimitOf(provider, { maxTokens: 2000 }, {})).toBe(2000)
    expect(answerLimitOf(provider, { maxTokens: undefined }, {})).toBe(4096)
  })
})

describe('openAiCompatSettings: the structured-output constraint', () => {
  const responseFormat = {
    type: 'json_schema',
    json_schema: { name: 'extract', schema: { type: 'object' } },
  }
  const defaults = { temperature: 0.7, maxTokens: undefined }

  test('Anthropic is sent none: the prompt carries the schema', () => {
    const settings = openAiCompatSettings('anthropic', defaults, { responseFormat }, 'any-model')
    expect(settings).not.toHaveProperty('response_format')
  })

  test.each(['openai', 'mistral', 'google', 'openai-compatible'] as const)(
    '%s is sent it as written',
    (provider) => {
      const settings = openAiCompatSettings(provider, defaults, { responseFormat }, 'any-model')
      expect(settings).toHaveProperty('response_format', responseFormat)
    }
  )
})
