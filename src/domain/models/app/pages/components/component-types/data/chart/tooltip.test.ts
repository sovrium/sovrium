/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ChartTooltipSchema } from './tooltip'

describe('ChartTooltipSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartTooltipSchema)

  test('accepts tooltip with format', () => {
    const result = decode({ format: '{label}: {value}' })
    expect(result.format).toBe('{label}: {value}')
  })

  test('accepts empty tooltip', () => {
    expect(decode({})).toBeDefined()
  })
})

describe('tooltip indicator, hiding and name keys', () => {
  test('decodes every option shadcn/ui ChartTooltipContent takes', () => {
    const tooltip = {
      indicator: 'dashed',
      hideLabel: true,
      hideIndicator: false,
      nameKey: 'plan_name',
      labelKey: 'region_name',
    } as const
    expect(Schema.decodeSync(ChartTooltipSchema)(tooltip)).toEqual(tooltip)
  })

  test('refuses an unknown indicator', () => {
    expect(() => Schema.decodeUnknownSync(ChartTooltipSchema)({ indicator: 'square' })).toThrow()
  })
})
