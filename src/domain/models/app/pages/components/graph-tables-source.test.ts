/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { GraphTablesSourceSchema } from './graph-tables-source'

const decode = Schema.decodeUnknownSync(GraphTablesSourceSchema)

describe('GraphTablesSourceSchema', () => {
  test('decodes nodes from two tables and edges from a link table and a relationship field', () => {
    const decoded = decode({
      nodes: [
        { table: 'services', kind: 'service', labelField: 'name', stateField: 'health' },
        { table: 'teams', view: 'active', kind: 'team', labelField: 'name', idField: 'code' },
      ],
      edges: [
        { table: 'ownerships', fromField: 'team', toField: 'service', opsField: 'grants' },
        { from: 'services.depends_on', kind: 'depends' },
      ],
    })
    expect(decoded.nodes).toHaveLength(2)
    expect(decoded.edges).toHaveLength(2)
  })

  test('accepts a state map translating field values to drawing states', () => {
    const decoded = decode({
      nodes: [
        {
          table: 'services',
          kind: 'service',
          labelField: 'name',
          stateField: 'health',
          stateMap: { Live: 'ok', Down: 'failed' },
        },
      ],
    })
    expect(decoded.nodes[0]?.stateMap).toEqual({ Live: 'ok', Down: 'failed' })
  })

  test('carries a flag field on a node entry, the field a graph flag reads as `flag`', () => {
    const decoded = decode({
      nodes: [{ table: 'services', kind: 'service', labelField: 'name', flagField: 'deprecated' }],
    })
    expect(decoded.nodes[0]?.flagField).toBe('deprecated')
  })

  test('refuses an empty node list and a relationship edge not written as table.field', () => {
    expect(() => decode({ nodes: [] })).toThrow('at ["nodes"]')
    expect(() =>
      decode({
        nodes: [{ table: 'tasks', kind: 'task', labelField: 'title' }],
        edges: [{ from: 'depends_on' }],
      })
    ).toThrow()
  })

  test('requires a kind and a label field on every node entry', () => {
    expect(() => decode({ nodes: [{ table: 'tasks', labelField: 'title' }] })).toThrow('kind')
    expect(() => decode({ nodes: [{ table: 'tasks', kind: 'task' }] })).toThrow('labelField')
  })
})
