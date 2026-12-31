/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeKpiValueSizeClasses } from './kpi-default-classes'
import { responsiveClasses } from './responsive-classes'
import { toneTextClass } from './tone-classes'

describe('responsiveClasses', () => {
  test('returns nothing when no value is declared', () => {
    expect(responsiveClasses(undefined, {} as never)).toBe('')
  })

  test('emits the literal of each declared breakpoint, smallest first', () => {
    expect(computeKpiValueSizeClasses({ md: 'md', mobile: 'sm' })).toBe('text-xl md:text-3xl')
  })
})

describe('toneTextClass', () => {
  test('maps each tone to its ink and an absent tone to nothing', () => {
    expect(toneTextClass('warning')).toBe('text-warning')
    expect(toneTextClass('muted')).toBe('text-muted-foreground')
    expect(toneTextClass(undefined)).toBeUndefined()
  })
})
