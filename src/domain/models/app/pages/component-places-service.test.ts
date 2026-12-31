/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ownFieldsOf,
  pageChildLists,
  placesBesideChildrenOf,
  referencedTemplateName,
  renderedChildLists,
  rewritePlaces,
} from './component-places-service'

const held = { type: 'text', content: 'Held' }

/** One node per place a component keeps others in, holding `entry` there. */
const PLACES: readonly (readonly [
  string,
  (entry: unknown) => Readonly<Record<string, unknown>>,
])[] = [
  ['children', (entry) => ({ type: 'container', children: [entry] })],
  ['footer', (entry) => ({ type: 'card', footer: [entry] })],
  ['action', (entry) => ({ type: 'card', action: entry })],
  ['media', (entry) => ({ type: 'item', media: entry })],
  ['header', (entry) => ({ type: 'item', header: [entry] })],
  ['actions', (entry) => ({ type: 'item', actions: [entry] })],
  ['footer', (entry) => ({ type: 'sheet', footer: [entry] })],
  ['footer', (entry) => ({ type: 'dialog', footer: [entry] })],
  ['galleryCard.children', (entry) => ({ type: 'gallery', galleryCard: { children: [entry] } })],
  [
    'galleryCard.hoverOverlay.children',
    (entry) => ({ type: 'gallery', galleryCard: { hoverOverlay: { children: [entry] } } }),
  ],
  ['galleryCard.children', (entry) => ({ type: 'carousel', galleryCard: { children: [entry] } })],
  ['card.children', (entry) => ({ type: 'kanban', card: { children: [entry] } })],
  ['component', (entry) => ({ type: 'specimen', component: entry })],
  ['slots.trail', (entry) => ({ component: 'shell', slots: { trail: [entry] } })],
  [
    'responsive.md.children',
    (entry) => ({ type: 'container', responsive: { md: { children: [entry] } } }),
  ],
]

const pathsOf = (node: Readonly<Record<string, unknown>>) =>
  node['children'] === undefined ? placesBesideChildrenOf(node) : [['children']]

describe('the places a component keeps others in', () => {
  test.each(PLACES)(
    "%s is drawn, is not the node's own, and is rewritten where it stands",
    (place, nodeWith) => {
      const node = nodeWith(held)
      expect(renderedChildLists(node)).toEqual([[held]])
      expect(JSON.stringify(ownFieldsOf(node))).not.toContain('Held')
      expect(pathsOf(node).map((path) => path.join('.'))).toEqual([place])
      const other = { type: 'text', content: 'Other' }
      expect(rewritePlaces(node, pathsOf(node), () => [other])).toEqual(nodeWith(other))
    }
  )

  test.each(PLACES)('%s comes back as the same node when nothing changed', (_, nodeWith) => {
    const node = nodeWith(held)
    expect(rewritePlaces(node, pathsOf(node), (entries) => [...entries])).toBe(node)
  })

  test('a place holding one component comes back undefined once dropped', () => {
    const node = { type: 'card', action: held }
    expect(rewritePlaces(node, [['action']], () => []).action as unknown).toBeUndefined()
  })
})

describe("what is a node's own", () => {
  test('a menu item, a row action and an empty state stay on the node', () => {
    const node = {
      type: 'table',
      menuItems: [{ label: 'More', children: [{ label: 'Close the day' }] }],
      columns: [{ type: 'actions', actions: [{ label: 'Chase' }] }],
      emptyState: { action: { type: 'automation', name: 'restock' } },
    }
    expect(renderedChildLists(node)).toEqual([])
    expect(ownFieldsOf(node)).toBe(node)
  })

  test('a slot key means nothing on a type that declares no such slot', () => {
    expect(renderedChildLists({ type: 'container', footer: [held] })).toEqual([])
    expect(renderedChildLists({ type: 'gallery', card: { children: [held] } })).toEqual([])
  })

  test('a slot marker is not a list', () => {
    expect(renderedChildLists({ type: 'container', children: '$children' })).toEqual([])
  })
})

describe('referencedTemplateName', () => {
  test("reads both spellings, and never a specimen's subject", () => {
    expect(referencedTemplateName({ $ref: 'cta' })).toBe('cta')
    expect(referencedTemplateName({ component: 'cta' })).toBe('cta')
    expect(referencedTemplateName({ type: 'specimen', component: held })).toBeUndefined()
  })
})

describe('pageChildLists', () => {
  test('lists every place but the card a type draws once per record', () => {
    expect(pageChildLists({ type: 'dialog', children: [held], footer: [held] })).toEqual([
      [held],
      [held],
    ])
    const card = { children: [held] }
    expect(pageChildLists({ type: 'gallery', galleryCard: card })).toEqual([])
    expect(pageChildLists({ type: 'kanban', card })).toEqual([])
    expect(pageChildLists({ type: 'specimen', component: held })).toEqual([[held]])
  })
})
