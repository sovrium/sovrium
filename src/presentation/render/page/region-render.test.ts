/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REGION_ATTRIBUTE } from '@/domain/models/app/pages/data-plan/region-read-sets-service'
import { pageWithRegions } from './region-render'
import type { PageRegion } from '@/application/ports/services/page-regions'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

type Node = Readonly<Record<string, unknown>>

const list = (table: string): Node => ({
  type: 'list',
  dataSource: { table },
  children: [{ type: 'text', content: '$record.name' }],
})

const app = {
  name: 'workshop',
  tables: [
    { id: 1, name: 'projects', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    { id: 2, name: 'suppliers', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
  ],
} as unknown as App

const page = {
  name: 'desk',
  path: '/desk',
  components: [
    { type: 'text', content: 'Desk' },
    { type: 'container', children: [list('projects'), { type: 'button', content: 'Add' }] },
    list('suppliers'),
    { type: 'table', dataSource: { table: 'projects' } },
    { type: 'form', dataSource: { table: 'projects', mode: 'single' } },
  ],
} as unknown as Page

const stampOf = (node: unknown): unknown =>
  ((node as Node)['props'] as Node | undefined)?.[REGION_ATTRIBUTE]

const componentsOf = (drawn: Page): readonly Node[] => drawn.components as unknown as Node[]

describe('the regions of a page', () => {
  test('each component the server draws rows for is stamped; an island and a record form are not', () => {
    const { page: stamped } = pageWithRegions(page, app, { mounted: false })
    const [, container, suppliers, grid, form] = componentsOf(stamped)
    expect(stampOf((container?.['children'] as readonly Node[])[0])).toMatch(/^[\w-]{16}$/)
    expect(stampOf(suppliers)).toMatch(/^[\w-]{16}$/)
    expect(stampOf(container)).toBeUndefined()
    expect(stampOf(grid)).toBeUndefined()
    expect(stampOf(form)).toBeUndefined()
  })

  test('a conversation frame is no region: its island draws it again with the opened read position', () => {
    const framed = {
      ...page,
      components: [
        {
          type: 'message-scroller',
          dataSource: { table: 'projects' },
          children: [{ type: 'text', content: '$record.name' }],
        },
        list('suppliers'),
      ],
    } as unknown as Page
    const [frame, suppliers] = componentsOf(pageWithRegions(framed, app, { mounted: false }).page)
    expect(stampOf(frame)).toBeUndefined()
    expect(stampOf(suppliers)).toMatch(/^[\w-]{16}$/)
  })

  test('a console mounted on the app draws no region', () => {
    expect(pageWithRegions(page, app, { mounted: true }).page).toBe(page)
  })

  test('the request is told what each region reads, and nothing of it is drawn', () => {
    const told: PageRegion[] = []
    const { page: stamped } = pageWithRegions(page, app, {
      mounted: false,
      regions: { only: (compiled) => void told.push(...compiled) },
    })
    expect(told.map((region) => region.reads)).toEqual([['projects'], ['suppliers']])
    expect(JSON.stringify(stamped)).not.toContain('"reads"')
  })

  test("a list joining the reader's own rows reads their table too: her tick redraws it", () => {
    const told: PageRegion[] = []
    const ticked = {
      ...page,
      components: [
        {
          ...list('projects'),
          dataSource: {
            table: 'projects',
            mine: { table: 'suppliers', link: 'project', user: 'member', as: 'ticked' },
          },
        },
      ],
    } as unknown as Page
    pageWithRegions(ticked, app, {
      mounted: false,
      regions: { only: (compiled) => void told.push(...compiled) },
    })
    expect(told.map((region) => region.reads)).toEqual([['projects', 'suppliers']])
  })

  test('the regions asked alone: everything else is hollow, each kept where it stands', () => {
    const ids: string[] = []
    const { kept } = pageWithRegions(page, app, {
      mounted: false,
      regions: {
        only: (compiled) => {
          ids.push(...compiled.map((region) => region.id))
          return new Set(ids.slice(0, 1))
        },
      },
    })
    const stamped = pageWithRegions(page, app, { mounted: false }).page
    const [text, container, suppliers, grid, form] = componentsOf(kept(stamped))
    const hollow = { type: 'container' }
    expect(text).toEqual(hollow)
    expect(suppliers).toEqual(hollow)
    expect(grid).toEqual(hollow)
    // The container holding the region keeps it at its place, its sibling hollow.
    const [inner, button] = container?.['children'] as readonly Node[]
    expect(stampOf(inner)).toBe(ids[0])
    expect(button).toEqual(hollow)
    // A component that can decide the answer's status is drawn as on the whole page.
    expect(form?.['type']).toBe('form')
  })

  test('a page drawn whole is left as it was bound', () => {
    const { kept, page: stamped } = pageWithRegions(page, app, { mounted: false })
    expect(kept(stamped)).toBe(stamped)
  })
})
