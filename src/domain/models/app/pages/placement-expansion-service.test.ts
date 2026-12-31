/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drawnItems, withoutDataComponents } from './placement-expansion-service'

const press = (name: string) => ({ type: 'button', action: { type: 'automation', name } })
const drawn = (items: readonly unknown[], templates: readonly unknown[] = []) =>
  JSON.stringify(drawnItems(items, templates))

describe('drawnItems', () => {
  test('replaces a placement wherever a component keeps it, in both spellings', () => {
    const templates = [{ name: 'cta', type: 'container', children: [press('restock')] }]
    for (const host of [
      { $ref: 'cta' },
      { type: 'container', children: [{ component: 'cta' }] },
      { type: 'card', footer: [{ component: 'cta' }] },
      { type: 'item', media: { component: 'cta' } },
      { type: 'gallery', galleryCard: { children: [{ component: 'cta' }] } },
    ]) {
      expect(drawn([host], templates)).toContain('restock')
    }
  })

  test('draws the default slot and each named slot where the template marks it', () => {
    const shell = {
      name: 'shell',
      type: 'flex',
      children: [
        { type: 'container', key: 'body', children: '$children' },
        { type: 'container', key: 'trail', children: '$slots.trail' },
        { type: 'container', key: 'aside', children: '$slots.aside' },
      ],
    }
    const [node] = drawnItems(
      [{ component: 'shell', children: ['Body'], slots: { trail: ['Trail'] } }],
      [shell]
    )
    expect(node).toMatchObject({
      children: [
        { key: 'body', children: ['Body'] },
        { key: 'trail', children: ['Trail'] },
        { key: 'aside', children: [] },
      ],
    })
  })

  test('draws nothing for a template placing itself, and for one nobody declared', () => {
    const loop = { name: 'loop', type: 'container', children: [press('restock'), { $ref: 'loop' }] }
    expect(drawnItems([{ $ref: 'loop' }], [loop])).toHaveLength(1)
    expect(drawnItems([{ $ref: 'missing' }], [loop])).toEqual([])
  })

  test("reads who a component is for from the placement's values", () => {
    const gate = { name: 'gate', type: 'container', visibility: { roles: ['$who'] } }
    expect(drawn([{ $ref: 'gate', vars: { who: 'admin' } }], [gate])).toContain('"roles":["admin"]')
  })

  test("leaves out an action whose target the placement's values supply", () => {
    const cta = { name: 'cta', type: 'container', children: [press('$job')] }
    expect(drawn([{ $ref: 'cta', vars: { job: 'restock' } }], [cta])).not.toContain('restock')
    const passing = { name: 'cta', type: 'button', action: '$action' }
    const vars = { action: { type: 'automation', name: 'restock' } }
    expect(drawn([{ $ref: 'cta', vars }], [passing])).not.toContain('restock')
    const slotted = { name: 'shell', type: 'container', children: '$children' }
    expect(drawn([{ $ref: 'shell', children: [press('restock')] }], [slotted])).toContain('restock')
  })
})

describe('withoutDataComponents', () => {
  test('leaves a data component out of a card, at any depth, and the rest by reference', () => {
    const table = { type: 'table', dataSource: { table: 'orders' } }
    const plain = [press('restock'), { type: 'container', children: [press('chase')] }]
    expect(withoutDataComponents(plain)).toBe(plain)
    expect(withoutDataComponents([table, { type: 'container', children: [table, 'x'] }])).toEqual([
      { type: 'container', children: ['x'] },
    ])
  })
})
