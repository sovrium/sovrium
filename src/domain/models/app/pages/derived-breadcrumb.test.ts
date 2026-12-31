/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDerivedCrumbs } from './derived-breadcrumb'

describe('buildDerivedCrumbs', () => {
  test('one crumb per segment, each linking to its own prefix', () => {
    expect(
      buildDerivedCrumbs('/data/tables/customers', { data: 'Data', tables: 'Tables' })
    ).toEqual([
      { label: 'Data', href: '/data' },
      { label: 'Tables', href: '/data/tables' },
      { label: 'customers' },
    ])
  })

  test('the last crumb carries NO href — the current page never links to itself', () => {
    const crumbs = buildDerivedCrumbs('/a/b', undefined)
    expect(crumbs.at(-1)).toEqual({ label: 'b' })
  })

  test('a segment with no label entry falls back to itself, verbatim', () => {
    // Not title-cased: the segment is often an operator-chosen slug, and a
    // casing rule would misreport what they actually named.
    expect(buildDerivedCrumbs('/data/data-tables', { data: 'Data' })).toEqual([
      { label: 'Data', href: '/data' },
      { label: 'data-tables' },
    ])
  })

  test('a relabelled crumb still links to the path it came from', () => {
    const crumbs = buildDerivedCrumbs('/data/tables/x', { data: 'Données' })
    expect(crumbs[0]).toEqual({ label: 'Données', href: '/data' })
  })

  test('the root path yields no crumbs at all', () => {
    expect(buildDerivedCrumbs('/', undefined)).toEqual([])
    expect(buildDerivedCrumbs('', undefined)).toEqual([])
  })

  test('a trailing slash does not produce an empty crumb', () => {
    expect(buildDerivedCrumbs('/data/tables/', undefined)).toEqual([
      { label: 'data', href: '/data' },
      { label: 'tables' },
    ])
  })

  test('a query string is not a segment', () => {
    expect(buildDerivedCrumbs('/data/tables?page=2', undefined)).toEqual([
      { label: 'data', href: '/data' },
      { label: 'tables' },
    ])
  })

  test('a single segment is the current page and nothing else', () => {
    expect(buildDerivedCrumbs('/settings', { settings: 'Settings' })).toEqual([
      { label: 'Settings' },
    ])
  })
})

describe('buildDerivedCrumbs — percent-encoded segments', () => {
  test('labels a segment decoded, and links it as it was written', () => {
    expect(buildDerivedCrumbs('/users/enduser%40example.com/x', { users: 'Users' })).toEqual([
      { label: 'Users', href: '/users' },
      { label: 'enduser@example.com', href: '/users/enduser%40example.com' },
      { label: 'x' },
    ])
  })
})

describe('buildDerivedCrumbs — root crumb and mount base', () => {
  test('a home crumb leads the trail and links the app root', () => {
    expect(buildDerivedCrumbs('/data/tables', undefined, { home: { label: 'Acme' } })).toEqual([
      { label: 'Acme', href: '/' },
      { label: 'data', href: '/data' },
      { label: 'tables' },
    ])
  })

  test('under a mount every href hangs off the base, the root crumb included', () => {
    // The path arrives already stripped of the base, so an unprefixed trail
    // would link OUT of the mount — at pages of the operator's own app.
    expect(
      buildDerivedCrumbs(
        '/data/tables/customers',
        { data: 'Data' },
        {
          home: { label: 'Console' },
          basePath: '/ops',
        }
      )
    ).toEqual([
      { label: 'Console', href: '/ops' },
      { label: 'Data', href: '/ops/data' },
      { label: 'tables', href: '/ops/data/tables' },
      { label: 'customers' },
    ])
  })

  test('no home crumb means the trail still starts at the first segment', () => {
    expect(buildDerivedCrumbs('/data/tables', undefined, { basePath: '/ops' })).toEqual([
      { label: 'data', href: '/ops/data' },
      { label: 'tables' },
    ])
  })

  test('a mount root with a home crumb and no segments is just the root crumb', () => {
    expect(
      buildDerivedCrumbs('/', undefined, { home: { label: 'Console' }, basePath: '/ops' })
    ).toEqual([{ label: 'Console', href: '/ops' }])
  })
})

