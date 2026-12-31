/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { categoryOfCutReply, cutAnswerError } from './ai-answer-cut'

describe('cutAnswerError', () => {
  test('a reply that was not cut is no failure', () => {
    expect(cutAnswerError('classify', {}, { instance: 4096 })).toBeUndefined()
  })

  test("names the instance's variable when its limit is the one sent", () => {
    const error = cutAnswerError('classify', { cutAtTokens: 900 }, { instance: 900 })
    expect(error).toMatchObject({ code: 'answer_limit_reached', retryable: false })
    expect(error?.message).toContain('900 tokens')
    expect(error?.message).toContain('AI_MAX_TOKENS')
  })

  test("names the step's own maxTokens when it declares one", () => {
    const error = cutAnswerError('generate', { cutAtTokens: 60 }, { step: 60, instance: 4096 })
    expect(error?.message).toContain('60 tokens')
    expect(error?.message).toContain('maxTokens')
    expect(error?.message).not.toContain('AI_MAX_TOKENS')
  })

  test('promises no setting for the fixed budget of a model on Ollama', () => {
    const error = cutAnswerError('classify', { cutAtTokens: 64 }, { instance: 4096 })
    expect(error?.message).toContain('64 tokens')
    expect(error?.message).not.toContain('Raise')
  })
})

describe('categoryOfCutReply', () => {
  const categories = ['Bug', 'Bug report', 'billing']

  test('a whole label at the start is the answer, whatever was cut after it', () => {
    expect(categoryOfCutReply('billing. The customer says', categories)).toBe('billing')
    expect(categoryOfCutReply('bug report: the page', categories)).toBe('Bug report')
    expect(categoryOfCutReply('BUG\n\nThe page', categories)).toBe('Bug')
  })

  test('a reply that may be the beginning of a longer label is unfinished', () => {
    expect(categoryOfCutReply('bug', categories)).toBeUndefined()
    expect(categoryOfCutReply('bug rep', categories)).toBeUndefined()
    expect(categoryOfCutReply('bill', categories)).toBeUndefined()
  })

  test('an empty reply, a label inside a word or met in a reasoning, is no answer', () => {
    expect(categoryOfCutReply('', categories)).toBeUndefined()
    expect(categoryOfCutReply('bugs are', categories)).toBeUndefined()
    expect(categoryOfCutReply('It could be billing or', categories)).toBeUndefined()
  })
})
