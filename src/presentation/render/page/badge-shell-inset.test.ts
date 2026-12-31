/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  closesWithBadge,
  findShellInset,
  markShellInsetForBadge,
  placeFooterBadge,
} from './badge-shell-inset'

const box = (className: string, children: readonly unknown[] = []) => ({
  type: 'container',
  props: { className },
  children,
})

describe('findShellInset', () => {
  test('finds the scrolling inset of a window-high shell', () => {
    const inset = box('flex min-w-0 flex-1 flex-col overflow-y-auto', [box('h-[2000px]')])
    const shell = box('flex h-screen overflow-hidden max-md:flex-col', [box('w-56'), inset])
    expect(findShellInset([shell])).toBe(inset)
  })

  test('prefers the growing scroller when the sidebar scrolls too', () => {
    const sidebar = box('w-56 overflow-y-auto')
    const inset = box('flex-1 overflow-y-auto')
    expect(findShellInset([box('flex h-dvh overflow-hidden', [inset, sidebar])])).toBe(inset)
  })

  test('takes the outermost scroller, not one nested inside it', () => {
    const inset = box('overflow-auto', [box('overflow-y-auto')])
    expect(findShellInset([box('h-screen overflow-hidden', [inset])])).toBe(inset)
  })

  test('finds nothing on a page that is no window-high shell', () => {
    expect(findShellInset([box('min-h-screen', [box('overflow-y-auto')])])).toBeUndefined()
    expect(findShellInset([box('h-screen', [box('overflow-y-auto')])])).toBeUndefined()
    expect(findShellInset([box('max-md:h-screen overflow-hidden')])).toBeUndefined()
    expect(findShellInset([box('h-screen overflow-hidden', [box('flex-1')])])).toBeUndefined()
    expect(findShellInset(['text', { $ref: 'shell' }])).toBeUndefined()
  })
})

describe('markShellInsetForBadge', () => {
  test('marks the inset alone, leaving the authored components untouched', () => {
    const inset = box('flex-1 overflow-y-auto')
    const sidebar = box('w-56')
    const components = [box('h-screen overflow-hidden', [sidebar, inset])]
    const marked = markShellInsetForBadge(components) as readonly {
      readonly children: readonly unknown[]
    }[]
    expect(closesWithBadge(marked[0]?.children[1])).toBe(true)
    expect(closesWithBadge(marked[0]?.children[0])).toBe(false)
    expect(closesWithBadge(inset)).toBe(false)
  })

  test('answers undefined when the page is no shell', () => {
    expect(markShellInsetForBadge([box('p-4')])).toBeUndefined()
  })
})

describe('placeFooterBadge', () => {
  const shellPage = { components: [box('h-screen overflow-hidden', [box('overflow-y-auto')])] }

  test('moves a footer badge into the inset of a shell page', () => {
    const placed = placeFooterBadge(shellPage, 'footer')
    expect(placed.badgePlacement).toBeUndefined()
    expect(placed.page).not.toBe(shellPage)
  })

  test('leaves a floating badge, and a page with no shell, as they are', () => {
    expect(placeFooterBadge(shellPage, 'floating')).toEqual({
      page: shellPage,
      badgePlacement: 'floating',
    })
    const plain = { components: [box('p-4')] }
    expect(placeFooterBadge(plain, 'footer')).toEqual({ page: plain, badgePlacement: 'footer' })
    expect(placeFooterBadge(plain, undefined).badgePlacement).toBeUndefined()
  })
})
