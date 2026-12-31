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
import {
  migrationHintForRemovedModuleKey,
  REMOVED_SEARCH_CARRIERS,
  removedSearchMessage,
} from './removed-keys'
import type { SchemaIssue } from 'effect'

describe('removedSearchMessage', () => {
  test('names the component type, the publishing search-input and the subscription', () => {
    const message = removedSearchMessage('kanban')
    expect(message).toStartWith('`search` has been removed from `kanban`')
    expect(message).toContain('`publishes: { bindTo: <channel>, param: q }`')
    expect(message).toContain('`block/data-table-toolbar`')
    expect(message).toContain('`dataSource.bindTo: <channel>`')
    expect(message).toContain('`sharedFilter: {}`')
  })
})

describe('migrationHintForRemovedModuleKey', () => {
  test('covers the twelve data components other than table', () => {
    expect([...REMOVED_SEARCH_CARRIERS].toSorted()).toEqual(
      [
        'carousel',
        'chart',
        'container',
        'event-calendar',
        'form',
        'gallery',
        'graph',
        'kanban',
        'kpi',
        'list',
        'matrix',
        'timeline',
      ].toSorted()
    )
    for (const type of REMOVED_SEARCH_CARRIERS) {
      expect(migrationHintForRemovedModuleKey(type, 'search')).toBe(removedSearchMessage(type))
    }
  })

  test('says nothing about the search of a tree or a command menu, or another key', () => {
    expect(migrationHintForRemovedModuleKey('tree', 'search')).toBeUndefined()
    expect(migrationHintForRemovedModuleKey('command', 'search')).toBeUndefined()
    expect(migrationHintForRemovedModuleKey('kanban', 'serch')).toBeUndefined()
    expect(migrationHintForRemovedModuleKey(undefined, 'search')).toBeUndefined()
  })
})

const findingFor = (component: Record<string, unknown>) => {
  const result = Schema.decodeUnknownResult(AppSchema as never)(
    {
      name: 'app',
      tables: [
        { id: 1, name: 'deals', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
      ],
      pages: [{ name: 'home', path: '/', components: [component] }],
    },
    { onExcessProperty: 'error', reportInput: true }
  )
  if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
  const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
  return collectExcessPropertyFindings(issue)[0]
}

describe('through the excess-property reporter', () => {
  test('a gallery carrying a search box is refused, naming the search-input publisher', () => {
    const finding = findingFor({
      type: 'gallery',
      dataSource: { table: 'deals' },
      search: { enabled: true },
    })
    expect(finding?.key).toBe('search')
    expect(finding?.migration).toContain('`search-input`')
  })
})
