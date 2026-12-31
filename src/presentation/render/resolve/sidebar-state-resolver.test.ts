/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveSidebarState } from './sidebar-state-resolver'
import type { Page } from '@/domain/models/app/pages'

const page = (sidebar: Record<string, unknown>): Page =>
  ({
    name: 'inbox',
    path: '/inbox',
    components: [{ type: 'container', children: [{ type: 'sidebar', ...sidebar }] }],
  }) as unknown as Page

const sidebarOf = (resolved: Page) =>
  (resolved.components?.[0] as { readonly children: readonly Record<string, unknown>[] })
    .children[0]

describe('resolveSidebarState', () => {
  test('stamps a folding sidebar collapsed when the cookie says so, nested in a container', () => {
    const resolved = resolveSidebarState(page({ collapsible: 'icon' }), { sidebar_state: 'false' })
    expect(sidebarOf(resolved)?.['_collapsed']).toBe(true)
  })

  test('every folding sidebar remembers its fold, offcanvas included', () => {
    const offcanvas = resolveSidebarState(page({ collapsible: 'offcanvas' }), {
      sidebar_state: 'false',
    })
    expect(sidebarOf(offcanvas)?.['_collapsed']).toBe(true)
  })

  test('leaves a sidebar that does not fold as written', () => {
    const fixed = resolveSidebarState(page({}), { sidebar_state: 'false' })
    expect(sidebarOf(fixed)?.['_collapsed']).toBeUndefined()
  })

  test('returns the page untouched without the cookie', () => {
    const original = page({ collapsible: 'icon' })
    expect(resolveSidebarState(original, {})).toBe(original)
  })
})

const sidebars = (resolved: Page): readonly Record<string, unknown>[] => {
  const root = resolved.components?.[0] as { readonly children: readonly Record<string, unknown>[] }
  const content = root.children[1] as { readonly children: readonly Record<string, unknown>[] }
  return [root.children[0] ?? {}, content.children[0] ?? {}]
}

describe('resolveSidebarState — corner slots of shell drawers', () => {
  const drawer = { below: 'md' }
  const twoSidebars = (second: Record<string, unknown>): Page =>
    ({
      name: 'handbook',
      path: '/handbook',
      components: [
        {
          type: 'flex',
          children: [
            { type: 'sidebar', collapsible: 'icon', drawer },
            { type: 'container', children: [{ type: 'sidebar', drawer, ...second }] },
          ],
        },
      ],
    }) as unknown as Page

  test('numbers a second shell drawer on the same side, in document order', () => {
    const [first, second] = sidebars(resolveSidebarState(twoSidebars({ collapsible: 'icon' }), {}))
    expect(first?.['_drawerSlot']).toBeUndefined()
    expect(second?.['_drawerSlot']).toBe(1)
  })

  test('counts each side apart, and a sidebar that is not a shell takes no corner', () => {
    const right = sidebars(resolveSidebarState(twoSidebars({ side: 'right' }), {}))
    expect(right[1]?.['_drawerSlot']).toBeUndefined()
    const inline = twoSidebars({})
    expect(resolveSidebarState(inline, {})).toBe(inline)
  })
})
