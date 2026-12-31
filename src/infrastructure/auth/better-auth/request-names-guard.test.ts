/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { unknownNameIn } from '@/domain/kernel/config-parsing/unknown-name'
import { SOVRIUM_CLI_CLIENT_ID } from '@/domain/models/api/auth/auth'
import {
  CARRIED_BY_THE_LIBRARY_CLIENT,
  LIBRARY_REQUESTS,
} from '@/domain/models/api/auth/library-requests'
import { ACCOUNT_PREFERENCE_FIELDS } from './account-preferences'
import { buildAuthPlugins } from './auth'
import { createEmailHandlers } from './email-handlers'
import { applyRequestNamesGuard } from './request-names-guard'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

const AUTH = {
  strategies: [{ type: 'emailAndPassword' }],
  apiKeys: true,
  oauthServer: true,
  deviceAuthorization: true,
} as unknown as Auth

const buildLibrary = () =>
  betterAuth({
    database: memoryAdapter({ oauthResource: [] }),
    logger: { disabled: true },
    secret: 'unit-test-secret-of-forty-characters-long!!',
    baseURL: 'http://localhost:3000',
    emailAndPassword: { enabled: true },
    user: { additionalFields: ACCOUNT_PREFERENCE_FIELDS },
    plugins: buildAuthPlugins(createEmailHandlers(AUTH, 'Cabinet'), AUTH) as never,
  })

type Shape = Readonly<Record<string, unknown>>

interface ZodBody {
  readonly shape?: Shape
  /** A sign-up's body is its own names `.and` whatever fields the account has. */
  readonly def?: { readonly left?: { readonly shape?: Shape } }
}

/** The names the library itself declares for the body of each endpoint. */
const libraryNames = (): ReadonlyMap<string, readonly string[]> => {
  type Endpoint = { readonly path?: string; readonly options?: { readonly body?: ZodBody } }
  return new Map(
    Object.values(buildLibrary().api as unknown as Record<string, Endpoint>).flatMap(
      ({ path, options }) => {
        const shape = options?.body?.shape ?? options?.body?.def?.left?.shape
        return path === undefined || shape === undefined
          ? []
          : [[path, Object.keys(shape)] as const]
      }
    )
  )
}

/** Names the library reads that the engine refuses on purpose, each with why. */
const REFUSED_ON_PURPOSE: Readonly<Record<string, string>> = {
  '/api-key/create organizationId': 'the organisation of a key goes in scope.organization',
  '/device/code scope': 'the limits of the key a program asks for go in key_scope',
}

describe('the names each request takes, against the library', () => {
  test('a name the library reads, and a new version brings, is taken here or refused on purpose', () => {
    const declared = libraryNames()
    const lost = Object.entries(LIBRARY_REQUESTS).flatMap(([path, contract]) =>
      (declared.get(path) ?? [])
        .filter((name) => name !== CARRIED_BY_THE_LIBRARY_CLIENT)
        .filter((name) => unknownNameIn(contract([]))({ [name]: undefined })?.path === name)
        .map((name) => `${path} ${name}`)
    )
    expect(lost.toSorted()).toEqual(Object.keys(REFUSED_ON_PURPOSE).toSorted())
  })

  test('the library declares the names it was read for, so the check above is not blind', () => {
    const declared = libraryNames()
    const unread = Object.keys(LIBRARY_REQUESTS).filter((path) => !declared.has(path))
    // The two the engine adds itself read their body by the contract listed here.
    expect(unread).toEqual(['/device/decide', '/device/api-key'])
    expect(declared.get('/sign-up/email')).toEqual(expect.arrayContaining(['name', 'rememberMe']))
  })

  test('every field an account has is a name a sign-up takes', async () => {
    const { tables } = await buildLibrary().$context
    const fields = Object.keys(tables['user']!.fields)
    expect(fields).toEqual(expect.arrayContaining(['name', 'role', 'language']))
    const unknownIn = unknownNameIn(LIBRARY_REQUESTS['/sign-up/email'](fields))
    expect(unknownIn(Object.fromEntries(fields.map((field) => [field, 'x'])))).toBeUndefined()
  })
})

interface Asked {
  readonly path: string
  readonly body: unknown
  /** The role of who asks over HTTP, or nobody. */
  readonly role?: string
  readonly signUpIsClosed?: boolean
}

const requestOf = ({ path, body, role, signUpIsClosed }: Asked): AuthMiddlewareCtx =>
  ({
    path,
    body,
    request: new Request(`http://localhost:3000/api/auth${path}`, { method: 'POST' }),
    headers: new Headers(),
    context: {
      session: role === undefined ? null : { user: { id: 'u1', role }, session: { id: 's1' } },
      options: { emailAndPassword: { enabled: true, disableSignUp: signUpIsClosed === true } },
      tables: { user: { fields: { name: {}, email: {}, role: {}, language: {} } } },
    },
  }) as unknown as AuthMiddlewareCtx

