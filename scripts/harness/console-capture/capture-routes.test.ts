/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The route vocabulary: slugs, the mount prefix, and the derived corpus.
 *
 * Pure arithmetic and string work, so no browser and no preview. What the unit
 * tests CANNOT prove is that a derived route resolves — that is a property of
 * the live console. A mounted preview answers 200 on
 * `/_admin/design-system/components/site-header` and 404 on
 * `/design-system/components/site-header`, the unmounted spelling.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildAllRoutes,
  normalizeMountPrefix,
  slugForRoute,
  withMountPrefix,
} from './capture-routes'

describe('slugForRoute', () => {
  test('drops the leading slash and joins segments with a double dash', () => {
    expect(slugForRoute('/design-system')).toBe('design-system')
    expect(slugForRoute('/design-system/foundations')).toBe('design-system--foundations')
    expect(slugForRoute('/design-system/components/site-header')).toBe(
      'design-system--components--site-header'
    )
  })

  test('names the root rather than producing an empty folder name', () => {
    expect(slugForRoute('/')).toBe('index')
  })
})

describe('buildAllRoutes', () => {
  test('carries the five console pages, and NO component details', () => {
    const slugs = buildAllRoutes([]).map((t) => t.slug)
    expect(slugs).toEqual([
      'design-system',
      'design-system--foundations',
      'design-system--brand',
      'design-system--voice',
      'design-system--components',
    ])
  })

  /**
   * The console has five fixed design-system pages plus one page per host
   * component: no kit index, and no page per catalogued component type.
   */
  test('never derives a UI-kit route', () => {
    const paths = buildAllRoutes(['hero']).map((t) => t.path)
    expect(paths.filter((p) => p.startsWith('/design-system/ui-kit'))).toEqual([])
  })

  /**
   * The Components page documents the HOST app's `components[]` (DEC-147 answer
   * 9), so no detail route is known in advance: a fixed list would capture 404s.
   */
  test('never hard-codes a component detail route', () => {
    const paths = buildAllRoutes().map((t) => t.path)
    expect(paths.filter((p) => p.startsWith('/design-system/components/'))).toEqual([])
    expect(paths).not.toContain('/design-system/components/audit-row')
  })

  test('derives a detail route per declared component, from the live list', () => {
    // Measured against a mounted preview: these are the names `/api/admin/design-system/usage?subject=component`
    // returned, and each answered 200 while `audit-row` 404ed.
    const targets = buildAllRoutes(['site-header', 'docs-header', 'site-trust-band'])
    expect(targets.filter((t) => t.group === 'component-detail')).toEqual([
      {
        slug: 'design-system--components--site-header',
        path: '/design-system/components/site-header',
        group: 'component-detail',
      },
      {
        slug: 'design-system--components--docs-header',
        path: '/design-system/components/docs-header',
        group: 'component-detail',
      },
      {
        slug: 'design-system--components--site-trust-band',
        path: '/design-system/components/site-trust-band',
        group: 'component-detail',
      },
    ])
  })

  test('treats a host declaring no component as a corpus, not a failure', () => {
    expect(buildAllRoutes([])).toHaveLength(5)
  })
})

describe('normalizeMountPrefix', () => {
  test('is empty for an absent, blank or root value', () => {
    expect(normalizeMountPrefix(undefined)).toBe('')
    expect(normalizeMountPrefix('')).toBe('')
    expect(normalizeMountPrefix('  ')).toBe('')
    expect(normalizeMountPrefix('/')).toBe('')
  })

  test('accepts the four spellings of one mount and yields the same path', () => {
    for (const raw of ['/_admin', '_admin', '/_admin/', '//_admin//'])
      expect(normalizeMountPrefix(raw)).toBe('/_admin')
  })

  test('keeps interior segments, dropping only the edges', () => {
    expect(normalizeMountPrefix('ops/_admin/')).toBe('/ops/_admin')
  })
})

describe('withMountPrefix', () => {
  test('is the identity at the root, so an unmounted run is unchanged', () => {
    expect(withMountPrefix('/design-system', '')).toBe('/design-system')
    expect(withMountPrefix('/design-system/components/hero', '')).toBe(
      '/design-system/components/hero'
    )
  })

  test('moves a page route onto the mount', () => {
    expect(withMountPrefix('/design-system', '/_admin')).toBe('/_admin/design-system')
    expect(withMountPrefix('/design-system/components/site-header', '/_admin')).toBe(
      '/_admin/design-system/components/site-header'
    )
  })

  test('maps the root path to the mount root, not to a trailing slash', () => {
    expect(withMountPrefix('/', '/_admin')).toBe('/_admin')
  })

  /**
   * A doubled slash is a DIFFERENT Hono path, so this is the 404-for-every-route
   * case that `normalizeMountPrefix` exists to prevent.
   */
  test('never doubles the separator, whatever the prefix was spelled like', () => {
    const prefix = normalizeMountPrefix('/_admin/')
    expect(withMountPrefix('/design-system', prefix)).toBe('/_admin/design-system')
  })

  test('leaves the slug alone — it is applied to the path only', () => {
    const route = '/design-system/components/hero'
    expect(slugForRoute(route)).toBe('design-system--components--hero')
    // The prefixed URL is what gets navigated; the folder name is not derived
    // from it, which is what keeps compare-captures.ts pairing by slug.
    expect(withMountPrefix(route, '/_admin')).toBe('/_admin/design-system/components/hero')
    expect(slugForRoute(route)).toBe('design-system--components--hero')
  })
})
