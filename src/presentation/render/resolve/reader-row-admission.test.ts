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
import { rowsAsReaderReads } from '@/application/use-cases/tables/rows-as-reader-reads'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { namesSteeringFields, readAdmittedRows } from './reader-row-admission'
import type { DataSourceDb } from './data-source-contracts'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { RowGrants } from '@/domain/models/app/tables/row-read-admission-service'

describe('namesSteeringFields', () => {
  test('a read naming no filter and no sort steers on nothing', () => {
    expect(namesSteeringFields({ filter: [] })).toBe(false)
    expect(namesSteeringFields({ filter: [], sort: [] })).toBe(false)
  })

  test('a filter names a field the masks may steer on', () => {
    expect(
      namesSteeringFields({ filter: [{ field: 'tip_count', operator: 'gt', value: 0 }] })
    ).toBe(true)
  })

  test('a sort names a field the masks may steer on', () => {
    expect(
      namesSteeringFields({ filter: [], sort: [{ field: 'tip_count', direction: 'desc' }] })
    ).toBe(true)
  })
})

/**
 * A client portal whose projects copy their client's name. A private client
 * is read by an admin only; `scoped` makes projects a scope table a member
 * reads only through a `client` grant on a row.
 */
const portal = (scoped: boolean) =>
  ({
    name: 'client-portal',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'client', level: 15 }],
      ...(scoped ? { scopeTables: ['projects'] } : {}),
    },
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'private', type: 'checkbox' },
        ],
        permissions: { read: ['admin', 'member', 'viewer', 'client'] },
        rowLevelPermissions: { read: { when: { field: 'private', operator: 'eq', value: false } } },
      },
      {
        id: 2,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'client',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'client_name',
            type: 'lookup',
            relationshipField: 'client',
            relatedField: 'name',
          },
        ],
        permissions: {
          read: ['admin', 'member', 'viewer'],
          ...(scoped
            ? {
                fields: ['name', 'client', 'client_name'].map((field) => ({
                  field,
                  read: ['admin', 'client'],
                })),
              }
            : {}),
        },
      },
    ],
  }) as unknown as App

const clients = [
  { id: 1, name: 'Acme', private: false },
  { id: 2, name: 'Hidden Corp', private: true },
]

/** A method answering an empty list. */
const emptyList = () => Effect.succeed([])
/** Every method of a service answering an empty list. */
const emptyAnswer = () => emptyList

/** Every repository the records API's reading stands on, answering these clients. */
const repositories = Layer.mergeAll(
  Layer.succeed(TableRepository, {
    listRecords: (input: { readonly filter?: unknown }) => {
      const ids = JSON.stringify(input.filter ?? '')
      return Effect.succeed(clients.filter((row) => ids.includes(`"${row.id}"`)))
    },
  } as unknown as TableRepository['Service']),
  Layer.succeed(AuthRepository, new Proxy({}, { get: emptyAnswer }) as never),
  Layer.succeed(DataSourceRepository, new Proxy({}, { get: emptyAnswer }) as never)
)

/** The records API's row for `role`, under `grants` — what `GET /records/:id` serves her. */
const apiRow = (app: App, role: string, grants: RowGrants, record: Record<string, unknown>) =>
  Effect.runPromise(
    rowsAsReaderReads(
      {
        app,
        tableName: 'projects',
        grants,
        reader: { session: { userId: `u-${role}` } as UserSession, role, groups: [] },
      },
      [record]
    ).pipe(Effect.provide(repositories), withinReach(NEUTRAL_REACH))
  ).then(([row]) => row?.readable ?? {})

/** The row a page draws for `role`: her own projection, then the fields a grant shows her. */
const drawnRow = async (
  app: App,
  role: string,
  grants: RowGrants,
  record: Record<string, unknown>
) => {
  const db = {
    readReaderRows: async () => ({
      admission: {
        kind: grants.size > 0 ? 'granted-rows' : 'every-row',
        ids: new Set(grants.keys()),
      },
      grants,
      asRead: async (rows: readonly Record<string, unknown>[]) =>
        Promise.all(rows.map((row) => apiRow(app, role, grants, row))),
    }),
  } as unknown as DataSourceDb
  const read = await readAdmittedRows(
    {
      app,
      tableName: 'projects',
      session: undefined,
      db,
      reader: { userId: `u-${role}`, role, groups: [] } as never,
    },
    { filter: [] },
    {
      read: async () => ({ rows: [record], total: 1 }),
      project: async (rows) => Promise.all(rows.map((row) => apiRow(app, role, new Map(), row))),
    }
  )
  return read.rows[0]
}

describe('a granted row a page draws is the row the records API serves its reader', () => {
  const hidden = { id: 7, name: 'Atlas', client: 2, client_name: 'Hidden Corp' }
  const shown = { id: 8, name: 'Borealis', client: 1, client_name: 'Acme' }

  test('a lookup through a link to a client the granted member cannot read is drawn empty', async () => {
    const row = await drawnRow(portal(true), 'member', new Map([['7', ['client']]]), hidden)
    expect(row?.['name']).toBe('Atlas')
    expect(row).not.toHaveProperty('client_name')
  })

  test('a lookup through a link to a client she can read is drawn', async () => {
    const row = await drawnRow(portal(true), 'member', new Map([['8', ['client']]]), shown)
    expect(row?.['client_name']).toBe('Acme')
  })

  test('the drawn row equals the API row for an admin, a member, a scoped member and a viewer', async () => {
    for (const [role, scoped, grants] of [
      ['admin', false, new Map()],
      ['member', false, new Map()],
      ['member', true, new Map([['7', ['client']]])],
      ['viewer', false, new Map()],
    ] as const) {
      const app = portal(scoped)
      expect(await drawnRow(app, role, grants, hidden)).toEqual(
        await apiRow(app, role, grants, hidden)
      )
    }
  })
})
