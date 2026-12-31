/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computePartButtonClasses,
  joinPartButtonClasses,
  PART_BUTTON_DESTRUCTIVE,
  PART_BUTTON_OUTLINE,
  PART_BUTTON_SM,
} from './button-variant-classes'

describe('computePartButtonClasses', () => {
  test('defaults to the primary button at the default size', () => {
    const classes = computePartButtonClasses()
    expect(classes).toContain('bg-primary text-primary-foreground')
    expect(classes).toContain('h-8')
  })

  test('draws the outline variant on the background with a border', () => {
    expect(computePartButtonClasses({ variant: 'outline', size: 'sm' })).toContain(
      'border-border bg-background'
    )
  })

  test('draws the ghost icon button as a 24px square', () => {
    const classes = computePartButtonClasses({ variant: 'ghost', size: 'icon-xs' })
    expect(classes).toContain('size-6')
    expect(classes).not.toContain('bg-primary')
  })

  test('draws the secondary variant on the secondary surface', () => {
    const classes = computePartButtonClasses({ variant: 'secondary', size: 'sm' })
    expect(classes).toContain('bg-secondary text-secondary-foreground')
    expect(classes).toContain('h-7')
  })

  test('draws the destructive variant as base-nova tinted surface, not a solid fill', () => {
    const classes = computePartButtonClasses({ variant: 'destructive' })
    expect(classes).toContain('bg-destructive/10 text-destructive')
    expect(classes).not.toContain('bg-primary')
  })

  test('reads no Sovrium design variable', () => {
    for (const variant of [
      'default',
      'secondary',
      'outline',
      'ghost',
      'destructive',
      'link',
    ] as const) {
      expect(computePartButtonClasses({ variant })).not.toContain('--sv-')
    }
  })
})

describe('the variant and size strings exported on their own', () => {
  test('join to the same classes the table computes', () => {
    expect(joinPartButtonClasses(PART_BUTTON_DESTRUCTIVE, PART_BUTTON_SM)).toBe(
      computePartButtonClasses({ variant: 'destructive', size: 'sm' })
    )
    expect(joinPartButtonClasses(PART_BUTTON_OUTLINE, PART_BUTTON_SM)).toBe(
      computePartButtonClasses({ variant: 'outline', size: 'sm' })
    )
  })
})
