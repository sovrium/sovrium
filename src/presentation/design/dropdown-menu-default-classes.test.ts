/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeDropdownMenuContentClasses,
  computeDropdownMenuRadioIndicatorClasses,
  computeDropdownMenuRadioItemClasses,
} from './dropdown-menu-default-classes'

describe('dropdown-menu recipe', () => {
  test('draws the panel on the popover surface, outlined by a ring', () => {
    const content = computeDropdownMenuContentClasses()
    expect(content).toContain('bg-popover text-popover-foreground')
    expect(content).toContain('ring-1 ring-foreground/10')
    expect(content).toContain('min-w-32')
  })

  test('leaves room at a radio row end for its check', () => {
    expect(computeDropdownMenuRadioItemClasses()).toContain('pr-8')
    expect(computeDropdownMenuRadioIndicatorClasses()).toContain('absolute right-2')
  })

  test('reads no Sovrium design variable', () => {
    expect(computeDropdownMenuContentClasses()).not.toContain('--sv-')
    expect(computeDropdownMenuRadioItemClasses()).not.toContain('--sv-')
  })
})
