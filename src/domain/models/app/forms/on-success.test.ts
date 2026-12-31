/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormOnSuccessSchema, formOnSuccessConflict } from './on-success'

describe('FormOnSuccessSchema', () => {
  test('accepts successPage variant', () => {
    const result = Schema.decodeSync(FormOnSuccessSchema)({
      type: 'successPage',
      title: 'Thanks!',
      message: 'We will be in touch shortly.',
    })
    expect(result.type).toBe('successPage')
  })

  test('accepts redirect variant', () => {
    const result = Schema.decodeSync(FormOnSuccessSchema)({
      type: 'redirect',
      url: '/thanks',
    })
    expect(result.type).toBe('redirect')
  })

  test('accepts reset variant with preserveFields', () => {
    const result = Schema.decodeSync(FormOnSuccessSchema)({
      type: 'reset',
      message: 'Submit another?',
      preserveFields: ['email'],
    })
    expect(result.type).toBe('reset')
  })

  test('accepts toast variant', () => {
    const result = Schema.decodeSync(FormOnSuccessSchema)({
      type: 'toast',
      message: 'Saved',
      variant: 'success',
    })
    expect(result.type).toBe('toast')
  })

  test('accepts message variant', () => {
    const result = Schema.decodeSync(FormOnSuccessSchema)({
      type: 'message',
      message: 'Submitted!',
    })
    expect(result.type).toBe('message')
  })

  test('rejects unknown type', () => {
    expect(() => Schema.decodeUnknownSync(FormOnSuccessSchema)({ type: 'rocket' })).toThrow()
  })

  test('rejects redirect without url', () => {
    expect(() => Schema.decodeUnknownSync(FormOnSuccessSchema)({ type: 'redirect' })).toThrow()
  })

  test('redirect decodes its address', () => {
    const result = Schema.decodeSync(FormOnSuccessSchema)({
      type: 'redirect',
      url: '/thanks?id=$submission.id',
    })
    expect(result.type).toBe('redirect')
  })

  test('successPage accepts actions[]', () => {
    const result = Schema.decodeSync(FormOnSuccessSchema)({
      type: 'successPage',
      title: 'Thanks',
      actions: [
        { label: 'Submit another', action: 'reset' },
        { label: 'Go home', action: 'navigate', url: '/' },
      ],
    })
    expect(result.type).toBe('successPage')
    expect((result as { actions?: ReadonlyArray<{ label: string }> }).actions).toHaveLength(2)
  })

  test('successPage actions reject empty label', () => {
    expect(() =>
      Schema.decodeSync(FormOnSuccessSchema)({
        type: 'successPage',
        actions: [{ label: '', action: 'reset' }],
      })
    ).toThrow()
  })

  test('successPage actions reject unknown action kind', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormOnSuccessSchema)({
        type: 'successPage',
        actions: [{ label: 'Boom', action: 'explode' }],
      })
    ).toThrow()
  })
})

describe('FormOnSuccessSchema close and toast beside type', () => {
  const decode = Schema.decodeUnknownSync(FormOnSuccessSchema)

  test('should accept a toast and close beside a redirect', () => {
    const result = decode({
      type: 'redirect',
      url: '/thanks',
      toast: { message: 'Request sent', variant: 'success' },
      close: true,
    })
    expect(result.type === 'redirect' && result.toast?.message).toBe('Request sent')
  })

  test('should accept close: false beside a reset for an add-another dialog', () => {
    const result = decode({ type: 'reset', preserveFields: ['project'], close: false })
    expect(result.close).toBe(false)
  })

  test('should accept close on type toast, and refuse a second toast there', () => {
    expect(decode({ type: 'toast', message: 'Sent', close: true }).close).toBe(true)
    expect(() =>
      Schema.decodeUnknownSync(FormOnSuccessSchema)(
        { type: 'toast', message: 'Sent', toast: { message: 'Sent again' } },
        { onExcessProperty: 'error' }
      )
    ).toThrow(/toast/)
  })
})

describe('formOnSuccessConflict', () => {
  test('should refuse a reset message beside a toast', () => {
    expect(
      formOnSuccessConflict({ type: 'reset', message: 'Cleared', toast: { message: 'Added' } })
    ).toMatch(/reset 'message' and a 'toast'/)
  })

  test('should refuse close: true beside a successPage', () => {
    expect(formOnSuccessConflict({ type: 'successPage', title: 'Thanks', close: true })).toMatch(
      /'close: true' and type 'successPage'/
    )
  })

  test('should accept every other pairing', () => {
    expect(
      formOnSuccessConflict({ type: 'reset', toast: { message: 'Added' }, close: false })
    ).toBe(true)
    expect(formOnSuccessConflict({ type: 'successPage', title: 'Thanks', close: false })).toBe(true)
    expect(formOnSuccessConflict({ type: 'message', message: 'Thanks', close: true })).toBe(true)
  })
})
