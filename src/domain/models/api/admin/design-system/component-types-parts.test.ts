/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { componentTypeFieldSchema } from './component-types-parts'

describe('componentTypeFieldSchema', () => {
  test('accepts a bare field — name, accepts and hasDefault are the required members', () => {
    expect(
      decodeSafe(componentTypeFieldSchema)({ name: 'label', accepts: 'string', hasDefault: false })
        .success
    ).toBe(true)
  })

  test('accepts a closed union carrying its members and its title', () => {
    const decoded = decodeSafe(componentTypeFieldSchema)({
      name: 'variant',
      accepts: 'default | destructive | outline',
      members: ['default', 'destructive', 'outline'],
      title: 'Button Variant',
      description: 'Visual treatment of the button',
      defaultValue: 'default',
      hasDefault: true,
    })
    expect(decoded.success).toBe(true)
  })

  test('refuses a non-string default', () => {
    // The Default column claims what an author gets if they omit the field, and
    // it is rendered as text. Typing it loosely here would let a builder ship a
    // number the table prints as `[object Object]` on the next shape change.
    expect(
      decodeSafe(componentTypeFieldSchema)({
        name: 'copy',
        accepts: 'boolean',
        defaultValue: true,
        hasDefault: true,
      }).success
    ).toBe(false)
  })

  test('requires `hasDefault` — the Default cell has no third state to fall back on', () => {
    // The cell prints the declared value or the console's own word for an
    // absence, and the page chooses between them with `visibility.record`,
    // which carries nine value comparisons and NO presence operator. Letting
    // the gate default would make one of the two cells permanently unreachable
    // rather than merely unstyled.
    expect(decodeSafe(componentTypeFieldSchema)({ name: 'label', accepts: 'string' }).success).toBe(
      false
    )
  })

  test('accepts both polarities of `hasDefault`, so the gate can discriminate', () => {
    // A gate that only ever arrives `true` selects one cell forever and is
    // indistinguishable from no gate at all — which is how a two-branch cell
    // silently becomes a one-branch one.
    for (const hasDefault of [true, false]) {
      expect(
        decodeSafe(componentTypeFieldSchema)({ name: 'label', accepts: 'string', hasDefault })
          .success
      ).toBe(true)
    }
  })
})
