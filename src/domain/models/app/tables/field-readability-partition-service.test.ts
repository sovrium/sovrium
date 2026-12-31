/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { partitionFieldsByReaders } from './field-readability-partition-service'
import type { App } from '@/domain/models/app'

const appWith = (permissions: unknown, groups?: ReadonlyArray<{ readonly name: string }>): App =>
  ({
    name: 'desk',
    ...(groups !== undefined && { auth: { strategies: [], groups } }),
    tables: [
      {
        id: 1,
        name: 'cases',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'notes', type: 'single-line-text' },
          { id: 3, name: 'cost_center', type: 'single-line-text' },
        ],
        permissions,
      },
    ],
  }) as unknown as App

describe('partitionFieldsByReaders', () => {
  test('fields every caller reads alike share one group', () => {
    const app = appWith({
      read: 'authenticated',
      fields: [{ field: 'cost_center', read: ['admin'] }],
    })
    expect(partitionFieldsByReaders(app, 'cases', ['title', 'notes'])).toEqual([['title', 'notes']])
  })

  test('with no field grants the built-in default rules count: a viewer reads the title only', () => {
    const app = appWith({ read: 'authenticated' })
    expect(partitionFieldsByReaders(app, 'cases', ['title', 'notes'])).toEqual([
      ['title'],
      ['notes'],
    ])
  })

  test('a field only some roles read forms its own group, declared order kept', () => {
    const app = appWith({
      read: 'authenticated',
      fields: [{ field: 'cost_center', read: ['admin'] }],
    })
    expect(partitionFieldsByReaders(app, 'cases', ['title', 'cost_center', 'notes'])).toEqual([
      ['title', 'notes'],
      ['cost_center'],
    ])
  })

  test('two fields with different grants form two groups', () => {
    const app = appWith({
      read: ['admin', 'member', 'viewer'],
      fields: [
        { field: 'notes', read: ['admin', 'member'] },
        { field: 'cost_center', read: ['admin'] },
      ],
    })
    expect(partitionFieldsByReaders(app, 'cases', ['title', 'notes', 'cost_center'])).toEqual([
      ['title'],
      ['notes'],
      ['cost_center'],
    ])
  })

  test('a field granted to a declared group is told apart from the rest', () => {
    const app = appWith(
      { read: 'authenticated', fields: [{ field: 'notes', read: ['group:finance'] }] },
      [{ name: 'finance' }]
    )
    expect(partitionFieldsByReaders(app, 'cases', ['title', 'notes'])).toEqual([
      ['title'],
      ['notes'],
    ])
  })

  test('an undeclared table yields one group', () => {
    expect(partitionFieldsByReaders(appWith(undefined), 'ghost', ['a', 'b'])).toEqual([['a', 'b']])
  })

  test('a write-only field is in no group, so no chunk holds its value', () => {
    const app = {
      name: 'cloud',
      tables: [
        {
          id: 1,
          name: 'apps',
          fields: [
            { id: 1, name: 'slug', type: 'single-line-text' },
            { id: 2, name: 'secret', type: 'single-line-text', writeOnly: true },
          ],
          permissions: { read: 'authenticated' },
        },
      ],
    } as unknown as App
    expect(partitionFieldsByReaders(app, 'apps', ['slug', 'secret']).flat()).toEqual(['slug'])
  })
})
