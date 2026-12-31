/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildGraphTablesEnvelope,
  listFieldIndexOf,
  relationshipIndexOf,
  viewFiltersAsDataFilters,
} from './graph-tables-source-service'
import type { GraphTablesSource } from './components/graph-tables-source'

const tables = [
  { name: 'teams', fields: [{ name: 'name', type: 'single-line-text' }] },
  {
    name: 'services',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'health', type: 'single-line-text' },
      {
        name: 'depends_on',
        type: 'relationship',
        relatedTable: 'services',
        relationType: 'many-to-many',
      },
      { name: 'parent', type: 'relationship', relatedTable: 'services' },
    ],
  },
  {
    name: 'ownerships',
    fields: [
      { name: 'team', type: 'relationship', relatedTable: 'teams' },
      { name: 'service', type: 'relationship', relatedTable: 'services' },
      { name: 'level', type: 'single-line-text' },
      { name: 'primary', type: 'checkbox' },
    ],
  },
]

const source: GraphTablesSource = {
  nodes: [
    { table: 'teams', kind: 'team', labelField: 'name' },
    {
      table: 'services',
      kind: 'service',
      labelField: 'name',
      stateField: 'health',
      stateMap: { Down: 'failed' },
    },
  ],
  edges: [
    {
      table: 'ownerships',
      fromField: 'team',
      toField: 'service',
      kind: 'owns',
      opsField: 'level',
      flagField: 'primary',
    },
    { from: 'services.depends_on', kind: 'depends' },
    { from: 'services.parent' },
  ],
}

describe('buildGraphTablesEnvelope', () => {
  const envelope = buildGraphTablesEnvelope(
    source,
    {
      nodeRows: [
        [{ id: 1, name: 'Payments' }],
        [
          { id: 10, name: 'Checkout', health: 'Down', parent: null },
          { id: 11, name: 'Ledger', health: 'Up', parent: 10 },
        ],
      ],
      linkRows: new Map([
        [
          0,
          [
            { id: 5, team: 1, service: 10, level: 'CR', primary: 1 },
            { id: 6, team: 2, service: 11, level: 'R', primary: 0 },
          ],
        ],
      ]),
      fieldLinks: new Map([[1, new Map([['10', ['11', '99']]])]]),
    },
    relationshipIndexOf(tables)
  )

  test('qualifies node ids by table and maps states', () => {
    expect(envelope.nodes).toEqual([
      { id: 'teams:1', label: 'Payments', kind: 'team' },
      { id: 'services:10', label: 'Checkout', kind: 'service', state: 'failed' },
      { id: 'services:11', label: 'Ledger', kind: 'service', state: 'Up' },
    ])
  })

  test('draws link-table edges with ops and flag, and drops an edge to an unread node', () => {
    const owns = envelope.edges.filter((edge) => edge['kind'] === 'owns')
    expect(owns).toEqual([
      {
        id: 'ownerships:5',
        from: 'teams:1',
        to: 'services:10',
        kind: 'owns',
        ops: 'CR',
        flag: true,
      },
    ])
  })

  test('draws many-to-many and single-key field edges between read nodes only', () => {
    const fieldEdges = envelope.edges.filter((edge) => edge['kind'] !== 'owns')
    expect(fieldEdges.map((edge) => [edge['from'], edge['to'], edge['kind']])).toEqual([
      ['services:10', 'services:11', 'depends'],
      ['services:11', 'services:10', undefined],
    ])
  })
})

describe('buildGraphTablesEnvelope — a node entry flagField', () => {
  test('carries the flag cell as a boolean `flag`, and nothing on an entry without one', () => {
    const flagged = buildGraphTablesEnvelope(
      {
        nodes: [
          { table: 'teams', kind: 'team', labelField: 'name' },
          { table: 'services', kind: 'service', labelField: 'name', flagField: 'deprecated' },
        ],
      },
      {
        nodeRows: [
          [{ id: 1, name: 'Payments' }],
          [
            { id: 10, name: 'Checkout', deprecated: 0 },
            { id: 11, name: 'Mailer', deprecated: true },
          ],
        ],
        linkRows: new Map(),
        fieldLinks: new Map(),
      },
      relationshipIndexOf(tables)
    )
    expect(flagged.nodes).toEqual([
      { id: 'teams:1', label: 'Payments', kind: 'team' },
      { id: 'services:10', label: 'Checkout', kind: 'service', flag: false },
      { id: 'services:11', label: 'Mailer', kind: 'service', flag: true },
    ])
  })
})

