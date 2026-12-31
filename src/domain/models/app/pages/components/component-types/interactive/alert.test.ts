/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AlertTypeLiteral, alertFields } from './alert'

describe('alert', () => {
  test('AlertTypeLiteral decodes "alert"', () => {
    const decode = Schema.decodeUnknownSync(AlertTypeLiteral)
    expect(decode('alert')).toBe('alert')
  })

  test('AlertTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(AlertTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes alertVariant, content and refuses an invalid alertVariant', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(alertFields))
    expect(decode({ alertVariant: 'warning', content: 'Your trial ends tomorrow.' })).toEqual({
      alertVariant: 'warning',
      content: 'Your trial ends tomorrow.',
    })
    expect(() => decode({ alertVariant: 'error' })).toThrow('at ["alertVariant"]')
  })

  test('decodes an optional title beside the message, and refuses a non-string title', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(alertFields))
    expect(
      decode({
        alertVariant: 'destructive',
        title: 'Payment failed',
        content: 'The card was declined. Try another card.',
      })
    ).toEqual({
      alertVariant: 'destructive',
      title: 'Payment failed',
      content: 'The card was declined. Try another card.',
    })
    expect(decode({ content: 'Saved.' })).toEqual({ content: 'Saved.' })
    expect(() => decode({ title: 42 })).toThrow('at ["title"]')
  })

  test('alertFields contains expected keys', () => {
    expect('title' in alertFields).toBe(true)
    expect('alertVariant' in alertFields).toBe(true)
    expect('content' in alertFields).toBe(true)
    expect('action' in alertFields).toBe(true)
    expect('props' in alertFields).toBe(true)
  })
})
