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
import { ErasureNotCommitted } from '@/infrastructure/database/account-purge-transaction'
import {
  applyAccountDeletionAfterHooks,
  applyAccountDeletionBeforeHooks,
  buildDeleteUserConfig,
  isImmediateAccountDeletionOpen,
  type AccountDeletionPolicies,
} from './account-deletion-hooks'
import { NOTHING_ERASED_MESSAGE } from './account-erasure-answer'
import type { Auth } from '@/domain/models/app/auth'
import type { PurgeTableAuthorship } from '@/infrastructure/database/account-purge-authorship'

const AUTH: Auth = { strategies: [{ type: 'emailAndPassword' }] }
const LAST_ADMIN = "Cannot remove the last remaining admin. Promote another user to 'admin' first."

/** Records what the hooks asked of their dependencies. */
const recorder = (message?: string) => {
  const refusal = message === undefined ? undefined : ({ reason: 'last-admin', message } as const)
  const purged: { userId: string; tables: readonly PurgeTableAuthorship[] }[] = []
  const recorded: string[] = []
  const preReads: string[] = []
  const deps: AccountDeletionPolicies = {
    refuseAccountRemoval: (userId) => {
      preReads.push(userId)
      return Promise.resolve(refusal)
    },
    recordAccountDeletionRequest: (userId) => {
      recorded.push(userId)
      return Promise.resolve()
    },
  }
  // The erasure runs the rail itself: with a refusal it writes nothing.
  const purge: NonNullable<Parameters<typeof buildDeleteUserConfig>[1]> = (userId, tables) => {
    if (refusal !== undefined) return Promise.resolve({ _tag: 'Refused', refusal })
    purged.push({ userId, tables })
    return Promise.resolve({ _tag: 'Erased' })
  }
  return { purged, recorded, preReads, deps, purge }
}

const noMail = () => Promise.resolve()

/** One request's hook context, with the door open or closed. */
const requestFor = (
  input: Readonly<{ path: string; body?: unknown; query?: unknown; open?: boolean }>
) => ({
  path: input.path,
  body: input.body,
  query: input.query,
  context: {
    options: { user: { deleteUser: input.open === false ? undefined : { enabled: true } } },
    session: { user: { id: 'ines' }, session: {} } as unknown,
    returned: { success: true, message: 'Verification email sent' } as unknown,
  },
})

/** One request's hook context presenting an API key. */
const keyedRequestFor = (path: string) => ({
  ...requestFor({ path, body: {}, query: { token: 't' } }),
  headers: new Headers({ 'x-api-key': 'sk_test' }),
})

/** An app whose outside tables hold no person's rows. */
const noRowsElsewhere = () => Promise.resolve(undefined)

describe('isImmediateAccountDeletionOpen', () => {
  test('open by default when the app has auth and mail can be sent', () => {
    expect(isImmediateAccountDeletionOpen(AUTH, true)).toBe(true)
    expect(isImmediateAccountDeletionOpen({ ...AUTH, immediateAccountDeletion: true }, true)).toBe(
      true
    )
  })

  test('closed when the app closes it', () => {
    expect(isImmediateAccountDeletionOpen({ ...AUTH, immediateAccountDeletion: false }, true)).toBe(
      false
    )
  })

  test('closed when no mail can be sent: the link is the only proof the door accepts', () => {
    expect(isImmediateAccountDeletionOpen(AUTH, false)).toBe(false)
  })

  test('closed when the app has no auth', () => {
    expect(isImmediateAccountDeletionOpen(undefined, true)).toBe(false)
  })
})

/** The injected erasure never reads it. */
const stubDatabase = { client: {}, dialect: {} } as never

