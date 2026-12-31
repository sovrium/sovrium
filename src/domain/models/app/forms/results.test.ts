/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormResultsSchema } from './results'

const decode = Schema.decodeUnknownSync(FormResultsSchema)

describe('FormResultsSchema', () => {
  test('accepts an audience, the questions summarised and a threshold', () => {
    const results = decode({
      audience: 'all',
      questions: [{ name: 'favourite_workshop' }, { name: 'comments', latest: 3 }],
      minAnswers: 10,
    })
    expect(results.questions).toHaveLength(2)
    expect(results.minAnswers).toBe(10)
  })

  test('refuses an empty question list', () => {
    expect(() => decode({ audience: 'all', questions: [] })).toThrow()
  })

  test('refuses a latest count outside 1 to 20 and a threshold outside 1 to 1000', () => {
    expect(() => decode({ audience: 'all', questions: [{ name: 'q', latest: 21 }] })).toThrow()
    expect(() => decode({ audience: 'all', questions: [{ name: 'q' }], minAnswers: 0 })).toThrow()
  })
})
