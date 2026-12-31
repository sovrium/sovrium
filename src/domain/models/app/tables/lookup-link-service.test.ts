/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chainedLookupLinksOf,
  countLinksOf,
  lookupChainOf,
  lookupListChainOf,
  lookupKeyColumnsFor,
  lookupLinksOf,
  namesLookup,
  relatedFieldsWithheldFrom,
  relatedValuesRefusedTo,
  rowRuledLookupLinksOf,
  rowRuledTablesBehind,
  withFormulasOver,
  withoutLookups,
  MAX_LOOKUP_CHAIN_DEPTH,
} from './lookup-link-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'hive',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'salary_bands',
      fields: [{ id: 1, name: 'band', type: 'single-line-text' }],
      permissions: { read: ['admin'] },
    },
    {
      id: 2,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'band',
          type: 'relationship',
          relatedTable: 'salary_bands',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'salary_band',
          type: 'lookup',
          relationshipField: 'band',
          relatedField: 'band',
        },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      id: 3,
      name: 'desks',
      fields: [
        { id: 1, name: 'spot', type: 'single-line-text' },
        {
          id: 2,
          name: 'team',
          type: 'relationship',
          relatedTable: 'teams',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'team_name',
          type: 'lookup',
          relationshipField: 'team',
          relatedField: 'name',
        },
        {
          id: 4,
          name: 'team_band',
          type: 'lookup',
          relationshipField: 'team',
          relatedField: 'salary_band',
        },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
} as unknown as App

describe('lookupLinksOf', () => {
  test('names each lookup with the table and field it copies', () => {
    expect(
      lookupLinksOf(app, 'desks').map((link) => [
        link.lookup,
        link.relatedTable.name,
        link.relatedField,
        link.road,
      ])
    ).toEqual([
      ['team_name', 'teams', 'name', 'column'],
      ['team_band', 'teams', 'salary_band', 'column'],
    ])
  })
})

describe('relatedValuesRefusedTo', () => {
  test('refuses a lookup into a table the reader may not read', () => {
    expect([...relatedValuesRefusedTo(app, 'teams', { role: 'member', signedOut: false })]).toEqual(
      ['salary_band']
    )
    expect([...relatedValuesRefusedTo(app, 'teams', { role: 'admin', signedOut: false })]).toEqual(
      []
    )
  })

  test('refuses a lookup of a lookup whose source two tables away is refused', () => {
    expect([...relatedValuesRefusedTo(app, 'desks', { role: 'member', signedOut: false })]).toEqual(
      ['team_band']
    )
  })

  test('refuses every lookup to a signed-out visitor when the related table needs a session', () => {
    expect([...relatedValuesRefusedTo(app, 'desks', { role: 'guest', signedOut: true })]).toEqual([
      'team_name',
      'team_band',
    ])
  })

  test('refuses a formula over a refused lookup in every spelling, directly or through another formula', () => {
    const withFormulas = {
      ...app,
      tables: (app.tables ?? []).map((table) =>
        table.name === 'teams'
          ? {
              ...table,
              fields: [
                ...table.fields,
                { id: 4, name: 'bare', type: 'formula', formula: 'salary_band' },
                { id: 5, name: 'quoted', type: 'formula', formula: '"salary_band"' },
                { id: 6, name: 'braced', type: 'formula', formula: '{SALARY_BAND}' },
                { id: 7, name: 'through', type: 'formula', formula: 'UPPER("quoted")' },
                { id: 8, name: 'plain', type: 'formula', formula: "name || ' salary_band'" },
              ],
            }
          : table
      ),
    } as unknown as App
    expect(
      [
        ...relatedValuesRefusedTo(withFormulas, 'teams', { role: 'member', signedOut: false }),
      ].sort()
    ).toEqual(['bare', 'braced', 'quoted', 'salary_band', 'through'])
  })
})

