/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ActionResponseSchema,
  AutomationSuccessResponseSchema,
  ToastSchema,
} from './action-response'

describe('ToastSchema', () => {
  test('should accept toast with message only', () => {
    const result = Schema.decodeSync(ToastSchema)({
      message: 'Success!',
    })
    expect(result.message).toBe('Success!')
    expect(result.variant).toBeUndefined()
  })

  test('should accept toast with message and variant', () => {
    const result = Schema.decodeSync(ToastSchema)({
      message: 'Record saved',
      variant: 'success',
    })
    expect(result.variant).toBe('success')
  })

  test('should accept all toast variants', () => {
    for (const variant of ['success', 'error', 'warning', 'info'] as const) {
      const result = Schema.decodeSync(ToastSchema)({
        message: 'test',
        variant,
      })
      expect(result.variant).toBe(variant)
    }
  })
})

describe('ActionResponseSchema', () => {
  test('should accept navigate only', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      navigate: '/dashboard',
    })
    expect(result.navigate).toBe('/dashboard')
  })

  test('should accept toast only', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      toast: { message: 'Done!', variant: 'success' },
    })
    expect(result.toast?.message).toBe('Done!')
  })

  test('should accept both navigate and toast', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      navigate: '/home',
      toast: { message: 'Welcome!', variant: 'info' },
    })
    expect(result.navigate).toBe('/home')
    expect(result.toast?.variant).toBe('info')
  })

  test('should accept type: reset with a toast', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      type: 'reset',
      toast: { message: 'Item added!', variant: 'success' },
    })
    expect(result.type).toBe('reset')
    expect(result.toast?.message).toBe('Item added!')
  })

  test('should accept type: reset with preserveFields', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      type: 'reset',
      preserveFields: ['category', 'location'],
      toast: { message: 'Saved!', variant: 'success' },
    })
    expect(result.preserveFields).toEqual(['category', 'location'])
  })

  test('should accept all response types', () => {
    for (const type of ['navigate', 'reset', 'message', 'successPage'] as const) {
      const result = Schema.decodeSync(ActionResponseSchema)({ type })
      expect(result.type).toBe(type)
    }
  })

  test('should reject an unknown response type', () => {
    expect(() => Schema.decodeUnknownSync(ActionResponseSchema)({ type: 'explode' })).toThrow()
  })

  test('should accept type: successPage with title and message', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      type: 'successPage',
      title: 'Thank you!',
      message: 'Your response has been recorded.',
    })
    expect(result.type).toBe('successPage')
    expect(result.title).toBe('Thank you!')
    expect(result.message).toBe('Your response has been recorded.')
  })

  test('should accept type: successPage with action buttons', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      type: 'successPage',
      title: 'Done',
      actions: [
        { label: 'Submit another', action: 'reset' },
        { label: 'Go home', action: 'navigate', url: '/' },
      ],
    })
    expect(result.actions).toHaveLength(2)
    expect(result.actions?.[0]?.action).toBe('reset')
    expect(result.actions?.[1]?.url).toBe('/')
  })

  test('should accept type: successPage with showSummary and redirect', () => {
    const result = Schema.decodeSync(ActionResponseSchema)({
      type: 'successPage',
      title: 'Ticket Created',
      showSummary: true,
      redirect: '/support/tickets/$record.id',
    })
    expect(result.showSummary).toBe(true)
    expect(result.redirect).toBe('/support/tickets/$record.id')
  })

  test('should reject a successPage action button with an invalid action', () => {
    expect(() =>
      Schema.decodeUnknownSync(ActionResponseSchema)({
        type: 'successPage',
        actions: [{ label: 'Bad', action: 'explode' }],
      })
    ).toThrow()
  })
})

describe('ActionResponseSchema.close', () => {
  const decode = Schema.decodeUnknownSync(ActionResponseSchema)

  test('should accept close: true beside a toast and a navigate', () => {
    const result = decode({ toast: { message: 'Reminder sent' }, close: true, navigate: '/inbox' })
    expect(result.close).toBe(true)
  })

  test('should accept close: false beside a reset, for an add-another dialog', () => {
    const result = decode({ type: 'reset', preserveFields: ['project'], close: false })
    expect(result.close).toBe(false)
  })

  test('should refuse close: true beside type successPage, naming both', () => {
    expect(() => decode({ type: 'successPage', title: 'Thanks', close: true })).toThrow(
      /'close: true' and type 'successPage'/
    )
  })

  test('should keep close: false beside a successPage', () => {
    expect(decode({ type: 'successPage', title: 'Thanks', close: false }).close).toBe(false)
  })
})

describe('AutomationSuccessResponseSchema', () => {
  const decode = Schema.decodeUnknownSync(AutomationSuccessResponseSchema)

  test('should refuse refetch as an unknown key, its list empty or not', () => {
    for (const refetch of ['grants-grid', ['grants-grid', 'members-grid'], []]) {
      expect(() =>
        Schema.decodeUnknownSync(AutomationSuccessResponseSchema, { onExcessProperty: 'error' })({
          refetch,
        })
      ).toThrow()
    }
  })

  test('should accept reload: true beside a toast', () => {
    expect(decode({ toast: { message: 'Synced' }, reload: true }).reload).toBe(true)
  })

  test('should refuse reload beside close, naming both', () => {
    expect(() => decode({ reload: true, close: true })).toThrow(/'reload' and 'close'/)
  })

  test('should refuse reload beside navigate, naming both', () => {
    expect(() => decode({ reload: true, navigate: '/tasks' })).toThrow(/'reload' and 'navigate'/)
  })

  test('should keep refusing close: true beside type successPage', () => {
    expect(() => decode({ type: 'successPage', close: true })).toThrow(
      /'close: true' and type 'successPage'/
    )
  })

  test('should leave the shared response shape without refetch', () => {
    expect(() =>
      Schema.decodeUnknownSync(ActionResponseSchema, { onExcessProperty: 'error' })({
        refetch: 'grants-grid',
      })
    ).toThrow()
  })
})

describe('ActionResponseSchema: allowOrigins', () => {
  const decode = Schema.decodeUnknownSync(ActionResponseSchema)

  test('reads an allow-list beside a navigate to the address the run returned', () => {
    const decoded = decode({
      navigate: '$response.output.url',
      allowOrigins: ['https://checkout.stripe.com'],
    })
    expect(decoded.allowOrigins).toEqual(['https://checkout.stripe.com'])
  })

  test('refuses an allow-list beside a literal navigate, which stays within the app', () => {
    expect(() =>
      decode({ navigate: '/welcome', allowOrigins: ['https://checkout.stripe.com'] })
    ).toThrow(/allowOrigins/)
  })

  test('still refuses a literal https navigate, whatever the list says', () => {
    expect(() =>
      decode({
        navigate: 'https://checkout.stripe.com/pay',
        allowOrigins: ['https://checkout.stripe.com'],
      })
    ).toThrow()
  })
})
