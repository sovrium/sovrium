/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app/app'
import { ADDED_NUMBER_MIN } from '@/domain/models/app/tables/added-identity-service'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { planTables, RENAMED_SOURCE_ID_FIELD, type TablePlan } from './table-mapper-service'
import { adaptTabularGrid } from './tabular-adapter-service'
import type { CanonicalBase, CanonicalField, CanonicalTable } from './canonical-base'

const contacts = adaptTabularGrid('csv', 'contacts', [
  ['Full name', 'Email', 'Signed up', 'source_id'],
  ['Inès', 'ines@northwind.example', '2026-03-14', 'x'],
]).base

describe('planTables', () => {
  test('a table whose name the app ever used is stored under the next one, shown as the source', () => {
    const plan = planTables(contacts, {
      tool: 'csv',
      into: {
        ...EMPTY_APP,
        stored: { kind: 'read', relations: new Map(), recordedTables: [{ name: 'contacts' }] },
      },
    })
    expect(plan.tables[0]?.entry).toMatchObject({
      name: 'contacts_2',
      labelPlural: contacts.tables[0]?.name,
    })
    expect(plan.section.created[0]?.name).toBe('contacts_2')
  })

  test('maps inferred types, adds a unique source_id and gives the table a large id', () => {
    const plan = planTables(contacts, { tool: 'csv', into: EMPTY_APP })
    const [table] = plan.tables
    expect(table?.entry).toMatchObject({ name: 'contacts' })
    expect(Number(table?.entry['id'])).toBeGreaterThanOrEqual(ADDED_NUMBER_MIN)
    expect(table?.entry['fields']).toEqual([
      { id: 1, name: 'full_name', label: 'Full name', type: 'single-line-text' },
      { id: 2, name: 'email', label: 'Email', type: 'email' },
      { id: 3, name: 'signed_up', label: 'Signed up', type: 'date' },
      { id: 4, name: RENAMED_SOURCE_ID_FIELD, label: 'source_id', type: 'single-line-text' },
      { id: 5, name: 'source_id', label: 'Source ID', type: 'single-line-text', unique: true },
    ])
    expect(plan.section.created).toEqual([{ name: 'contacts', source: 'contacts', fields: 5 }])
    expect(plan.unmapped).toContainEqual(
      expect.objectContaining({ kind: 'other', fallback: RENAMED_SOURCE_ID_FIELD })
    )
  })

  test('applies the prefix in snake case', () => {
    const plan = planTables(contacts, { tool: 'csv', into: EMPTY_APP, prefix: 'crm-' })
    expect(plan.tables[0]?.name).toBe('crm_contacts')
  })

  test('keeps an unlisted type as long text, reports views, translates one formula and quotes another', () => {
    const base: CanonicalBase = {
      tool: 'airtable',
      sourceId: 'app1',
      name: 'CRM',
      users: [],
      neverImportable: [],
      tables: [
        {
          sourceId: 'tbl1',
          name: 'Projects',
          fields: [
            { sourceId: 'f1', name: 'Name', sourceType: 'singleLineText' },
            { sourceId: 'f2', name: 'Health', sourceType: 'aiText' },
            {
              sourceId: 'f3',
              name: 'Slug',
              sourceType: 'formula',
              options: { formula: 'LOWER({f1})', result: { type: 'singleLineText' } },
            },
            {
              sourceId: 'f4',
              name: 'Handle',
              sourceType: 'formula',
              options: {
                formula: 'REGEX_REPLACE({f1}, " ", "-")',
                result: { type: 'singleLineText' },
              },
            },
          ],
          views: [
            {
              sourceId: 'v1',
              name: 'Grid',
              kind: 'grid',
              filters: [],
              sorts: [{ field: 'f1', direction: 'asc' }],
              visibleFields: ['f1'],
            },
            {
              sourceId: 'v2',
              name: 'Board',
              kind: 'kanban',
              filters: [],
              sorts: [],
              visibleFields: [],
            },
          ],
          records: [],
        },
      ],
    }
    const plan = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    expect(plan.section.fields.find((field) => field.field === 'health')).toMatchObject({
      type: 'long-text',
      outcome: 'unmapped',
    })
    const fields = plan.tables[0]?.entry['fields'] as readonly Record<string, unknown>[]
    expect(fields.find((field) => field['name'] === 'slug')).toMatchObject({
      type: 'formula',
      formula: 'LOWER(name)',
      resultType: 'text',
    })
    expect(fields.find((field) => field['name'] === 'handle')).toMatchObject({
      type: 'single-line-text',
    })
    expect(plan.todo).toEqual([
      expect.objectContaining({
        target: 'tables.projects.fields.handle',
        original: 'REGEX_REPLACE({Name}, " ", "-")',
      }),
    ])
    expect(plan.tables[0]?.entry['views']).toEqual([
      {
        id: 'projects_grid',
        name: 'Grid',
        fields: ['name'],
        sorts: [{ field: 'name', direction: 'asc' }],
      },
    ])
    expect(plan.section.views.map((view) => view.outcome)).toEqual(['mapped', 'reported'])
  })

  test('turns a stated rollup into a rollup through the imported relationship', () => {
    const base: CanonicalBase = {
      tool: 'notion',
      sourceId: 'ds1',
      name: 'CRM',
      users: [],
      neverImportable: [],
      tables: [
        {
          sourceId: 'clients',
          name: 'Clients',
          fields: [{ sourceId: 'bdgt', name: 'Budget', sourceType: 'number' }],
          views: [],
          records: [],
        },
        {
          sourceId: 'projects',
          name: 'Projects',
          fields: [
            {
              sourceId: 'proj',
              name: 'Client',
              sourceType: 'relation',
              options: { linkedTableId: 'clients' },
            },
            {
              sourceId: 'roll',
              name: 'Client budget',
              sourceType: 'rollup',
              options: {
                relation_property_id: 'proj',
                rollup_property_id: 'bdgt',
                function: 'sum',
              },
            },
          ],
          views: [],
          records: [],
        },
      ],
    }
    const plan = planTables(base, { tool: 'notion', into: EMPTY_APP })
    const fields = plan.tables[1]?.entry['fields'] as readonly Record<string, unknown>[]
    expect(fields.find((field) => field['name'] === 'client_budget')).toMatchObject({
      type: 'rollup',
      relationshipField: 'client',
      relatedField: 'budget',
      aggregation: 'SUM',
    })
    expect(plan.todo).toEqual([])
  })
})

