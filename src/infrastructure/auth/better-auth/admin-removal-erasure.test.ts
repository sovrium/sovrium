/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import { TableSource } from '@/application/ports/repositories/tables/table-source'
import { eraseRowsElsewhereAtOnce } from '@/application/use-cases/auth/erase-rows-elsewhere'
import { NOTHING_ERASED_MESSAGE } from './account-erasure-answer'
import { eraseOnAdminRemoval } from './admin-removal-erasure'
import type { purgeAccount } from '@/infrastructure/database/account-purge'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

type PurgeCall = Parameters<typeof purgeAccount>

/** A purge that records what it was asked and answers `outcome`. */
const recordingPurge = (outcome: Awaited<ReturnType<typeof purgeAccount>>) => {
  const calls: PurgeCall[] = []
  const purge = (async (...args: PurgeCall) => {
    calls.push(args)
    return outcome
  }) as typeof purgeAccount
  return { calls, purge }
}

const input = {
  authConfig: { strategies: [{ type: 'emailAndPassword' as const }] },
  appMeta: {
    name: 'studio',
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [{ id: 1, name: 'created_by', type: 'created-by' as const }],
      },
    ],
  },
  database: {} as DatabaseService,
  policies: { eraseRowsElsewhere: () => Promise.resolve(undefined) },
} as Parameters<typeof eraseOnAdminRemoval>[0]

const removal = { path: '/admin/remove-user', context: { session: { user: { id: 'hugo' } } } }

describe('eraseOnAdminRemoval', () => {
  test('erases the removed account through the erasure, naming the administrator', async () => {
    const { calls, purge } = recordingPurge({ _tag: 'Erased' } as never)

    await eraseOnAdminRemoval(input, purge)({ id: 'mia' }, removal)

    expect(calls).toHaveLength(1)
    const [userId, tables, app] = calls[0]!
    expect(userId).toBe('mia')
    expect(tables.map((table) => table.name)).toEqual(['projects'])
    expect(app).toMatchObject({ name: 'studio', erasedBy: 'hugo' })
  })

  test('leaves every other deletion of an account to its own door', async () => {
    const { calls, purge } = recordingPurge({ _tag: 'Erased' } as never)

    await eraseOnAdminRemoval(input, purge)({ id: 'mia' }, { path: '/delete-user/callback' })
    await eraseOnAdminRemoval(input, purge)({ id: 'mia' }, null)

    expect(calls).toHaveLength(0)
  })

  test('answers 409 with the rail’s words when the erasure is refused', async () => {
    const refusal = { reason: 'last-admin', message: 'The last admin' }
    const { purge } = recordingPurge({ _tag: 'Refused', refusal } as never)

    const refused = eraseOnAdminRemoval(input, purge)({ id: 'mia' }, removal)

    await expect(refused).rejects.toBeInstanceOf(APIError)
    await expect(refused).rejects.toMatchObject({ message: 'The last admin' })
  })

  test('her rows in outside tables go first, and one that cannot reach them erases nothing', async () => {
    const { calls, purge } = recordingPurge({ _tag: 'Erased' } as never)
    const asked: unknown[] = []
    const away = {
      ...input,
      policies: {
        eraseRowsElsewhere: async (userId: string, app: unknown) => {
          asked.push([userId, app])
          return { status: 'deferred', connection: 'ops-db', kind: 'unreachable' } as const
        },
      },
    }

    const refused = await eraseOnAdminRemoval(away, purge)({ id: 'mia' }, removal).catch(
      (error: unknown) => error
    )

    expect((refused as APIError).statusCode).toBe(503)
    expect(asked).toEqual([['mia', { auth: input.authConfig, tables: input.appMeta?.tables }]])
    expect(calls).toHaveLength(0)
  })

  test('nothing is erased, here or outside, when who she is cannot be read, and the 500 says so', async () => {
    // GIVEN: her rows in an outside table, and an app that cannot read her role
    const { calls, purge } = recordingPurge({ _tag: 'Erased' } as never)
    const outside: string[] = []
    const touched = (operation: string) => () => Effect.sync(() => outside.push(operation))
    const services = Layer.mergeAll(
      Layer.succeed(AuthRepository, {
        getUserRole: () =>
          Effect.fail(new AuthDatabaseError({ cause: new Error('params: mia@example.com') })),
      } as never),
      Layer.succeed(OrganizationMemberRepository, {} as never),
      Layer.succeed(TableSource, {
        list: touched('list'),
        update: touched('update'),
        delete: touched('delete'),
      } as never)
    )
    const customers = {
      id: 2,
      name: 'customers',
      fields: [
        { id: 1, name: 'customer_id', type: 'integer' as const },
        { id: 2, name: 'email', type: 'email' as const },
      ],
      primaryKey: { type: 'column' as const, field: 'customer_id' },
      source: {
        connection: 'ops-db',
        table: 'crm.customers',
        primaryKey: 'customer_id',
        personalData: { userField: 'email', erasure: 'delete' as const },
      },
    }
    const unread = {
      ...input,
      appMeta: { ...input.appMeta, tables: [customers] },
      policies: {
        eraseRowsElsewhere: (userId, app) =>
          Effect.runPromise(Effect.provide(eraseRowsElsewhereAtOnce(userId, app), services)),
      },
    } as Parameters<typeof eraseOnAdminRemoval>[0]

    // WHEN: an administrator removes her
    const told = (await eraseOnAdminRemoval(unread, purge)({ id: 'mia' }, removal).catch(
      (error: unknown) => error
    )) as APIError

    // THEN: no outside row and no row of hers was touched, and the answer quotes nothing
    expect(told.statusCode).toBe(500)
    expect(told.body).toMatchObject({ message: NOTHING_ERASED_MESSAGE })
    expect(JSON.stringify(told.body)).not.toContain('mia@example.com')
    expect(outside).toEqual([])
    expect(calls).toHaveLength(0)
  })
})
