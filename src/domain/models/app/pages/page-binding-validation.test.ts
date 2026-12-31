/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

describe('collectPageBindingViolations — degenerate input', () => {
  test.each([
    ['null', null],
    ['a string', 'page'],
    ['a number', 3],
  ])('returns no violations for %s', (_label, value) => {
    expect(collectPageBindingViolations(value)).toEqual([])
  })

  test('returns no violations for a page with no components', () => {
    expect(collectPageBindingViolations({ name: 'p', path: '/p' })).toEqual([])
  })

  test('walks layout sections as well as components', () => {
    const violations = collectPageBindingViolations({
      name: 'p',
      path: '/p',
      layout: {
        sidebar: [{ type: 'list', dataSource: { system: { endpoint: '/api/x/:g', param: 'g' } } }],
      },
    })

    expect(violations).toHaveLength(1)
  })
})

describe('collectPageBindingViolations — derived data-table columns', () => {
  test('accepts columnsFrom over a table binding', () => {
    expect(
      collectPageBindingViolations({
        name: 'records',
        path: '/records/:table',
        components: [
          { type: 'table', dataSource: { table: '$param.table' }, columnsFrom: 'table' },
        ],
      })
    ).toEqual([])
  })

  test('rejects columnsFrom beside authored columns', () => {
    const [violation] = collectPageBindingViolations({
      name: 'records',
      path: '/records',
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts' },
          columnsFrom: 'table',
          columns: [{ field: 'title' }],
        },
      ],
    })

    expect(violation).toContain('keep one')
  })

  test('rejects columnsFrom over a system source — there are no declared fields', () => {
    const [violation] = collectPageBindingViolations({
      name: 'records',
      path: '/records',
      components: [
        {
          type: 'table',
          dataSource: { system: { endpoint: '/api/admin/agents' } },
          columnsFrom: 'table',
        },
      ],
    })

    expect(violation).toContain('without a dataSource.table')
  })

  test('leaves a grid with authored columns and no columnsFrom alone', () => {
    expect(
      collectPageBindingViolations({
        name: 'records',
        path: '/records',
        components: [
          { type: 'table', dataSource: { table: 'posts' }, columns: [{ field: 'title' }] },
        ],
      })
    ).toEqual([])
  })
})

describe('$record references are wired into the page dispatcher', () => {
  test('a reference with no record-binding ancestor is one of the page violations', () => {
    // Family 14 owns the rule and is tested in its own file. This asserts the
    // one thing that file cannot: that the dispatcher actually calls it, which
    // is how a rule goes quiet without a single test turning red.
    expect(
      collectPageBindingViolations({
        name: 'kit',
        path: '/kit',
        components: [{ type: 'specimen', subject: { type: '$record.type' } }],
      })[0]
    ).toContain('$record.type')
  })
})
