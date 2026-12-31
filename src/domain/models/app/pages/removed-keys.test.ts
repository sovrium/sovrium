/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { collectExcessPropertyFindings } from '@/domain/models/app/app-excess-property-report'
import { REMOVED_PAGES_HINTS, migrationHintForRemovedPagesKey } from './removed-keys'
import type { SchemaIssue } from 'effect'

/** The first excess-property finding a page carrying these components raises. */
const findingFor = (components: readonly Record<string, unknown>[]) => {
  const result = Schema.decodeUnknownResult(AppSchema as never)(
    {
      name: 'app',
      tables: [
        {
          id: 1,
          name: 'deals',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            { id: 2, name: 'stage', type: 'single-select', options: ['Open', 'Won'] },
          ],
        },
      ],
      pages: [{ name: 'home', path: '/', components }],
    },
    { onExcessProperty: 'error', reportInput: true }
  )
  if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
  const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
  return collectExcessPropertyFindings(issue)[0]
}

describe('migrationHintForRemovedPagesKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedPagesKey('pages[0]', 'path')).toBeUndefined()
    expect(migrationHintForRemovedPagesKey('pages[2]', 'name')).toBeUndefined()
  })

  test('refuses `viewTransition` on a page, saying nothing replaces it', () => {
    const hint = migrationHintForRemovedPagesKey('pages[1]', 'viewTransition')
    expect(hint).toContain('`viewTransition` has been removed')
    expect(hint).toContain('nothing replaces it')
  })

  test('says nothing about `viewTransition` below a page', () => {
    expect(
      migrationHintForRemovedPagesKey('pages[0].components[1]', 'viewTransition')
    ).toBeUndefined()
  })

  test('refuses `refreshMode` and `pollIntervalMs` on every sidebar source', () => {
    for (const path of [
      'pages[0].components[0].groups[1].source',
      'pages[0].components[0].groups[1].items[0].source',
      'pages[0].components[0].groups[0].source.childrenSource',
      'pages[2].layout.sidebar.components[0].groups[0].items[1].children[0].source',
    ]) {
      expect(migrationHintForRemovedPagesKey(path, 'refreshMode')).toContain(
        '`refreshMode` has been removed from a sidebar source'
      )
      expect(migrationHintForRemovedPagesKey(path, 'pollIntervalMs')).toContain(
        '`pollIntervalMs` has been removed from a sidebar source'
      )
    }
  })

  test("says nothing about `refreshMode` on a component's `dataSource`", () => {
    expect(
      migrationHintForRemovedPagesKey('pages[0].components[0].dataSource', 'refreshMode')
    ).toBeUndefined()
  })

  test("refuses `provider` on a composer's `gif`, naming the `connection`", () => {
    const hint = migrationHintForRemovedPagesKey('pages[0].components[3].gif', 'provider')
    expect(hint).toContain("`provider` has been removed from a composer's `gif`")
    expect(hint).toContain('`connection`')
  })

  test("refuses the two tuning keys of a component's autoSave, naming what replaces each", () => {
    const path = 'pages[0].components[1].children[0].autoSave'
    expect(migrationHintForRemovedPagesKey(path, 'autoSaveDebounceMs')).toContain('500 ms')
    expect(migrationHintForRemovedPagesKey(path, 'showSaveIndicator')).toContain('always shown')
    expect(
      migrationHintForRemovedPagesKey('pages[0].components[1]', 'showSaveIndicator')
    ).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_PAGES_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})

describe('through the excess-property reporter', () => {
  test('a column carrying `sortable` is told the engine decides from the field type', () => {
    const finding = findingFor([
      {
        type: 'table',
        dataSource: { table: 'deals' },
        columns: [{ field: 'title', sortable: true }],
      },
    ])
    expect(finding?.key).toBe('sortable')
    expect(finding?.migration).toContain('`sortable` has been removed from a table column')
    expect(finding?.migration).toContain('`rich-text`')
  })

  test('a column carrying `filterable` is told the same', () => {
    const finding = findingFor([
      {
        type: 'table',
        dataSource: { table: 'deals' },
        columns: [{ field: 'stage', filterable: false }],
      },
    ])
    expect(finding?.key).toBe('filterable')
    expect(finding?.migration).toContain('the engine decides from the field type')
  })

  test('a board carrying `drag.persistAction` is told a drop already saves', () => {
    const finding = findingFor([
      {
        type: 'kanban',
        dataSource: { table: 'deals' },
        kanbanGroupBy: { field: 'stage' },
        drag: {
          enabled: true,
          persistAction: { type: 'crud', operation: 'update', table: 'deals' },
        },
      },
    ])
    expect(finding?.key).toBe('persistAction')
    expect(finding?.migration).toContain('`kanbanGroupBy`')
    expect(finding?.migration).toContain('`drag.onDrop`')
  })

  test('a dialog carrying `hydrate`, nested in a container, is told every dialog is an island', () => {
    const finding = findingFor([
      {
        type: 'container',
        children: [{ type: 'dialog', hydrate: false, props: { id: 'notes', title: 'Notes' } }],
      },
    ])
    expect(finding?.key).toBe('hydrate')
    expect(finding?.migration).toContain('every dialog mounts as an island')
  })

  test('a sidebar carrying `persist` is told the fold is always remembered', () => {
    const finding = findingFor([{ type: 'sidebar', collapsible: 'icon', persist: 'none' }])
    expect(finding?.key).toBe('persist')
    expect(finding?.migration).toContain('`sidebar_state`')
  })

  test('a search box carrying `debounceMs` is told the pause is 250 ms', () => {
    const finding = findingFor([
      { type: 'search-input', publishes: { bindTo: 'deals', param: 'q' }, debounceMs: 300 },
    ])
    expect(finding?.key).toBe('debounceMs')
    expect(finding?.migration).toContain('`debounceMs` has been removed from `search-input`')
    expect(finding?.migration).toContain('250 ms')
  })

  test('a select carrying `clearable` is told the clear control follows `required`', () => {
    const finding = findingFor([
      { type: 'select', clearable: true, options: [{ label: 'Open', value: 'open' }] },
    ])
    expect(finding?.key).toBe('clearable')
    expect(finding?.migration).toContain('unless its field is required')
  })

  test('a grid carrying `pageSizeOptions` is told the sizes every grid offers', () => {
    const finding = findingFor([
      {
        type: 'table',
        dataSource: { table: 'deals' },
        pagination: { pageSize: 10, pageSizeOptions: [10, 25] },
      },
    ])
    expect(finding?.key).toBe('pageSizeOptions')
    expect(finding?.migration).toContain('25, 50 and 100')
  })

  test('a collapsible keeps `hydrate`', () => {
    const result = Schema.decodeUnknownResult(AppSchema as never)(
      {
        name: 'app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'collapsible',
                hydrate: true,
                triggerLabel: 'Details',
                children: [{ type: 'text', content: 'More' }],
              },
            ],
          },
        ],
      },
      { onExcessProperty: 'error' }
    )
    expect(Result.isSuccess(result)).toBe(true)
  })
})