describe('planTables with names SQL reserves', () => {
  test('a field called Order and a table called Group gain their kind', () => {
    const { base } = adaptTabularGrid('csv', 'Group', [
      ['Order', 'Name'],
      ['1', 'Ada'],
    ])
    const plan = planTables(base, { tool: 'csv', into: EMPTY_APP })
    expect(plan.tables[0]?.name).toBe('group_table')
    expect(plan.tables[0]?.fields.map((field) => field.name)).toEqual(['order_field', 'name'])
  })
})

/** A synthetic Airtable base: invented tables, no records. */
const airtableBase = (tables: readonly CanonicalTable[]): CanonicalBase => ({
  tool: 'airtable',
  sourceId: 'appSynthetic',
  name: 'Synthetic',
  users: [],
  neverImportable: [],
  tables,
})

const table = (sourceId: string, name: string, fields: readonly CanonicalField[]) => ({
  sourceId,
  name,
  views: [],
  records: [],
  fields: [{ sourceId: `${sourceId}Name`, name: 'Name', sourceType: 'singleLineText' }, ...fields],
})

const oneWayLink = (
  sourceId: string,
  name: string,
  target: string,
  single: boolean
): CanonicalField => ({
  sourceId,
  name,
  sourceType: 'multipleRecordLinks',
  options: { linkedTableId: target, prefersSingleRecordLink: single, isReversed: false },
})

/** The plan's tables as one app config, decoded the way `sovrium validate` decodes it. */
const decodeApp = (plan: TablePlan) =>
  Schema.decodeUnknownResult(AppSchema)({
    name: 'synthetic-app',
    tables: plan.tables.map((one) => one.entry),
  })

const entryFields = (plan: TablePlan, name: string) =>
  (plan.tables.find((one) => one.name === name)?.entry['fields'] ?? []) as readonly Record<
    string,
    unknown
  >[]

