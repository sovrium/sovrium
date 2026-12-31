/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computePaginationEdgeClasses,
  computePaginationLinkClasses,
  PAGINATION_CLASSES,
  PAGINATION_CONTENT_CLASSES,
  PAGINATION_ELLIPSIS_CLASSES,
} from './pagination-default-classes'
import { resolveClasses } from './resolve-classes'

describe('pagination-default-classes', () => {
  test('the current page is an outline square, the others ghost squares', () => {
    const active = computePaginationLinkClasses(true)
    const idle = computePaginationLinkClasses(false)
    expect(active).toContain('border-border')
    expect(active).toContain('bg-background')
    expect(idle).not.toContain('bg-background')
    expect(idle).toContain('hover:bg-muted')
    expect(active).toContain('size-8')
    expect(idle).toContain('size-8')
  })

  test('Previous and Next are ghost buttons padded on their chevron side', () => {
    expect(computePaginationEdgeClasses('start')).toContain('pl-1.5!')
    expect(computePaginationEdgeClasses('end')).toContain('pr-1.5!')
    expect(computePaginationEdgeClasses('start')).toContain('h-8')
  })

  test('a disabled boundary button keeps the disabled affordance', () => {
    expect(computePaginationEdgeClasses('start')).toContain('disabled:opacity-50')
    expect(computePaginationEdgeClasses('start')).toContain('disabled:pointer-events-none')
  })

  test('the gap marker is as large as a page number', () => {
    expect(PAGINATION_ELLIPSIS_CLASSES).toContain('size-8')
  })

  test('an author class layers over the centred row', () => {
    const merged = resolveClasses(PAGINATION_CLASSES, undefined, 'justify-start')
    expect(merged).toContain('justify-start')
    expect(merged).not.toContain('justify-center')
  })

  test('no part reads a --sv-* hook', () => {
    const parts = [
      PAGINATION_CLASSES,
      PAGINATION_CONTENT_CLASSES,
      PAGINATION_ELLIPSIS_CLASSES,
      computePaginationLinkClasses(true),
      computePaginationLinkClasses(false),
      computePaginationEdgeClasses('start'),
      computePaginationEdgeClasses('end'),
    ]
    for (const classes of parts) expect(classes).not.toContain('--sv-')
  })
})
