/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { aiSummaryRequestSchema, aiSummaryResponseSchema } from './summaries'

describe('aiSummaryRequestSchema', () => {
  test('accepts a summary request with a view and a question', () => {
    const body = Schema.decodeSync(aiSummaryRequestSchema)({
      table: 'customer_feedback',
      view: 'this_week',
      agent: 'insights',
      question: 'What do people say about delivery?',
    })
    expect(body.question).toBe('What do people say about delivery?')
  })

  test('refuses a question over 1,000 characters', () => {
    expect(() =>
      Schema.decodeSync(aiSummaryRequestSchema)({
        table: 'customer_feedback',
        agent: 'insights',
        question: 'x'.repeat(1001),
      })
    ).toThrow()
  })
})

describe('aiSummaryResponseSchema', () => {
  test('decodes a truncated summary', () => {
    const answer = Schema.decodeSync(aiSummaryResponseSchema)({
      text: 'Most customers praise the bread; two mention late deliveries.',
      agent: 'insights',
      rowsRead: 500,
      rowsInView: 812,
      truncated: true,
    })
    expect(answer.truncated).toBe(true)
  })
})
