/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeContextMenuTriggerClasses,
  computeTocItemIndentClasses,
  computeTocLinkClasses,
  computeTocListClasses,
} from './navigation-default-classes'

describe('navigation-default-classes', () => {
  test('a toc link reads in the muted foreground and lifts to the foreground', () => {
    const out = computeTocLinkClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('hover:text-foreground')
    expect(out).toContain('data-[active=true]:text-foreground')
  })

  test('the toc list stacks its links at the small size', () => {
    const list = computeTocListClasses().split(' ')
    for (const cls of ['flex', 'flex-col', 'gap-2', 'text-sm']) expect(list).toContain(cls)
  })

  test('a deeper heading is indented under the one above it', () => {
    expect(computeTocItemIndentClasses(1)).toBe('')
    expect(computeTocItemIndentClasses(2)).toBe('')
    expect(computeTocItemIndentClasses(3)).toBe('pl-3')
    expect(computeTocItemIndentClasses(4)).toBe('pl-6')
    expect(computeTocItemIndentClasses(9)).toBe('pl-12')
  })

  test('the toc reads no --sv-* hook', () => {
    for (const classes of [computeTocLinkClasses(), computeTocListClasses()])
      expect(classes).not.toContain('--sv-')
  })

  test('a context-menu region refuses text selection, under the author class', () => {
    expect(computeContextMenuTriggerClasses()).toBe('select-none')
    expect(computeContextMenuTriggerClasses('rounded-lg border p-6')).toBe(
      'select-none rounded-lg border p-6'
    )
  })
})
