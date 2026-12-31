/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { usageResponseSchema } from '@/domain/models/api/admin/design-system/facets'
import { usageFacet, usageKindOf } from './design-system-usage-facet-service'
import type { App } from '@/domain/models/app'

/** Cast because the facet reads only `pages` and `components`. */
const app = (partial: Record<string, unknown>): App => ({ name: 'probe', ...partial }) as App

describe('usageKindOf', () => {
  test.each([
    ['card', 'card'],
    ['form', 'form'],
    ['input', 'form'],
    ['select', 'form'],
    ['breadcrumb', 'navigation'],
    ['pagination', 'navigation'],
    ['table', 'data-view'],
    ['kanban', 'data-view'],
    ['container', 'page-section'],
    ['button', 'page-section'],
    ['not-a-registered-type', 'page-section'],
  ] as const)('%s → %s', (type, kind) => {
    expect(usageKindOf(type)).toBe(kind)
  })

  test('a root with no type is a page section', () => {
    expect(usageKindOf(undefined)).toBe('page-section')
  })
})

describe('usageFacet — kind', () => {
  const templated = app({
    components: [
      { name: 'pricing-card', type: 'card' },
      { name: 'signup', type: 'form' },
      { name: 'crumbs', type: 'breadcrumb' },
      { name: 'board', type: 'kanban' },
      { name: 'hero', type: 'section' },
      { name: 'shell', type: 'container' },
    ],
    pages: [{ name: 'home', path: '/', components: [{ component: 'pricing-card' }] }],
  })

  test('derives each template row from its root type', () => {
    const response = usageFacet(templated, 'component')
    expect(Object.fromEntries(response.items.map((row) => [row.name, row.kind]))).toEqual({
      'pricing-card': 'card',
      signup: 'form',
      crumbs: 'navigation',
      board: 'data-view',
      hero: 'page-section',
      shell: 'page-section',
    })
  })

  test('counts the rows of each kind, and the five counts sum to the total', () => {
    const response = usageFacet(templated, 'component')
    expect({
      pageSectionCount: response.pageSectionCount,
      cardCount: response.cardCount,
      formCount: response.formCount,
      navigationCount: response.navigationCount,
      dataViewCount: response.dataViewCount,
    }).toEqual({
      pageSectionCount: 2,
      cardCount: 1,
      formCount: 1,
      navigationCount: 1,
      dataViewCount: 1,
    })
    expect(decodeSafe(usageResponseSchema)(response).success).toBe(true)
  })

  test('a type subject is its own root, and the counts follow a name filter', () => {
    const all = usageFacet(app({}), 'type')
    const sum =
      all.pageSectionCount + all.cardCount + all.formCount + all.navigationCount + all.dataViewCount
    expect(sum).toBe(all.total)
    expect(all.items.find((row) => row.name === 'card')?.kind).toBe('card')

    const one = usageFacet(app({}), 'type', 'table')
    expect(one.items.map((row) => row.kind)).toEqual(['data-view'])
    expect(one.dataViewCount).toBe(1)
    expect(one.pageSectionCount).toBe(0)
  })

  test('an app with no templates answers zero for every kind', () => {
    const response = usageFacet(app({}), 'component')
    expect(response.total).toBe(0)
    expect(response.pageSectionCount + response.cardCount + response.formCount).toBe(0)
    expect(response.navigationCount + response.dataViewCount).toBe(0)
  })
})

describe('usageFacet — prop rows', () => {
  const sampled = app({
    components: [
      {
        name: 'stat-card',
        type: 'card',
        children: [
          { type: 'text', content: '$label' },
          { type: 'text', content: '$caption' },
        ],
      },
    ],
    pages: [
      {
        name: 'home',
        path: '/',
        components: [{ component: 'stat-card', vars: { label: 'Projects delivered' } }],
      },
    ],
  })

  test('publishes each variable of a template with its sample, and decodes', () => {
    const response = usageFacet(sampled, 'component')
    expect(response.propRows).toEqual([
      { name: 'stat-card', prop: 'label', type: 'text', sample: 'Projects delivered' },
      { name: 'stat-card', prop: 'caption', type: 'text', sample: 'caption' },
    ])
    expect(decodeSafe(usageResponseSchema)(response).success).toBe(true)
  })

  test('publishes no prop rows on a type read', () => {
    expect(usageFacet(sampled, 'type').propRows).toBeUndefined()
  })
})
