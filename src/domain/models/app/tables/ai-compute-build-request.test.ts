/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildAiComputeChatRequest,
  fitRefinedValue,
  refinementRequestOf,
  refinementSourceOf,
  showSourcesOf,
} from './ai-compute-build-request'

/** The sampling a request is sent with. */
const samplingOf = (input: Parameters<typeof buildAiComputeChatRequest>[0]) => {
  const request = buildAiComputeChatRequest(input)
  return {
    temperature: request?.temperature,
    maxTokens: request?.maxTokens,
    structured: request?.structured,
  }
}

describe('buildAiComputeChatRequest', () => {
  test('ai-summary builds a system + user message with the source content', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-summary',
      source: 'A long article body.',
      config: {},
    })
    expect(request).toBeDefined()
    expect(request?.messages).toHaveLength(2)
    expect(request?.messages[0]?.role).toBe('system')
    expect(request?.messages[1]?.content).toContain('A long article body.')
  })

  test('ai-summary surfaces maxLength as a soft length hint', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-summary',
      source: 'x',
      config: { maxLength: 120 },
    })
    expect(request?.messages[0]?.content).toContain('under 120 characters')
  })

  test('ai-categorize returns undefined when no categories are configured', () => {
    expect(
      buildAiComputeChatRequest({ kind: 'ai-categorize', source: 'x', config: {} })
    ).toBeUndefined()
  })

  test('ai-categorize forces temperature 0 and includes the baseline as the chosen hint', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-categorize',
      source: 'billing question',
      baselineValue: 'billing',
      config: { categories: ['billing', 'technical'] },
    })
    expect(request?.temperature).toBe(0)
    expect(request?.messages[1]?.content).toContain('billing')
  })

  test('ai-tag reuses the classification prompt over the configured tags (via categories)', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-tag',
      source: 'a science and health article',
      config: { categories: ['science', 'health'] },
    })
    expect(request?.temperature).toBe(0)
    expect(request?.messages[0]?.content).toContain('science')
  })

  test('ai-translate names the target language in the system prompt', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-translate',
      source: 'Hello',
      config: { targetLanguage: 'fr' },
    })
    expect(request?.messages[0]?.content).toContain('French')
    expect(request?.messages[1]?.content).toBe('Hello')
  })

  test('ai-extract embeds the JSON schema in the system prompt', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-extract',
      source: 'Invoice 1250.00',
      config: { schema: '{"amount":"string"}' },
    })
    expect(request?.messages[0]?.content).toContain('{"amount":"string"}')
  })

  test('ai-sentiment forces temperature 0 and asks for the structured shape', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-sentiment',
      source: 'I love it',
      config: {},
    })
    expect(request?.temperature).toBe(0)
    expect(request?.messages[0]?.content).toContain('label')
  })

  test('ai-generate uses the interpolated prompt as the user message', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-generate',
      source: 'fallback',
      config: { prompt: 'Write about widgets' },
    })
    expect(request?.messages[1]?.content).toBe('Write about widgets')
  })

  test('passes through temperature / maxTokens overrides (NULL → omit), and names no model', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-summary',
      source: 'x',
      config: { temperature: 0.3, maxTokens: 256 },
    })
    expect(request !== undefined && 'model' in request).toBe(false)
    expect(request?.temperature).toBe(0.3)
    expect(request?.maxTokens).toBe(256)
    expect(request?.structured).toBeUndefined()
  })

  test('omits overrides when config values are null', () => {
    const request = buildAiComputeChatRequest({
      kind: 'ai-summary',
      source: 'x',
      config: { temperature: null, maxTokens: null },
    })
    expect(request?.temperature).toBeUndefined()
    expect(request?.maxTokens).toBeUndefined()
  })

  test('a structured kind ignores the field overrides: temperature 0 and a budget from its shape', () => {
    const declared = { temperature: 0.9, maxTokens: 2000 }
    expect(
      samplingOf({ kind: 'ai-categorize', source: 'x', config: { ...declared, categories: ['a'] } })
    ).toEqual({ temperature: 0, maxTokens: 64, structured: true })
    expect(
      samplingOf({
        kind: 'ai-tag',
        source: 'x',
        config: { ...declared, categories: ['a', 'b', 'c'] },
      })
    ).toEqual({ temperature: 0, maxTokens: 80, structured: true })
    expect(samplingOf({ kind: 'ai-sentiment', source: 'x', config: declared })).toEqual({
      temperature: 0,
      maxTokens: 128,
      structured: true,
    })
    expect(
      samplingOf({
        kind: 'ai-extract',
        source: 'x',
        config: { ...declared, schemaPropertyCount: 2 },
      })
    ).toEqual({ temperature: 0, maxTokens: 256, structured: true })
    expect(samplingOf({ kind: 'ai-translate', source: 'x'.repeat(50), config: declared })).toEqual({
      temperature: 0,
      maxTokens: 100,
      structured: true,
    })
  })

  test('an extract field counts the properties its schema declares', () => {
    const { config } = refinementRequestOf(
      {
        type: 'ai-extract',
        sourceFields: ['body'],
        ...{ schema: { type: 'object', properties: { vendor: {}, total: {} } } },
      },
      { body: 'Acme, $10' }
    )
    expect(config.schemaPropertyCount).toBe(2)
  })
})

