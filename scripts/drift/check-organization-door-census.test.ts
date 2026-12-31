/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { runCanaries } from '../lib/drift/canaries'
import {
  ORGANIZATION_COLUMN,
  OWED,
  ROUTE_CANARIES,
  TABLE_CANARIES,
  censusEngineTables,
  censusPluginRoutes,
  censusRunTimeNames,
  endpointsOf,
  judgeTablesAndRoutes,
  serverOnlyKey,
  type TableRow,
} from './check-organization-door-census'
import type { EngineDialect, EngineTable } from '../lib/drift/organization-engine-tables'

const KEY = 'system.runs'

const table = (
  columns: readonly string[],
  dialect: EngineDialect = 'postgres',
  references: readonly string[] = [],
  key = KEY
): EngineTable => ({ key, dialect, columns, references })

const row = (fields: Partial<TableRow>): TableRow => ({
  verdict: 'instance',
  reason: 'a reason',
  ...fields,
})

const judge = (tables: readonly EngineTable[], rows: Readonly<Record<string, TableRow>>) =>
  censusEngineTables({ tables, rows })

describe('engine tables', () => {
  test('a table with no row, and a row with no table, are both findings', () => {
    expect(judge([table(['id'])], {})).toHaveLength(1)
    expect(judge([], { [KEY]: row({}) })[0]).toContain('no database has any more')
  })

  test('an owed column is silent while absent and a finding on the database that has it', () => {
    const owed = { [KEY]: row({ verdict: 'own', column: OWED }) }
    expect(judge([table(['id'])], owed)).toEqual([])
    const [finding] = judge([table(['id']), table(['id', ORGANIZATION_COLUMN], 'sqlite')], owed)
    expect(finding).toContain('exists on sqlite')
  })

  test('a named column must be on every declaration of the table', () => {
    const named = { [KEY]: row({ verdict: 'own', column: ORGANIZATION_COLUMN }) }
    const has = ['id', ORGANIZATION_COLUMN]
    expect(judge([table(has), table(has, 'sqlite')], named)).toEqual([])
    const [finding] = judge([table(has), table(['id'], 'sqlite')], named)
    expect(finding).toContain('absent on sqlite')
  })

  test('an own row without a column says nothing, so it fails', () => {
    expect(judge([table(['id'])], { [KEY]: row({ verdict: 'own' }) })).toHaveLength(1)
  })

  test('a through row needs a limited parent and a foreign key on each database', () => {
    const parentKey = 'system.parents'
    const parent = table(['id'], 'postgres', [], parentKey)
    const child = row({ verdict: 'through', parent: parentKey })
    const limited = row({ verdict: 'own', column: OWED })
    expect(
      judge([parent, table(['id'], 'postgres', [parentKey])], {
        [parentKey]: limited,
        [KEY]: child,
      })
    ).toEqual([])
    expect(
      judge([parent, table(['id'], 'sqlite')], { [parentKey]: limited, [KEY]: child })[0]
    ).toContain('no foreign key')
    expect(
      judge([parent, table(['id'], 'postgres', [parentKey])], {
        [parentKey]: row({}),
        [KEY]: child,
      })[0]
    ).toContain('nothing limits it')
    expect(judge([table(['id'])], { [KEY]: row({ verdict: 'through' }) })[0]).toContain(
      'names its parent'
    )
  })

  test('a record row must name a record', () => {
    const kept = { [KEY]: row({ verdict: 'record' }) }
    expect(judge([table(['table_name', 'record_id'])], kept)).toEqual([])
    expect(judge([table(['record_id'])], kept)).toHaveLength(1)
    expect(judge([table(['table_name'])], kept)).toHaveLength(1)
  })

  test('an organisation column on a table judged otherwise is a finding', () => {
    const carrying = [table(['id', ORGANIZATION_COLUMN])]
    expect(judge(carrying, { [KEY]: row({}) })[0]).toContain('is judged instance')
    expect(judge(carrying, { [KEY]: row({ verdict: 'person' }) })).toHaveLength(1)
    expect(judge(carrying, { [KEY]: row({ verdict: 'identity' }) })).toEqual([])
  })

  test('fields belonging to another verdict, and an empty reason, are findings', () => {
    expect(judge([table(['id'])], { [KEY]: row({ column: OWED }) })).toHaveLength(1)
    expect(judge([table(['id'])], { [KEY]: row({ parent: 'system.x' }) })).toHaveLength(1)
    expect(judge([table(['id'])], { [KEY]: row({ reason: ' ' }) })).toHaveLength(1)
  })
})

describe('tables named at run time', () => {
  test('a new file and a stale row are findings, a matched pair is not', () => {
    expect(censusRunTimeNames(['src/a.ts'], { 'src/a.ts': 'reviewed' })).toEqual([])
    expect(censusRunTimeNames(['src/a.ts'], {})).toHaveLength(1)
    expect(censusRunTimeNames([], { 'src/a.ts': 'reviewed' })).toHaveLength(1)
  })
})

describe('plugin routes', () => {
  const list = { name: 'listOrganizations', path: '/organization/list' }

  test('a route an upgrade adds or drops is a finding', () => {
    expect(censusPluginRoutes({ endpoints: [list], rows: {} })).toHaveLength(1)
    const stale = { '/organization/list': { tenantMode: 'wrapped', reason: 'r' } } as const
    expect(censusPluginRoutes({ endpoints: [], rows: stale })).toHaveLength(1)
    expect(censusPluginRoutes({ endpoints: [list], rows: stale })).toEqual([])
  })

  test('server-only names an endpoint with no address, and only one', () => {
    const addMember = { name: 'addMember' }
    const key = serverOnlyKey('addMember')
    const judged = (tenantMode: 'server-only' | 'closed') =>
      censusPluginRoutes({ endpoints: [addMember], rows: { [key]: { tenantMode, reason: 'r' } } })
    expect(judged('server-only')).toEqual([])
    expect(judged('closed')).toHaveLength(1)
  })

  test('endpoints are read off the plugin object, pathless ones included', () => {
    const plugin = { endpoints: { list: { path: '/organization/list' }, addMember: {} } }
    expect(endpointsOf(plugin)).toEqual([
      { name: 'list', path: '/organization/list' },
      { name: 'addMember' },
    ])
    expect(endpointsOf({})).toEqual([])
  })
})

describe('the instrument', () => {
  test('a canary set throws when its classifier stops seeing', () => {
    expect(() => runCanaries('probe', TABLE_CANARIES, () => false)).toThrow('canary FAILED')
    expect(() => runCanaries('probe', ROUTE_CANARIES, () => true)).toThrow('canary FAILED')
  })

  // Doors and writers are judged by parsing all of `src/`, which the Global Drift Check does on
  // every gate: repeating it here passed the time limit of a test on a loaded machine.
  test('the committed rows judge the real tables and the installed plugin', async () => {
    const { failures, rows } = await judgeTablesAndRoutes()
    expect(failures).toEqual([])
    expect(Object.keys(rows).length).toBeGreaterThan(100)
  })
})
