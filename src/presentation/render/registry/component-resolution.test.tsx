/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A reference the page pipeline never expanded, drawn at draw time: the
 * renderer takes the decisions the page passes would have taken, from the
 * template alone. Every placement the page schema allows is expanded before the
 * passes run (`component-reference-expansion.ts`), so these cases are reached
 * only by a tree no pass walked; the rules hold there too.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ComponentRenderer } from '../elements/component-renderer'
import { resolveUnexpandedReference } from './component-resolution'
import type { Components } from '@/domain/models/app/components'
import type { Component } from '@/domain/models/app/pages/components'

const templates = [
  {
    name: 'gated-note',
    type: 'text',
    content: 'Margin 38 percent',
    visibility: { roles: ['admin'] },
  },
  {
    name: 'gated-by-props',
    type: 'text',
    content: 'Supplier cost',
    props: { visibility: { capability: 'administer-accounts' } },
  },
  { name: 'remark', type: 'badge', content: '$remark' },
  { name: 'framed', type: 'container', content: '<p>Remark: $remark</p>' },
  {
    name: 'onward',
    type: 'container',
    content: '<p><a href="$next">Next</a> <a href="/go/$next">Go</a></p>',
  },
  {
    name: 'gated-child',
    type: 'container',
    children: [
      { type: 'text', content: 'Opening hours' },
      { type: 'text', content: 'Margin 38 percent', visibility: { roles: ['admin'] } },
    ],
  },
  {
    name: 'gated-in-slot',
    type: 'card',
    children: [{ type: 'text', content: 'Order 1042' }],
    footer: [{ type: 'text', content: 'Supplier cost', visibility: { roles: ['admin'] } }],
  },
  {
    name: 'gated-in-breakpoint',
    type: 'container',
    children: [{ type: 'text', content: 'Order 1042' }],
    responsive: {
      md: {
        children: [
          {
            type: 'container',
            children: [
              { type: 'text', content: 'Supplier cost', visibility: { when: 'authenticated' } },
            ],
          },
        ],
      },
    },
  },
  {
    name: 'nested-remark',
    type: 'container',
    children: [{ type: 'container', children: [{ type: 'text', content: '$remark' }] }],
  },
] as unknown as Components

const contentOf = (component: Component): unknown =>
  (component as unknown as { readonly content?: unknown }).content
const propsOf = (component: Component): Readonly<Record<string, unknown>> =>
  (component as unknown as { readonly props?: Record<string, unknown> }).props ?? {}

describe('resolveUnexpandedReference', () => {
  test('withholds a template whose root carries a visibility gate, in either position', () => {
    expect(resolveUnexpandedReference('gated-note', templates).kind).toBe('withheld')
    expect(resolveUnexpandedReference('gated-by-props', templates).kind).toBe('withheld')
  })

  test('withholds a template a child at any depth, a slot or a breakpoint of which carries a gate', () => {
    expect(resolveUnexpandedReference('gated-child', templates).kind).toBe('withheld')
    expect(resolveUnexpandedReference('gated-in-slot', templates).kind).toBe('withheld')
    expect(resolveUnexpandedReference('gated-in-breakpoint', templates).kind).toBe('withheld')
  })

  test('pins a nested text content to text when a value would make it read as markup', () => {
    const resolved = resolveUnexpandedReference('nested-remark', templates, { remark: '<b>y</b>' })
    if (resolved.kind !== 'drawn') throw new Error('expected a drawn template')
    const inner = (resolved.component.children?.[0] as Component).children?.[0] as Component
    expect(contentOf(inner)).toBe('<b>y</b>')
    expect(propsOf(inner)['data-content-plain-text']).toBe(true)
  })

  test('answers missing for a name no template carries', () => {
    expect(resolveUnexpandedReference('absent', templates).kind).toBe('missing')
  })

  test('pins a text template to text when a value would make it read as markup', () => {
    const resolved = resolveUnexpandedReference('remark', templates, {
      remark: '<mark data-planted="remark">Glaze checked</mark>',
    })
    if (resolved.kind !== 'drawn') throw new Error('expected a drawn template')
    expect(contentOf(resolved.component)).toBe('<mark data-planted="remark">Glaze checked</mark>')
    expect(propsOf(resolved.component)['data-content-plain-text']).toBe(true)
  })

  test('leaves a text template unpinned when the value reads as text', () => {
    const resolved = resolveUnexpandedReference('remark', templates, { remark: 'Glaze checked' })
    if (resolved.kind !== 'drawn') throw new Error('expected a drawn template')
    expect(propsOf(resolved.component)['data-content-plain-text']).toBeUndefined()
  })

  test('escapes a value substituted into a template written as HTML', () => {
    const resolved = resolveUnexpandedReference('framed', templates, { remark: '<b>bold</b>' })
    if (resolved.kind !== 'drawn') throw new Error('expected a drawn template')
    expect(contentOf(resolved.component)).toBe('<p>Remark: &lt;b&gt;bold&lt;/b&gt;</p>')
  })

  test('holds an address a passed value begins in a template written as HTML', () => {
    const refused = resolveUnexpandedReference('onward', templates, { next: 'javascript:go()' })
    if (refused.kind !== 'drawn') throw new Error('expected a drawn template')
    expect(contentOf(refused.component)).toBe(
      '<p><a href="">Next</a> <a href="/go/javascript:go()">Go</a></p>'
    )
    const kept = resolveUnexpandedReference('onward', templates, { next: '/welcome' })
    if (kept.kind !== 'drawn') throw new Error('expected a drawn template')
    expect(contentOf(kept.component)).toBe(
      '<p><a href="/welcome">Next</a> <a href="/go//welcome">Go</a></p>'
    )
  })
})

/** The SSR markup of `component`, drawn with the templates above. */
const draw = (component: unknown): string =>
  renderToStaticMarkup(
    <ComponentRenderer
      component={component as Component}
      components={templates}
    />
  )

describe('ComponentRenderer, given an unexpanded reference', () => {
  test('draws nothing for a gated template', () => {
    expect(draw({ component: 'gated-note' })).toBe('')
    expect(draw({ $ref: 'gated-by-props' })).toBe('')
  })

  test('draws nothing for a template whose gate sits below its root', () => {
    expect(draw({ component: 'gated-child' })).toBe('')
    expect(draw({ component: 'gated-in-slot' })).toBe('')
    expect(draw({ component: 'gated-in-breakpoint' })).toBe('')
  })

  test('draws a value filling a nested content as text, never as an element', () => {
    const html = draw({ $ref: 'nested-remark', vars: { remark: '<b>y</b>' } })
    expect(html).toContain('&lt;b&gt;y&lt;/b&gt;')
    expect(html).not.toContain('<b>')
  })

  test('draws a value passed to a text template as text, never as an element', () => {
    const html = draw({
      $ref: 'remark',
      vars: { remark: '<mark data-planted="remark">Glaze checked</mark>' },
    })
    expect(html).toContain('Glaze checked')
    expect(html).not.toContain('<mark')
  })
})
