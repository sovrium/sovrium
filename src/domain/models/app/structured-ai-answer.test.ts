/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  classificationAnswerBudget,
  declaredPropertyCount,
  extractionAnswerBudget,
  sentimentAnswerBudget,
  structuredAnswerSampling,
  tagAnswerBudget,
  translationAnswerBudget,
  STRUCTURED_ANSWER_MAX_TOKENS,
} from './structured-ai-answer'

describe('structured AI answer budgets', () => {
  test('a classification is budgeted 64 tokens', () => {
    expect(classificationAnswerBudget()).toBe(64)
  })

  test('a tag list is budgeted 32 plus 16 per declared tag', () => {
    expect(tagAnswerBudget(0)).toBe(32)
    expect(tagAnswerBudget(3)).toBe(80)
  })

  test('a sentiment reading is budgeted 128 tokens', () => {
    expect(sentimentAnswerBudget()).toBe(128)
  })

  test('an extraction is budgeted 128 plus 64 per declared property', () => {
    const schema = { type: 'object', properties: { a: {}, b: {}, c: {}, d: {} } }
    expect(extractionAnswerBudget(declaredPropertyCount(schema))).toBe(384)
    expect(extractionAnswerBudget(declaredPropertyCount({}))).toBe(128)
    expect(extractionAnswerBudget(declaredPropertyCount(undefined))).toBe(128)
  })

  test('an array schema counts the properties of its items', () => {
    expect(declaredPropertyCount({ type: 'array', items: { properties: { x: {}, y: {} } } })).toBe(
      2
    )
    expect(declaredPropertyCount({ type: 'array', items: { type: 'string' } })).toBe(0)
    expect(declaredPropertyCount([])).toBe(0)
  })

  test('a translation is budgeted twice the source length, at least 64 tokens', () => {
    expect(translationAnswerBudget('Blue cotton scarf')).toBe(64)
    const long = 'x'.repeat(100)
    expect(translationAnswerBudget(long)).toBe(200)
  })

  test('every budget is capped at 4096 tokens', () => {
    expect(translationAnswerBudget('x'.repeat(10_000))).toBe(STRUCTURED_ANSWER_MAX_TOKENS)
    expect(tagAnswerBudget(1000)).toBe(4096)
    expect(extractionAnswerBudget(200)).toBe(4096)
  })

  test('a structured answer is asked with temperature 0, and says its budget is the answer alone', () => {
    expect(structuredAnswerSampling(64)).toEqual({
      temperature: 0,
      maxTokens: 64,
      structured: true,
    })
  })
})
