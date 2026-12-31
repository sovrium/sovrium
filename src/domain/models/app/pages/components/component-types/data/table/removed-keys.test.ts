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
import { migrationHintForRemovedTableKey, REMOVED_TABLE_KEYS } from './removed-keys'
import type { SchemaIssue } from 'effect'

/** The destination each removed key's message must name. */
const DESTINATION: Readonly<Record<string, RegExp>> = {
  views: /kanban.*calendar.*gallery|dataSource\.view/,
  viewLabels: /separate components/,
  kanbanGroupBy: /`kanban` component/,
  dateField: /`event-calendar` component/,
  groupBy: /views\[\].*dataSource\.view.*kept on her next visit.*for the visit/,
  toolbar: /`block\/data-table-toolbar`.*`dataSource\.bindTo`.*needs no refresh button/,
  search: /`search-input`.*`publishes: \{ bindTo: <channel>, param: q \}`.*`sharedFilter: \{\}`/,
}

/**
 * Where the toolbar's sub-keys went, every one of them named by the single
 * `toolbar` refusal — the reporter refuses the whole key and never reaches a
 * sub-key once `toolbar` is unknown.
 */
const TOOLBAR_SUB_KEY_DESTINATIONS = [
  'needs no refresh button',
  '`kanban`',
  '`views[]`',
  '`dataSource.view`',
  '`columns`',
  '`rowHeight`',
  '`groupBy`',
]

const decodeWithComponent = (component: Record<string, unknown>) =>
  Schema.decodeUnknownResult(AppSchema as never)(
    { name: 'app', pages: [{ name: 'home', path: '/', components: [component] }] },
    { onExcessProperty: 'error' }
  )

describe('migrationHintForRemovedTableKey', () => {
  test.each([...REMOVED_TABLE_KEYS])('a removed `%s` on a table names its replacement', (key) => {
    const hint = migrationHintForRemovedTableKey('table', key)
    expect(hint).toBeDefined()
    expect(hint).toContain(`\`${key}\``)
    expect(hint ?? '').toMatch(DESTINATION[key] ?? /dataSource\.view/)
  })

  test('the toolbar refusal names where every one of its sub-keys went', () => {
    const hint = migrationHintForRemovedTableKey('table', 'toolbar') ?? ''
    for (const destination of TOOLBAR_SUB_KEY_DESTINATIONS) expect(hint).toContain(destination)
  })

  test('says nothing about the same key on another component type', () => {
    // `kanbanGroupBy` is a real key on `kanban` and `dateField` on `calendar` —
    // a migration message there would send the author away from a valid config.
    expect(migrationHintForRemovedTableKey('kanban', 'kanbanGroupBy')).toBeUndefined()
    expect(migrationHintForRemovedTableKey('event-calendar', 'dateField')).toBeUndefined()
  })

  test('says nothing about a key that was never removed', () => {
    expect(migrationHintForRemovedTableKey('table', 'colums')).toBeUndefined()
  })

  test('the removed keys are really gone from the schema', () => {
    // A key both listed here and still accepted would advertise a migration
    // nobody needs to make.
    expect(
      Result.isSuccess(decodeWithComponent({ type: 'table', dataSource: { table: 'x' } }))
    ).toBe(true)
    for (const key of REMOVED_TABLE_KEYS) {
      expect(Result.isFailure(decodeWithComponent({ type: 'table', [key]: true }))).toBe(true)
    }
  })
})

const findingFor = (component: Record<string, unknown>) => {
  const result = Schema.decodeUnknownResult(AppSchema as never)(
    { name: 'app', pages: [{ name: 'home', path: '/', components: [component] }] },
    { onExcessProperty: 'error', reportInput: true }
  )
  if (Result.isSuccess(result)) throw new Error('expected the decode to fail')
  const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
  return collectExcessPropertyFindings(issue)[0]
}

describe('through the excess-property reporter', () => {
  test('a table carrying `views` is told to declare separate components', () => {
    const finding = findingFor({
      type: 'table',
      dataSource: { table: 'tasks' },
      views: ['grid', 'kanban'],
    })
    expect(finding?.key).toBe('views')
    expect(finding?.migration).toContain('`kanban`, `event-calendar` or `gallery`')
  })

  test('a toolbar carrying a 0.31 key is refused as a whole, naming that key’s destination', () => {
    const finding = findingFor({
      type: 'table',
      dataSource: { table: 'tasks' },
      toolbar: { search: true, viewSwitcher: true },
    })
    expect(finding?.key).toBe('toolbar')
    expect(finding?.migration).toContain('`block/data-table-toolbar`')
    expect(finding?.migration).toContain('`kanban`')
  })

  test('a table carrying a search box is told to publish from a search-input', () => {
    const finding = findingFor({
      type: 'table',
      dataSource: { table: 'tasks' },
      search: { enabled: true },
    })
    expect(finding?.key).toBe('search')
    expect(finding?.migration).toContain('`search-input`')
  })
})
