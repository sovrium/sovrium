/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withMenuPrintButtons } from './menu-print-buttons'
import type { Page } from '@/domain/models/app/pages'

/** The id the page's `index`-th print row presses. */
const menuPrintButtonId = (index: number): string => `sovrium-menu-print-${index}`

const components = (nodes: readonly unknown[]) => nodes as unknown as Page['components']

describe('withMenuPrintButtons', () => {
  test('a page with no print row is returned by reference', () => {
    const page = components([
      {
        type: 'dropdown-menu',
        menuItems: [{ label: 'Help', action: { type: 'toast', message: 'Hi' } }],
      },
    ])
    expect(withMenuPrintButtons(page)).toBe(page)
  })

  test('a print row presses a hidden print button carrying its paper', () => {
    const row = { label: 'Print summary', action: { type: 'print', paper: 'a3' } }
    const out = withMenuPrintButtons(
      components([{ type: 'container', children: [{ type: 'dropdown-menu', menuItems: [row] }] }])
    ) as readonly Record<string, unknown>[]
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual({
      type: 'container',
      children: [
        {
          type: 'dropdown-menu',
          menuItems: [
            {
              label: 'Print summary',
              action: { type: 'print', paper: 'a3', trigger: menuPrintButtonId(1) },
            },
          ],
        },
      ],
    })
    expect(out[1]).toEqual({
      type: 'button',
      content: 'Print summary',
      action: { type: 'print', paper: 'a3' },
      props: { id: menuPrintButtonId(1), hidden: true },
    })
  })

  test('no row is ever turned into an import', () => {
    const out = withMenuPrintButtons(
      components([
        { type: 'dropdown-menu', menuItems: [{ label: 'P', action: { type: 'print' } }] },
      ])
    )
    expect(JSON.stringify(out)).not.toContain('openImport')
  })

  test('each print row has its own button, in page order, and other nodes keep their identity', () => {
    const heading = { type: 'text', content: 'Report' }
    const out = withMenuPrintButtons(
      components([
        heading,
        { type: 'context-menu', menuItems: [{ label: 'A', action: { type: 'print' } }] },
        {
          type: 'dropdown-menu',
          menuItems: [{ label: 'B', action: { type: 'print', margins: 'wide' } }],
        },
      ])
    ) as readonly Record<string, unknown>[]
    expect(out[0]).toBe(heading)
    expect(out.slice(3).map((button) => (button['props'] as { id: string }).id)).toEqual([
      menuPrintButtonId(1),
      menuPrintButtonId(2),
    ])
  })

  test('a menubar or a sub-menu row is not pointed: nothing there runs a print', () => {
    const page = components([
      {
        type: 'menubar',
        menus: [{ label: 'File', items: [{ label: 'Print', action: { type: 'print' } }] }],
      },
    ])
    expect(withMenuPrintButtons(page)).toBe(page)
  })
})
