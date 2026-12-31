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
import { judgePress } from '@/application/use-cases/automations/judge-press'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { tableControls } from '@/domain/models/app/pages/record-control-service'
import { processRecords } from './list-helpers'
import { rowsAsReaderReads } from './rows-as-reader-reads'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/**
 * A client portal: each project links one client and copies its name. A
 * client marked private is read by an admin only, so a lookup of its name is
 * one the records API leaves out for everyone else. `scoped` makes projects a
 * scope table whose fields a member reads only through a `client` grant.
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
          { id: 4, name: 'status', type: 'single-line-text' },
        ],
        permissions: {
          read: ['admin', 'member', 'viewer'],
          ...(scoped
            ? {
                fields: ['name', 'client', 'client_name', 'status'].map((field) => ({
                  field,
                  read: ['admin', 'client'],
                })),
              }
            : {}),
        },
      },
    ],
    automations: [
      {
        name: 'request-call',
        trigger: { type: 'manual', requiredRole: 'viewer' },
        actions: [
          {
            name: 'log',
            type: 'record',
            operator: 'create',
            props: { table: 'clients', data: {} },
          },
        ],
      },
    ],
    pages: [
      {
        name: 'projects',
        path: '/projects',
        components: [
          {
            type: 'table',
            dataSource: { table: 'projects' },
            columns: [
              {
                type: 'actions',
                actions: [
                  {
                    label: 'Request a call',
                    disabledWhen: { field: 'status', eq: 'closed' },
                    disabledReason: 'Closed for [$record.client_name]',
                    action: { type: 'automation', name: 'request-call' },
                  },
                ],
              },
            ],
          },
          {
            type: 'sheet',
            dataSource: { table: 'projects' },
            actions: [
              {
                label: 'Log a call',
                action: {
                  type: 'automation',
                  name: 'request-call',
                  inputData: { client: '[$record.client_name]', project: '$record.name' },
                },
              },
            ],
          },
        ],
      },
    ],
  }) as unknown as App

const clients = [
  { id: 1, name: 'Acme', private: false },
  { id: 2, name: 'Hidden Corp', private: true },
]
const project = { id: 7, name: 'Atlas', client: 2, client_name: 'Hidden Corp', status: 'closed' }

const roles: Readonly<Record<string, string>> = {
  'u-admin': 'admin',
  'u-member': 'member',
  'u-viewer': 'viewer',
}

/** A service answering `methods`, and an empty answer for anything else. */
const service = <S>(methods: Readonly<Record<string, unknown>>) =>
  new Proxy(methods, {
    get: (target, key) =>
      typeof key === 'string' && key in target ? target[key] : () => Effect.succeed([]),
  }) as unknown as S

/** The repositories one stored project, its clients and the grants of `scopedMember` stand on. */
const repositories = (scopedMember: boolean) =>
  Layer.mergeAll(
    Layer.succeed(
      TableRepository,
      service<TableRepository['Service']>({
        getRecord: () => Effect.succeed(project),
        listRecords: (input: { readonly filter?: unknown }) => {
          const ids = JSON.stringify(input.filter ?? '')
          return Effect.succeed(clients.filter((row) => ids.includes(`"${row.id}"`)))
        },
      })
    ),
    Layer.succeed(
      AuthRepository,
      service<AuthRepository['Service']>({
        getUserRole: (userId: string) => Effect.succeed(roles[userId]),
        getUserGroups: () => Effect.succeed([]),
      })
    ),
    Layer.succeed(
      DataSourceRepository,
      service<DataSourceRepository['Service']>({
        fetchUserAccessRoles: () => Effect.succeed(scopedMember ? ['client'] : []),
        fetchUserAssignments: () => Effect.succeed(scopedMember ? ['7'] : []),
      })
    )
  )

const session = (userId: string) => ({ userId, id: `s-${userId}` }) as unknown as UserSession

/** The row the records API reads for `userId`, as the list hands it to its blocks. */
const readRow = (app: App, userId: string, grants: ReadonlyMap<string, readonly string[]>) =>
  rowsAsReaderReads(
    {
      app,
      tableName: 'projects',
      reader: { session: session(userId), role: roles[userId]!, groups: [] },
      grants,
    },
    [project]
  ).pipe(Effect.map(([row]) => row!))

const press = (app: App, userId: string, sheet: boolean) => {
  const controls = tableControls(app, 'projects')
  const control = controls.find((c) => (c.sheetInput !== undefined) === sheet)!
  return judgePress({
    app,
    name: 'request-call',
    press: { table: 'projects', recordId: '7', control: control.id },
    userId,
  })
}

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    TableRepository | AuthRepository | DataSourceRepository | OrganizationBoundary
  >,
  scoped = false
) =>
  Effect.runPromise(
    Effect.result(effect.pipe(Effect.provide(repositories(scoped)), withinReach(NEUTRAL_REACH)))
  )

describe('a pressed row is the row the records API serves its presser', () => {
  test('a disabled reason quoting a lookup to a client she cannot read prints it empty', async () => {
    const refused = await run(press(portal(false), 'u-member', false))
    expect(refused._tag).toBe('Failure')
    expect(refused._tag === 'Failure' ? refused.failure : undefined).toEqual({
      _tag: 'AutomationPressDisabled',
      name: 'request-call',
      message: 'Closed for []',
    })
  })

  test('an admin, who reads that client, reads the name in the reason', async () => {
    const refused = await run(press(portal(false), 'u-admin', false))
    expect(refused._tag === 'Failure' ? refused.failure : undefined).toMatchObject({
      message: 'Closed for [Hidden Corp]',
    })
  })

  test("a sheet action's input carries that lookup empty", async () => {
    const pressed = await run(press(portal(false), 'u-member', true))
    expect(pressed._tag === 'Success' ? pressed.success : undefined).toEqual({
      client: '[]',
      project: 'Atlas',
    })
  })

  test('the press reads the row the list reads, for an admin, a member, a scoped member and a viewer', async () => {
    for (const [userId, scoped] of [
      ['u-admin', false],
      ['u-member', false],
      ['u-member', true],
      ['u-viewer', false],
    ] as const) {
      const app = portal(scoped)
      const grants = new Map(scoped ? [['7', ['client']]] : [])
      const read = await run(readRow(app, userId, grants), scoped)
      const row = read._tag === 'Success' ? read.success : undefined
      const listed = processRecords({
        rows: row === undefined ? [] : [row],
        ...{ app, tableName: 'projects', userRole: roles[userId]!, userGroups: [] },
      })
      // The lookup is dropped for every reader but the admin, then her fields kept.
      expect(row?.readable['client_name']).toBe(userId === 'u-admin' ? 'Hidden Corp' : undefined)
      expect(row?.readable['name']).toBe('Atlas')
      expect(listed[0]?.fields['client_name'] as unknown).toBe(row?.readable['client_name'])
      const pressed = await run(press(app, userId, true), scoped)
      expect(pressed._tag === 'Success' ? pressed.success : undefined).toEqual({
        client: `[${String(row?.readable['client_name'] ?? '')}]`,
        project: 'Atlas',
      })
    }
  })
})
