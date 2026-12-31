/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { LINK_PRESENCE_OPERATOR } from '@/domain/models/app/tables/linked-presence-filter-service'
import { LINKED_RECORDS_OPERATOR } from '@/domain/models/app/tables/linked-records-filter-service'
import { filterForRun } from './read-scope'
import { resolveRunTargetIds } from './starter-targets'
import type { AutomationContext } from '../shared'
import type { QueryFilter } from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'

/**
 * How a record action reads a condition on a link to many records: through its
 * links, or not at all. The database is a stub that hands back EVERY row, as
 * SQLite does for a condition on a field with no column, so a test sees that a
 * condition nobody can judge stops the step before anything is listed.
 */

/** A support desk: tickets linked to several labels; `internal` labels are the leads' own. */
const app = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'labels',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'scope', type: 'single-line-text' },
      ],
      permissions: { read: ['member'] },
      rowLevelPermissions: {
        read: { when: { field: 'scope', operator: 'eq', value: 'public' } },
      },
    },
    {
      id: 2,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        {
          ...{ id: 2, name: 'labels', type: 'relationship', relatedTable: 'labels' },
          ...{ relationType: 'many-to-many', displayField: 'name' },
        },
        {
          ...{ id: 3, name: 'unnamed', type: 'relationship', relatedTable: 'labels' },
          relationType: 'many-to-many',
        },
        {
          ...{ id: 4, name: 'replies', type: 'relationship', relatedTable: 'tickets' },
          relationType: 'one-to-many',
        },
        {
          ...{ id: 7, name: 'visits', type: 'relationship', relatedTable: 'sites' },
          ...{ relationType: 'one-to-many', reciprocalField: 'ticket' },
        },
        {
          ...{ id: 8, name: 'notices', type: 'relationship', relatedTable: 'labels' },
          ...{ relationType: 'one-to-many', reciprocalField: 'ticket' },
        },
        { id: 5, name: 'escalate', type: 'button' },
        {
          ...{ id: 6, name: 'sites', type: 'relationship', relatedTable: 'sites' },
          relationType: 'many-to-many',
        },
      ],
      permissions: { read: ['member'], delete: ['member'] },
    },
    {
      ...{ id: 3, name: 'sites', primaryKey: { type: 'uuid' } },
      fields: [{ id: 1, name: 'city', type: 'single-line-text' }],
    },
  ],
} as unknown as App

const LABELS = [
  { id: 1, name: 'Billing', scope: 'public' },
  { id: 2, name: 'Legal hold', scope: 'internal' },
]
const TICKETS = [{ id: 11 }, { id: 12 }, { id: 13 }, { id: 14 }]

const byNobody: AutomationContext = { name: 'tidy', id: 'a1' }
const byNadia: AutomationContext = { ...byNobody, userId: 'u-nadia', startedByHand: true }

/** The ports, and every filter the tickets were listed with. */
const desk = () => {
  const filters: (QueryFilter | undefined)[] = []
  const listRecords: TableRepository['Service']['listRecords'] = (config) =>
    Effect.sync(() => {
      if (config.tableName === 'labels') return LABELS
      filters.push(config.filter)
      return TICKETS
    })
  const layer = Layer.mergeAll(
    Layer.succeed(AuthRepository, {
      isActiveUser: () => Effect.succeed(true),
      getUserRole: () => Effect.succeed('member'),
      getUserGroups: () => Effect.succeed([]),
      findUserEmailById: () => Effect.void,
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAccessRoles: () => Effect.succeed([]),
      fetchUserAssignments: () => Effect.succeed([]),
    } as unknown as DataSourceRepository['Service']),
    Layer.succeed(TableRepository, { listRecords } as unknown as TableRepository['Service'])
  )
  return { filters, layer }
}

const where = (field: string, operator: string, value?: unknown) => ({
  conditions: [{ field, operator, ...(value === undefined ? {} : { value }) }],
})

const targets = async (filter: unknown, automation = byNobody) => {
  const { filters, layer } = desk()
  const answer = await Effect.runPromise(
    resolveRunTargetIds({
      ...{ operator: 'record.delete', app, automation, tableName: 'tickets', filter },
    }).pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
  )
  return { answer, filters }
}

/** The condition the tickets were listed with. */
const listedWith = (filters: readonly (QueryFilter | undefined)[]) => {
  expect(filters).toHaveLength(1)
  return filters[0]?.and?.[0]
}

