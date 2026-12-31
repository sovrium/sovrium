/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormOnErrorSchema } from './on-error'

describe('FormOnErrorSchema', () => {
  test('accepts toast error', () => {
    const result = Schema.decodeSync(FormOnErrorSchema)({
      type: 'toast',
      message: 'Could not submit. Please try again.',
      variant: 'error',
    })
    expect(result.type).toBe('toast')
  })

  test('accepts inline message', () => {
    const result = Schema.decodeSync(FormOnErrorSchema)({
      type: 'message',
      message: 'Submission failed.',
    })
    expect(result.type).toBe('message')
  })

  test('accepts errorPage', () => {
    const result = Schema.decodeSync(FormOnErrorSchema)({
      type: 'errorPage',
      title: 'Something went wrong',
      message: 'Please try again later.',
    })
    expect(result.type).toBe('errorPage')
  })

  test('rejects unknown type', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormOnErrorSchema)({ type: 'rocket', message: 'x' })
    ).toThrow()
  })

  test('rejects missing message', () => {
    expect(() => Schema.decodeUnknownSync(FormOnErrorSchema)({ type: 'toast' })).toThrow()
  })
})
