/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  REGION_ATTRIBUTE,
  regionIdOf,
  regionsConcerned,
  stampRegions,
  type RegionRules,
} from './region-read-sets-service'

type Node = Readonly<Record<string, unknown>>

const bindingOf = (node: Node): Node | undefined =>
  typeof node['dataSource'] === 'object' && node['dataSource'] !== null
    ? (node['dataSource'] as Node)
    : undefined

/** A list is drawn by the server; any binding reads its table, or something not known. */
const RULES: RegionRules = {
  isRegion: (node) => node['type'] === 'list' && bindingOf(node) !== undefined,
  readsOf: (node) => {
    const binding = bindingOf(node)
    if (binding === undefined) return undefined
    return typeof binding['table'] === 'string' ? [binding['table']] : 'unknown'
  },
}

const list = (table: string, children: readonly unknown[] = []): Node => ({
  type: 'list',
  dataSource: { table },
  children,
})

const stampOf = (node: unknown): unknown =>
  ((node as Node)['props'] as Node | undefined)?.[REGION_ATTRIBUTE]

describe('regionIdOf', () => {
  test('16 base64url characters', () => {
    expect(regionIdOf('/desk', [2], list('projects'))).toMatch(/^[A-Za-z0-9_-]{16}$/)
  })

  test('the same across two compilations of the same config', () => {
    expect(regionIdOf('/desk', [2], list('projects'))).toBe(
      regionIdOf('/desk', [2], list('projects'))
    )
  })

  test('another id when the config, the place or the page changes', () => {
    const id = regionIdOf('/desk', [2], list('projects'))
    expect(regionIdOf('/desk', [2], list('suppliers'))).not.toBe(id)
    expect(regionIdOf('/desk', [3], list('projects'))).not.toBe(id)
    expect(regionIdOf('/quick', [2], list('projects'))).not.toBe(id)
  })

  test('names nothing of what it is made from', () => {
    const id = regionIdOf('/desk', [0], list('projects')).toLowerCase()
    expect(id).not.toContain('projects')
    expect(id).not.toContain('desk')
  })
})

describe('stampRegions', () => {
  test('the bound component is the region, never the container around it', () => {
    const page = [
      { type: 'text', content: 'Desk' },
      { type: 'container', children: [list('projects'), { type: 'button', content: 'Add' }] },
    ]
    const { components, regions } = stampRegions('/desk', page, RULES)
    const container = components[1] as Node
    const [inner, button] = container['children'] as readonly Node[]
    expect(stampOf(container)).toBeUndefined()
    expect(stampOf(button)).toBeUndefined()
    expect(stampOf(inner)).toBe(regions[0]?.id)
    expect(regions).toEqual([
      { id: regionIdOf('/desk', [1, 0], list('projects')), reads: ['projects'] },
    ])
  })

  test('regions do not nest: a bound element inside a region belongs to it', () => {
    const outer = list('projects', [list('tasks'), { type: 'text', content: '$record.name' }])
    const { components, regions } = stampRegions('/desk', [outer], RULES)
    const drawn = components[0] as Node
    expect(regions).toHaveLength(1)
    expect(regions[0]?.reads).toEqual(['projects', 'tasks'])
    expect(stampOf((drawn['children'] as readonly Node[])[0])).toBeUndefined()
  })

  test('a region holding a binding whose reads are not known reads something not known', () => {
    const outer = list('projects', [{ type: 'kpi', dataSource: { system: { endpoint: '/x' } } }])
    expect(stampRegions('/desk', [outer], RULES).regions[0]?.reads).toBeUndefined()
  })

  test('the author’s own props are kept beside the id', () => {
    const page = [{ ...list('projects'), props: { 'data-testid': 'projects-list' } }]
    const drawn = stampRegions('/desk', page, RULES).components[0] as Node
    expect((drawn['props'] as Node)['data-testid']).toBe('projects-list')
  })

  test('a page holding no region comes back as it was', () => {
    const page = [{ type: 'text', content: 'Hello' }, 'plain text']
    expect(stampRegions('/desk', page, RULES).components).toBe(page)
  })

  test('two identical components at two places are two regions', () => {
    const { regions } = stampRegions('/quick', [list('projects'), list('projects')], RULES)
    expect(new Set(regions.map((region) => region.id)).size).toBe(2)
  })
})

describe('regionsConcerned', () => {
  const regions = [
    { id: 'aaaaaaaaaaaaaaaa', reads: ['projects'] },
    { id: 'bbbbbbbbbbbbbbbb', reads: ['suppliers', 'cities'] },
    { id: 'cccccccccccccccc', reads: undefined },
  ]

  test('the regions reading a written table, and every region whose reads are not known', () => {
    expect(regionsConcerned(regions, { tables: ['Projects'], ids: [] }).ids).toEqual([
      'aaaaaaaaaaaaaaaa',
      'cccccccccccccccc',
    ])
  })

  test('with no table asked, a region whose reads are not known is not concerned', () => {
    expect(regionsConcerned(regions, { tables: [], ids: [] })).toEqual({ ids: [], missing: [] })
    expect(regionsConcerned(regions, { tables: [], ids: ['aaaaaaaaaaaaaaaa'] }).ids).toEqual([
      'aaaaaaaaaaaaaaaa',
    ])
  })

  test('a table no region reads is ignored', () => {
    expect(regionsConcerned(regions.slice(0, 2), { tables: ['invoices'], ids: [] })).toEqual({
      ids: [],
      missing: [],
    })
  })

  test('a region asked for by its id, once even when a table names it too', () => {
    expect(
      regionsConcerned(regions, { tables: ['cities'], ids: ['bbbbbbbbbbbbbbbb'] }).ids
    ).toEqual(['bbbbbbbbbbbbbbbb', 'cccccccccccccccc'])
  })

  test('an id the page does not compile is missing', () => {
    expect(regionsConcerned(regions, { tables: [], ids: ['zzzzzzzzzzzzzzzz'] })).toEqual({
      ids: [],
      missing: ['zzzzzzzzzzzzzzzz'],
    })
  })
})
