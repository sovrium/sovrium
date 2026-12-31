/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeHorizontalButtonGroupClasses,
  computeVerticalButtonGroupClasses,
} from './button-group-default-classes'

describe('button group recipes', () => {
  test('joins horizontally, squaring the inner edges', () => {
    const classes = computeHorizontalButtonGroupClasses()
    expect(classes).toContain('flex w-fit items-stretch')
    expect(classes).toContain('[&>[data-slot]~[data-slot]]:border-l-0')
    expect(classes).not.toContain('flex-col')
  })

  test('stacks vertically, dropping the top border of every button after the first', () => {
    const classes = computeVerticalButtonGroupClasses()
    expect(classes).toContain('flex-col')
    expect(classes).toContain('[&>[data-slot]~[data-slot]]:border-t-0')
  })
})
