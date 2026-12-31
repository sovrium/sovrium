/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  jsonPointerOf,
  ownerOf,
  reachableFiles,
  rewriteGraph,
  settleVisits,
  type RefGraph,
} from './ref-write-back'

const hours = { type: 'text', key: 'hours', content: 'Open from 7' }

/** A config with two pages in partials that both include one fragment. */
const graph: RefGraph = {
  root: '/site/app.yaml',
  target: (from, ref) =>
    (
      ({
        '/site/app.yaml ./home.yaml': '/site/home.yaml',
        '/site/app.yaml ./menu.yaml': '/site/menu.yaml',
        '/site/home.yaml ./hours.yaml': '/site/hours.yaml',
        '/site/menu.yaml ./hours.yaml': '/site/hours.yaml',
      }) as Readonly<Record<string, string>>
    )[`${from} ${ref}`] ?? `${from}?${ref}`,
  trees: new Map<string, unknown>([
    [
      '/site/app.yaml',
      { name: 'bakery', pages: [{ $ref: './home.yaml' }, { $ref: './menu.yaml' }] },
    ],
    [
      '/site/home.yaml',
      {
        name: 'home',
        components: [{ type: 'text', key: 'title', content: 'Hi' }, { $ref: './hours.yaml' }],
      },
    ],
    ['/site/menu.yaml', { name: 'menu', components: [{ $ref: './hours.yaml' }] }],
    ['/site/hours.yaml', hours],
  ]),
}

const resolved = {
  name: 'bakery',
  pages: [
    { name: 'home', components: [{ type: 'text', key: 'title', content: 'Hi' }, hours] },
    { name: 'menu', components: [hours] },
  ],
}

const withHours = (home: string, menu: string) => ({
  ...resolved,
  pages: [
    {
      ...resolved.pages[0],
      components: [resolved.pages[0]?.components[0], { ...hours, content: home }],
    },
    { name: 'menu', components: [{ ...hours, content: menu }] },
  ],
})

describe('ownerOf', () => {
  test('names the innermost include holding a position', () => {
    expect(ownerOf(graph, ['pages', 1, 'components', 0, 'content'])).toEqual({
      file: '/site/hours.yaml',
      pointer: ['content'],
    })
  })

  test('gives a missing position to its nearest existing parent', () => {
    expect(ownerOf(graph, ['pages', 0, 'components', 0, 'className'])).toEqual({
      file: '/site/home.yaml',
      pointer: ['components', 0, 'className'],
    })
  })

  test('names the file a whole node is, on request', () => {
    expect(ownerOf(graph, ['pages', 1]).file).toBe('/site/app.yaml')
    expect(ownerOf(graph, ['pages', 1], { whole: true }).file).toBe('/site/menu.yaml')
  })
})

describe('rewriteGraph', () => {
  test('keeps every include and visits the shared file once per place', () => {
    const result = rewriteGraph(graph, resolved, withHours('Open from 8', 'Open from 8'))
    expect(result.tree).toEqual(graph.trees.get('/site/app.yaml'))
    const settled = settleVisits(result.visits, () => true)
    expect(settled.conflicts).toEqual([])
    expect(settled.trees.get('/site/hours.yaml')).toEqual({ ...hours, content: 'Open from 8' })
    expect(settled.trees.get('/site/home.yaml')).toEqual(graph.trees.get('/site/home.yaml'))
  })

  test('refuses a shared file two counted places write two ways, unless one is not counted', () => {
    const result = rewriteGraph(graph, resolved, withHours('Open from 8', 'Open from 7'))
    expect(settleVisits(result.visits, () => true).conflicts.map((c) => c.file)).toEqual([
      '/site/hours.yaml',
    ])
    const homeOnly = settleVisits(result.visits, (position) => position[1] !== 1)
    expect(homeOnly.conflicts).toEqual([])
  })

  test('removes an include from its list without touching the file', () => {
    const next = { ...resolved, pages: [resolved.pages[0], { name: 'menu', components: [] }] }
    const result = rewriteGraph(graph, resolved, next)
    expect(result.dropped).toEqual(['/site/hours.yaml'])
    const menu = result.visits.find((visit) => visit.file === '/site/menu.yaml')
    expect(menu?.tree).toEqual({ name: 'menu', components: [] })
  })

  test('removes a literal beside an include, keeping the include in place', () => {
    const next = { ...resolved, pages: [{ name: 'home', components: [hours] }, resolved.pages[1]] }
    const home = rewriteGraph(graph, resolved, next).visits.find(
      (visit) => visit.file === '/site/home.yaml'
    )
    expect(home?.tree).toEqual({ name: 'home', components: [{ $ref: './hours.yaml' }] })
  })

  test('adds a new key last', () => {
    const next = { ...resolved, description: 'Fresh bread' }
    expect(Object.keys(rewriteGraph(graph, resolved, next).tree as object)).toEqual([
      'name',
      'pages',
      'description',
    ])
  })
})

describe('reachableFiles', () => {
  test('follows includes through the new trees', () => {
    const trees = new Map(graph.trees).set('/site/home.yaml', { name: 'home', components: [] })
    expect(reachableFiles(graph, trees).has('/site/hours.yaml')).toBe(true)
    const none = new Map(trees).set('/site/menu.yaml', { name: 'menu', components: [] })
    expect(reachableFiles(graph, none).has('/site/hours.yaml')).toBe(false)
  })
})

describe('helpers', () => {
  test('jsonPointerOf escapes ~ and /', () => {
    expect(jsonPointerOf(['home.tagline'])).toBe('/home.tagline')
    expect(jsonPointerOf(['a/b', 'c~d', 0])).toBe('/a~1b/c~0d/0')
    expect(jsonPointerOf([])).toBe('')
  })
})
