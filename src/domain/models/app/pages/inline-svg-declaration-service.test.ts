/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  inlineSvgDeclarations,
  inlineSvgSources,
  undrawnInlineSvgWarning,
} from './inline-svg-declaration-service'

describe('inlineSvgDeclarations', () => {
  test('a page names nothing', () => {
    expect(inlineSvgDeclarations({ pages: [{ name: 'home', components: [] }] })).toEqual([])
    expect(inlineSvgDeclarations({})).toEqual([])
  })

  test('a node at any depth, in the components and the layout', () => {
    expect(
      inlineSvgDeclarations({
        pages: [
          {
            name: 'plans',
            components: [{ type: 'container', children: [{ type: 'image', inlineSvg: '/a.svg' }] }],
            layout: { header: { type: 'image', inlineSvg: '/b.svg' } },
          },
        ],
      })
    ).toEqual([
      { page: 'plans', path: '/a.svg' },
      { page: 'plans', path: '/b.svg' },
    ])
  })

  test('a file drawn twice on one page is named once, and once per page', () => {
    const image = { type: 'image', inlineSvg: '/a.svg' }
    expect(
      inlineSvgDeclarations({
        pages: [
          { name: 'one', components: [image, image] },
          { name: 'two', components: [image] },
        ],
      })
    ).toEqual([
      { page: 'one', path: '/a.svg' },
      { page: 'two', path: '/a.svg' },
    ])
  })

  test('a template it places, literally or through an input', () => {
    expect(
      inlineSvgDeclarations({
        pages: [
          {
            name: 'plans',
            components: [{ $ref: 'card', vars: { plan: '/a.svg' } }, { component: 'logo' }],
          },
        ],
        components: [
          { name: 'card', type: 'image', inlineSvg: '$plan' } as { readonly name: string },
          { name: 'logo', type: 'image', inlineSvg: '/b.svg' } as { readonly name: string },
          { name: 'unplaced', type: 'image', inlineSvg: '/c.svg' } as { readonly name: string },
        ],
      })
    ).toEqual([
      { page: 'plans', path: '/a.svg' },
      { page: 'plans', path: '/b.svg' },
    ])
  })

  test('a template placing itself ends', () => {
    expect(
      inlineSvgDeclarations({
        pages: [{ name: 'plans', components: [{ $ref: 'loop' }] }],
        components: [{ name: 'loop', children: [{ $ref: 'loop' }] } as { readonly name: string }],
      })
    ).toEqual([])
  })

  test('an input nothing fills names no file', () => {
    expect(
      inlineSvgDeclarations({
        pages: [{ name: 'plans', components: [{ $ref: 'card' }] }],
        components: [{ name: 'card', inlineSvg: '$plan' } as { readonly name: string }],
      })
    ).toEqual([])
  })
})

describe('undrawnInlineSvgWarning', () => {
  test('names the page and the path', () => {
    const warning = undrawnInlineSvgWarning({ page: 'plans', path: '/a.svg' })
    expect(warning).toContain('"plans"')
    expect(warning).toContain('/a.svg')
  })
})

describe('inlineSvgSources', () => {
  const token = { type: 'image', inlineSvg: '$record.plan' }

  test('reads a token wherever the node sits', () => {
    for (const components of [
      [token],
      [{ type: 'container', responsive: { md: { children: [token] } } }],
      [{ type: 'kanban', card: { children: [token] } }],
      [{ type: 'gallery', galleryCard: { children: [token] } }],
    ]) {
      expect(inlineSvgSources({ pages: [{ name: 'p', components }] })).toEqual(['$record.plan'])
    }
  })

  test('reads a template, placed or not', () => {
    expect(
      inlineSvgSources({ components: [{ name: 'c', ...token } as { readonly name: string }] })
    ).toEqual(['$record.plan'])
  })

  test('fills an input from its placement, through the template around it', () => {
    const inner = { name: 'inner', inlineSvg: '$plan' } as { readonly name: string }
    const outer = { name: 'outer', children: [{ $ref: 'inner', vars: { plan: '$file' } }] }
    expect(
      inlineSvgSources({
        pages: [{ name: 'p', components: [{ $ref: 'outer', vars: { file: '/a.svg' } }] }],
        components: [inner, outer as { readonly name: string }],
      })
    ).toEqual(['/a.svg'])
    expect(
      inlineSvgSources({
        pages: [{ name: 'p', components: [{ $ref: 'inner', vars: { plan: '$record.plan' } }] }],
        components: [inner],
      })
    ).toContain('$record.plan')
  })
})
