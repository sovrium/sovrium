/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  componentTypeOptionSchema,
  componentTypeOptionsResponseSchema,
} from './component-types-options'

describe('componentTypeOptionSchema', () => {
  const option = { path: 'columns[].format', kind: 'enum' }

  test('accepts a bare option — a path and what it accepts', () => {
    expect(decodeSafe(componentTypeOptionSchema)(option).success).toBe(true)
  })

  test('accepts a closed union carrying its members', () => {
    expect(
      decodeSafe(componentTypeOptionSchema)({ ...option, values: ['currency', 'percentage'] })
        .success
    ).toBe(true)
  })

  test('accepts merged kinds, which is how a path reached through branches reads', () => {
    expect(
      decodeSafe(componentTypeOptionSchema)({
        path: 'dataSource.filter[].value',
        kind: 'string | number | boolean',
      }).success
    ).toBe(true)
  })

  test('accepts a marked depth cut, and an unmarked row that omits the flag', () => {
    expect(decodeSafe(componentTypeOptionSchema)({ ...option, truncated: true }).success).toBe(true)
    // ABSENT rather than `false` on a reached row: presence is what the console
    // tells them apart by, and `visibility.record` has no presence operator.
    const reached = decodeSafe(componentTypeOptionSchema)(option)
    expect(reached.success).toBe(true)
    expect(reached.success ? reached.data.truncated : 'decode failed').toBeUndefined()
  })

  test('refuses an option with no path or no kind', () => {
    expect(decodeSafe(componentTypeOptionSchema)({ kind: 'enum' }).success).toBe(false)
    expect(decodeSafe(componentTypeOptionSchema)({ path: 'variant' }).success).toBe(false)
  })

  test('refuses an unknown key', () => {
    expect(decodeSafe(componentTypeOptionSchema)({ ...option, group: 'Columns' }).success).toBe(
      false
    )
  })
})

describe('componentTypeOptionsResponseSchema', () => {
  const body = {
    type: 'button',
    items: [{ path: 'variant', kind: 'enum', values: ['default'] }],
    // The headings, beside the rows and never instead of them. A row template
    // cannot iterate an array hanging off the row it is drawing, so a group
    // carries its FACTS and its rows come from `?group=` — which is why there
    // is no `items` here.
    groups: [{ key: 'variant', kind: 'enum', hasDefault: false, total: 1 }],
    total: 1,
    capped: false,
  }

  test('accepts the shared rows envelope plus the cap flag', () => {
    expect(decodeSafe(componentTypeOptionsResponseSchema)(body).success).toBe(true)
  })

  test('accepts a type that declares no options of its own', () => {
    // Fifteen catalogued types accept only what the shared modules give them.
    expect(
      decodeSafe(componentTypeOptionsResponseSchema)({ ...body, items: [], total: 0 }).success
    ).toBe(true)
  })

  test('refuses a response that omits the cap flag', () => {
    // A list silently truncated at N is indistinguishable from a schema that
    // shrank, so the flag is not optional.
    const { capped: _dropped, ...withoutFlag } = body
    expect(decodeSafe(componentTypeOptionsResponseSchema)(withoutFlag).success).toBe(false)
  })
})
