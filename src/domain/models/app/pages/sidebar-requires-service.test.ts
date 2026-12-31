/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  pathMatchesPagePattern,
  pruneSidebarEntriesToDroppedPages,
} from './sidebar-requires-service'

const sidebarPage = (path: string, groups: unknown) => ({
  path,
  components: [{ type: 'container', children: [{ type: 'sidebar', groups }] }],
})

const groupsOf = (app: { readonly pages?: readonly unknown[] }): unknown =>
  (
    (app.pages?.[0] as { components: { children: { groups: unknown }[] }[] }).components[0]
      ?.children[0] as { groups: unknown }
  ).groups

describe('pathMatchesPagePattern', () => {
  test('a :name segment matches exactly one segment', () => {
    expect(pathMatchesPagePattern('/runs/42', '/runs/:id')).toBe(true)
    expect(pathMatchesPagePattern('/runs', '/runs/:id')).toBe(false)
    expect(pathMatchesPagePattern('/runs/42/steps', '/runs/:id')).toBe(false)
    expect(pathMatchesPagePattern('/', '/')).toBe(true)
  })
})

describe('pruneSidebarEntriesToDroppedPages', () => {
  test('drops an entry leading to a dropped page, and the group it empties', () => {
    const app = {
      pages: [
        sidebarPage('/about', [
          { label: 'Developers', items: [{ label: 'API keys', href: '/api-keys' }] },
          {
            label: 'Company',
            items: [
              { label: 'About', href: '/about' },
              { label: 'Handbook', href: '/handbook' },
            ],
          },
        ]),
      ],
    }
    const pruned = pruneSidebarEntriesToDroppedPages(app, ['/api-keys'])
    expect(groupsOf(pruned)).toEqual([
      {
        label: 'Company',
        items: [
          { label: 'About', href: '/about' },
          { label: 'Handbook', href: '/handbook' },
        ],
      },
    ])
  })

  test('matches through a query string and a page pattern, but never a kept page', () => {
    const app = {
      pages: [
        sidebarPage('/records', [
          {
            label: 'Data',
            items: [
              { label: 'Footprint', href: '/analytics?tab=footprint' },
              { label: 'Run', href: '/runs/7' },
              { label: 'Records', href: '/records' },
            ],
          },
        ]),
      ],
    }
    const pruned = pruneSidebarEntriesToDroppedPages(app, ['/analytics', '/runs/:id', '/:section'])
    expect(groupsOf(pruned)).toEqual([
      { label: 'Data', items: [{ label: 'Records', href: '/records' }] },
    ])
  })

  test('drops a toggle whose every child is gone, keeps a group that still fetches', () => {
    const app = {
      pages: [
        sidebarPage('/', [
          {
            label: 'Design',
            items: [{ label: 'Design system', children: [{ label: 'Voice', href: '/voice' }] }],
          },
          {
            label: 'Data',
            items: [{ label: 'Voice', href: '/voice' }],
            source: { endpoint: '/api/x' },
          },
        ]),
      ],
    }
    const pruned = pruneSidebarEntriesToDroppedPages(app, ['/voice'])
    expect(groupsOf(pruned)).toEqual([{ label: 'Data', source: { endpoint: '/api/x' } }])
  })

  test('prunes templates too, and returns the same object when nothing changes', () => {
    const app = {
      pages: [sidebarPage('/', [{ label: 'A', items: [{ label: 'Home', href: '/' }] }])],
      components: [
        { name: 'nav', type: 'sidebar', groups: [{ label: 'B', items: [{ href: '/gone' }] }] },
      ],
    }
    expect(pruneSidebarEntriesToDroppedPages(app, ['/elsewhere'])).toBe(app)
    expect(pruneSidebarEntriesToDroppedPages(app, [])).toBe(app)
    const pruned = pruneSidebarEntriesToDroppedPages(app, ['/gone'])
    expect(pruned.components).toEqual([{ name: 'nav', type: 'sidebar', groups: [] }])
    expect(pruned.pages).toBe(app.pages)
  })
})
