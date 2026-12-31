/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { ButtonFieldSchema } from './button-field'

describe('ButtonFieldSchema', () => {
  test('should accept valid button field with automation action', () => {
    // Given: A valid input
    const field = {
      id: 1,
      name: 'approve',
      type: 'button' as const,
      label: 'Approve',
      action: 'automation' as const,
      automation: 'approve_request',

      // When: The value is validated against the schema
      // Then: Validation succeeds and the value is accepted
    }
    const result = Schema.decodeSync(ButtonFieldSchema)(field)
    expect(result).toEqual(field)
  })

  test('should accept valid button field with url action', () => {
    const field = {
      id: 2,
      name: 'open_link',
      type: 'button' as const,
      label: 'Open',
      action: 'url' as const,
      url: 'https://example.com',
    }
    const result = Schema.decodeSync(ButtonFieldSchema)(field)
    expect(result).toEqual(field)
  })

  test('should reject an action outside the url/automation vocabulary', () => {
    // `action` is a dispatch key, not a label: the renderer and the invoke
    // endpoint both switch on it, so an unrecognised value would render a
    // button that does nothing. It must fail at decode.
    const field = {
      id: 3,
      name: 'custom_action',
      type: 'button' as const,
      label: 'Custom',
      action: 'customAction',
    }
    expect(() => Schema.decodeSync(ButtonFieldSchema)(field as never)).toThrow(/action/i)
  })

  test('should accept a per-record visibleWhen predicate', () => {
    const field = {
      id: 6,
      name: 'ship',
      type: 'button' as const,
      label: 'Ship',
      action: 'url' as const,
      url: 'https://example.com/ship',
      visibleWhen: { field: 'status', eq: 'pending' },
    }
    const result = Schema.decodeSync(ButtonFieldSchema)(field)
    expect(result).toEqual(field)
  })

  test('should reject button field with url action but missing url', () => {
    const field = {
      id: 4,
      name: 'broken_link',
      type: 'button' as const,
      label: 'Open',
      action: 'url' as const,
    }
    expect(() => Schema.decodeSync(ButtonFieldSchema)(field)).toThrow(
      /url is required when action is url/i
    )
  })

  test('should reject button field with automation action but missing automation', () => {
    const field = {
      id: 5,
      name: 'broken_automation',
      type: 'button' as const,
      label: 'Run',
      action: 'automation' as const,
    }
    expect(() => Schema.decodeSync(ButtonFieldSchema)(field)).toThrow(
      /automation is required when action is automation/i
    )
  })
})

describe('ButtonFieldSchema disabledWhen and disabledReason', () => {
  test('accepts a disabled predicate with its reason beside visibleWhen', () => {
    const field = Schema.decodeSync(ButtonFieldSchema)({
      id: 4,
      name: 'start_sprint',
      type: 'button',
      label: 'Start a sprint',
      action: 'automation',
      automation: 'start-sprint',
      visibleWhen: { field: 'status', eq: 'active' },
      disabledWhen: { field: 'credit_balance', lt: 8 },
      disabledReason: 'You need at least 8 credits.',
    })
    expect(field.disabledWhen).toEqual({ field: 'credit_balance', lt: 8 })
    expect(field.disabledReason).toBe('You need at least 8 credits.')
  })

  test('refuses a disabled predicate that names no field', () => {
    expect(() =>
      Schema.decodeUnknownSync(ButtonFieldSchema)({
        id: 4,
        name: 'start_sprint',
        type: 'button',
        label: 'Start a sprint',
        action: 'url',
        url: 'https://example.com',
        disabledWhen: { lt: 8 },
      })
    ).toThrow()
  })
})
