/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

describe('collectPageBindingViolations — redirectToFirst', () => {
  const redirect = { hrefTemplate: '/tables/{name}' }

  test('accepts redirectToFirst beside a component system rows source', () => {
    expect(
      collectPageBindingViolations({
        name: 'tables',
        path: '/tables',
        redirectToFirst: redirect,
        components: [{ type: 'list', dataSource: { system: { endpoint: '/api/admin/tables' } } }],
      })
    ).toEqual([])
  })

  test('accepts redirectToFirst beside a named catalog source reference', () => {
    expect(
      collectPageBindingViolations({
        name: 'tables',
        path: '/tables',
        redirectToFirst: redirect,
        components: [{ type: 'list', dataSource: { systemSource: 'tables' } }],
      })
    ).toEqual([])
  })

  test('accepts redirectToFirst beside a page-level list binding', () => {
    expect(
      collectPageBindingViolations({
        name: 'tables',
        path: '/tables',
        redirectToFirst: redirect,
        dataSource: { table: 'tables', mode: 'list' },
        components: [],
      })
    ).toEqual([])
  })

  test('rejects redirectToFirst on a page that resolves no list', () => {
    const [violation] = collectPageBindingViolations({
      name: 'tables',
      path: '/tables',
      redirectToFirst: redirect,
      components: [{ type: 'text', content: 'nothing here' }],
    })

    expect(violation).toContain('redirectToFirst')
  })

  test('rejects redirectToFirst beside a page-level SINGLE binding', () => {
    expect(
      collectPageBindingViolations({
        name: 'one',
        path: '/tables/:id',
        redirectToFirst: redirect,
        dataSource: { table: 'tables', mode: 'single', param: 'id' },
        components: [],
      })
    ).toHaveLength(1)
  })

  test('says nothing about a page with a list source but no redirectToFirst', () => {
    expect(
      collectPageBindingViolations({
        name: 'tables',
        path: '/tables',
        components: [{ type: 'list', dataSource: { system: { endpoint: '/api/admin/tables' } } }],
      })
    ).toEqual([])
  })
})

describe('collectPageBindingViolations — breadcrumb items XOR derive', () => {
  test('accepts an enumerated trail', () => {
    expect(
      collectPageBindingViolations({
        name: 'p',
        path: '/a/b',
        components: [{ type: 'breadcrumb', breadcrumbItems: [{ label: 'Home', href: '/' }] }],
      })
    ).toEqual([])
  })

  test('accepts a derived trail with labels', () => {
    expect(
      collectPageBindingViolations({
        name: 'p',
        path: '/a/b',
        components: [{ type: 'breadcrumb', derive: 'path', labels: { a: 'Alpha' } }],
      })
    ).toEqual([])
  })

  test('rejects declaring both an enumerated and a derived trail', () => {
    const [violation] = collectPageBindingViolations({
      name: 'p',
      path: '/a/b',
      components: [
        {
          type: 'breadcrumb',
          derive: 'path',
          breadcrumbItems: [{ label: 'Home', href: '/' }],
        },
      ],
    })

    expect(violation).toContain('breadcrumbItems')
    expect(violation).toContain('derive')
  })

  test('rejects labels without derive — the map would be inert', () => {
    const [violation] = collectPageBindingViolations({
      name: 'p',
      path: '/a/b',
      components: [
        {
          type: 'breadcrumb',
          breadcrumbItems: [{ label: 'Home', href: '/' }],
          labels: { a: 'Alpha' },
        },
      ],
    })

    expect(violation).toContain('labels')
  })

  test('accepts a derived trail with a home crumb', () => {
    expect(
      collectPageBindingViolations({
        name: 'p',
        path: '/a/b',
        components: [{ type: 'breadcrumb', derive: 'path', home: { label: '$app.name' } }],
      })
    ).toEqual([])
  })

  test('rejects a home crumb without derive — an enumerated trail states its own first item', () => {
    const [violation] = collectPageBindingViolations({
      name: 'p',
      path: '/a/b',
      components: [
        {
          type: 'breadcrumb',
          breadcrumbItems: [{ label: 'Alpha', href: '/a' }],
          home: { label: 'Home' },
        },
      ],
    })
    expect(violation).toContain('home crumb')
  })

  test('rejects unlinked without derive — it names derived path segments', () => {
    const [violation] = collectPageBindingViolations({
      name: 'p',
      path: '/settings',
      components: [
        {
          type: 'breadcrumb',
          breadcrumbItems: [{ label: 'Home', href: '/' }, { label: 'Settings' }],
          unlinked: ['settings'],
        },
      ],
    })
    expect(violation).toContain('unlinked')
  })

  test('leaves a non-breadcrumb component carrying a labels key alone', () => {
    expect(
      collectPageBindingViolations({
        name: 'p',
        path: '/a/b',
        components: [{ type: 'chart', labels: { a: 'Alpha' } }],
      })
    ).toEqual([])
  })
})

describe('collectPageBindingViolations — sidebar groups', () => {
  test('accepts a group with authored items', () => {
    expect(
      collectPageBindingViolations({
        name: 'shell',
        path: '/',
        components: [
          { type: 'sidebar', groups: [{ label: 'Data', items: [{ label: 'A', href: '/a' }] }] },
        ],
      })
    ).toEqual([])
  })

  test('accepts a group with a fetched source', () => {
    expect(
      collectPageBindingViolations({
        name: 'shell',
        path: '/',
        components: [
          {
            type: 'sidebar',
            groups: [
              {
                label: 'Tables',
                source: {
                  endpoint: '/api/admin/tables',
                  labelKey: 'name',
                  hrefTemplate: '/tables/{name}',
                },
              },
            ],
          },
        ],
      })
    ).toEqual([])
  })

  test('rejects a group with neither items nor source, naming the group', () => {
    const [violation] = collectPageBindingViolations({
      name: 'shell',
      path: '/',
      components: [{ type: 'sidebar', groups: [{ label: 'Empty' }] }],
    })

    expect(violation).toContain('"Empty"')
  })

  test('leaves a non-sidebar component carrying a groups key alone', () => {
    expect(
      collectPageBindingViolations({
        name: 'shell',
        path: '/',
        components: [{ type: 'chart', groups: [{ label: 'Empty' }] }],
      })
    ).toEqual([])
  })
})
