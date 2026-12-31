/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiCategorizeFieldSchema } from './ai-categorize-field'
import { AiExtractFieldSchema } from './ai-extract-field'
import { AiGenerateFieldSchema } from './ai-generate-field'
import { AiReviewSchema } from './ai-review'
import { AiSentimentFieldSchema } from './ai-sentiment-field'
import { AiSummaryFieldSchema } from './ai-summary-field'
import { AiTagFieldSchema } from './ai-tag-field'
import { AiTranslateFieldSchema } from './ai-translate-field'

describe('AiReviewSchema', () => {
  const decode = Schema.decodeUnknownSync(AiReviewSchema)

  test('accepts true and false', () => {
    expect(decode(true)).toBe(true)
    expect(decode(false)).toBe(false)
  })

  test('rejects a value that is not a boolean', () => {
    expect(() => decode('yes')).toThrow()
    expect(() => decode(1)).toThrow()
  })
})

/** One minimal valid config per AI field type, each of which takes `review`. */
const minimalFields = [
  {
    schema: AiCategorizeFieldSchema,
    field: {
      name: 'topic',
      type: 'ai-categorize',
      sourceFields: ['body'],
      categories: ['harbour', 'weather'],
      computeOn: 'create',
    },
  },
  {
    schema: AiExtractFieldSchema,
    field: {
      name: 'invoice',
      type: 'ai-extract',
      sourceFields: ['raw_text'],
      schema: { type: 'object', properties: { total: { type: 'number' } } },
      computeOn: 'create',
    },
  },
  {
    schema: AiGenerateFieldSchema,
    field: {
      name: 'blurb',
      type: 'ai-generate',
      sourceFields: ['name'],
      prompt: 'Write a blurb for {{name}}.',
    },
  },
  {
    schema: AiSentimentFieldSchema,
    field: { name: 'mood', type: 'ai-sentiment', sourceFields: ['review_text'] },
  },
  {
    schema: AiSummaryFieldSchema,
    field: { name: 'summary', type: 'ai-summary', sourceFields: ['body'] },
  },
  {
    schema: AiTagFieldSchema,
    field: {
      name: 'topics',
      type: 'ai-tag',
      sourceFields: ['body'],
      tags: ['pricing', 'security'],
      computeOn: 'create',
    },
  },
  {
    schema: AiTranslateFieldSchema,
    field: {
      name: 'body_fr',
      type: 'ai-translate',
      sourceFields: ['body'],
      targetLanguage: 'fr',
      computeOn: 'create',
    },
  },
] as const

describe('review on the AI field types', () => {
  for (const { schema, field } of minimalFields) {
    const decode = Schema.decodeUnknownSync(schema as Schema.Codec<unknown, unknown, never>)

    test(`${field.type} accepts review: true`, () => {
      const result = decode({ ...field, review: true }) as { readonly review?: boolean }
      expect(result.review).toBe(true)
    })

    test(`${field.type} leaves review absent when it is not declared`, () => {
      const result = decode(field) as { readonly review?: boolean }
      expect(result.review).toBeUndefined()
    })

    test(`${field.type} rejects a review that is not a boolean`, () => {
      expect(() => decode({ ...field, review: 'yes' })).toThrow()
    })
  }
})
