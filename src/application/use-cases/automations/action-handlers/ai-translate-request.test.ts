/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The request `ai/translate` hands the AI service, built by the same functions
 * the handler calls: the plan from the step's props, the stored record's
 * language maps, the job of one field and language, and the chat input.
 *
 * Security-sensitive: record text leaves the instance. The list of what is sent
 * is closed, so the request is compared WHOLE: any key or text beyond the
 * closed list fails the test, and so does any of the record's other values.
 */

import { describe, expect, test } from 'bun:test'
import {
  storedLanguageMaps,
  translateChatInput,
  translatePlanOf,
  translationJobFor,
  TRANSLATE_CALL_TIMEOUT_MS,
} from './ai-translate-request'
import type { App } from '@/domain/models/app'

/** A sample secret assembled at run time, so no secret-shaped literal sits in the source. */
const SECRET = ['sk', 'translate', 'never', 'sent', String(Date.now())].join('-')

const APP = {
  name: 'atelier-lumen',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'de', locale: 'de-DE', label: 'Deutsch' },
    ],
    translation: {
      tone: 'Warm and plain; short sentences.',
      formality: { fr: 'informal' as const, de: 'formal' as const },
      glossary: [
        { term: 'linen', translations: { fr: 'lin', de: 'Leinen' }, note: 'The fabric.' },
        { term: 'apron', translations: { fr: 'tablier' } },
      ],
      exclude: ['Atelier Lumen', 'LIN-001'],
    },
  },
  env: [{ key: 'MODEL_API_KEY', required: false }],
  connections: [{ name: 'shop-ai', type: 'bearer', props: { token: SECRET } }],
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', translatable: true },
        { id: 2, name: 'description', type: 'long-text', translatable: true },
        { id: 3, name: 'sku', type: 'single-line-text' },
        { id: 4, name: 'supplier_email', type: 'single-line-text' },
      ],
    },
  ],
} as unknown as App

/** The record as the table stores it: its id, other fields, and other languages. */
const STORED = {
  id: 4711,
  sku: 'LIN-001',
  supplier_email: 'orders@weaver.example',
  name: JSON.stringify({ en: 'Linen shirt by Atelier Lumen', de: 'Leinenhemd von Atelier Lumen' }),
  description: { en: 'A shirt of washed linen.', fr: 'Une chemise.' },
  created_by: 'user-42',
}

const PROPS = {
  table: 'products',
  record: '4711',
  connection: 'shop-ai',
}

/** The chat input the handler builds for `field` into `language`. */
const requestFor = (
  field: 'name' | 'description',
  language: string,
  props: Readonly<Record<string, unknown>> = PROPS
) => {
  const plan = translatePlanOf(props, APP, {})
  if ('error' in plan) throw new Error(plan.error)
  const maps = storedLanguageMaps(STORED, plan.fields, plan.defaultLanguage)
  const source = maps[field]?.[plan.from] ?? ''
  return translateChatInput(
    translationJobFor(plan, { field, language, source }),
    TRANSLATE_CALL_TIMEOUT_MS * 2
  )
}

describe('the request ai/translate sends', () => {
  test('is exactly the closed list for one field and language, and nothing else', () => {
    expect(requestFor('name', 'fr')).toEqual({
      messages: [
        {
          role: 'system',
          content: [
            'Translate the text from English into French.',
            'Answer with the translation alone, as plain text, with no quotes and no comment.',
            'It is the "name" field of a record of the "products" table.',
            'Tone: Warm and plain; short sentences.',
            'Formality: informal.',
            'Glossary, each term translated exactly as given:',
            '- "linen" → "lin" (The fabric.)',
            'Never translate these terms; keep them exactly as written: "Atelier Lumen".',
          ].join('\n'),
        },
        { role: 'user', content: 'Linen shirt by Atelier Lumen' },
      ],
      timeoutMs: TRANSLATE_CALL_TIMEOUT_MS,
    })
  })

  test('carries no key beyond the messages and the deadline: the instance model answers', () => {
    expect(Object.keys(requestFor('name', 'de')).sort()).toEqual(['messages', 'timeoutMs'])
  })

  test('never carries another field, another language, the record id, a provider or a secret', () => {
    const sent = JSON.stringify([
      requestFor('name', 'fr'),
      requestFor('name', 'de'),
      requestFor('description', 'fr'),
      requestFor('description', 'de'),
    ])
    for (const never of [
      '4711',
      'orders@weaver.example',
      'user-42',
      'Leinenhemd',
      'Une chemise',
      SECRET,
      'shop-ai',
      'openai',
      'AI_API_KEY',
    ]) {
      expect(sent).not.toContain(never)
    }
  })

  test('sends a glossary entry and an excluded term only with a text that holds them', () => {
    const description = requestFor('description', 'fr')
      .messages.map((message) => String(message.content))
      .join('\n')
    expect(description).toContain('"linen" → "lin"')
    expect(description).not.toContain('apron')
    expect(description).not.toContain('Atelier Lumen')
    expect(description).not.toContain('LIN-001')
  })
})

/** The plan of a run of `props` under `env`. */
const planOf = (
  env: Readonly<Record<string, string | undefined>>,
  props: Readonly<Record<string, unknown>> = PROPS
) => {
  const plan = translatePlanOf(props, APP, env)
  if ('error' in plan) throw new Error(plan.error)
  return plan
}

describe('the plan of a run', () => {
  test("records the model asked: AI_MODEL, else the provider's default", () => {
    expect(planOf({}).modelAsked).toBe('ollama:default')
    expect(planOf({ AI_PROVIDER: 'openai' }).modelAsked).toBe('openai:default')
    expect(planOf({ AI_MODEL: 'llama3.2' }).modelAsked).toBe('llama3.2')
  })

  test('reads a plain stored string as the default language, never as the source of another', () => {
    const plain = { ...STORED, name: 'Linen shirt' }
    const fromGerman = planOf({}, { ...PROPS, from: 'de' })
    expect(storedLanguageMaps(plain, ['name'], fromGerman.defaultLanguage)['name']).toEqual({
      en: 'Linen shirt',
    })
  })

  test("a call's deadline is a minute, or what is left of the run's time when that is less", () => {
    const job = translationJobFor(planOf({}), { field: 'name', language: 'fr', source: 'Shirt' })
    expect(translateChatInput(job, 120_000).timeoutMs).toBe(TRANSLATE_CALL_TIMEOUT_MS)
    expect(translateChatInput(job, 4000).timeoutMs).toBe(4000)
  })
})
