/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computePartButtonClasses, PART_BUTTON_SM } from './button-variant-classes'
import {
  computeSolidDestructiveButtonClasses,
  solidifyDestructiveButtonClasses,
} from './destructive-solid-button-classes'

const tokens = (classes: string): ReadonlySet<string> => new Set(classes.split(' '))

describe('the solid destructive fill', () => {
  test('paints the destructive ground solid, never the tint', () => {
    const solid = computeSolidDestructiveButtonClasses(PART_BUTTON_SM)
    expect(solid.split(' ')).toContain('bg-destructive')
    expect(solid).not.toContain('bg-destructive/10')
    expect(solid).toContain(PART_BUTTON_SM)
  })

  test('turning a tinted button solid draws the same classes as the fill itself', () => {
    const solidified = solidifyDestructiveButtonClasses(
      computePartButtonClasses({ variant: 'destructive', size: 'sm' })
    )
    expect(tokens(solidified)).toEqual(tokens(computeSolidDestructiveButtonClasses(PART_BUTTON_SM)))
  })
})