describe('refinementRequestOf: the one builder both engines use', () => {
  const record = { title: 'Kettle', body: 'Boils in 90 seconds.\n「職人」', notes: null }

  test('joins the sources with a space, a missing one as empty, uncut', () => {
    const long = 'x'.repeat(10_000)
    const { source } = refinementRequestOf(
      { type: 'ai-summary', sourceFields: ['title', 'notes', 'body'] },
      { ...record, body: long }
    )
    expect(source).toBe(`Kettle  ${long}`)
    expect(refinementSourceOf(['body', 'gone'], record)).toBe('Boils in 90 seconds.\n「職人」 ')
  })

  test('fills a generate prompt from the record, and keeps the other config as written', () => {
    const field = {
      type: 'ai-generate' as const,
      sourceFields: ['title', 'body'],
      prompt: 'Pitch {{title}}: {{body}} ({{notes}})',
      maxTokens: 200,
    }
    const { config } = refinementRequestOf(field, record)
    expect(config.prompt).toBe('Pitch Kettle: Boils in 90 seconds.\n「職人」 ({{notes}})')
    expect(config.maxTokens).toBe(200)
  })

  test('passes the kind-specific config through', () => {
    const translate = refinementRequestOf(
      { type: 'ai-translate', sourceFields: ['body'], targetLanguage: 'en' } as never,
      record
    )
    expect(translate.config.targetLanguage).toBe('en')
    expect(translate.config.prompt).toBeUndefined()
    const tag = refinementRequestOf(
      { type: 'ai-tag', sourceFields: ['body'], tags: ['urgent'] } as never,
      record
    )
    expect(tag.config.categories).toEqual(['urgent'])
  })
})

describe('fitRefinedValue: what the refinement stores', () => {
  const reply = 'Classical placeholder text used by typesetters since the sixteenth century.'

  test('an ai-summary with a maxLength stores the model reply cut to that length', () => {
    expect(fitRefinedValue('ai-summary', reply, { maxLength: 20 })).toBe(reply.slice(0, 20))
  })

  test('an ai-summary without a maxLength, and every other kind, stores the reply whole', () => {
    expect(fitRefinedValue('ai-summary', reply, {})).toBe(reply)
    expect(fitRefinedValue('ai-generate', reply, { maxLength: 20 })).toBe(reply)
    expect(fitRefinedValue('ai-tag', ['a', 'b'], { maxLength: 1 })).toEqual(['a', 'b'])
  })
})

describe('an AI-generated field on SQLite sends the provider its prompt filled in from the record', () => {
  test('the user message is the filled prompt, never the raw template', () => {
    const field = {
      type: 'ai-generate' as const,
      sourceFields: ['title', 'body'],
      prompt: 'Write a pitch for {{title}}: {{body}}',
    }
    // The SQLite write path hands the builder the row it just wrote.
    const { source, config } = refinementRequestOf(field, { title: 'Kettle', body: 'Boils fast.' })
    const request = buildAiComputeChatRequest({ kind: 'ai-generate', source, config })
    const user = request?.messages.find((message) => message.role === 'user')?.content
    expect(user).toBe('Write a pitch for Kettle: Boils fast.')
    expect(user).not.toContain('{{')
  })
})

describe('showSourcesOf: the provider receives each source as the record shows it', () => {
  const app = {
    name: 'shop',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'item', type: 'single-line-text' },
          { id: 2, name: 'quantity', type: 'number' },
          { id: 3, name: 'paid', type: 'checkbox' },
        ],
      },
    ],
  } as never

  test('a checkbox stored as 1 or 0 is sent as true or false, whatever the engine stored', () => {
    const show = showSourcesOf(app, 'orders')
    const field = {
      type: 'ai-generate' as const,
      sourceFields: ['item', 'quantity', 'paid'],
      prompt: '{{item}}: quantity {{quantity}}, paid {{paid}}',
    }
    // SQLite stores a checkbox as an integer; PostgreSQL as a boolean.
    const fromSqlite = refinementRequestOf(field, show({ item: 'Lamp', quantity: 3, paid: 1 }))
    const fromPostgres = refinementRequestOf(field, show({ item: 'Lamp', quantity: 3, paid: true }))
    expect(fromSqlite.config.prompt).toBe('Lamp: quantity 3, paid true')
    expect(fromPostgres.config.prompt).toBe(fromSqlite.config.prompt)
    expect(refinementRequestOf(field, show({ item: 'Shelf', quantity: 2, paid: 0 })).source).toBe(
      'Shelf 2 false'
    )
  })
})