describe('a condition comparing the ids of linked records', () => {
  for (const [operator, value, ids] of [
    ['equals', 1, ['1']],
    ['notEquals', 1, ['1']],
    ['in', ['1', 2], ['1', '2']],
    ['notIn', ['1', 2], ['1', '2']],
  ] as const) {
    test(`${operator} is read through the links`, async () => {
      const { answer, filters } = await targets(where('labels', operator, value))
      expect(answer).toEqual({ resolved: true, ids: ['11', '12', '13', '14'] })
      expect(listedWith(filters)).toEqual({
        field: 'labels',
        operator: LINKED_RECORDS_OPERATOR,
        value: {
          ...{ operator, sourceTable: 'tickets', relatedTable: 'labels' },
          linkTable: 'tickets_labels_labels',
          ids,
        },
      })
    })
  }

  test('contains is read by the name of the linked records, whatever hides them', async () => {
    const { filters } = await targets(where('labels', 'contains', 'Legal'))
    expect(listedWith(filters)).toMatchObject({ value: { text: 'Legal', readable: true } })
  })

  test('a run started by hand compares only the linked records its starter may read', async () => {
    const { filters } = await targets(where('labels', 'in', [1, 2]), byNadia)
    expect(listedWith(filters)).toMatchObject({ value: { operator: 'in', ids: ['1'] } })
  })

  test('an id is compared as its key is stored, however it is written', async () => {
    const serial = await targets(where('labels', 'notIn', ['01', 1]))
    expect(listedWith(serial.filters)).toMatchObject({ value: { ids: ['1'] } })
    const written = '{7F1C0E52-3B0A-4C7E-9E44-0D5B6A1F2C33}'
    const uuid = await targets(where('sites', 'notEquals', written))
    expect(listedWith(uuid.filters)).toMatchObject({
      value: {
        ids: ['7f1c0e52-3b0a-4c7e-9e44-0d5b6a1f2c33', '7f1c0e523b0a4c7e9e440d5b6a1f2c33'],
      },
    })
  })
})

/** Why a step of Nadia's that leaves out the labels of `value` failed; no ticket was listed. */
const messageOf = async (value: unknown) => {
  const { answer, filters } = await targets(where('labels', 'notIn', value), byNadia)
  expect(filters).toEqual([])
  return answer.resolved ? 'resolved' : answer.outcome.error
}

describe('leaving out a linked record the starter may not read', () => {
  test('fails a step that changes records, in the words of a value it cannot use', async () => {
    const hidden = await messageOf([1, 2])
    expect(hidden).toContain('the step cannot use this value')
    expect(await messageOf([999])).toBe(hidden)
    expect(await messageOf(['Billing'])).toBe(hidden)
    expect(await messageOf([''])).toBe(hidden)
    expect(await messageOf([])).toBe(hidden)
  })

  test('a readable one is left out, however its id is written', async () => {
    const { answer, filters } = await targets(where('labels', 'notEquals', '01'), byNadia)
    expect(answer).toMatchObject({ resolved: true })
    expect(listedWith(filters)).toMatchObject({ value: { operator: 'notEquals', ids: ['1'] } })
  })

  test('a step that reads counts the link as none', async () => {
    const queryFilter = { and: [{ field: 'labels', operator: 'notIn', value: [1, 2] }] }
    const read = await readFilter(queryFilter, byNadia)
    expect(read).toMatchObject({ resolved: true, filter: { and: [{ value: { ids: ['1'] } }] } })
  })
})

describe('asking whether a ticket has any linked record', () => {
  test('counts every linked record for a run nobody started', async () => {
    const none = await targets(where('visits', 'isEmpty'))
    expect(none.answer).toMatchObject({ resolved: true })
    expect(listedWith(none.filters)).toEqual({
      field: 'visits',
      operator: LINK_PRESENCE_OPERATOR,
      value: {
        ...{ operator: 'isEmpty', relatedTable: 'sites', counted: 'every-row' },
        key: 'ticket',
      },
    })
    const some = await targets(where('visits', 'isNotEmpty'))
    expect(listedWith(some.filters)).toMatchObject({
      value: { operator: 'isNotEmpty', counted: 'every-row' },
    })
  })

  test('counts for a run started by hand only the ones its starter may read', async () => {
    const { filters } = await targets(where('notices', 'isNotEmpty'), byNadia)
    const rule = { and: [{ field: 'scope', operator: 'equals', value: 'public' }] }
    expect(listedWith(filters)).toMatchObject({ value: { counted: { rule } } })
    const queryFilter = { and: [{ field: 'notices', operator: 'isEmpty', value: undefined }] }
    expect(await readFilter(queryFilter, byNadia)).toMatchObject({
      resolved: true,
      filter: { and: [{ value: { operator: 'isEmpty', counted: { rule } } }] },
    })
  })

  test('changes no record that may only look empty to its starter', async () => {
    const { answer, filters } = await targets(where('notices', 'isEmpty'), byNadia)
    expect(answer).toMatchObject({ resolved: false, outcome: { status: 'failure' } })
    expect(JSON.stringify(answer)).toContain('may not read every record of the linked table')
    expect(filters).toEqual([])
  })
})

