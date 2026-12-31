/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { labelsFollowingChildren, pruneNodes } from './component-prune-service'

const kept = { type: 'text', content: 'Kept' }
const dropped = { type: 'text', content: 'Dropped' }
const rule = {
  keep: (node: unknown) => (node as { readonly content?: unknown }).content !== 'Dropped',
}
const both = [kept, dropped]

const reshape = (node: object) =>
  'columns' in node ? { ...node, columns: [], children: [dropped] } : node

const enters = (node: object) => !('dataSource' in node)

describe('pruneNodes', () => {
  test.each([
    ['children', { type: 'container', children: both }],
    ['a footer', { type: 'card', footer: both }],
    ["an item's actions", { type: 'item', actions: both }],
    ["a gallery's card", { type: 'gallery', galleryCard: { children: both } }],
    ["a board's card", { type: 'kanban', card: { children: both } }],
    ['a breakpoint', { type: 'container', responsive: { md: { children: both } } }],
    [
      'a container in a footer',
      { type: 'dialog', footer: [{ type: 'container', children: both }] },
    ],
  ])('drops what the rule refuses in %s, and keeps the rest', (_, node) => {
    const left = JSON.stringify(pruneNodes([node], rule))
    expect(left).toContain('Kept')
    expect(left).not.toContain('Dropped')
  })

  test('drops the one component a place holds', () => {
    expect(JSON.stringify(pruneNodes([{ type: 'item', media: dropped }], rule))).toBe(
      '[{"type":"item"}]'
    )
  })

  test('drops a node with everything it holds, and returns an untouched one by reference', () => {
    const card = { type: 'card', footer: [kept] }
    expect(pruneNodes([{ ...dropped, footer: [kept] }, card], rule)).toEqual([card])
    expect(pruneNodes([card], rule)[0]).toBe(card)
  })

  test('reshapes a surviving node before walking it', () => {
    expect(pruneNodes([{ type: 'table', columns: [1] }], { ...rule, reshape })).toEqual([
      { type: 'table', columns: [], children: [] },
    ])
  })

  test('walks into a surviving node only where the rule enters it', () => {
    const own = { type: 'card', dataSource: {}, children: [dropped] }
    expect(
      pruneNodes([own, { type: 'card', children: [own, dropped] }], { ...rule, enters })
    ).toEqual([own, { type: 'card', children: [own] }])
  })

  test('leaves a placement of a template and a string as they are', () => {
    const placement = { component: 'shell', children: [dropped] }
    expect(pruneNodes([placement, 'text'], rule)).toEqual([placement, 'text'])
  })
})

describe('labelsFollowingChildren', () => {
  test('drops the label of a dropped tab, and leaves out a list of another length', () => {
    const tabs = { type: 'tabs', panels: ['First', 'Second'], children: both }
    expect(pruneNodes([tabs], rule)).toEqual([
      { type: 'tabs', panels: ['First'], children: [kept] },
    ])
    expect(labelsFollowingChildren({ type: 'tabs', panels: ['First'] }, both, rule.keep)).toEqual(
      {}
    )
  })
})
