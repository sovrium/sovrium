/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormEmailQuestionSchema } from './email-question'

describe('FormEmailQuestionSchema', () => {
  const decode = Schema.decodeUnknownSync(FormEmailQuestionSchema)

  test('accepts enabled true and false', () => {
    expect(decode({ enabled: true }).enabled).toBe(true)
    expect(decode({ enabled: false }).enabled).toBe(false)
  })

  test('requires enabled', () => {
    expect(() => decode({})).toThrow()
  })
})
