/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeSheetClosePositionClasses,
  computeSheetContentClasses,
  computeSheetHeaderClasses,
  computeSheetTitleClasses,
} from './sheet-default-classes'

describe('sheet-default-classes (shadcn/ui sheet)', () => {
  test('each side anchors to its edge and draws the one border facing the page', () => {
    const content = computeSheetContentClasses()
    expect(content).toContain('data-[side=right]:right-0')
    expect(content).toContain('data-[side=right]:border-l')
    expect(content).toContain('data-[side=left]:border-r')
    expect(content).toContain('data-[side=top]:border-b')
    expect(content).toContain('data-[side=bottom]:border-t')
  })

  test('the sheet enters with a short slide and a fade', () => {
    const content = computeSheetContentClasses()
    expect(content).toContain('data-[side=right]:data-starting-style:translate-x-[2.5rem]')
    expect(content).toContain('data-starting-style:opacity-0')
  })

  test('the header draws no divider', () => {
    expect(computeSheetHeaderClasses()).toBe('flex flex-col gap-0.5 p-4')
    expect(computeSheetTitleClasses()).toContain('font-medium')
    expect(computeSheetClosePositionClasses()).toBe('top-3 right-3')
  })
})
