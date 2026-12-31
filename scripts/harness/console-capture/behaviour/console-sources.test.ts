/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { consoleRedirects } from '@/admin/config/redirects'
import {
  censusOf,
  consoleRouteItems,
  consoleRouteItemsWith,
  unmetPageRequirements,
  endpointGlob,
  NOT_FOUND_PAGE,
  readConsolePages,
  servedPathOf,
  sourceItems,
  unservedReasonOf,
} from './console-sources'
import { expandHost, shotsOf, globToRegExp } from './matrix'
import { decodeScenarioFile } from './scenario-schema'
import { consoleGroupOf } from './shot-paths'

describe('censusOf, over the real console', () => {
  test('walks the page tree: floors on pages and endpoints, never on findings', async () => {
    const census = censusOf(await readConsolePages())
    expect(census.pages).toBeGreaterThanOrEqual(30)
    expect(census.endpoints).toBeGreaterThanOrEqual(51)
    expect(census.pairs.length).toBeGreaterThan(30)
    // The record browser is `/tables/:table` until the console's IA rename lands
    // and `/records/:table` after it; either spelling proves the walk saw it.
    expect(census.dynamicPages.some((p) => /^\/(tables|records)\/:table$/.test(p))).toBe(true)
    const users = census.pairs.find((p) => p.page === '/users' && p.endpoint === '/api/admin/users')
    expect(users?.rowsKey).toBe('users')
  })

  test('one pair per (page, endpoint)', async () => {
    const census = censusOf(await readConsolePages())
    const keys = census.pairs.map((p) => `${p.page} ${p.endpoint}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('censusOf, pure', () => {
  const pages = [
    {
      path: '/',
      sections: [
        { type: 'kpi', endpoint: '/api/admin/overview' },
        { type: 'search', endpoint: '/api/admin/search' },
      ],
    },
    {
      path: '/users',
      sections: [
        { type: 'search', endpoint: '/api/admin/search' },
        {
          type: 'data-table',
          dataSource: { system: { endpoint: '/api/admin/users', rowsKey: 'users' } },
        },
        { type: 'button', action: { endpoint: { url: '/api/admin/users', method: 'POST' } } },
      ],
    },
    { path: '/users/:email', sections: [{ type: 'kpi', endpoint: '/api/admin/users/:email' }] },
  ]

  test('chrome endpoints stay on / only; actions are not reads; dynamic pages are counted', () => {
    const census = censusOf(pages)
    expect(census.chrome).toEqual(['/api/admin/search'])
    expect(census.pairs.map((p) => `${p.page} ${p.endpoint}`)).toEqual([
      '/ /api/admin/overview',
      '/ /api/admin/search',
      '/users /api/admin/users',
    ])
    expect(census.pairs[2]).toMatchObject({ rowsKey: 'users', components: ['data-table'] })
    expect(census.dynamicPages).toEqual(['/users/:email'])
  })

  test('items carry the source; route items skip parameterised pages', () => {
    const items = sourceItems(censusOf(pages))
    expect(items[2]).toMatchObject({ slug: 'users--admin-users', path: '/users' })
    expect(consoleRouteItems(pages).map((i) => i.slug)).toEqual(['home', 'users'])
  })
})

describe('endpointGlob', () => {
  test('placeholders become wildcards, and a query string still matches', () => {
    const glob = endpointGlob('/api/admin/forms/$param.form/submissions?x=1')
    expect(glob).toBe('**/api/admin/forms/*/submissions*')
    expect(
      globToRegExp(glob).test('http://localhost:1/api/admin/forms/contact/submissions?page=2')
    ).toBe(true)
    expect(endpointGlob('/api/admin/releases/:hash')).toBe('**/api/admin/releases/**')
  })
})

describe('consoleRouteItemsWith', () => {
  const fixed = [
    '/design-system',
    '/design-system/foundations',
    '/design-system/brand',
    '/design-system/voice',
    '/design-system/components',
  ].map((path) => ({ path }))
  const pages = [...fixed, { path: '/design-system/components/:name' }]

  test('the fixed pages, then every host component, routed by group', () => {
    const items = consoleRouteItemsWith(pages, { components: ['hero', 'price-card'] })
    expect(items).toHaveLength(5 + 2)
    expect(items.slice(5).map((i) => i.path)).toEqual([
      '/design-system/components/hero',
      '/design-system/components/price-card',
    ])
    expect(items.every((i) => consoleGroupOf(i.path) === 'design-system')).toBe(true)
    expect(items.map((i) => i.routeKind ?? 'static').join(',')).toBe(
      'static,static,static,static,static,components,components'
    )
  })

  // The console has no per-type UI-kit page.
  test('never derives a per-type UI-kit route', () => {
    const items = consoleRouteItemsWith(pages, { components: ['hero'] })
    expect(items.filter((i) => i.path.startsWith('/design-system/ui-kit'))).toEqual([])
  })

  test('the static pages keep the slugs they always had, and nothing is listed twice', () => {
    const items = consoleRouteItemsWith([...pages, { path: '/users' }], {
      components: ['hero', 'hero'],
    })
    expect(items.slice(0, 6).map((i) => i.slug)).toEqual(
      consoleRouteItems([...pages, { path: '/users' }]).map((i) => i.slug)
    )
    expect(items.filter((i) => i.path === '/design-system/components/hero')).toHaveLength(1)
    expect(items.find((i) => i.path === '/users')?.slug).toBe('users')
  })
})

describe('unmetPageRequirements', () => {
  test('a page whose requires the host lacks is not applicable, named by what it lacks', () => {
    const pages = [
      { path: '/api-keys', requires: ['auth.apiKeys'] },
      { path: '/links', requires: ['links'] },
      { path: '/users' },
    ]
    const map = unmetPageRequirements(pages, (capability) => capability === 'links')
    expect([...map]).toEqual([['/api-keys', 'requires auth.apiKeys']])
  })

  test('the real console declares /api-keys behind auth.apiKeys', async () => {
    const map = unmetPageRequirements(await readConsolePages(), () => false)
    expect(map.get('/api-keys')).toBe('requires auth.apiKeys')
  })
})

describe('route gating through redirects and parametrised pages', () => {
  const redirects = [
    { from: '/buckets', to: '/files' },
    { from: '/users/invitations', to: '/users?tab=invitations' },
    { from: '/buckets/:bucket', to: '/files/:bucket' },
  ]

  test('a retired address resolves to the page that serves it, query dropped', () => {
    expect(servedPathOf('/buckets/system', redirects)).toBe('/files/system')
    expect(servedPathOf('/buckets', redirects)).toBe('/files')
    expect(servedPathOf('/users/invitations', redirects)).toBe('/users')
    expect(servedPathOf('/records/deals?record=4', redirects)).toBe('/records/deals')
  })

  test('a retired address of an unserved page is not applicable, not INVALID', () => {
    const unserved = new Map([
      ['/files/system', 'requires buckets'],
      ['/files/:bucket', 'requires buckets'],
      ['/submissions', 'requires forms'],
    ])
    const literal = new Set(['/files/system', '/submissions', '/users'])
    expect(unservedReasonOf('/buckets/system', unserved, redirects, literal)).toBe(
      'requires buckets'
    )
    expect(unservedReasonOf('/buckets/uploads', unserved, redirects, literal)).toBe(
      'requires buckets'
    )
    expect(unservedReasonOf('/users/invitations', unserved, redirects, literal)).toBeUndefined()
  })

  test('a literal page that IS served beats an unserved parametrised one', () => {
    const unserved = new Map([['/files/:bucket', 'requires buckets']])
    expect(
      unservedReasonOf('/files/system', unserved, [], new Set(['/files/system']))
    ).toBeUndefined()
  })

  test('the real console: /buckets/system, /agents/system and /forms are gated on a bare host', async () => {
    const pages = await readConsolePages()
    const unserved = unmetPageRequirements(
      pages as readonly { readonly path?: unknown; readonly requires?: unknown }[],
      () => false
    )
    const literal = new Set(
      pages.flatMap((p) => (typeof p.path === 'string' && !p.path.includes(':') ? [p.path] : []))
    )
    for (const route of ['/buckets/system', '/agents/system', '/forms'])
      expect(unservedReasonOf(route, unserved, consoleRedirects, literal)).toBeDefined()
  })
})

describe('the console not-found page', () => {
  test('its walk item expects 404, and the goto carries it', () => {
    const items = consoleRouteItems([{ path: '/' }, { path: NOT_FOUND_PAGE }])
    expect(items.find((i) => i.path === NOT_FOUND_PAGE)?.expectStatus).toBe(404)
    expect(items.find((i) => i.path === '/')?.expectStatus).toBeUndefined()
    const file = decodeScenarioFile(
      {
        matrix: { viewports: ['desktop'], schemes: ['light'] },
        scenarios: [
          {
            id: 'every-console-route',
            as: 'admin',
            forEach: 'consoleRoutes',
            steps: [{ shot: { state: 'default', mode: 'full' } }],
          },
        ],
      },
      'test'
    )
    const expansion = expandHost({
      host: 'h',
      dataset: 'empty',
      sources: [{ kind: 'console', file }],
      items: { consoleRoutes: items },
    })
    const cell = expansion.units.find(
      (u) => u.kind === 'cell' && u.item === kebabOf(NOT_FOUND_PAGE)
    )
    expect(cell?.kind === 'cell' ? cell.steps[0] : undefined).toEqual({
      kind: 'goto',
      path: NOT_FOUND_PAGE,
      expectStatus: 404,
    })
    expect(shotsOf(expansion)).toHaveLength(2)
  })
})

const kebabOf = (path: string): string => path.replaceAll('/', '')