describe('relatedValuesRefusedTo — values read through a link to many records', () => {
  const crew = {
    name: 'crew',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'quotes',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' },
          {
            id: 2,
            name: 'suppliers',
            type: 'relationship',
            relatedTable: 'suppliers',
            relationType: 'many-to-many',
          },
          { id: 3, name: 'supplier_count', type: 'count', relationshipField: 'suppliers' },
          {
            id: 4,
            name: 'supplier_names',
            type: 'lookup',
            relationshipField: 'suppliers',
            relatedField: 'name',
          },
          { id: 5, name: 'label', type: 'formula', formula: 'supplier_count + 1' },
        ],
        permissions: { read: 'all', fields: [{ field: 'suppliers', read: ['admin'] }] },
      },
      {
        id: 2,
        name: 'suppliers',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: { read: 'all' },
      },
      {
        id: 3,
        name: 'orders',
        fields: [
          { id: 1, name: 'quote', type: 'relationship', relatedTable: 'quotes' },
          {
            id: 2,
            name: 'quote_suppliers',
            type: 'lookup',
            relationshipField: 'quote',
            relatedField: 'supplier_count',
          },
        ],
        permissions: { read: 'all' },
      },
    ],
  } as unknown as App

  test('refuses a count, a lookup and a formula over them when a field rule withholds the link', () => {
    const refused = relatedValuesRefusedTo(crew, 'quotes', { role: 'member', signedOut: false })
    expect([...refused].toSorted()).toEqual(['label', 'supplier_count', 'supplier_names'])
  })

  test('refuses a lookup of such a count one table away', () => {
    expect([
      ...relatedValuesRefusedTo(crew, 'orders', { role: 'member', signedOut: false }),
    ]).toEqual(['quote_suppliers'])
  })

  test('keeps them for a reader the link admits', () => {
    expect([
      ...relatedValuesRefusedTo(crew, 'quotes', { role: 'admin', signedOut: false }),
    ]).toEqual([])
  })
})

describe('withoutLookups', () => {
  test('drops the named keys and returns an untouched row as it is', () => {
    const named = { name: 'Platform', salary_band: 'E' }
    const plain = { name: 'Ops' }
    const [first, second] = withoutLookups([named, plain], new Set(['salary_band']))
    expect(first).toEqual({ name: 'Platform' })
    expect(second).toBe(plain)
  })

  test('returns the same rows when nothing is refused', () => {
    const rows = [{ name: 'Platform' }]
    expect(withoutLookups(rows, new Set())).toBe(rows)
  })
})

describe('relatedValuesRefusedTo — rollups, counts and formulas over them', () => {
  const payroll = {
    name: 'hive',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'payslips',
        fields: [
          { id: 1, name: 'gross', type: 'integer' },
          {
            id: 2,
            name: 'team',
            type: 'relationship',
            relatedTable: 'teams',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: ['admin'] },
      },
      {
        id: 2,
        name: 'bookings',
        fields: [
          { id: 1, name: 'guests', type: 'integer' },
          { id: 2, name: 'note', type: 'single-line-text' },
          {
            id: 3,
            name: 'team',
            type: 'relationship',
            relatedTable: 'teams',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'authenticated', fields: [{ field: 'note', read: ['admin'] }] },
      },
      {
        id: 3,
        name: 'teams',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'payslips',
            type: 'relationship',
            relatedTable: 'payslips',
            relationType: 'one-to-many',
            foreignKey: 'team',
          },
          {
            id: 3,
            name: 'bookings',
            type: 'relationship',
            relatedTable: 'bookings',
            relationType: 'one-to-many',
            foreignKey: 'team',
          },
          {
            id: 4,
            name: 'payroll',
            type: 'rollup',
            relationshipField: 'payslips',
            relatedField: 'gross',
            aggregation: 'sum',
          },
          { id: 5, name: 'payslip_count', type: 'count', relationshipField: 'payslips' },
          {
            id: 6,
            name: 'guests',
            type: 'rollup',
            relationshipField: 'bookings',
            relatedField: 'guests',
            aggregation: 'sum',
          },
          { id: 7, name: 'booking_count', type: 'count', relationshipField: 'bookings' },
          {
            id: 8,
            name: 'notes',
            type: 'rollup',
            relationshipField: 'bookings',
            relatedField: 'note',
            aggregation: 'count',
          },
          { id: 9, name: 'payroll_k', type: 'formula', formula: 'payroll / 1000' },
          { id: 10, name: 'payroll_label', type: 'formula', formula: "CONCAT('k', payroll_k)" },
          { id: 11, name: 'guests_x2', type: 'formula', formula: 'guests * 2' },
        ],
        permissions: { read: 'authenticated' },
      },
    ],
  } as unknown as App

  test('refuses a rollup and a count into a table the reader may not read, and a rollup over a field she may not read', () => {
    expect(
      [...relatedValuesRefusedTo(payroll, 'teams', { role: 'member', signedOut: false })].toSorted()
    ).toEqual(['notes', 'payroll', 'payroll_k', 'payroll_label', 'payslip_count'])
  })

  test('keeps a rollup, a count and a formula over a table and field she may read', () => {
    const refused = relatedValuesRefusedTo(payroll, 'teams', { role: 'member', signedOut: false })
    expect(refused.has('guests')).toBe(false)
    expect(refused.has('booking_count')).toBe(false)
    expect(refused.has('guests_x2')).toBe(false)
  })

  test('refuses nothing to an admin', () => {
    expect([
      ...relatedValuesRefusedTo(payroll, 'teams', { role: 'admin', signedOut: false }),
    ]).toEqual([])
  })
})

