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
  migrationHintForRemovedDataSourceKey,
  REMOVED_DATA_SOURCE_KEYS,
} from './data-source-removed-keys'
import type { SchemaIssue } from 'effect'

describe('migrationHintForRemovedDataSourceKey', () => {
  test('lists every removed key', () => {
    expect(REMOVED_DATA_SOURCE_KEYS).toEqual([
      'targetId',
      'searchEngine',
      'debounceMs',
      'refreshMode',
      'pollIntervalMs',
    ])
  })

  test('refuses searchEngine, naming fullTextSearch and the records page', () => {
    const hint = migrationHintForRemovedDataSourceKey(
      'pages[0].components[1].dataSource',
      'searchEngine'
    )
    expect(hint).toContain('`searchEngine` has been removed')
    expect(hint).toContain('`fullTextSearch`')
    expect(hint).toContain('100 rows')
  })

  test('refuses debounceMs, naming the 250 ms pause', () => {
    const hint = migrationHintForRemovedDataSourceKey(
      'pages[0].components[1].dataSource',
      'debounceMs'
    )
    expect(hint).toContain('`debounceMs` has been removed')
    expect(hint).toContain('250 ms')
  })

  test('targetId names publishes and the subscription', () => {
    const hint = migrationHintForRemovedDataSourceKey(
      'pages[0].components[1].dataSource',
      'targetId'
    )
    expect(hint).toContain('`dataSource.targetId`')
    expect(hint).toContain('`publishes: { bindTo: <channel>, field, operator }`')
    expect(hint).toContain('`sharedFilter: {}`')
  })

  test('answers at any depth of a page or a component template', () => {
    for (const path of [
      'pages[0].components[0].children[2].dataSource',
      'components[3].dataSource',
    ]) {
      expect(migrationHintForRemovedDataSourceKey(path, 'targetId')).toBeDefined()
    }
  })

  test('says nothing of targetId outside a component data source, or about another key', () => {
    expect(migrationHintForRemovedDataSourceKey('pages[0].dataSource', 'targetId')).toBeUndefined()
    expect(
      migrationHintForRemovedDataSourceKey('pages[0].components[0].dataSource', 'tabel')
    ).toBeUndefined()
  })
})

/** The sentence for `refreshMode` on a data source, exactly as an author reads it. */
const DATA_SOURCE_REFRESH =
  '`dataSource.refreshMode` has been removed: a component bound to a table now follows it live for every signed-in reader, and is refreshed after every write made on the page. A `table` with no `columns` no longer edits in place: declare its columns, with `editable: true` on those to edit. Delete the `refreshMode` line.'

describe('the refresh keys the engine now owns', () => {
  test('refreshMode is refused on every node a data source schema decodes, ending with the line to delete', () => {
    for (const path of [
      'pages[0].components[2].dataSource',
      'pages[0].dataSource',
      'pages[0].components[0].panels[1].count',
      'pages[0].components[0].children[1].dataSource',
    ]) {
      expect(migrationHintForRemovedDataSourceKey(path, 'refreshMode')).toBe(DATA_SOURCE_REFRESH)
    }
  })

  test("a table source's pollIntervalMs names where it stays", () => {
    const hint = migrationHintForRemovedDataSourceKey(
      'pages[0].components[0].dataSource',
      'pollIntervalMs'
    )
    expect(hint).toBe(
      '`dataSource.pollIntervalMs` has been removed from a table source: it only paced `refreshMode: poll`, and a table source now follows its table live. Delete the `pollIntervalMs` line; `pollIntervalMs` stays on a `system` read.'
    )
  })

  test("a system read's own refreshMode gets the system sentence, and its pollIntervalMs none", () => {
    const path = 'pages[0].components[1].dataSource.system'
    expect(migrationHintForRemovedDataSourceKey(path, 'refreshMode')).toBe(
      '`refreshMode` has been removed from a `system` read: `pollIntervalMs` alone now re-reads the endpoint on its interval, and a read without it is read once. Delete the `refreshMode` line. With `refreshMode: poll` and no `pollIntervalMs`, write `pollIntervalMs: 30000` to keep the 30-second default.'
    )
    expect(migrationHintForRemovedDataSourceKey(path, 'pollIntervalMs')).toBeUndefined()
  })

  test('says nothing of the keys on a node that is no data source', () => {
    expect(
      migrationHintForRemovedDataSourceKey('pages[0].components[0]', 'refreshMode')
    ).toBeUndefined()
  })
})

describe('through the excess-property reporter', () => {
  test('a grid carrying a targetId is refused, naming publishes', () => {
    const result = Schema.decodeUnknownResult(AppSchema as never)(
      {
        name: 'app',
        tables: [
          { id: 1, name: 'deals', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'table', dataSource: { table: 'deals', targetId: 'grid' } }],
          },
        ],
      },
      { onExcessProperty: 'error', reportInput: true }
    )
    if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
    const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
    const finding = collectExcessPropertyFindings(issue)[0]
    expect(finding?.key).toBe('targetId')
    expect(finding?.migration).toContain('`publishes')
  })

  test('a search list carrying searchEngine is refused, naming fullTextSearch', () => {
    const result = Schema.decodeUnknownResult(AppSchema as never)(
      {
        name: 'app',
        tables: [
          { id: 1, name: 'deals', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'list',
                dataSource: { table: 'deals', mode: 'search', searchEngine: 'fts' },
              },
            ],
          },
        ],
      },
      { onExcessProperty: 'error', reportInput: true }
    )
    if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
    const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
    const finding = collectExcessPropertyFindings(issue)[0]
    expect(finding?.key).toBe('searchEngine')
    expect(finding?.migration).toContain('`fullTextSearch`')
  })
})
