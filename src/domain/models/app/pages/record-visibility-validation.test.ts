/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

describe('visibility.record requires a record-binding ancestor', () => {
  const gatedLink = { type: 'link', visibility: { record: { field: 'declared', eq: false } } }

  test('accepts the gate inside a list row template, at any depth', () => {
    expect(
      collectPageBindingViolations({
        name: 'exports',
        path: '/exports',
        components: [
          {
            type: 'list',
            dataSource: { table: 'exports', mode: 'list' },
            children: [{ type: 'container', children: [gatedLink] }],
          },
        ],
      })
    ).toEqual([])
  })

  test('accepts it under a rows-envelope system source', () => {
    expect(
      collectPageBindingViolations({
        name: 'exports',
        path: '/exports',
        components: [
          {
            type: 'list',
            dataSource: { system: { endpoint: '/api/admin/design-system/exports' } },
            children: [gatedLink],
          },
        ],
      })
    ).toEqual([])
  })

  test('accepts it on a collection page, where the PAGE binds the record', () => {
    expect(
      collectPageBindingViolations({
        name: 'post',
        path: '/posts/:slug',
        dataSource: { table: 'posts', mode: 'single', param: 'slug' },
        components: [gatedLink],
      })
    ).toEqual([])
  })

  test('refuses it on a top-level component, naming the component type', () => {
    const [violation] = collectPageBindingViolations({
      name: 'exports',
      path: '/exports',
      components: [gatedLink],
    })

    expect(violation).toContain('visibility.record')
    expect(violation).toContain('"link" component')
    expect(violation).toContain('no record-binding ancestor')
  })

  test('refuses it on a contentDir page, whose articles hand a component no record', () => {
    const [violation] = collectPageBindingViolations({
      name: 'guide',
      path: '/guides/:slug',
      contentDir: { directory: 'guides', slugFrom: 'filename' },
      components: [gatedLink],
    })

    expect(violation).toContain('no record-binding ancestor')
    expect(violation).toContain('`visibility.when`, `visibility.roles` or `visibility.condition`')
  })

  test('accepts it on a contentDir page inside a row template, which reads its rows', () => {
    expect(
      collectPageBindingViolations({
        name: 'guide',
        path: '/guides/:slug',
        contentDir: { directory: 'guides', slugFrom: 'filename' },
        components: [{ type: 'list', dataSource: { table: 'posts' }, children: [gatedLink] }],
      })
    ).toEqual([])
  })

  test('refuses it in the page layout, which binds no record either', () => {
    expect(
      collectPageBindingViolations({
        name: 'exports',
        path: '/exports',
        layout: [gatedLink],
        components: [],
      })
    ).toHaveLength(1)
  })

  test('refuses a component gating itself on the record it is about to fetch', () => {
    // The ancestor must be PROPER: a self-binding record-field resolves its own
    // dataSource after visibility would already have been decided.
    expect(
      collectPageBindingViolations({
        name: 'detail',
        path: '/detail/:id',
        components: [
          {
            type: 'record-field',
            dataSource: { table: 'exports', mode: 'single', param: 'id' },
            visibility: { record: { field: 'declared', eq: false } },
            props: { field: 'bytes' },
          },
        ],
      })
    ).toHaveLength(1)
  })

  test('reads the runtime props.visibility convention, and reports the node once', () => {
    expect(
      collectPageBindingViolations({
        name: 'exports',
        path: '/exports',
        components: [
          { type: 'link', props: { visibility: { record: { field: 'declared', eq: false } } } },
        ],
      })
    ).toHaveLength(1)
  })

  test('refuses a predicate with a field but no operator — an inert gate', () => {
    // This is also what a MISSPELLED operator decodes to: Effect's non-strict
    // Struct drops the unknown key, leaving a predicate that matches every row.
    const [violation] = collectPageBindingViolations({
      name: 'exports',
      path: '/exports',
      components: [
        {
          type: 'list',
          dataSource: { table: 'exports', mode: 'list' },
          children: [{ type: 'link', visibility: { record: { field: 'declared' } } }],
        },
      ],
    })

    expect(violation).toContain('no operator')
    expect(violation).toContain('eq')
  })

  test('leaves a session-scoped visibility block alone', () => {
    expect(
      collectPageBindingViolations({
        name: 'exports',
        path: '/exports',
        components: [
          {
            type: 'link',
            visibility: {
              when: 'authenticated',
              condition: { field: '$user.plan', operator: 'eq', value: 'premium' },
            },
          },
        ],
      })
    ).toEqual([])
  })
})