describe('buildDerivedCrumbs — unlinked segments', () => {
  test('an unlinked segment keeps its label and loses its href; the others keep theirs', () => {
    expect(
      buildDerivedCrumbs(
        '/automations/runs/42',
        { automations: 'Automations', runs: 'Run' },
        { unlinked: ['runs'] }
      )
    ).toEqual([{ label: 'Automations', href: '/automations' }, { label: 'Run' }, { label: '42' }])
  })

  test('unlinked is matched on the URL segment, not on its label', () => {
    expect(
      buildDerivedCrumbs('/automations/runs/42', { runs: 'Run' }, { unlinked: ['Run'] })[1]
    ).toEqual({ label: 'Run', href: '/automations/runs' })
  })

  test('a mounted trail with a home crumb keeps both links around an unlinked segment', () => {
    expect(
      buildDerivedCrumbs('/automations/runs/42', undefined, {
        home: { label: 'Console' },
        basePath: '/_admin',
        unlinked: ['runs'],
      })
    ).toEqual([
      { label: 'Console', href: '/_admin' },
      { label: 'automations', href: '/_admin/automations' },
      { label: 'runs' },
      { label: '42' },
    ])
  })

  test('currentLabel names the last crumb in place of its segment, and only the last', () => {
    expect(
      buildDerivedCrumbs('/orders/100', { orders: 'Orders' }, { currentLabel: 'ORD-0412' })
    ).toEqual([{ label: 'Orders', href: '/orders' }, { label: 'ORD-0412' }])
  })

  test('an empty currentLabel leaves the segment label in place', () => {
    expect(buildDerivedCrumbs('/orders/100', undefined, { currentLabel: '  ' })).toEqual([
      { label: 'orders', href: '/orders' },
      { label: '100' },
    ])
  })

  describe('a catch-all pattern', () => {
    const pattern = '/templates/:path*'
    const labels = { templates: 'Templates' }

    test('the whole capture is ONE current crumb named after its last segment', () => {
      expect(
        buildDerivedCrumbs('/templates/emails/welcome/body.html', labels, { pattern })
      ).toEqual([{ label: 'Templates', href: '/templates' }, { label: 'body.html' }])
    })

    test('a captured folder never borrows a static label nor gets a link', () => {
      expect(buildDerivedCrumbs('/templates/templates/invoice.html', labels, { pattern })).toEqual([
        { label: 'Templates', href: '/templates' },
        { label: 'invoice.html' },
      ])
    })

    test('unlinked applies to static segments only', () => {
      expect(
        buildDerivedCrumbs('/templates/runs', labels, { pattern, unlinked: ['templates', 'runs'] })
      ).toEqual([{ label: 'Templates' }, { label: 'runs' }])
    })

    test('currentLabel still names the captured crumb', () => {
      expect(
        buildDerivedCrumbs('/templates/a/b.html', labels, { pattern, currentLabel: 'Invoice' })
      ).toEqual([{ label: 'Templates', href: '/templates' }, { label: 'Invoice' }])
    })

    test('a zero-segment capture adds no crumb', () => {
      expect(buildDerivedCrumbs('/templates', labels, { pattern })).toEqual([
        { label: 'Templates' },
      ])
    })

    test('ancestor hrefs keep the mount base', () => {
      expect(
        buildDerivedCrumbs('/templates/x/y.html', labels, { pattern, basePath: '/_admin' })
      ).toEqual([{ label: 'Templates', href: '/_admin/templates' }, { label: 'y.html' }])
    })

    test('a pattern without a trailing catch-all changes nothing', () => {
      expect(buildDerivedCrumbs('/orders/42', undefined, { pattern: '/orders/:id' })).toEqual([
        { label: 'orders', href: '/orders' },
        { label: '42' },
      ])
    })
  })
})
