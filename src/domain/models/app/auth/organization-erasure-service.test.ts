/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  filesLeftSentence,
  keptLinksTo,
  organizationErasurePlan,
  recordDeletionPlan,
  requiredLinksSentence,
  storedLinksBetween,
  storesOutOfReachSentence,
} from './organization-erasure-service'

const link = (name: string, relatedTable: string, more: object = {}) => ({
  name,
  type: 'relationship',
  relatedTable,
  relationType: 'many-to-one',
  ...more,
})

const app = (tables: ReadonlyArray<object>, sharedTables: readonly string[] = []) =>
  ({ auth: { organizations: { sharedTables } }, tables }) as never

const names = (tables: ReadonlyArray<object>, shared?: readonly string[]) =>
  organizationErasurePlan(app(tables, shared)).map(({ name }) => name)

describe('organizationErasurePlan', () => {
  test('a table is emptied before the ones its records link to', () => {
    const tables = [
      { name: 'clients', fields: [] },
      { name: 'lines', fields: [link('order', 'orders', { required: true })] },
      { name: 'orders', fields: [link('client', 'clients')] },
    ]
    expect(names(tables)).toEqual(['lines', 'orders', 'clients'])
    expect(organizationErasurePlan(app(tables)).flatMap(({ emptied }) => emptied)).toEqual([])
  })

  test('a circle of links is opened by emptying the optional ones', () => {
    const plan = organizationErasurePlan(
      app([
        { name: 'teams', fields: [link('lead', 'people')] },
        { name: 'people', fields: [link('team', 'teams', { required: true })] },
      ])
    )
    expect(plan.map(({ name, emptied }) => [name, emptied])).toEqual([
      ['people', []],
      ['teams', ['lead']],
    ])
  })

  test('a table linked to itself empties that link first', () => {
    const [folders] = organizationErasurePlan(
      app([{ name: 'folders', fields: [link('parent', 'folders')] }])
    )
    expect(folders?.emptied).toEqual(['parent'])
  })

  test('a kept table comes first, and empties its links to what goes only', () => {
    const plan = organizationErasurePlan(
      app([
        { name: 'projects', fields: [] },
        {
          name: 'Invoice lines',
          id: 7,
          fields: [link('invoice', 'invoices'), link('project', 'projects')],
          legalKeep: { years: 10 },
        },
        {
          name: 'invoices',
          fields: [{ name: 'issued_on', type: 'date' }],
          legalKeep: { years: 10, field: 'issued_on' },
        },
      ])
    )
    expect(plan).toEqual([
      {
        name: 'Invoice lines',
        knownAs: ['Invoice lines', 'invoice_lines', '7'],
        emptied: ['project'],
        keep: { years: 10, compare: 'instant' },
      },
      {
        name: 'invoices',
        knownAs: ['invoices'],
        emptied: [],
        keep: { years: 10, column: 'issued_on', compare: 'day' },
      },
      { name: 'projects', knownAs: ['projects'], emptied: [] },
    ])
  })

  test('a shared table, a table of an outside database and an app without organisations hold nothing of one', () => {
    const tables = [
      { name: 'plans', fields: [] },
      { name: 'contacts', fields: [], source: { connection: 'crm' } },
      { name: 'orders', fields: [], foreignKeys: [{ referencedTable: 'plans' }] },
    ]
    expect(names(tables, ['plans'])).toEqual(['orders'])
    expect(organizationErasurePlan({ tables } as never)).toEqual([])
  })
})

describe('recordDeletionPlan', () => {
  test('orders any tables, a link to its own table emptied, and none kept for the law', () => {
    const plan = recordDeletionPlan([
      { name: 'clients', fields: [link('parent', 'clients')] },
      {
        name: 'invoices',
        legalKeep: { years: 10, field: 'issued_on' },
        fields: [
          link('client', 'clients', { required: true }),
          { name: 'issued_on', type: 'date' },
        ],
      },
    ] as never)
    expect(plan.map(({ name, emptied, keep }) => [name, emptied, keep])).toEqual([
      ['invoices', [], undefined],
      ['clients', ['parent'], undefined],
    ])
  })

  test('opens a circle of links by its optional one', () => {
    const plan = recordDeletionPlan([
      { name: 'teams', fields: [link('lead', 'people')] },
      { name: 'people', fields: [link('team', 'teams', { required: true })] },
    ] as never)
    expect(plan.map(({ name, emptied }) => [name, emptied])).toEqual([
      ['people', []],
      ['teams', ['lead']],
    ])
  })
})

describe('keptLinksTo', () => {
  test('names the kept records holding another one', () => {
    const tables = [
      { name: 'invoices', fields: [], legalKeep: { years: 10 } },
      { name: 'lines', fields: [link('invoice', 'invoices')], legalKeep: { years: 10 } },
      { name: 'notes', fields: [link('invoice', 'invoices')] },
    ]
    expect(keptLinksTo(app(tables), 'invoices')).toEqual([{ table: 'lines', column: 'invoice' }])
  })
})

describe('storedLinksBetween', () => {
  const tables = [
    { name: 'plans', fields: [] },
    {
      name: 'projects',
      fields: [link('plan', 'plans'), link('steps', 'visits', { relationType: 'one-to-many' })],
    },
    {
      name: 'visits',
      primaryKey: { type: 'composite', fields: ['day', 'room'] },
      fields: [
        link('project', 'projects', { onDelete: 'cascade' }),
        link('quoted', 'projects', { required: true, relatedField: 'code' }),
        { name: 'day', type: 'integer' },
        { name: 'room', type: 'integer' },
        { name: 'floor', type: 'integer' },
      ],
      foreignKeys: [
        {
          fields: ['room', 'floor'],
          referencedTable: 'rooms',
          referencedFields: ['number', 'level'],
        },
        { fields: ['floor'], referencedTable: 'plans', referencedFields: ['id'] },
      ],
    },
    { name: 'rooms', fields: [] },
  ]

  test('lists the links between customer tables, with what is emptied to let go of each', () => {
    expect(storedLinksBetween(app(tables, ['plans']))).toEqual([
      {
        from: 'visits',
        to: 'projects',
        columns: [{ held: 'project', names: 'id' }],
        emptied: ['project'],
      },
      { from: 'visits', to: 'projects', columns: [{ held: 'quoted', names: 'code' }], emptied: [] },
      {
        from: 'visits',
        to: 'rooms',
        columns: [
          { held: 'room', names: 'number' },
          { held: 'floor', names: 'level' },
        ],
        emptied: ['floor'],
      },
    ])
  })

  test('lists none in an app serving no organisations', () => {
    expect(storedLinksBetween({ tables } as never)).toEqual([])
  })
})

describe('what an erasure says of the files', () => {
  test('names every store it does not reach', () => {
    expect(storesOutOfReachSentence(['local:/srv/a', 's3:files.example/b'])).toContain(
      'local:/srv/a, s3:files.example/b'
    )
  })

  test('counts the files left', () => {
    expect(filesLeftSentence(1)).toStartWith('1 file is left')
    expect(filesLeftSentence(12)).toStartWith('12 files are left')
  })
})

describe('requiredLinksSentence', () => {
  test('names each table, its field and how many records hold it', () => {
    const sentence = requiredLinksSentence([
      { table: 'quotes', fields: ['project'], records: 2 },
      { table: 'visits', fields: ['room', 'floor'], records: 1 },
    ])
    expect(sentence).toContain('2 records of quotes (project); 1 record of visits (room, floor)')
    expect(sentence).not.toContain('1 records')
  })
})