/** What the guard answers: the body of its refusal, or `undefined` when it lets the request through. */
const answerTo = async (asked: Asked): Promise<Readonly<Record<string, unknown>> | undefined> => {
  try {
    await applyRequestNamesGuard(requestOf(asked), AUTH)
    return undefined
  } catch (error) {
    if (!(error instanceof APIError)) throw error
    expect(error.statusCode).toBe(400)
    return error.body as Readonly<Record<string, unknown>>
  }
}

const asks = (client_id: string, key_scope: unknown) =>
  answerTo({ path: '/device/code', body: { client_id, key_scope } })

const consent = (accept: boolean) =>
  answerTo({ path: '/oauth2/consent', body: { accept, acces: 'read' }, role: 'member' })

describe('applyRequestNamesGuard', () => {
  test('each family is refused in its own words', async () => {
    expect(
      await answerTo({ path: '/sign-in/email', body: { email: 'a@b.example', remember: false } })
    ).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining("'remember'") })
    expect(
      await answerTo({ path: '/api-key/create', body: { access: 'read' }, role: 'member' })
    ).toMatchObject({ code: 'INVALID_API_KEY_SCOPE', message: expect.stringContaining("'access'") })
    expect(
      await answerTo({ path: '/device/approve', body: { usercode: 'x' }, role: 'member' })
    ).toMatchObject({
      error: 'invalid_request',
      error_description: expect.stringContaining("'usercode'"),
    })
    expect(
      await answerTo({ path: '/oauth2/create-client', body: { scopes: 'openid' }, role: 'admin' })
    ).toMatchObject({
      error: 'invalid_client_metadata',
      error_description: expect.stringContaining("'scopes'"),
    })
  })

  test('an organisation beside the scope of a key is told where it goes', async () => {
    const answer = await answerTo({
      path: '/api-key/create',
      body: { organizationId: 'org_1' },
      role: 'member',
    })
    expect(answer?.['message']).toContain('scope.organization')
  })

  test('a caller the endpoint refuses is left to it', async () => {
    const wrong = { rol: 'viewer', scopes: 'openid' }
    for (const [path, role] of [
      ['/admin/create-user', undefined],
      ['/admin/create-user', 'member'],
      ['/admin/update-user', 'member'],
      ['/change-password', undefined],
      ['/api-key/create', undefined],
      ['/api-key/update', undefined],
      ['/device/approve', undefined],
      ['/device/decide', undefined],
      ['/oauth2/create-client', undefined],
      ['/oauth2/create-client', 'member'],
      ['/oauth2/update-client', undefined],
    ] as const) {
      expect(await answerTo({ path, body: wrong, role }), `${path} as ${role}`).toBeUndefined()
    }
    expect(
      await answerTo({ path: '/sign-up/email', body: wrong, signUpIsClosed: true })
    ).toBeUndefined()
    expect(
      await answerTo({ path: '/oauth2/consent', body: { ...wrong, accept: true } })
    ).toBeUndefined()
  })

  test('the library’s browser client may add the application’s sign-in to any of them', async () => {
    for (const path of Object.keys(LIBRARY_REQUESTS)) {
      const body = { oauth_query: 'client_id=x&sig=y', accept: true, client_id: 'x' }
      const answer = await answerTo({ path, body, role: 'admin' })
      expect(JSON.stringify(answer ?? {}), path).not.toContain('oauth_query')
    }
  })

  test('a device request is read in a form body as in JSON, and a foreign client is left to its own refusal', async () => {
    const refused = { error_description: expect.stringContaining('key_scope.acces') }
    expect(await asks(SOVRIUM_CLI_CLIENT_ID, { acces: 'read' })).toMatchObject(refused)
    expect(await asks(SOVRIUM_CLI_CLIENT_ID, '{"acces":"read"}')).toMatchObject(refused)
    expect(await asks(SOVRIUM_CLI_CLIENT_ID, '{"access":"read"}')).toBeUndefined()
    expect(await asks(SOVRIUM_CLI_CLIENT_ID, '{}')).toBeUndefined()
    expect(await asks('someone-else', { acces: 'read' })).toBeUndefined()
  })

  test('only an Allow is held to its names: a refusal gives nothing', async () => {
    expect(await consent(true)).toMatchObject({ error: 'invalid_request' })
    expect(await consent(false)).toBeUndefined()
  })

  test('another endpoint, or a body that is no object, is none of its business', async () => {
    expect(await answerTo({ path: '/sign-in/social', body: { provder: 'x' } })).toBeUndefined()
    expect(await answerTo({ path: '/sign-in/email', body: undefined })).toBeUndefined()
    expect(await answerTo({ path: '/sign-in/email', body: 'email=x' })).toBeUndefined()
  })
})
