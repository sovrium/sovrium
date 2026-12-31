/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeCardClasses } from '@/presentation/design/card-default-classes'
import { computeKpiCardClasses } from '@/presentation/design/kpi-default-classes'
import { mergeCardSurface } from './interactive-prestyle-builders'

const tokens = (className: string): readonly string[] => className.split(' ')

describe('mergeCardSurface', () => {
  test('keeps the recipe’s conditional block padding when the author pads nothing', () => {
    const merged = tokens(mergeCardSurface(computeKpiCardClasses(), undefined))
    expect(merged).toContain('has-data-[slot=card-footer]:pb-0')
    expect(merged).toContain('has-[>img:first-child]:pt-0')
  })

  test('drops the conditional block padding on the sides the author pads', () => {
    const merged = tokens(mergeCardSurface(computeKpiCardClasses(), 'p-6'))
    expect(merged).toContain('p-6')
    expect(merged).not.toContain('py-(--card-spacing)')
    expect(merged).not.toContain('has-data-[slot=card-footer]:pb-0')
    expect(merged).not.toContain('data-[size=sm]:has-data-[slot=card-footer]:pb-0')
    expect(merged).not.toContain('has-[>img:first-child]:pt-0')
  })

  test('drops only the side the author names', () => {
    const merged = tokens(mergeCardSurface(computeKpiCardClasses(), 'pb-8'))
    expect(merged).not.toContain('has-data-[slot=card-footer]:pb-0')
    expect(merged).toContain('has-[>img:first-child]:pt-0')
  })

  test('lets the author’s padding win over a card’s own inline spacing', () => {
    const merged = tokens(mergeCardSurface(computeCardClasses(), 'p-8'))
    expect(merged).toContain('p-8')
    expect(merged).not.toContain('px-(--card-spacing)')
  })
})