describe('buildDeleteUserConfig', () => {
  test('a closed door leaves Better Auth without a deleteUser block, so both endpoints 404', () => {
    expect(
      buildDeleteUserConfig({
        database: stubDatabase,
        eraseRowsElsewhere: noRowsElsewhere,
        appName: 'test',
        authConfig: { ...AUTH, immediateAccountDeletion: false },
        emailConfigured: true,
        sendConfirmation: noMail,
        tables: undefined,
        runs: {},
      })
    ).toBeUndefined()
    expect(
      buildDeleteUserConfig({
        database: stubDatabase,
        eraseRowsElsewhere: noRowsElsewhere,
        appName: 'test',
        authConfig: AUTH,
        emailConfigured: false,
        sendConfirmation: noMail,
        tables: undefined,
        runs: {},
      })
    ).toBeUndefined()
  })

  test('an open door always mails the link, so the no-mail branch never runs', async () => {
    const sent: unknown[] = []
    const config = buildDeleteUserConfig({
      database: stubDatabase,
      eraseRowsElsewhere: noRowsElsewhere,
      appName: 'test',
      authConfig: AUTH,
      emailConfigured: true,
      sendConfirmation: (input) => {
        sent.push(input)
        return Promise.resolve()
      },
      tables: undefined,
      runs: {},
    })
    expect(config?.enabled).toBe(true)
    await config?.sendDeleteAccountVerification({
      user: { email: 'ines@example.com', name: 'Inès' },
      url: 'https://app.test/api/auth/delete-user/callback?token=t',
    })
    expect(sent).toEqual([
      {
        email: 'ines@example.com',
        name: 'Inès',
        url: 'https://app.test/api/auth/delete-user/callback?token=t',
      },
    ])
  })

  test('following the link runs the purge with every app table’s resolved authorship', async () => {
    const { purged, purge } = recorder()
    const config = buildDeleteUserConfig(
      {
        database: stubDatabase,
        eraseRowsElsewhere: noRowsElsewhere,
        appName: 'test',
        authConfig: AUTH,
        emailConfigured: true,
        sendConfirmation: noMail,
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'author', type: 'created-by' }],
          },
        ] as never,
        runs: {},
      },
      purge
    )
    await config?.beforeDelete({ id: 'ines' })
    expect(purged).toHaveLength(1)
    expect(purged[0]?.userId).toBe('ines')
    expect(purged[0]?.tables[0]?.name).toBe('projects')
    expect(purged[0]?.tables[0]?.createdByColumns).toContain('author')
  })

  test('the last admin following the link is refused by the erasure with 409 and its words', async () => {
    const { purged, preReads, purge } = recorder(LAST_ADMIN)
    const config = buildDeleteUserConfig(
      {
        authConfig: AUTH,
        emailConfigured: true,
        sendConfirmation: noMail,
        tables: undefined,
        runs: {},
        database: stubDatabase,
        eraseRowsElsewhere: noRowsElsewhere,
        appName: 'test',
      },
      purge
    )
    const refused = await config?.beforeDelete({ id: 'nadia' }).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(APIError)
    expect((refused as APIError).statusCode).toBe(409)
    expect((refused as APIError).message).toBe(LAST_ADMIN)
    expect(purged).toEqual([])
    expect(preReads).toEqual([])
  })

  test('following the link to an erasure that fails and erases nothing answers 500 and says so', async () => {
    const config = buildDeleteUserConfig(
      {
        authConfig: AUTH,
        emailConfigured: true,
        sendConfirmation: noMail,
        tables: undefined,
        runs: {},
        database: stubDatabase,
        eraseRowsElsewhere: noRowsElsewhere,
        appName: 'test',
      },
      () => Promise.reject(new ErasureNotCommitted(new Error('the trail is closed')))
    )
    const failed = await config?.beforeDelete({ id: 'nadia' }).catch((error: unknown) => error)
    expect((failed as APIError).statusCode).toBe(500)
    expect((failed as APIError).message).toBe(NOTHING_ERASED_MESSAGE)
  })

  test('following the link erases nothing, here or outside, when her address cannot be read, and the 500 says so', async () => {
    // GIVEN: her rows in an outside table, and an app that cannot read her address
    const { purged, purge } = recorder()
    const outside: string[] = []
    const touched = (operation: string) => () => Effect.sync(() => outside.push(operation))
    const services = Layer.mergeAll(
      Layer.succeed(AuthRepository, {
        getUserRole: () => Effect.succeed('member'),
        findUserBanState: () => Effect.succeed({ banned: false, banReason: null }),
        findUserEmailById: () =>
          Effect.fail(new AuthDatabaseError({ cause: new Error('params: ines@example.com') })),
      } as never),
      Layer.succeed(OrganizationMemberRepository, {} as never),
      Layer.succeed(TableSource, {
        list: touched('list'),
        update: touched('update'),
        delete: touched('delete'),
      } as never)
    )
    const config = buildDeleteUserConfig(
      {
        authConfig: AUTH,
        emailConfigured: true,
        sendConfirmation: noMail,
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'customer_id', type: 'integer' },
              { id: 2, name: 'email', type: 'email' },
            ],
            primaryKey: { type: 'column', field: 'customer_id' },
            source: {
              connection: 'ops-db',
              table: 'crm.customers',
              personalData: { userField: 'email', erasure: 'delete' },
            },
          },
        ] as never,
        runs: {},
        database: stubDatabase,
        eraseRowsElsewhere: (userId, app) =>
          Effect.runPromise(Effect.provide(eraseRowsElsewhereAtOnce(userId, app), services)),
        appName: 'test',
      },
      purge
    )

    // WHEN: she follows the link
    const told = (await config
      ?.beforeDelete({ id: 'ines' })
      .catch((error: unknown) => error)) as APIError

    // THEN: no outside row and no row of hers was touched, and the answer quotes nothing
    expect(told.statusCode).toBe(500)
    expect(told.body).toMatchObject({ message: NOTHING_ERASED_MESSAGE })
    expect(JSON.stringify(told.body)).not.toContain('ines@example.com')
    expect(outside).toEqual([])
    expect(purged).toEqual([])
  })

  test('following the link reads no admin count of its own: the erasure counts under its lock', async () => {
    const { purged, preReads, purge } = recorder()
    const config = buildDeleteUserConfig(
      {
        authConfig: AUTH,
        emailConfigured: true,
        sendConfirmation: noMail,
        tables: undefined,
        runs: {},
        database: stubDatabase,
        eraseRowsElsewhere: noRowsElsewhere,
        appName: 'test',
      },
      purge
    )
    await config?.beforeDelete({ id: 'ines' })
    expect(preReads).toEqual([])
    expect(purged.map((entry) => entry.userId)).toEqual(['ines'])
  })
})

