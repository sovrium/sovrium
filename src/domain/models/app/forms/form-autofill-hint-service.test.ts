/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { autofillHintOverlay, resolveAutofillHint } from './form-autofill-hint-service'

describe('resolveAutofillHint', () => {
  test('derives email, tel and url from every vocabulary naming the kind', () => {
    expect(resolveAutofillHint('email', undefined)).toBe('email')
    expect(resolveAutofillHint('phone-number', undefined)).toBe('tel')
    expect(resolveAutofillHint('phone', undefined)).toBe('tel')
    expect(resolveAutofillHint('tel', undefined)).toBe('tel')
    expect(resolveAutofillHint('url', undefined)).toBe('url')
  })

  test('derives nothing for any other kind, a password included', () => {
    expect(resolveAutofillHint('single-line-text', undefined)).toBeUndefined()
    expect(resolveAutofillHint('password', undefined)).toBeUndefined()
    expect(resolveAutofillHint('constructor', undefined)).toBeUndefined()
    expect(resolveAutofillHint(undefined, undefined)).toBeUndefined()
  })

  test("the author's hint wins, off included", () => {
    expect(resolveAutofillHint('email', 'off')).toBe('off')
    expect(resolveAutofillHint('password', 'new-password')).toBe('new-password')
    expect(resolveAutofillHint('single-line-text', 'organization')).toBe('organization')
  })
})

describe('autofillHintOverlay', () => {
  test('is empty when there is no hint, and carries it otherwise', () => {
    expect(autofillHintOverlay('single-line-text', undefined)).toEqual({})
    expect(autofillHintOverlay('url', undefined)).toEqual({ autocomplete: 'url' })
  })
})
