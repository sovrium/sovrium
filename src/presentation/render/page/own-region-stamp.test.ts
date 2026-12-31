/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stampOwnRegion } from './own-region-stamp'
import type { Components } from '@/domain/models/app/components'

const region = (children: readonly unknown[] = []) => ({
  type: 'container',
  element: 'main',
  props: { id: 'main-content', className: 'flex-1' },
  children,
})

const reads = { 'data-reads': 'projects', 'data-record': '201' } as const

describe('a page that draws its own main region', () => {
  test('the region, at any depth, carries what the page reads, its own props kept', () => {
    const page = [
      {
        type: 'container',
        element: 'div',
        children: [{ type: 'text', content: 'Menu' }, region()],
      },
    ]
    const { pageComponents } = stampOwnRegion(page, undefined, reads)
    const shell = pageComponents[0] as { readonly children: readonly unknown[] }
    expect(shell.children[1]).toEqual({
      ...region(),
      props: { id: 'main-content', className: 'flex-1', ...reads },
    })
    expect(shell.children[0]).toEqual({ type: 'text', content: 'Menu' })
  })

  test('a region placed through a template is stamped in the template', () => {
    const templates = [{ name: 'shell', ...region() }] as unknown as Components
    const { components } = stampOwnRegion([{ component: 'shell' }], templates, reads)
    expect((components?.[0] as { readonly props: unknown }).props).toEqual({
      id: 'main-content',
      className: 'flex-1',
      ...reads,
    })
  })

  test('a page reading no record of its own is left exactly as it was', () => {
    const page = [region()]
    const templates = [] as unknown as Components
    const stamped = stampOwnRegion(page, templates, {
      'data-reads': undefined,
      'data-record': undefined,
    })
    expect(stamped.pageComponents).toBe(page)
    expect(stamped.components).toBe(templates)
  })

  test('without a record id only the table is named, and no other main is touched', () => {
    const other = { type: 'container', element: 'main', props: { id: 'elsewhere' } }
    const { pageComponents } = stampOwnRegion([other, region()], undefined, {
      'data-reads': 'projects',
      'data-record': undefined,
    })
    expect(pageComponents[0]).toBe(other)
    expect((pageComponents[1] as { readonly props: unknown }).props).toEqual({
      id: 'main-content',
      className: 'flex-1',
      'data-reads': 'projects',
    })
  })
})
