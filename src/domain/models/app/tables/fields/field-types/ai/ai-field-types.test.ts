/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { AiCategorizeFieldSchema } from './ai-categorize-field'
import { AiExtractFieldSchema } from './ai-extract-field'
import { AI_COMPUTE_FIELD_TYPES, isAiComputeFieldType } from './ai-field-types'
import { AiGenerateFieldSchema } from './ai-generate-field'
import { AiSentimentFieldSchema } from './ai-sentiment-field'
import { AiSummaryFieldSchema } from './ai-summary-field'
import { AiTagFieldSchema } from './ai-tag-field'
import { AiTranslateFieldSchema } from './ai-translate-field'

describe('AI_COMPUTE_FIELD_TYPES', () => {
  test('every listed literal is recognised by the predicate', () => {
    expect(AI_COMPUTE_FIELD_TYPES.every(isAiComputeFieldType)).toBe(true)
  })

  test('the list has no duplicates', () => {
    expect(new Set(AI_COMPUTE_FIELD_TYPES).size).toBe(AI_COMPUTE_FIELD_TYPES.length)
  })

  test('every entry is spelled `ai-<kind>`', () => {
    expect(AI_COMPUTE_FIELD_TYPES.filter((type) => !/^ai-[a-z]+$/.test(type))).toEqual([])
  })
})

describe('isAiComputeFieldType', () => {
  test.each([
    ['ai-categorize', true],
    ['ai-summary', true],
    ['ai-generate', true],
    // A non-compute field that merely starts with the same letters must not
    // match: the predicate is membership of a closed list, never a prefix test.
    ['single-line-text', false],
    ['aircraft', false],
    ['ai', false],
    ['', false],
  ])('%s → %s', (type, expected) => {
    expect(isAiComputeFieldType(type as string)).toBe(expected)
  })
})

describe('the AI field schemas', () => {
  test('none names a model: every AI field calls the model the operator sets in AI_MODEL', () => {
    const schemas = [
      AiCategorizeFieldSchema,
      AiExtractFieldSchema,
      AiGenerateFieldSchema,
      AiSentimentFieldSchema,
      AiSummaryFieldSchema,
      AiTagFieldSchema,
      AiTranslateFieldSchema,
    ]
    expect(schemas.filter((schema) => Object.hasOwn(schema.fields, 'model'))).toEqual([])
  })
})
