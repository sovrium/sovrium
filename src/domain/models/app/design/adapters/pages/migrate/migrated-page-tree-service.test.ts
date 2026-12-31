/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  allMigratedNodes,
  migratedPageStructure,
  pageCollisionRefusal,
  withMigratedKeys,
} from './migrated-page-tree-service'

interface Node {
  readonly type: string
  readonly key?: string
  readonly content?: string
  readonly children?: readonly Node[]
}

const TREE: readonly Node[] = [
  { type: 'section', children: [{ type: 'text', content: 'A' }, { type: 'button' }] },
  { type: 'text', content: 'B' },
]

describe('withMigratedKeys', () => {
  test('keys every node `<type>-<n>` depth first, every other field kept', () => {
    expect(withMigratedKeys(TREE)).toEqual([
      {
        type: 'section',
        key: 'section-1',
        children: [
          { type: 'text', key: 'text-1', content: 'A' },
          { type: 'button', key: 'button-1' },
        ],
      },
      { type: 'text', key: 'text-2', content: 'B' },
    ])
  })

  test('keys a hundred thousand siblings in linear time', () => {
    const many = Array.from({ length: 100_000 }, (): Node => ({ type: 'text' }))
    expect(withMigratedKeys(many).at(-1)?.key).toBe('text-100000')
  })
})

describe('migratedPageStructure', () => {
  test('counts the nodes, the depth and each type of a page', () => {
    expect(allMigratedNodes(TREE)).toHaveLength(4)
    expect(migratedPageStructure('home', TREE)).toEqual({
      page: 'home',
      nodes: 4,
      depth: 2,
      types: { section: 1, text: 2, button: 1 },
    })
  })

  test('counts a type named like an object property as any other', () => {
    expect(migratedPageStructure('p', [{ type: 'constructor' }]).types).toEqual({ constructor: 1 })
  })
})

describe('pageCollisionRefusal', () => {
  const existing = [{ name: 'home', path: '/' }]

  test('refuses a page whose name, then whose path, the config already holds', () => {
    expect(pageCollisionRefusal({ name: 'home', path: '/x' }, existing)?.reason).toBe(
      'page-name-collision'
    )
    expect(pageCollisionRefusal({ name: 'x', path: '/' }, existing)?.reason).toBe(
      'page-path-collision'
    )
    expect(pageCollisionRefusal({ name: 'x', path: '/x' }, existing)).toBeUndefined()
  })
})
