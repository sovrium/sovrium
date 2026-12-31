/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drawnAsOf } from './claude-design-canvas-added'
import type { HtmlElementNode } from '@/domain/kernel/sanitize/html-element-tree'

const element = (tag: string, attributes: Record<string, string>): HtmlElementNode => ({
  kind: 'element',
  tag,
  attributes,
  children: [],
})

describe('drawnAsOf', () => {
  test('reads a new text as its element and its class list', () => {
    expect(
      drawnAsOf(element('p', { class: ' text-sm  text-muted-foreground ', 'data-kit': 'text' }))
    ).toEqual({ element: 'p', className: 'text-sm text-muted-foreground' })
  })

  test('reads a new link with the address its data-sovrium-href names', () => {
    expect(
      drawnAsOf(
        element('a', {
          href: '#',
          class: 'underline',
          'data-kit': 'link',
          'data-sovrium-href': '/orders',
        })
      )
    ).toEqual({ element: 'a', className: 'underline', href: '/orders' })
  })

  test('names no element on a mounted component, and no address off a link', () => {
    expect(
      drawnAsOf(element('x-import', { 'data-kit': 'button', 'data-sovrium-href': '/orders' }))
    ).toEqual({})
  })
})
