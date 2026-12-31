/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { planTables } from './table-mapper-service'
import type { CanonicalBase } from './canonical-base'

/** Projects ↔ Clients, with a lookup, a count, a rollup, a formula and a collaborator. */
const base: CanonicalBase = {
  tool: 'airtable',
  sourceId: 'app',
  name: 'app',
  users: [{ email: 'a@example.com' }],
  neverImportable: [],
  tables: [
    {
      sourceId: 'tblP',
      name: 'Projects',
      views: [],
      fields: [
        { sourceId: 'fldName', name: 'Name', sourceType: 'singleLineText' },
        { sourceId: 'fldBudget', name: 'Budget', sourceType: 'currency', options: { symbol: '€' } },
        {
          sourceId: 'fldClient',
          name: 'Client',
          sourceType: 'multipleRecordLinks',
          options: { linkedTableId: 'tblC', inverseLinkFieldId: 'fldProjects' },
        },
        {
          sourceId: 'fldCity',
          name: 'Client city',
          sourceType: 'multipleLookupValues',
          options: { recordLinkFieldId: 'fldClient', fieldIdInLinkedTable: 'fldTown' },
        },
        {
          sourceId: 'fldCost',
          name: 'Cost',
          sourceType: 'formula',
          options: { formula: '{fldBudget} * 2', result: { type: 'number' } },
        },
        { sourceId: 'fldOwner', name: 'Owner', sourceType: 'singleCollaborator' },
      ],
      records: [
        {
          sourceId: 'rec1',
          values: {
            fldClient: [{ kind: 'link', table: 'tblC', record: 'recC' }],
            fldCost: 10,
            fldOwner: { kind: 'user', email: 'a@example.com' },
          },
        },
      ],
    },
    {
      sourceId: 'tblC',
      name: 'Clients',
      views: [],
      fields: [
        { sourceId: 'fldTown', name: 'Town', sourceType: 'singleLineText' },
        {
          sourceId: 'fldProjects',
          name: 'Projects',
          sourceType: 'multipleRecordLinks',
          options: { linkedTableId: 'tblP', inverseLinkFieldId: 'fldClient' },
        },
        {
          sourceId: 'fldCount',
          name: 'Project count',
          sourceType: 'count',
          options: { recordLinkFieldId: 'fldProjects' },
        },
        {
          sourceId: 'fldTotal',
          name: 'Total',
          sourceType: 'rollup',
          options: {
            recordLinkFieldId: 'fldProjects',
            fieldIdInLinkedTable: 'fldBudget',
            result: { type: 'currency', options: { symbol: '€' } },
          },
        },
      ],
      records: [{ sourceId: 'recC', values: { fldCount: 1, fldTotal: 12 } }],
    },
  ],
}

const fieldsOf = (plan: ReturnType<typeof planTables>, table: string) =>
  (plan.tables.find((one) => one.name === table)?.entry['fields'] ?? []) as readonly Record<
    string,
    unknown
  >[]

describe('field decisions', () => {
  const plan = planTables(base, { tool: 'airtable', into: EMPTY_APP })

  test('a link pair is one stored relationship read from both sides', () => {
    expect(fieldsOf(plan, 'projects').find((field) => field.name === 'client')).toMatchObject({
      type: 'relationship',
      relatedTable: 'clients',
      relationType: 'many-to-one',
      reciprocalField: 'projects',
    })
    expect(fieldsOf(plan, 'clients').find((field) => field.name === 'projects')).toMatchObject({
      relationType: 'one-to-many',
      reciprocalField: 'client',
    })
    const derived = plan.tables[1]?.fields.find((field) => field.name === 'projects')
    expect(derived?.seeded).toBe(false)
  })

  test('a lookup reads through its link; a count over the linked rows stays a count', () => {
    expect(fieldsOf(plan, 'projects').find((field) => field.name === 'client_city')).toMatchObject({
      type: 'lookup',
      relationshipField: 'client',
      relatedField: 'town',
    })
    // The count reads only stored rows of the projects, so it is no cycle and stays a count.
    expect(fieldsOf(plan, 'clients').find((field) => field.name === 'project_count')).toMatchObject(
      { type: 'count' }
    )
  })

  test('a rollup with no stated aggregation keeps its values and quotes what it read', () => {
    expect(fieldsOf(plan, 'clients').find((field) => field.name === 'total')).toMatchObject({
      type: 'currency',
      currency: 'EUR',
    })
    expect(plan.todo).toEqual([
      expect.objectContaining({
        target: 'tables.clients.fields.total',
        original: expect.stringContaining('Projects'),
      }),
    ])
  })

  test('a formula the translator reads is written as a formula field', () => {
    expect(fieldsOf(plan, 'projects').find((field) => field.name === 'cost')).toMatchObject({
      type: 'formula',
      formula: expect.stringContaining('budget'),
    })
    const cost = plan.tables[0]?.fields.find((field) => field.name === 'cost')
    expect(cost?.seeded).toBe(false)
  })

  test('with no accounts, a collaborator is kept as text', () => {
    const noAuth = planTables(base, { tool: 'airtable', into: EMPTY_APP, accounts: false })
    expect(noAuth.section.fields.find((field) => field.field === 'owner')).toMatchObject({
      type: 'long-text',
      outcome: 'degraded',
    })
    expect(plan.section.fields.find((field) => field.field === 'owner')?.type).toBe('user')
  })

  test('with no accounts, a created-by or updated-by field is kept as text too', () => {
    const authored = {
      ...base,
      tables: base.tables.map((table, position) =>
        position === 0
          ? {
              ...table,
              fields: [
                ...table.fields,
                { sourceId: 'fldMaker', name: 'Made by', sourceType: 'createdBy' },
                { sourceId: 'fldEditor', name: 'Edited by', sourceType: 'lastModifiedBy' },
              ],
            }
          : table
      ),
    }
    const noAuth = planTables(authored, { tool: 'airtable', into: EMPTY_APP, accounts: false })
    for (const name of ['made_by', 'edited_by']) {
      expect(noAuth.section.fields.find((field) => field.field === name)).toMatchObject({
        type: 'long-text',
        outcome: 'degraded',
      })
      expect(noAuth.tables[0]?.fields.find((field) => field.name === name)?.seeded).toBe(true)
    }
    const withAuth = planTables(authored, { tool: 'airtable', into: EMPTY_APP, accounts: true })
    expect(withAuth.section.fields.find((field) => field.field === 'made_by')?.type).toBe(
      'created-by'
    )
  })
})