describe('viewFiltersAsDataFilters', () => {
  test('translates a single condition and an and group', () => {
    expect(viewFiltersAsDataFilters({ field: 'active', operator: 'equals', value: true })).toEqual([
      { field: 'active', operator: 'eq', value: true },
    ])
    expect(
      viewFiltersAsDataFilters({
        and: [
          { field: 'age', operator: 'greaterThan', value: 18 },
          { field: 'notes', operator: 'isNotEmpty' },
          { field: 'done', operator: 'isFalse' },
        ],
      })
    ).toEqual([
      { field: 'age', operator: 'gt', value: 18 },
      { field: 'notes', operator: 'isNotEmpty' },
      { field: 'done', operator: 'eq', value: false },
    ])
  })

  test('has no translation for an or group or startsWith', () => {
    expect(
      viewFiltersAsDataFilters({ or: [{ field: 'a', operator: 'equals', value: 'x' }] })
    ).toBeUndefined()
    expect(
      viewFiltersAsDataFilters({ field: 'a', operator: 'startsWith', value: 'x' })
    ).toBeUndefined()
  })

  test('reads an or group with no alternative as matching no row', () => {
    expect(
      viewFiltersAsDataFilters({
        and: [{ field: 'status', operator: 'equals', value: 'open' }, { or: [] }],
      })
    ).toEqual([
      { field: 'status', operator: 'eq', value: 'open' },
      { field: 'id', operator: 'in', value: [] },
    ])
  })

  test('keeps a condition the engine rewrote on a field holding several values', () => {
    const written = [
      { field: 'topics', operator: 'holdsNoListMember', value: ['law'] },
      { field: 'labels', operator: 'matchesLinkedRecords', value: { ids: ['7'] } },
    ]
    expect(viewFiltersAsDataFilters({ and: written })).toEqual(written as never)
  })

  test('reads no filters as none', () => {
    expect(viewFiltersAsDataFilters(undefined)).toEqual([])
  })
})

describe('buildGraphTablesEnvelope — a multi-select opsField', () => {
  const grantsTables = [
    { name: 'teams', fields: [{ name: 'name', type: 'single-line-text' }] },
    { name: 'services', fields: [{ name: 'name', type: 'single-line-text' }] },
    {
      name: 'ownerships',
      fields: [
        { name: 'team', type: 'relationship', relatedTable: 'teams' },
        { name: 'service', type: 'relationship', relatedTable: 'services' },
        { name: 'grants', type: 'multi-select' },
        { name: 'note', type: 'single-line-text' },
      ],
    },
  ]
  const opsOf = (opsField: string, value: unknown, locale: string | undefined) =>
    buildGraphTablesEnvelope(
      {
        nodes: [
          { table: 'teams', kind: 'team', labelField: 'name' },
          { table: 'services', kind: 'service', labelField: 'name' },
        ],
        edges: [{ table: 'ownerships', fromField: 'team', toField: 'service', opsField }],
      },
      {
        nodeRows: [[{ id: 1, name: 'Sales' }], [{ id: 1, name: 'Orders' }]],
        linkRows: new Map([[0, [{ id: 1, team: 1, service: 1, [opsField]: value }]]]),
        fieldLinks: new Map(),
      },
      relationshipIndexOf(grantsTables),
      { listFields: listFieldIndexOf(grantsTables), locale }
    ).edges[0]?.['ops']

  test('joins a stored array the page language way', () => {
    expect(opsOf('grants', ['Reads', 'Writes', 'Deletes'], 'en-GB')).toBe(
      'Reads, Writes and Deletes'
    )
    expect(opsOf('grants', ['Reads', 'Writes'], 'fr-FR')).toBe('Reads et Writes')
  })

  test('reads the JSON text SQLite stores as the same list', () => {
    expect(opsOf('grants', '["Reads","Writes"]', 'en-GB')).toBe('Reads and Writes')
  })

  test('draws no operations for an empty list', () => {
    expect(opsOf('grants', [], 'en-GB')).toBeUndefined()
  })

  test('draws no operations for list text that does not parse, never its raw text', () => {
    expect(opsOf('grants', '["Reads', 'en-GB')).toBeUndefined()
    expect(opsOf('grants', 'Reads', 'en-GB')).toBeUndefined()
  })

  test('prints a text opsField as written, even when it looks like a list', () => {
    expect(opsOf('note', '["Reads"]', 'en-GB')).toBe('["Reads"]')
  })

  test('indexes only the multi-select fields of each table', () => {
    expect([...(listFieldIndexOf(grantsTables).get('ownerships') ?? [])]).toEqual(['grants'])
  })
})