describe('relatedValuesRefusedTo — a lookup of a related formula', () => {
  const withFormulas = {
    ...app,
    tables: (app.tables ?? []).map((table) => {
      if (table.name === 'teams') {
        return {
          ...table,
          fields: [
            ...table.fields,
            { id: 4, name: 'band_shout', type: 'formula', formula: 'UPPER(salary_band)' },
            { id: 5, name: 'band_initial', type: 'formula', formula: 'SUBSTR(band_shout, 1, 6)' },
            { id: 6, name: 'name_shout', type: 'formula', formula: 'UPPER(name)' },
          ],
        }
      }
      if (table.name === 'desks') {
        return {
          ...table,
          fields: [
            ...table.fields,
            {
              id: 5,
              name: 'team_shout',
              type: 'lookup',
              relationshipField: 'team',
              relatedField: 'band_shout',
            },
            {
              id: 6,
              name: 'team_initial',
              type: 'lookup',
              relationshipField: 'team',
              relatedField: 'band_initial',
            },
            {
              id: 7,
              name: 'team_loud',
              type: 'lookup',
              relationshipField: 'team',
              relatedField: 'name_shout',
            },
          ],
        }
      }
      return table
    }),
  } as unknown as App

  test('refuses a lookup of a formula built, however deep, on a value the reader may not read', () => {
    const refused = relatedValuesRefusedTo(withFormulas, 'desks', {
      role: 'member',
      signedOut: false,
    })
    expect(refused.has('team_shout')).toBe(true)
    expect(refused.has('team_initial')).toBe(true)
  })

  test('keeps a lookup of a formula built on values the reader may read', () => {
    const refused = relatedValuesRefusedTo(withFormulas, 'desks', {
      role: 'member',
      signedOut: false,
    })
    expect(refused.has('team_loud')).toBe(false)
  })

  test('refuses nothing to an admin', () => {
    expect([
      ...relatedValuesRefusedTo(withFormulas, 'desks', { role: 'admin', signedOut: false }),
    ]).toEqual([])
  })

  test('ends a lookup chain that comes back on itself', () => {
    const loop = {
      name: 'loop',
      tables: [
        {
          id: 1,
          name: 'a',
          fields: [
            {
              id: 1,
              name: 'b',
              type: 'relationship',
              relatedTable: 'b',
              relationType: 'many-to-one',
            },
            {
              id: 2,
              name: 'from_b',
              type: 'lookup',
              relationshipField: 'b',
              relatedField: 'from_a',
            },
          ],
        },
        {
          id: 2,
          name: 'b',
          fields: [
            {
              id: 1,
              name: 'a',
              type: 'relationship',
              relatedTable: 'a',
              relationType: 'many-to-one',
            },
            {
              id: 2,
              name: 'from_a',
              type: 'lookup',
              relationshipField: 'a',
              relatedField: 'from_b',
            },
          ],
        },
      ],
    } as unknown as App
    expect([...relatedValuesRefusedTo(loop, 'a', { role: 'member', signedOut: false })]).toEqual([])
  })
})