describe('planTables: links', () => {
  const cycle = airtableBase([
    table('tblA', 'Alpha', [oneWayLink('fA', 'To Beta', 'tblB', true)]),
    table('tblB', 'Beta', [oneWayLink('fB', 'To Gamma', 'tblC', true)]),
    table('tblC', 'Gamma', [oneWayLink('fC', 'To Alpha', 'tblA', true)]),
  ])

  test('every imported link is optional, so a loop of links between three tables validates', () => {
    const plan = planTables(cycle, { tool: 'airtable', into: EMPTY_APP })
    const links = plan.tables.flatMap((one) =>
      entryFields(plan, one.name).filter((field) => field['type'] === 'relationship')
    )
    expect(links).toHaveLength(3)
    expect(links.every((field) => field['required'] === false)).toBe(true)
    expect(decodeApp(plan)._tag).toBe('Success')
  })

  // A link that sets no `required` is optional in the engine too, so the explicit
  // `required: false` above is not what lets the loop through: it says so plainly.
  test('the same loop with links left at the engine default also decodes', () => {
    const plan = planTables(cycle, { tool: 'airtable', into: EMPTY_APP })
    const unmarked = Schema.decodeUnknownResult(AppSchema)({
      name: 'synthetic-app',
      tables: plan.tables.map((one) => ({
        ...one.entry,
        fields: entryFields(plan, one.name).map(({ required: _dropped, ...field }) => field),
      })),
    })
    expect(unmarked._tag).toBe('Success')
  })

  test('a database foreign key declared NOT NULL keeps the engine default', () => {
    const base: CanonicalBase = {
      tool: 'retool-database',
      sourceId: 'db',
      name: 'db',
      users: [],
      neverImportable: [],
      tables: [
        {
          sourceId: 'orders',
          name: 'orders',
          views: [],
          records: [],
          fields: [
            {
              sourceId: 'customer',
              name: 'customer',
              sourceType: 'FOREIGN KEY',
              options: { linkedTableId: 'customers', is_nullable: 'NO' },
            },
            {
              sourceId: 'courier',
              name: 'courier',
              sourceType: 'FOREIGN KEY',
              options: { linkedTableId: 'customers', is_nullable: 'YES' },
            },
          ],
        },
        { sourceId: 'customers', name: 'customers', views: [], records: [], fields: [] },
      ],
    }
    const plan = planTables(base, { tool: 'retool-database', into: EMPTY_APP })
    const [customer, courier] = entryFields(plan, 'orders')
    expect(customer).toMatchObject({ type: 'relationship', relationType: 'many-to-one' })
    expect(customer?.['required']).toBeUndefined()
    expect(courier).toMatchObject({ type: 'relationship', required: false })
  })

  test('a link declared multiple is many-to-many before any record fills it', () => {
    const base = airtableBase([
      table('tblO', 'Orders', [oneWayLink('fI', 'Items', 'tblI', false)]),
      table('tblI', 'Items', []),
    ])
    const plan = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    expect(entryFields(plan, 'orders').find((field) => field['name'] === 'items')).toMatchObject({
      relationType: 'many-to-many',
    })
    expect(plan.tables[0]?.fields.find((field) => field.name === 'items')?.multiple).toBe(true)
    expect(decodeApp(plan)._tag).toBe('Success')
  })
})

const selectBase = (choices: readonly unknown[], sourceType = 'singleSelect') =>
  airtableBase([
    table('tblS', 'Tasks', [{ sourceId: 'fS', name: 'Stage', sourceType, options: { choices } }]),
  ])

describe('planTables: select choices', () => {
  test('an unnamed choice is dropped and reported', () => {
    const plan = planTables(
      selectBase([
        { id: 'sel1', name: 'Open', color: 'blueLight2' },
        { id: 'sel2', name: '', color: 'redLight2' },
      ]),
      { tool: 'airtable', into: EMPTY_APP }
    )
    const stage = entryFields(plan, 'tasks').find((field) => field['name'] === 'stage')
    expect(stage?.['options']).toHaveLength(1)
    expect(plan.section.fields.find((field) => field.field === 'stage')).toMatchObject({
      outcome: 'degraded',
      reason: expect.stringContaining('no name'),
    })
    expect(decodeApp(plan)._tag).toBe('Success')
  })

  test('a name declared twice is kept once and reported', () => {
    const plan = planTables(
      selectBase(
        [
          { id: 'sel1', name: 'One' },
          { id: 'sel2', name: 'One' },
          { id: 'sel3', name: 'Two' },
        ],
        'multipleSelects'
      ),
      { tool: 'airtable', into: EMPTY_APP }
    )
    expect(entryFields(plan, 'tasks').find((field) => field['name'] === 'stage')).toMatchObject({
      type: 'multi-select',
      options: ['One', 'Two'],
    })
    expect(plan.section.fields.find((field) => field.field === 'stage')?.reason).toContain('"One"')
    expect(decodeApp(plan)._tag).toBe('Success')
  })

  test('a select with no choice becomes a text field, reported', () => {
    const plan = planTables(selectBase([]), { tool: 'airtable', into: EMPTY_APP })
    expect(plan.section.fields.find((field) => field.field === 'stage')).toMatchObject({
      type: 'single-line-text',
      outcome: 'degraded',
    })
    expect(
      entryFields(plan, 'tasks').find((field) => field['name'] === 'stage')
    ).not.toHaveProperty('options')
    expect(decodeApp(plan)._tag).toBe('Success')
  })
})

