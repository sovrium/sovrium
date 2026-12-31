/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  drawnNodesById,
  drawnPageOfReading,
  placedDrawnNodes,
  type DrawnPage,
} from './page-drawing'

const PAGE: DrawnPage = {
  page: 'p',
  stamp: [],
  nodes: [
    {
      id: 'p:/components/0',
      type: 'flex',
      children: [{ id: 'p:/components/0/children/0', type: 'text', children: [] }],
    },
    { type: 'button', children: [] },
    { id: 'p:/components/0', type: 'text', children: [] },
  ],
}

describe('placedDrawnNodes', () => {
  test('lists every node depth first, each at a position no other shares', () => {
    expect(placedDrawnNodes(PAGE.nodes).map(({ at }) => at)).toEqual(['0', '0.0', '1', '2'])
  })
})

describe('drawnNodesById', () => {
  test('indexes the tagged nodes, the first layer carrying an id winning', () => {
    const byId = drawnNodesById(PAGE)
    expect([...byId.keys()].toSorted()).toEqual(['p:/components/0', 'p:/components/0/children/0'])
    expect(byId.get('p:/components/0')?.type).toBe('flex')
  })
})

describe('drawnPageOfReading', () => {
  const HASH = '0'.repeat(64)

  test('joins variables, inside digests and set-aside lengths to their node, and puts stray layers back', () => {
    const page = drawnPageOfReading({
      tree: {
        page: 'p',
        nodes: [
          {
            id: 'p:/components/0',
            type: 'flex',
            layout: { gap: { value: '1rem', token: 'spacing.4' } },
            children: [
              { id: 'p:/components/0/children/0', type: 'card', locked: 'template', children: [] },
            ],
          },
          { id: 'p:/new/0', type: 'button', content: 'Go', children: [] },
        ],
      },
      exported: [{ id: 'p:/components/0', contentHash: HASH }],
      variables: { 'p:/components/0/children/0': { value: '19' } },
      drawings: { 'p:/components/0/children/0': '[]' },
      offScale: [
        { node: 'p:/components/0', property: 'layout.padding', value: '13px' },
        { node: 'p:/components/0', property: 'responsive.md.gap', value: '30px' },
      ],
      notAKitComponent: [{ name: 'Hero', index: 1 }],
    })
    const [row, stray, added] = page.nodes
    expect(row?.layout).toEqual({
      gap: { value: '1rem', token: 'spacing.4' },
      padding: { value: '13px' },
    })
    expect(row?.responsive).toEqual({ md: { gap: { value: '30px' } } })
    expect(row?.children[0]).toMatchObject({ vars: { value: '19' }, inside: '[]' })
    expect(stray).toEqual({ name: 'Hero', children: [] })
    expect(added?.id).toBeUndefined()
    expect(added?.content).toBe('Go')
    expect(page.stamp).toHaveLength(1)
  })
})