describe('withFormulasOver', () => {
  const tickets = {
    name: 'hive',
    tables: [
      {
        id: 1,
        name: 'registrations',
        fields: [{ id: 1, name: 'attendee', type: 'single-line-text' }],
      },
      {
        id: 2,
        name: 'tickets',
        fields: [
          { id: 1, name: 'code', type: 'single-line-text' },
          {
            id: 2,
            name: 'registration',
            type: 'relationship',
            relatedTable: 'registrations',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'attendee_name',
            type: 'lookup',
            relationshipField: 'registration',
            relatedField: 'attendee',
          },
          { id: 4, name: 'badge', type: 'formula', formula: 'UPPER(attendee_name)' },
          { id: 5, name: 'badge_short', type: 'formula', formula: 'SUBSTR(badge, 1, 3)' },
          { id: 6, name: 'code_shout', type: 'formula', formula: 'UPPER(code)' },
        ],
      },
    ],
  } as unknown as App

  test('adds every formula built over the names, directly or through another formula', () => {
    expect(
      [...withFormulasOver(tickets, 'tickets', new Set(['attendee_name']))].toSorted()
    ).toEqual(['attendee_name', 'badge', 'badge_short'])
  })

  test('returns the empty set as it is', () => {
    const none = new Set<string>()
    expect(withFormulasOver(tickets, 'tickets', none)).toBe(none)
  })

  test('namesLookup finds a lookup named itself or through a formula over it', () => {
    expect(namesLookup(tickets, 'tickets', new Set(['badge_short']), 'attendee_name')).toBe(true)
    expect(namesLookup(tickets, 'tickets', new Set(['attendee_name']), 'attendee_name')).toBe(true)
    expect(namesLookup(tickets, 'tickets', new Set(['code_shout']), 'attendee_name')).toBe(false)
  })

  test('lookupKeyColumnsFor adds the link of a lookup or of a formula over one, once', () => {
    expect(lookupKeyColumnsFor(tickets, 'tickets', ['code', 'badge'])).toEqual(['registration'])
    expect(lookupKeyColumnsFor(tickets, 'tickets', ['attendee_name', 'badge'])).toEqual([
      'registration',
    ])
    expect(lookupKeyColumnsFor(tickets, 'tickets', ['registration', 'attendee_name'])).toEqual([])
    expect(lookupKeyColumnsFor(tickets, 'tickets', ['code', 'code_shout'])).toEqual([])
  })
})

describe('chainedLookupLinksOf and rowRuledLookupLinksOf — a lookup of a lookup', () => {
  const desk = {
    name: 'badge-desk',
    tables: [
      {
        id: 1,
        name: 'registrations',
        fields: [
          { id: 1, name: 'attendee', type: 'single-line-text' },
          { id: 2, name: 'visibility', type: 'single-line-text' },
        ],
        rowLevelPermissions: {
          read: { when: { field: 'visibility', operator: 'eq', value: 'team' } },
        },
      },
      {
        id: 2,
        name: 'tickets',
        fields: [
          { id: 1, name: 'code', type: 'single-line-text' },
          {
            id: 2,
            name: 'registration',
            type: 'relationship',
            relatedTable: 'registrations',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'attendee_name',
            type: 'lookup',
            relationshipField: 'registration',
            relatedField: 'attendee',
          },
          { id: 4, name: 'shout', type: 'formula', formula: 'UPPER(attendee_name)' },
        ],
      },
      {
        id: 3,
        name: 'badges',
        fields: [
          {
            id: 1,
            name: 'ticket',
            type: 'relationship',
            relatedTable: 'tickets',
            relationType: 'many-to-one',
          },
          {
            id: 2,
            name: 'holder',
            type: 'lookup',
            relationshipField: 'ticket',
            relatedField: 'attendee_name',
          },
          {
            id: 3,
            name: 'holder_shout',
            type: 'lookup',
            relationshipField: 'ticket',
            relatedField: 'shout',
          },
          {
            id: 4,
            name: 'code',
            type: 'lookup',
            relationshipField: 'ticket',
            relatedField: 'code',
          },
        ],
      },
    ],
  } as unknown as App

  test('names a lookup of a row-ruled lookup, and of a formula over one', () => {
    expect(chainedLookupLinksOf(desk, 'badges').map((link) => link.lookup)).toEqual([
      'holder',
      'holder_shout',
    ])
  })

  test('names no direct lookup and no lookup of a plain field', () => {
    expect(chainedLookupLinksOf(desk, 'tickets')).toEqual([])
  })

  test('names the lookups of a lookup through a table the given test narrows, a grant alone included', () => {
    const unruled = {
      ...desk,
      tables: desk.tables?.map((table) =>
        table.name === 'registrations' ? { ...table, rowLevelPermissions: undefined } : table
      ),
    } as unknown as App
    expect(chainedLookupLinksOf(unruled, 'badges')).toEqual([])
    const narrowed = chainedLookupLinksOf(unruled, 'badges', (t) => t.name === 'registrations')
    expect(narrowed.map((link) => link.lookup)).toEqual(['holder', 'holder_shout'])
  })

  const names = (fields: readonly string[], table = 'badges') =>
    rowRuledTablesBehind(desk, table, fields).map((t) => t.name)

  test('rowRuledTablesBehind names the ruled tables a field reads through, at any hop, once', () => {
    expect(names(['holder', 'holder_shout'])).toEqual(['registrations'])
    expect(names(['shout'], 'tickets')).toEqual(['registrations'])
    expect(names(['code', 'ticket'])).toEqual([])
  })

  test('rowRuledLookupLinksOf holds the direct and the chained lookups a row rule can hide', () => {
    expect(rowRuledLookupLinksOf(desk, 'tickets').map((link) => link.lookup)).toEqual([
      'attendee_name',
    ])
    expect(rowRuledLookupLinksOf(desk, 'badges').map((link) => link.lookup)).toEqual([
      'holder',
      'holder_shout',
    ])
  })
})

