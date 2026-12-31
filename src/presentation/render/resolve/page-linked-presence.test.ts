/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { signedOutReaderRows } from './reader-row-admission'
import { readRowsForCaller } from './record-read-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** People and the calls pointing at them, `calls` declared with `extra`. */
const agency = (extra: Readonly<Record<string, unknown>> = {}): App =>
  ({
    name: 'agency',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'people',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            ...{ id: 2, name: 'calls', type: 'relationship', relatedTable: 'calls' },
            ...{ relationType: 'one-to-many', reciprocalField: 'person' },
          },
        ],
      },
      {
        id: 2,
        name: 'calls',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'scope', type: 'single-line-text' },
          {
            ...{ id: 2, name: 'person', type: 'relationship', relatedTable: 'people' },
            relationType: 'many-to-one',
          },
        ],
        ...extra,
      },
    ],
  }) as unknown as App

const openCallsOnly = {
  rowLevelPermissions: { read: { when: { field: 'scope', operator: 'eq', value: 'open' } } },
}
const ownCallsOnly = {
  rowLevelPermissions: {
    read: { when: { field: 'scope', operator: 'eq', value: '$currentUser.id' } },
  },
}

const nadia = { userId: 'u-nadia', role: 'member', groups: [] } as unknown as SessionInfo

/** Which calls count when a page lists the people never called. */
const countedOn = async (app: App, session: SessionInfo | undefined) => {
  const asked: { readonly table: string; readonly filter: unknown }[] = []
  const db = {
    fetchRecords: async (table: string, options: { readonly filter?: unknown }) => {
      asked.push({ table, filter: options.filter })
      return []
    },
    fetchUserAssignments: async () => [],
    readReaderRows:
      session === undefined
        ? signedOutReaderRows
        : async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
  } as unknown as DataSourceDb
  await readRowsForCaller({
    ...{ app, tableName: 'people', session, db },
    query: { filter: [{ field: 'calls', operator: 'isEmpty' }] },
  })
  // The linked records are never read apart: the one read counts them.
  expect(asked.map(({ table }) => table)).toEqual(['people'])
  const [leaf] = asked[0]?.filter as readonly { readonly value: { readonly counted?: unknown } }[]
  return leaf?.value.counted
}

describe('a page listing the records with no linked record', () => {
  test('counts every linked record where the related table hides none', async () => {
    expect(await countedOn(agency(), nadia)).toBe('every-row')
  })

  test('counts only the linked records her row rule admits', async () => {
    const rule = { and: [{ field: 'scope', operator: 'equals', value: 'open' }] }
    expect(await countedOn(agency(openCallsOnly), nadia)).toEqual({ rule })
    expect(await countedOn(agency(openCallsOnly), undefined)).toEqual({ rule })
  })

  test('counts none for a visitor whom a rule on the signed-in person shows none', async () => {
    expect(await countedOn(agency(ownCallsOnly), undefined)).toBe('no-row')
  })

  test('counts none where the related table refuses its reader', async () => {
    expect(await countedOn(agency({ permissions: { read: ['admin'] } }), nadia)).toBe('no-row')
  })
})
