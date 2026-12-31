/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { boundNodesOf, describeNode } from './record-binding-walk'

/** The binding bit of the first node whose `type` matches. */
const boundBitOf = (page: Record<string, unknown>, type: string): boolean | undefined =>
  boundNodesOf(page).find(({ node }) => node['type'] === type)?.boundByAncestor

describe('boundNodesOf', () => {
  test('reports a component under a bound container as bound, and the container as not', () => {
    // PROPER ancestry is the whole point: a container binds its children, never
    // itself. Both halves are asserted, because a walk that returned `true`
    // everywhere would satisfy the first alone.
    const page = {
      components: [
        {
          type: 'list',
          dataSource: { table: 'posts', mode: 'list' },
          children: [{ type: 'text' }],
        },
      ],
    }
    expect(boundBitOf(page, 'text')).toBe(true)
    expect(boundBitOf(page, 'list')).toBe(false)
  })

  test.each(['dataSource', 'collection', 'contentDir'])(
    'a page-level %s binds every component on the page',
    (key) => {
      expect(
        boundBitOf({ [key]: { table: 'posts' }, components: [{ type: 'text' }] }, 'text')
      ).toBe(true)
    }
  )

  test('a page declaring no binding at all binds nothing', () => {
    expect(boundBitOf({ components: [{ type: 'text' }] }, 'text')).toBe(false)
  })

  test('walks `layout` as well as `components`', () => {
    expect(boundBitOf({ layout: [{ type: 'navbar' }], components: [] }, 'navbar')).toBe(false)
  })

  test('does not descend into `dataSource` — it is the binding, not a place to nest', () => {
    // A filter object carrying a `type` key would otherwise be reported as a
    // component, and every rule reading these nodes would name it in an error.
    const nodes = boundNodesOf({
      components: [
        { type: 'list', dataSource: { table: 'posts', filter: [{ type: 'decoy', field: 'a' }] } },
      ],
    })
    expect(nodes.some(({ node }) => node['type'] === 'decoy')).toBe(false)
    expect(nodes.some(({ node }) => node['type'] === 'list')).toBe(true)
  })

  test('does not descend into `action` — its `type` is a discriminant, not a component', () => {
    // `{ type: 'automation' }` is an action DISCRIMINANT, and `describeNode`
    // reads any string `type` as a component name — so walking in would return
    // a button's own action a second time, and family 14 would report one
    // reference twice, the second under an `"automation" component` no author
    // declared.
    const nodes = boundNodesOf({
      components: [
        {
          type: 'button',
          action: { type: 'automation', name: 'escalate', inputData: { id: '$record.id' } },
        },
      ],
    })
    expect(nodes.some(({ node }) => node['type'] === 'automation')).toBe(false)
    expect(nodes.some(({ node }) => node['type'] === 'button')).toBe(true)
  })

  test('says nothing about a page with no components at all', () => {
    expect(boundNodesOf({})).toEqual([])
  })
})

describe('describeNode', () => {
  test('names a node by its type when it has one', () => {
    expect(describeNode({ type: 'specimen' })).toBe('"specimen" component')
  })

  test('falls back to a bare noun when it has none', () => {
    expect(describeNode({ props: {} })).toBe('component')
  })

  test('appends the authored label, or text content, only when asked', () => {
    expect(describeNode({ type: 'button', label: 'Save' })).toBe('"button" component')
    expect(describeNode({ type: 'button', label: 'Save' }, { withLabel: true })).toBe(
      `"button" component 'Save'`
    )
    expect(describeNode({ type: 'button', content: 'Go' }, { withLabel: true })).toBe(
      `"button" component 'Go'`
    )
    expect(describeNode({ type: 'button' }, { withLabel: true })).toBe('"button" component')
  })
})
