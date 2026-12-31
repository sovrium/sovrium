/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { windowRelationSql } from './lookup-window-columns'
import type { Table } from '@/domain/models/app/tables'

/** Clients with a tier, projects billed to one and logging time entries. */
const ledger = (rollupFilters?: unknown) =>
  [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'tier', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'projects',
      fields: [
        { id: 1, name: 'status', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'client_tier',
          type: 'lookup',
          relationshipField: 'client',
          relatedField: 'tier',
        },
        {
          id: 4,
          name: 'entries',
          type: 'relationship',
          relatedTable: 'time_entries',
          relationType: 'one-to-many',
          reciprocalField: 'project',
        },
        {
          id: 5,
          name: 'hours',
          type: 'rollup',
          relationshipField: 'entries',
          relatedField: 'hours',
          aggregation: 'sum',
          ...(rollupFilters === undefined ? {} : { filters: rollupFilters }),
        },
        { id: 6, name: 'entry_count', type: 'count', relationshipField: 'entries' },
        { id: 7, name: 'minutes', type: 'formula', formula: 'hours * 60', resultType: 'decimal' },
      ],
    },
    {
      id: 3,
      name: 'time_entries',
      fields: [
        {
          id: 1,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
        },
        { id: 2, name: 'hours', type: 'decimal' },
      ],
    },
  ] as unknown as readonly Table[]

const projects = (tables: readonly Table[]): Table => tables[1] as Table

describe('windowRelationSql', () => {
  test('a table with no view has nothing to narrow', () => {
    const tables = ledger()
    expect(windowRelationSql(tables[0] as Table, tables, 'postgres', ['tier'])).toBeUndefined()
    expect(windowRelationSql(tables[2] as Table, tables, 'sqlite', [])).toBeUndefined()
  })

  test('naming stored columns only reads the stored rows themselves', () => {
    const tables = ledger()
    expect(windowRelationSql(projects(tables), tables, 'postgres', [])).toBe('projects_base')
    expect(windowRelationSql(projects(tables), tables, 'sqlite', ['status', 'id'])).toBe(
      'projects_base'
    )
  })

  test('a rollup is one grouped read of its live source rows, empty as the view answers it', () => {
    const tables = ledger()
    const relation = windowRelationSql(projects(tables), tables, 'postgres', ['hours']) ?? ''
    expect(relation).toStartWith('(SELECT base.*, COALESCE(')
    expect(relation).toContain(', 0) AS hours FROM projects_base AS base LEFT JOIN (SELECT ')
    expect(relation).toMatch(/SUM\(lk_[0-9a-f]+\.hours\)/)
    expect(relation).toMatch(
      /FROM time_entries AS lk_[0-9a-f]+ WHERE lk_[0-9a-f]+\.deleted_at IS NULL GROUP BY lk_[0-9a-f]+\.project\)/
    )
    expect(relation).toMatch(/\.sovrium_group_key = base\.id\)$/)
    // never the correlated read the view runs once per row
    expect(relation).not.toMatch(/WHERE lk_[0-9a-f]+\.project = base\.id/)
  })

  test('a count is a grouped COUNT, 0 for a project with no entry', () => {
    const tables = ledger()
    const relation = windowRelationSql(projects(tables), tables, 'sqlite', ['entry_count']) ?? ''
    expect(relation).toContain('COUNT(*) AS sovrium_group_value')
    expect(relation).toMatch(/COALESCE\(lk_[0-9a-f]+\.sovrium_group_value, 0\) AS entry_count/)
  })

  test('a lookup joins its related stored row, the view expression over base rows', () => {
    const tables = ledger()
    const relation = windowRelationSql(projects(tables), tables, 'postgres', ['client_tier']) ?? ''
    expect(relation).toMatch(/lk_[0-9a-f]+\.tier AS client_tier FROM projects_base AS base/)
    expect(relation).toMatch(
      /LEFT JOIN clients AS (lk_[0-9a-f]+) ON \1\.id = base\.client AND \1\.deleted_at IS NULL/
    )
    expect(relation).not.toContain('GROUP BY')
  })

  test('only the view computes a formula over a rollup: the window stays on the view', () => {
    const tables = ledger()
    expect(windowRelationSql(projects(tables), tables, 'postgres', ['minutes'])).toBeUndefined()
  })

  test('a computed field with its own filters stays on the view', () => {
    const tables = ledger({ field: 'hours', operator: 'greaterThan', value: 1 })
    expect(windowRelationSql(projects(tables), tables, 'sqlite', ['hours'])).toBeUndefined()
    expect(windowRelationSql(projects(tables), tables, 'sqlite', ['client_tier'])).toBeDefined()
  })

  test('a lookup of a field filtered further along stays on the view', () => {
    const tables = [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'tier', type: 'single-line-text' },
          {
            id: 2,
            name: 'projects',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'one-to-many',
            reciprocalField: 'client',
          },
          {
            id: 3,
            name: 'open_projects',
            type: 'count',
            relationshipField: 'projects',
            filters: { field: 'status', operator: 'equals', value: "O'Neil" },
          },
        ],
      },
      {
        id: 2,
        name: 'projects',
        fields: [
          { id: 1, name: 'status', type: 'single-line-text' },
          {
            id: 2,
            name: 'client',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'client_open_projects',
            type: 'lookup',
            relationshipField: 'client',
            relatedField: 'open_projects',
          },
          {
            id: 4,
            name: 'client_tier',
            type: 'lookup',
            relationshipField: 'client',
            relatedField: 'tier',
          },
        ],
      },
    ] as unknown as readonly Table[]
    const projectsTable = tables[1] as Table
    expect(
      windowRelationSql(projectsTable, tables, 'postgres', ['client_open_projects'])
    ).toBeUndefined()
    expect(windowRelationSql(projectsTable, tables, 'sqlite', ['client_tier'])).toBeDefined()
  })
})