const relationship = (id: number, name: string, relatedTable: string, relationType: string) => ({
  id,
  name,
  type: 'relationship',
  relatedTable,
  relationType,
})
const lookup = (id: number, name: string, relationshipField: string, relatedField: string) => ({
  id,
  name,
  type: 'lookup',
  relationshipField,
  relatedField,
})

describe('lookupChainOf — the records a lookup of a lookup reads through', () => {
  const rule = { read: { when: { field: 'visibility', operator: 'eq', value: 'team' } } }
  const desk = {
    name: 'badge-desk',
    tables: [
      {
        id: 1,
        name: 'registrations',
        fields: [
          { id: 1, name: 'attendee', type: 'single-line-text' },
          { id: 2, name: 'visibility', type: 'single-line-text' },
        ],
        rowLevelPermissions: rule,
      },
      {
        id: 2,
        name: 'tickets',
        fields: [
          { id: 1, name: 'code', type: 'single-line-text' },
          relationship(2, 'registration', 'registrations', 'many-to-one'),
          lookup(3, 'attendee_name', 'registration', 'attendee'),
          { id: 4, name: 'shout', type: 'formula', formula: 'UPPER(attendee_name)' },
          relationship(5, 'guests', 'registrations', 'many-to-many'),
          lookup(6, 'guest_names', 'guests', 'attendee'),
        ],
      },
      {
        id: 3,
        name: 'badges',
        fields: [
          relationship(1, 'ticket', 'tickets', 'many-to-one'),
          lookup(2, 'holder', 'ticket', 'attendee_name'),
          lookup(3, 'holder_shout', 'ticket', 'shout'),
          lookup(4, 'ticket_code', 'ticket', 'code'),
          lookup(5, 'guests', 'ticket', 'guest_names'),
        ],
      },
      {
        id: 4,
        name: 'lanyards',
        fields: [
          relationship(1, 'badge', 'badges', 'many-to-one'),
          lookup(2, 'wearer', 'badge', 'holder'),
        ],
      },
    ],
  } as unknown as App

  const hopsOf = (table: string, field: string) =>
    lookupChainOf(desk, table, field)?.map((link) => [link.relationship, link.relatedTable.name])

  test('follows every key column to the row-ruled record two tables away', () => {
    expect(hopsOf('badges', 'holder')).toEqual([
      ['ticket', 'tickets'],
      ['registration', 'registrations'],
    ])
  })

  test('follows a chain three tables deep', () => {
    expect(hopsOf('lanyards', 'wearer')).toEqual([
      ['badge', 'badges'],
      ['ticket', 'tickets'],
      ['registration', 'registrations'],
    ])
  })

  test('judges a direct lookup by its one link', () => {
    expect(hopsOf('tickets', 'attendee_name')).toEqual([['registration', 'registrations']])
  })

  test('cannot judge a chain through a many-to-many hop or a copied formula', () => {
    expect(lookupChainOf(desk, 'badges', 'guests')).toBeUndefined()
    expect(lookupChainOf(desk, 'badges', 'holder_shout')).toBeUndefined()
  })

  test('names no hop for a chain no row rule governs, nor for a field that is no lookup', () => {
    expect(lookupChainOf(desk, 'badges', 'ticket_code')).toBeUndefined()
    expect(lookupChainOf(desk, 'badges', 'ticket')).toBeUndefined()
  })

  test('stops a chain that loops back on itself at the depth cap', () => {
    const loop = {
      name: 'loop',
      tables: [
        {
          id: 1,
          name: 'people',
          fields: [
            { id: 1, name: 'visibility', type: 'single-line-text' },
            relationship(2, 'manager', 'people', 'many-to-one'),
            lookup(3, 'boss', 'manager', 'boss'),
          ],
          rowLevelPermissions: rule,
        },
      ],
    } as unknown as App
    expect(MAX_LOOKUP_CHAIN_DEPTH).toBe(8)
    expect(lookupChainOf(loop, 'people', 'boss')).toBeUndefined()
  })
})

