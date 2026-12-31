/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AWAITING_SCRIPT_ATTRS, awaitingConfirmAttributes } from './button-awaiting-script'

const click = { navigate: '/quotes' }

describe('awaitingConfirmAttributes', () => {
  test('holds a button that asks first, in either form of confirm, until the runtime can ask', () => {
    expect(awaitingConfirmAttributes({ 'data-confirm': 'Leave?' }, click)).toEqual(
      AWAITING_SCRIPT_ATTRS
    )
    expect(awaitingConfirmAttributes({ 'data-confirm-config': '{}' }, click)).toEqual(
      AWAITING_SCRIPT_ATTRS
    )
  })

  test('leaves a button that asks nothing, does nothing, or was drawn disabled as it is', () => {
    expect(awaitingConfirmAttributes({}, click)).toEqual({})
    expect(awaitingConfirmAttributes({ 'data-confirm': 'Leave?' }, undefined)).toEqual({})
    expect(awaitingConfirmAttributes({ 'data-confirm': 'Leave?', disabled: true }, click)).toEqual(
      {}
    )
  })
})
