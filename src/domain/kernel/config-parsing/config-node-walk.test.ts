/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { locatedObjectNodes, mapObjectNodes, objectNodes, stringLeaves } from './config-node-walk'

/** The `type`s of the nodes a walk visits, in visit order. */
const typesOf = (nodes: readonly Readonly<Record<string, unknown>>[]): readonly unknown[] =>
  nodes.flatMap((node) => (node['type'] === undefined ? [] : [node['type']]))

/**
 * One page carrying every node kind a config can hold: nested `children`, a
 * `layout` subtree, a template REFERENCE with `vars`, a card's named slots, a
 * drawer's `related` sections, an array inside an array, and a node shape no
 * rule has ever heard of.
 */
const page = {
  components: [
    {
      type: 'container',
      children: [{ type: 'text', content: '$param.id' }],
    },
    { $ref: 'hero', vars: { title: 'Hi', cta: { type: 'button', label: '$record.name' } } },
    {
      type: 'card',
      header: [{ type: 'heading' }],
      footer: { type: 'badge' },
    },
    { type: 'drawer', related: [{ table: 'tasks', components: [{ type: 'list' }] }] },
    { type: 'grid', rows: [[{ type: 'cell' }]] },
    { type: 'never-seen', somewhere: { deep: { type: 'hidden' } } },
  ],
  layout: { sidebar: { type: 'sidebar', items: [{ type: 'link', href: '/x' }] } },
}

describe('objectNodes', () => {
  test('visits every node kind, depth-first pre-order', () => {
    expect(typesOf(objectNodes([page.components, page.layout]))).toEqual([
      'container',
      'text',
      'button',
      'card',
      'heading',
      'badge',
      'drawer',
      'list',
      'grid',
      'cell',
      'never-seen',
      'hidden',
      'sidebar',
      'link',
    ])
  })

  test('visits a template reference itself and everything in its vars', () => {
    const nodes = objectNodes(page.components[1])
    expect(nodes[0]).toBe(page.components[1])
    expect(nodes.map((node) => Object.keys(node)[0])).toEqual(['$ref', 'title', 'type'])
  })

  test('skips primitives, null and undefined without throwing', () => {
    expect(objectNodes(undefined)).toEqual([])
    expect(objectNodes(null)).toEqual([])
    expect(objectNodes(['a', 1, true, null])).toEqual([])
  })
})

describe('mapObjectNodes', () => {
  test('rewrites every node kind, children before their parent', () => {
    const order: unknown[] = []
    const rewritten = mapObjectNodes(page.components, (node) => {
      if (node['type'] !== undefined) order.push(node['type'])
      return node['type'] === 'list' ? { ...node, stamped: true } : node
    })
    expect(order).toEqual([
      'text',
      'container',
      'button',
      'heading',
      'badge',
      'card',
      'list',
      'drawer',
      'cell',
      'grid',
      'hidden',
      'never-seen',
    ])
    expect(objectNodes(rewritten).filter((node) => node['stamped'] === true)).toHaveLength(1)
  })

  test('hands the rewrite a node whose children are already rewritten', () => {
    const rewritten = mapObjectNodes({ type: 'outer', inner: { type: 'inner' } }, (node) =>
      node['type'] === 'outer' ? { saw: node['inner'] } : { type: 'inner', seen: true }
    )
    expect(rewritten).toEqual({ saw: { type: 'inner', seen: true } })
  })

  test('returns primitives as they are and leaves the input untouched', () => {
    expect(mapObjectNodes('x', () => 'never')).toBe('x')
    expect(mapObjectNodes(null, () => 'never')).toBeNull()
    const input = { a: { b: 1 } }
    mapObjectNodes(input, (node) => ({ ...node, c: 2 }))
    expect(input).toEqual({ a: { b: 1 } })
  })
})

describe('stringLeaves', () => {
  test('reads every string, in arrays and in a reference node alike', () => {
    expect(stringLeaves(page.components)).toEqual(
      expect.arrayContaining(['$param.id', 'hero', 'Hi', '$record.name', 'tasks'])
    )
    expect(stringLeaves('x')).toEqual(['x'])
    expect(stringLeaves(3)).toEqual([])
  })
})

describe('locatedObjectNodes', () => {
  test('names each node by its path from where the walk started', () => {
    const located = locatedObjectNodes({ pages: [page] }, '')
    const paths = located.map((entry) => entry.path)
    expect(paths[0]).toBe('')
    expect(paths).toContain('pages[0].components[0].children[0]')
    expect(paths).toContain('pages[0].components[1].vars.cta')
    expect(paths).toContain('pages[0].components[2].footer')
    expect(paths).toContain('pages[0].components[4].rows[0][0]')
    expect(paths).toContain('pages[0].layout.sidebar.items[0]')
  })

  test('starts under a named root and agrees with objectNodes on order', () => {
    const located = locatedObjectNodes(page.components, 'pages[0].components')
    expect(located[0]?.path).toBe('pages[0].components[0]')
    expect(located.map((entry) => entry.node)).toEqual([...objectNodes(page.components)])
  })
})
