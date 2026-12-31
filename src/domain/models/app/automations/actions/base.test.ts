/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionBaseFields, InMemoryActionBaseFields } from './base'

// Create a test schema that uses ActionBaseFields
const TestActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('test'),
})

describe('ActionBaseFields', () => {
  test('should accept valid name with alphanumeric and underscore', () => {
    const input = { name: 'fetchUser', type: 'test' }
    const result = Schema.decodeUnknownSync(TestActionSchema)(input)
    expect(result.name).toBe('fetchUser')
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'step1',
      type: 'test',
      label: 'Fetch User Data',
      retry: { maxAttempts: 3 },
      continueOnError: true,
    }
    const result = Schema.decodeUnknownSync(TestActionSchema)(input)
    expect(result.label).toBe('Fetch User Data')
    expect(result.retry?.maxAttempts).toBe(3)
    expect(result.continueOnError).toBe(true)
  })

  test('should reject name starting with number', () => {
    const input = { name: '1step', type: 'test' }
    expect(() => Schema.decodeUnknownSync(TestActionSchema)(input)).toThrow()
  })

  test('should reject name with hyphens', () => {
    const input = { name: 'fetch-user', type: 'test' }
    expect(() => Schema.decodeUnknownSync(TestActionSchema)(input)).toThrow()
  })

  test('should reject name with spaces', () => {
    const input = { name: 'fetch user', type: 'test' }
    expect(() => Schema.decodeUnknownSync(TestActionSchema)(input)).toThrow()
  })
})

describe('InMemoryActionBaseFields', () => {
  const InMemoryTestSchema = Schema.Struct({
    ...InMemoryActionBaseFields,
    type: Schema.Literal('test'),
  })

  test('accepts the name, the label and continueOnError', () => {
    const input = { name: 'formatDate', type: 'test', label: 'Format', continueOnError: true }
    expect(Schema.decodeUnknownSync(InMemoryTestSchema)(input).continueOnError).toBe(true)
  })

  test.each(['retry', 'timeout'])(
    'refuses %s, which a step running in memory cannot use',
    (key) => {
      const input = {
        name: 'formatDate',
        type: 'test',
        [key]: key === 'retry' ? { maxAttempts: 2 } : 5000,
      }
      expect(() =>
        Schema.decodeUnknownSync(InMemoryTestSchema)(input, { onExcessProperty: 'error' })
      ).toThrow(key)
    }
  )
})
