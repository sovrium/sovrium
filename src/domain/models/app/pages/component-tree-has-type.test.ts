/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  componentTreeHasType,
  placedTemplatesOf,
  renderedNodesWhere,
} from './component-tree-has-type'
import type { App } from '@/domain/models/app'

/** Build a minimal App carrying the given pages and shared components. */
const makeApp = (pages: readonly unknown[], components?: readonly unknown[]): App =>
  ({ name: 'Test', pages, ...(components ? { components } : {}) }) as unknown as App

const AI = new Set(['ai-chat', 'schema-ai-agent'])

const form = (formRef: string) => ({ type: 'form', formRef })

describe('componentTreeHasType', () => {
  test('returns false for an app with no pages', () => {
    expect(componentTreeHasType(makeApp([]), AI)).toBe(false)
  })

  test('returns false when a page omits `components` entirely', () => {
    // The predicate runs on RAW, pre-validation config too, so a page missing
    // its required `components` key arrives as `undefined` rather than never
    // arriving. Throwing here would replace the validator's precise
    // `Missing key at ["pages"][0]["components"]` with a TypeError.
    expect(componentTreeHasType(makeApp([{ path: '/' }]), AI)).toBe(false)
  })

  test('finds a top-level component of the requested type', () => {
    const app = makeApp([{ path: '/', components: [{ type: 'ai-chat' }] }])
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('ANY member of the set matches, not only the first', () => {
    const app = makeApp([{ path: '/', components: [{ type: 'schema-ai-agent' }] }])
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('finds a component nested in a container', () => {
    const app = makeApp([
      {
        path: '/',
        components: [
          { type: 'container', children: [{ type: 'section', children: [{ type: 'ai-chat' }] }] },
        ],
      },
    ])
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('resolves a `$ref` into a shared component', () => {
    const app = makeApp(
      [{ path: '/', components: [{ $ref: 'assistant-panel' }] }],
      [{ name: 'assistant-panel', type: 'container', children: [{ type: 'ai-chat' }] }]
    )
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('resolves the `component:` spelling of a reference', () => {
    const app = makeApp(
      [{ path: '/', components: [{ component: 'assistant' }] }],
      [{ name: 'assistant', type: 'ai-chat' }]
    )
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('a reference cycle terminates instead of recursing forever', () => {
    const app = makeApp(
      [{ path: '/', components: [{ $ref: 'a' }] }],
      [
        { name: 'a', type: 'container', children: [{ $ref: 'b' }] },
        { name: 'b', type: 'container', children: [{ $ref: 'a' }] },
      ]
    )
    expect(componentTreeHasType(app, AI)).toBe(false)
  })

  test('an unresolvable reference is not a match and not a throw', () => {
    const app = makeApp([{ path: '/', components: [{ $ref: 'nowhere' }] }])
    expect(componentTreeHasType(app, AI)).toBe(false)
  })

  test('an empty type set never matches', () => {
    const app = makeApp([{ path: '/', components: [{ type: 'ai-chat' }] }])
    expect(componentTreeHasType(app, new Set())).toBe(false)
  })

  test('primitives in a component array are ignored', () => {
    const app = makeApp([{ path: '/', components: ['ai-chat', null, 42] }])
    expect(componentTreeHasType(app, AI)).toBe(false)
  })

  test("finds a component placed only in a breakpoint's children", () => {
    const app = makeApp([
      {
        path: '/',
        components: [
          { type: 'container', responsive: { md: { children: [{ type: 'ai-chat' }] } } },
        ],
      },
    ])
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test("resolves a reference placed only in a breakpoint's children", () => {
    const app = makeApp(
      [
        {
          path: '/',
          components: [{ type: 'section', responsive: { lg: { children: [{ $ref: 'helper' }] } } }],
        },
      ],
      [{ name: 'helper', type: 'container', children: [{ type: 'ai-chat' }] }]
    )
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test("finds a component in a template's breakpoint children", () => {
    const app = makeApp(
      [{ path: '/', components: [{ component: 'panel' }] }],
      [{ name: 'panel', type: 'section', responsive: { sm: { children: [{ type: 'ai-chat' }] } } }]
    )
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('a breakpoint without children, or a malformed responsive map, is not a throw', () => {
    const app = makeApp([
      { path: '/', components: [{ type: 'section', responsive: { md: { props: {} }, lg: null } }] },
      { path: '/b', components: [{ type: 'section', responsive: 'md' }] },
    ])
    expect(componentTreeHasType(app, AI)).toBe(false)
  })

  test("finds a component a placement passes into its template's `$children` slot", () => {
    const app = makeApp(
      [{ path: '/', components: [{ component: 'shell', children: [{ type: 'ai-chat' }] }] }],
      [{ name: 'shell', type: 'flex', children: [{ type: 'container', children: '$children' }] }]
    )
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('finds a component a placement passes into a named slot, and a reference written there', () => {
    const shell = {
      name: 'shell',
      type: 'flex',
      inputs: { trail: { kind: 'slot' } },
      children: [{ type: 'container', children: '$slots.trail' }],
    }
    const chat = { name: 'chat', type: 'ai-chat' }
    const placing = (item: unknown) =>
      makeApp(
        [{ path: '/', components: [{ component: 'shell', slots: { trail: [item] } }] }],
        [shell, chat]
      )
    expect(componentTreeHasType(placing({ type: 'ai-chat' }), AI)).toBe(true)
    expect(componentTreeHasType(placing({ component: 'chat' }), AI)).toBe(true)
    expect(componentTreeHasType(placing({ type: 'text' }), AI)).toBe(false)
  })

  test('reads `slots` on a placement alone', () => {
    const app = makeApp([
      { path: '/', components: [{ type: 'flex', slots: { trail: [{ type: 'ai-chat' }] } }] },
    ])
    expect(componentTreeHasType(app, AI)).toBe(false)
  })

  test('follows a reference written among the slotted children into its template', () => {
    const app = makeApp(
      [{ path: '/', components: [{ $ref: 'shell', children: [{ component: 'chat' }] }] }],
      [
        { name: 'shell', type: 'flex', children: '$children' },
        { name: 'chat', type: 'ai-chat' },
      ]
    )
    expect(componentTreeHasType(app, AI)).toBe(true)
  })

  test('a template declared but placed on no page is not a match', () => {
    const app = makeApp(
      [{ path: '/', components: [{ type: 'section' }] }],
      [{ name: 'unused', type: 'ai-chat' }]
    )
    expect(componentTreeHasType(app, AI)).toBe(false)
  })
})

const isForm = (node: Readonly<Record<string, unknown>>) => node['type'] === 'form'

describe('renderedNodesWhere', () => {
  test('collects matches at any depth and in a breakpoint, a parent before its children', () => {
    const items = [
      { type: 'form', formRef: 'a', children: [{ type: 'form', formRef: 'b' }] },
      { type: 'container', responsive: { md: { children: [{ type: 'form', formRef: 'c' }] } } },
    ]
    const found = renderedNodesWhere(items, [], isForm).map((node) => node['formRef'])
    expect(found).toEqual(['a', 'b', 'c'])
  })

  test('collects a match inside a placed template once, however often it is placed', () => {
    const templates = [{ name: 'box', type: 'card', children: [{ type: 'form', formRef: 'd' }] }]
    const items = [{ $ref: 'box' }, { component: 'box' }]
    const found = renderedNodesWhere(items, placedTemplatesOf(items, templates), isForm)
    expect(found.map((node) => node['formRef'])).toEqual(['d'])
  })

  test("collects a match among a placement's slotted children", () => {
    const templates = [{ name: 'shell', type: 'flex', children: '$children' }]
    const items = [{ component: 'shell', children: [{ type: 'form', formRef: 'e' }] }]
    const found = renderedNodesWhere(items, placedTemplatesOf(items, templates), isForm)
    expect(found.map((node) => node['formRef'])).toEqual(['e'])
  })

  test("collects a match in a card's footer, an item's media and a gallery card", () => {
    const items = [
      { type: 'card', footer: [{ type: 'container', children: [form('f')] }] },
      { type: 'item', media: form('g') },
      { type: 'gallery', galleryCard: { children: [form('h')] } },
    ]
    const found = renderedNodesWhere(items, [], isForm)
    expect(found.map((node) => node['formRef'])).toEqual(['f', 'g', 'h'])
  })
})
