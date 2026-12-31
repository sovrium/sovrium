/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormAnswerCopySchema, FormEndingsSchema } from './endings'

describe('FormEndingsSchema', () => {
  const decode = Schema.decodeUnknownSync(FormEndingsSchema)
  const lowScore = {
    when: { field: 'score', operator: 'lte', value: 2 },
    onSuccess: { type: 'message', message: 'Our host will call you this week.' },
  }

  test('accepts endings with simple and compound conditions over any success', () => {
    const endings = decode([
      lowScore,
      {
        when: {
          and: [
            { field: 'score', operator: 'gte', value: 4 },
            { field: 'email', operator: 'notEmpty' },
          ],
        },
        onSuccess: { type: 'redirect', url: '/thank-you/review' },
      },
    ])
    expect(endings).toHaveLength(2)
    expect(endings[1]?.onSuccess.type).toBe('redirect')
  })

  test('refuses an empty list and more than twenty endings', () => {
    expect(() => decode([])).toThrow()
    expect(() => decode(Array.from({ length: 21 }, () => lowScore))).toThrow()
    expect(decode(Array.from({ length: 20 }, () => lowScore))).toHaveLength(20)
  })

  test('refuses an ending without a condition or with an unknown success type', () => {
    expect(() => decode([{ onSuccess: lowScore.onSuccess }])).toThrow()
    expect(() => decode([{ when: lowScore.when, onSuccess: { type: 'confetti' } }])).toThrow()
  })
})

describe('FormAnswerCopySchema', () => {
  const decode = Schema.decodeUnknownSync(FormAnswerCopySchema)

  test('is a switch: true offers the copy, false does not', () => {
    expect(decode(true)).toBe(true)
    expect(decode(false)).toBe(false)
  })

  test('names no recipient: a shape naming an email question is refused', () => {
    expect(() => decode({ emailField: 'email' })).toThrow()
    expect(() => decode('email')).toThrow()
  })
})