describe('a condition no link answers fails the step, and no record is listed', () => {
  for (const [name, filter, message] of [
    ['isNotEmpty', where('labels', 'isNotEmpty'), 'cannot be used on a many-to-many'],
    ['isEmpty', where('labels', 'isEmpty'), 'cannot be used on a many-to-many'],
    ['notContains', where('labels', 'notContains', 'x'), 'cannot be used on a many-to-many'],
    ['greaterThan', where('labels', 'greaterThan', 1), 'cannot be used on a many-to-many'],
    ['a missing value', where('labels', 'notEquals'), 'its value is not one'],
    ['true or false', where('labels', 'notEquals', true), 'its value is not one'],
    ['no id left out', where('labels', 'notIn', []), 'the step cannot use this value'],
    ['a list that rendered to nothing', where('labels', 'notIn', ''), 'the step cannot use this'],
    ['a blank id left out', where('labels', 'notEquals', ''), 'the step cannot use this value'],
    [
      'a word left out where ids are numbers',
      where('labels', 'notIn', ['1', 'Billing']),
      'the step cannot use this value',
    ],
    ['a name on a link with no display field', where('unnamed', 'contains', 'x'), 'displayField'],
    ['a one-to-many link', where('replies', 'notEquals', 1), 'Accepted operators: isEmpty'],
    ['a one-to-many no field points back to', where('replies', 'isEmpty'), 'points back'],
    ['a button', where('escalate', 'notEquals', 'x'), 'holds no value'],
    [
      'a condition written as the engine writes its own',
      where('labels', LINKED_RECORDS_OPERATOR, { operator: 'notIn', ids: [] }),
      'cannot be used in a record filter',
    ],
  ] as const) {
    test(name, async () => {
      const { answer, filters } = await targets(filter)
      expect(answer).toMatchObject({ resolved: false, outcome: { status: 'failure' } })
      expect(JSON.stringify(answer)).toContain(message)
      expect(filters).toEqual([])
    })
  }

  test('for a run started by hand too', async () => {
    const { answer, filters } = await targets(where('labels', 'greaterThan', 1), byNadia)
    expect(answer).toMatchObject({ resolved: false, outcome: { status: 'failure' } })
    expect(filters).toEqual([])
  })

  test('a blank id asked for matches nothing, through the links', async () => {
    const { filters } = await targets(where('labels', 'equals', ''))
    expect(listedWith(filters)).toMatchObject({ value: { operator: 'equals', ids: [''] } })
  })
})

/** The filter a list with `queryFilter` runs with, for a run nobody started. */
const readFilter = (queryFilter: QueryFilter, automation = byNobody) => {
  const { layer } = desk()
  return Effect.runPromise(
    filterForRun({
      ...{ operator: 'record.list', app, automation, tableName: 'tickets' },
      ...{ queryFilter, access: { kind: 'system' } },
    }).pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
  )
}

describe('a list and an aggregate read the same conditions', () => {
  test('an id condition is read through the links', async () => {
    const read = await readFilter({ and: [{ field: 'labels', operator: 'notEquals', value: 1 }] })
    expect(read).toMatchObject({
      resolved: true,
      filter: { and: [{ operator: LINKED_RECORDS_OPERATOR }] },
    })
  })

  test('a condition no link answers is refused, naming the step and the field', async () => {
    const read = await readFilter({
      and: [{ field: 'labels', operator: 'greaterThan', value: 1 }],
    })
    expect(read).toEqual({
      resolved: false,
      outcome: {
        status: 'failure',
        error:
          'record.list could not resolve its filter: filter on field \'labels\': operator "greaterThan" cannot be used on a many-to-many relationship. Accepted operators: equals, in, notEquals, notIn, contains, startsWith, endsWith',
      },
    })
  })
})
