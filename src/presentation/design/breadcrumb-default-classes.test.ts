/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BREADCRUMB_ITEM_CLASSES,
  BREADCRUMB_LINK_CLASSES,
  BREADCRUMB_LIST_CLASSES,
  BREADCRUMB_PAGE_CLASSES,
  BREADCRUMB_SEPARATOR_CLASSES,
} from './breadcrumb-default-classes'

describe('breadcrumb-default-classes', () => {
  test('the list carries the muted ink every crumb inherits, and wraps', () => {
    expect(BREADCRUMB_LIST_CLASSES).toContain('flex-wrap')
    // A phone's trail keeps one line, as a header bar has one line.
    expect(BREADCRUMB_LIST_CLASSES).toContain('max-md:flex-nowrap')
    expect(BREADCRUMB_LIST_CLASSES).toContain('text-muted-foreground')
  })

  test('a link lifts to the foreground on hover; the current page is the foreground', () => {
    expect(BREADCRUMB_LINK_CLASSES).toContain('hover:text-foreground')
    expect(BREADCRUMB_PAGE_CLASSES).toContain('text-foreground')
    expect(BREADCRUMB_PAGE_CLASSES).not.toContain('hover:')
  })

  test('every part is a shadcn role utility, never a --sv-* hook', () => {
    const parts = [
      BREADCRUMB_LIST_CLASSES,
      BREADCRUMB_ITEM_CLASSES,
      BREADCRUMB_LINK_CLASSES,
      BREADCRUMB_PAGE_CLASSES,
      BREADCRUMB_SEPARATOR_CLASSES,
    ]
    for (const classes of parts) {
      expect(classes.trim().length).toBeGreaterThan(0)
      expect(classes).not.toContain('--sv-')
    }
  })
})
