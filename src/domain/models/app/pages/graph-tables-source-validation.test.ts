/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateGraphTablesSources } from './graph-tables-source-validation'

const configWith = (dataSource: unknown, type = 'graph') => ({
  tables: [
    {
      name: 'services',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'depends_on', type: 'relationship' },
      ],
      views: [
        { id: 'live', name: 'Live' },
        { id: 'per_team', name: 'Per team', query: 'SELECT team FROM services' },
      ],
    },
    {
      name: 'links',
      fields: [
        { name: 'a', type: 'relationship' },
        { name: 'b', type: 'relationship' },
        { name: 'note', type: 'single-line-text' },
      ],
    },
  ],
  pages: [{ components: [{ type, dataSource }] }],
})

describe('validateGraphTablesSources', () => {
  test('a source naming declared tables, views and fields passes', () => {
    expect(
      validateGraphTablesSources(
        configWith({
          nodes: [{ table: 'services', view: 'Live', kind: 's', labelField: 'name' }],
          edges: [
            { table: 'links', fromField: 'a', toField: 'b', opsField: 'note' },
            { from: 'services.depends_on' },
          ],
        })
      )
    ).toEqual([])
  })

  test('an undeclared node table is refused, naming it', () => {
    const [message] = validateGraphTablesSources(
      configWith({ nodes: [{ table: 'servcies', kind: 's', labelField: 'name' }] }, 'matrix')
    )
    expect(message).toContain("'servcies'")
  })

  test('an unknown view, field or non-relationship edge end is refused', () => {
    const messages = validateGraphTablesSources(
      configWith({
        nodes: [{ table: 'services', view: 'gone', kind: 's', labelField: 'title' }],
        edges: [{ table: 'links', fromField: 'note', toField: 'b' }, { from: 'services.name' }],
      })
    )
    expect(messages).toHaveLength(4)
  })

  test('a node flagField the table does not declare is refused, naming it', () => {
    const [message] = validateGraphTablesSources(
      configWith({
        nodes: [{ table: 'services', kind: 's', labelField: 'name', flagField: 'retired' }],
      })
    )
    expect(message).toContain("flagField: field 'retired' not found on table 'services'")
  })

  test('a node view written as a query is refused, naming it and what to bind instead', () => {
    expect(
      validateGraphTablesSources(
        configWith({ nodes: [{ table: 'services', view: 'Per team', kind: 's' }] })
      )
    ).toEqual([
      "graph.dataSource.nodes[0].view: the view 'per_team' of table 'services' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead.",
    ])
  })

  test('a component that is not a graph or matrix is not read', () => {
    expect(validateGraphTablesSources(configWith({ nodes: [{ table: 'nope' }] }, 'table'))).toEqual(
      []
    )
  })
})

describe('validateGraphTablesSources — an array is not a source or an entry', () => {
  test('a dataSource written as an array is no table source', () => {
    expect(validateGraphTablesSources(configWith([{ nodes: [{ table: 'ghost' }] }]))).toEqual([])
  })

  test('a node entry written as an array names no table', () => {
    expect(validateGraphTablesSources(configWith({ nodes: [['ghost']] }))).toEqual([])
  })
})