describe('planTables: names longer than 63 characters', () => {
  const long = 'A very long invented column header that goes on and on past the limit'
  const base = airtableBase([
    table('tblL', `${long} table`, [
      { sourceId: 'fL1', name: `${long} one`, sourceType: 'number' },
      { sourceId: 'fL2', name: `${long} two`, sourceType: 'number' },
      {
        sourceId: 'fSum',
        name: 'Sum',
        sourceType: 'formula',
        options: { formula: `{${long} one} + {fL2}`, result: { type: 'number' } },
      },
    ]),
  ])
  const plan = planTables(base, { tool: 'airtable', into: EMPTY_APP })
  const names = plan.tables[0]?.fields.map((field) => field.name) ?? []

  test('are cut to 63 characters, deterministically, and stay unique', () => {
    expect(names.every((name) => name.length <= 63)).toBe(true)
    expect(new Set(names).size).toBe(names.length)
    expect(plan.tables[0]?.name.length).toBeLessThanOrEqual(63)
    const again = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    expect(again.tables[0]?.fields.map((field) => field.name)).toEqual(names)
  })

  test('a formula reads the cut names', () => {
    const sum = entryFields(plan, plan.tables[0]?.name ?? '').find(
      (field) => field['name'] === 'sum'
    )
    expect(sum).toMatchObject({ type: 'formula', formula: `${names[1]} + ${names[2]}` })
  })

  test('every cut name is reported with the full one', () => {
    expect(plan.unmapped.filter((item) => item.reason.includes('63 characters'))).toHaveLength(3)
    expect(decodeApp(plan)._tag).toBe('Success')
  })
})

const lookupBase = (single: boolean) =>
  airtableBase([
    table('tblA', 'Prices', [{ sourceId: 'fAmt', name: 'Amount', sourceType: 'number' }]),
    table('tblB', 'Lines', [
      oneWayLink('fLink', 'Price', 'tblA', single),
      {
        sourceId: 'fLook',
        name: 'Amount lookup',
        sourceType: 'multipleLookupValues',
        options: {
          recordLinkFieldId: 'fLink',
          fieldIdInLinkedTable: 'fAmt',
          result: { type: 'number', options: { precision: 0 } },
        },
      },
      {
        sourceId: 'fDouble',
        name: 'Double',
        sourceType: 'formula',
        options: { formula: '{Amount lookup} * 2', result: { type: 'number' } },
      },
      {
        sourceId: 'fLabel',
        name: 'Label',
        sourceType: 'formula',
        options: { formula: '"(" & {Name} & " ()"', result: { type: 'singleLineText' } },
      },
    ]),
  ])

describe('planTables: formulas over lookups and quoted parentheses', () => {
  test('a lookup through a link to one record reads as its declared type', () => {
    const plan = planTables(lookupBase(true), { tool: 'airtable', into: EMPTY_APP })
    expect(entryFields(plan, 'lines').find((field) => field['name'] === 'double')).toMatchObject({
      type: 'formula',
      formula: 'amount_lookup * 2',
    })
    expect(plan.todo).toEqual([])
    expect(decodeApp(plan)._tag).toBe('Success')
  })

  test('a lookup through a link to several records stays a list a formula cannot read', () => {
    const plan = planTables(lookupBase(false), { tool: 'airtable', into: EMPTY_APP })
    expect(plan.todo).toEqual([expect.objectContaining({ target: 'tables.lines.fields.double' })])
  })

  test('parentheses inside quoted text translate and validate', () => {
    const plan = planTables(lookupBase(true), { tool: 'airtable', into: EMPTY_APP })
    expect(entryFields(plan, 'lines').find((field) => field['name'] === 'label')).toMatchObject({
      type: 'formula',
      formula: "'(' || COALESCE(name, '') || ' ()'",
    })
  })
})

const grid = (sourceId: string, name: string) => ({
  sourceId,
  name,
  kind: 'grid' as const,
  filters: [],
  sorts: [],
  visibleFields: [],
})

describe('planTables: view names', () => {
  const base = airtableBase([
    {
      ...table('tblA', 'Alpha', [oneWayLink('fA', 'Beta', 'tblB', false)]),
      views: [grid('v1', 'Beta'), grid('v2', 'Grid view')],
    },
    table('tblB', 'Beta', []),
  ])

  test('renames a view whose id is the link table of a many-to-many link', () => {
    const plan = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    const views = plan.tables[0]?.entry['views'] as readonly Record<string, unknown>[]
    expect(views.map((view) => view['id'])).toEqual(['alpha_beta_view', 'alpha_grid_view'])
    expect(plan.unmapped).toContainEqual(
      expect.objectContaining({
        source: 'Alpha / Beta (grid)',
        kind: 'view',
        fallback: 'alpha_beta_view',
      })
    )
    expect(decodeApp(plan)._tag).toBe('Success')
  })
})