describe('applyAccountDeletionBeforeHooks', () => {
  test('an API key is answered 404 on both deletion paths, before the rail is read', async () => {
    const { preReads, deps } = recorder()
    const request = await applyAccountDeletionBeforeHooks(
      keyedRequestFor('/delete-user') as never,
      {},
      deps
    ).catch((error: unknown) => error)
    const callback = await applyAccountDeletionBeforeHooks(
      keyedRequestFor('/delete-user/callback') as never,
      {},
      deps
    ).catch((error: unknown) => error)
    expect((request as APIError).statusCode).toBe(404)
    expect((callback as APIError).statusCode).toBe(404)
    expect(preReads).toEqual([])
  })

  test('a callback URL that leaves the site is refused before any link is mailed', async () => {
    const { deps } = recorder()
    const refused = await applyAccountDeletionBeforeHooks(
      requestFor({ path: '/delete-user', body: { callbackURL: 'https://evil.test/' } }) as never,
      {},
      deps
    ).catch((error: unknown) => error)
    expect((refused as APIError).statusCode).toBe(400)
  })

  test('a callback link naming another site is refused', async () => {
    const refused = await applyAccountDeletionBeforeHooks(
      requestFor({
        path: '/delete-user/callback',
        query: { token: 't', callbackURL: '//evil.test' },
      }) as never,
      {},
      recorder().deps
    ).catch((error: unknown) => error)
    expect((refused as APIError).statusCode).toBe(400)
  })

  test('a closed door is left to answer its own 404', async () => {
    const { deps } = recorder(LAST_ADMIN)
    await expect(
      applyAccountDeletionBeforeHooks(
        requestFor({
          path: '/delete-user',
          body: { callbackURL: 'https://evil.test/' },
          open: false,
        }) as never,
        {},
        deps
      )
    ).resolves.toBeUndefined()
  })

  test('other paths are untouched', async () => {
    const { deps } = recorder(LAST_ADMIN)
    await expect(
      applyAccountDeletionBeforeHooks(requestFor({ path: '/update-user' }) as never, {}, deps)
    ).resolves.toBeUndefined()
  })
})

describe('applyAccountDeletionAfterHooks', () => {
  test('a request that stood goes on the audit trail, attributed to the caller', async () => {
    const { recorded, deps } = recorder()
    await applyAccountDeletionAfterHooks(
      requestFor({ path: '/delete-user', body: {} }) as never,
      deps
    )
    expect(recorded).toEqual(['ines'])
  })

  test('a refused request records nothing', async () => {
    const { recorded, deps } = recorder()
    const request = requestFor({ path: '/delete-user', body: { password: 'wrong' } })
    request.context.returned = new APIError('BAD_REQUEST', { message: 'Invalid password' })
    await applyAccountDeletionAfterHooks(request as never, deps)
    expect(recorded).toEqual([])
  })

  test('a request carrying a token is a confirmation, not a request', async () => {
    const { recorded, deps } = recorder()
    await applyAccountDeletionAfterHooks(
      requestFor({ path: '/delete-user', body: { token: 't' } }) as never,
      deps
    )
    expect(recorded).toEqual([])
  })
})