describe('lookupListChainOf — a lookup of a lookup that copies a list', () => {
  const rule = { read: { when: { field: 'visibility', operator: 'eq', value: 'team' } } }
  const desk = {
    name: 'guest-desk',
    tables: [
      {
        id: 1,
        name: 'guests',
        fields: [
          { id: 1, name: 'attendee', type: 'single-line-text' },
          { id: 2, name: 'visibility', type: 'single-line-text' },
          relationship(3, 'admitted_on', 'tickets', 'many-to-one'),
          { id: 4, name: 'shout', type: 'formula', formula: 'UPPER(attendee)' },
        ],
        rowLevelPermissions: rule,
      },
      {
        id: 2,
        name: 'tickets',
        fields: [
          { id: 1, name: 'code', type: 'single-line-text' },
          relationship(2, 'guests', 'guests', 'many-to-many'),
          lookup(3, 'guest_names', 'guests', 'attendee'),
          lookup(4, 'admitted', 'admitted_on', 'attendee'),
          lookup(5, 'guest_shouts', 'guests', 'shout'),
          relationship(6, 'stewards', 'guests', 'one-to-many'),
          lookup(7, 'steward_names', 'stewards', 'attendee'),
        ],
      },
      {
        id: 3,
        name: 'badges',
        fields: [
          relationship(1, 'ticket', 'tickets', 'many-to-one'),
          lookup(2, 'holder', 'ticket', 'guest_names'),
          lookup(3, 'admitted_holder', 'ticket', 'admitted'),
          lookup(4, 'shouts', 'ticket', 'guest_shouts'),
          lookup(5, 'stewards', 'ticket', 'steward_names'),
          lookup(6, 'ticket_code', 'ticket', 'code'),
        ],
      },
      {
        id: 4,
        name: 'lanyards',
        fields: [
          relationship(1, 'badge', 'badges', 'many-to-one'),
          lookup(2, 'wearer', 'badge', 'holder'),
        ],
      },
    ],
  } as unknown as App

  const shapeOf = (table: string, field: string) => {
    const chain = lookupListChainOf(desk, table, field)
    return chain === undefined
      ? undefined
      : {
          hops: chain.hops.map((link) => [link.relationship, link.relatedTable.name]),
          list: [chain.list.road, chain.list.relatedTable.name, chain.list.relatedField],
        }
  }

  test('names the key column and the many-to-many list at the end', () => {
    expect(shapeOf('badges', 'holder')).toEqual({
      hops: [['ticket', 'tickets']],
      list: ['junction', 'guests', 'attendee'],
    })
  })

  test('names the reverse list a related table holds', () => {
    expect(shapeOf('badges', 'admitted_holder')).toEqual({
      hops: [['ticket', 'tickets']],
      list: ['reverse', 'guests', 'attendee'],
    })
  })

  test('follows every key column before the list', () => {
    expect(shapeOf('lanyards', 'wearer')).toEqual({
      hops: [
        ['badge', 'badges'],
        ['ticket', 'tickets'],
      ],
      list: ['junction', 'guests', 'attendee'],
    })
  })

  test('reads a one-to-many link of the related table as the reverse list its key back names', () => {
    expect(shapeOf('badges', 'stewards')).toEqual({
      hops: [['ticket', 'tickets']],
      list: ['reverse', 'guests', 'attendee'],
    })
  })

  test('names no chain for a direct list, a copied formula or no list', () => {
    expect(lookupListChainOf(desk, 'tickets', 'guest_names')).toBeUndefined()
    expect(lookupListChainOf(desk, 'badges', 'shouts')).toBeUndefined()
    expect(lookupListChainOf(desk, 'badges', 'ticket_code')).toBeUndefined()
    expect(lookupListChainOf(desk, 'badges', 'ticket')).toBeUndefined()
  })

  test('stops a chain that loops back on itself at the depth cap', () => {
    const loop = {
      name: 'loop',
      tables: [
        {
          id: 1,
          name: 'people',
          fields: [
            { id: 1, name: 'visibility', type: 'single-line-text' },
            relationship(2, 'manager', 'people', 'many-to-one'),
            lookup(3, 'boss', 'manager', 'boss'),
          ],
          rowLevelPermissions: rule,
        },
      ],
    } as unknown as App
    expect(lookupListChainOf(loop, 'people', 'boss')).toBeUndefined()
  })
})

