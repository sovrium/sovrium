/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeTreeChevronClasses,
  computeTreeCountClasses,
  computeTreeItemButtonClasses,
  computeTreeSubClasses,
} from './tree-default-classes'

describe('tree recipes', () => {
  test('paints a hovered or selected row on the accent surface', () => {
    const row = computeTreeItemButtonClasses()
    expect(row).toContain('hover:bg-accent')
    expect(row).toContain('data-[active=true]:bg-accent')
    expect(row).not.toContain('sidebar-accent')
  })

  test('turns the chevron a quarter only while open', () => {
    expect(computeTreeChevronClasses(true)).toContain('rotate-90')
    expect(computeTreeChevronClasses(false)).not.toContain('rotate-90')
  })

  test('rules the sub-menu on the left in the border colour', () => {
    expect(computeTreeSubClasses()).toContain('border-l border-border')
  })

  test('sets the count in the mono face on the sidebar badge recipe', () => {
    expect(computeTreeCountClasses()).toContain('tabular-nums')
    expect(computeTreeCountClasses()).toContain('font-mono')
  })
})