describe('relatedFieldsWithheldFrom', () => {
  test('withholds every value read from a table the reader may not read', () => {
    const member = { role: 'member', signedOut: false }
    expect([...relatedFieldsWithheldFrom(app, 'teams', member)]).toEqual([
      ...relatedValuesRefusedTo(app, 'teams', member),
    ])
    expect([
      ...relatedFieldsWithheldFrom(app, 'teams', { role: 'admin', signedOut: false }),
    ]).toEqual([])
  })
})

describe('countLinksOf', () => {
  const desk = {
    name: 'atelier',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'quotes',
            type: 'relationship',
            relatedTable: 'quotes',
            relationType: 'one-to-many',
            reciprocalField: 'client',
          },
          { id: 3, name: 'quote_count', type: 'count', relationshipField: 'quotes' },
          {
            id: 4,
            name: 'open_quotes',
            type: 'count',
            relationshipField: 'quotes',
            filters: { field: 'status', operator: 'equals', value: 'open' },
          },
          {
            id: 5,
            name: 'quoted',
            type: 'rollup',
            relationshipField: 'quotes',
            relatedField: 'amount',
            aggregation: 'SUM',
          },
        ],
      },
      {
        id: 2,
        name: 'quotes',
        fields: [
          { id: 1, name: 'amount', type: 'decimal' },
          { id: 2, name: 'status', type: 'single-line-text' },
          {
            id: 3,
            name: 'client',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
        ],
      },
    ],
  } as unknown as App

  test('names every count with the link it counts through and its own filters, and no rollup', () => {
    const links = countLinksOf(desk, 'clients')
    expect(links.map((link) => [link.lookup, link.relationship, link.road])).toEqual([
      ['quote_count', 'quotes', 'junction'],
      ['open_quotes', 'quotes', 'junction'],
    ])
    expect(links.every((link) => link.relatedTable.name === 'quotes')).toBe(true)
    expect(links[1]?.filters).toEqual({ field: 'status', operator: 'equals', value: 'open' })
  })

  test('a table without a count has none', () => {
    expect(countLinksOf(desk, 'quotes')).toEqual([])
  })
})

/** A studio whose projects look up their members' emails through a one-to-many link. */
const studio = (membersRule: unknown, membersRead: unknown = 'all') =>
  ({
    name: 'studio',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { ...relationship(2, 'members', 'members', 'one-to-many'), foreignKey: 'project' },
          lookup(3, 'member_emails', 'members', 'email'),
        ],
        permissions: { read: 'all', ...(membersRule === undefined ? {} : membersRule) },
      },
      {
        id: 2,
        name: 'members',
        fields: [
          { id: 1, name: 'email', type: 'email' },
          relationship(2, 'project', 'projects', 'many-to-one'),
        ],
        permissions: { read: membersRead },
      },
    ],
  }) as unknown as App

describe('lookupLinksOf — a lookup through a one-to-many link of its own table', () => {
  test('reads the related rows by the key they hold back, as a reverse lookup', () => {
    const [link] = lookupLinksOf(studio(undefined), 'projects')
    expect(link).toMatchObject({
      lookup: 'member_emails',
      relationship: 'project',
      throughLink: 'members',
      road: 'reverse',
      manyToMany: false,
      relatedField: 'email',
    })
    expect(link?.relatedTable.name).toBe('members')
  })

  test('is refused to a reader who may not read the related table', () => {
    const refused = relatedValuesRefusedTo(studio(undefined, ['admin']), 'projects', {
      role: 'member',
      signedOut: false,
    })
    expect([...refused]).toEqual(['member_emails'])
  })

  test('is refused to a reader a field rule withholds the link from', () => {
    const app = studio({ fields: [{ field: 'members', read: ['admin'] }] })
    expect([
      ...relatedValuesRefusedTo(app, 'projects', { role: 'member', signedOut: false }),
    ]).toEqual(['member_emails'])
    expect([
      ...relatedValuesRefusedTo(app, 'projects', { role: 'admin', signedOut: false }),
    ]).toEqual([])
  })
})
