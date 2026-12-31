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
import { buildAuthPlugins } from './auth'
import {
  applyBreachedPasswordGuard,
  PASSWORD_ABSENT_ENDPOINTS,
  PASSWORD_READING_ENDPOINTS,
  PASSWORD_SETTING_ENDPOINTS,
  endpointAdmitsRequest,
} from './breached-password-guard'
import { createEmailHandlers } from './email-handlers'
import type { AuthMiddlewareCtx } from './hook-context'
import type { BreachVerdict } from '@/domain/models/app/auth/breached-password-service'
import type { SecurityEventInput } from '@/infrastructure/telemetry/security-events/security-event'

/**
 * Every plugin a password could ride on, as the app turns them on: email and
 * password, the administrator's, the emailed code (which resets a password),
 * the guest sign-in (whose upgrade is a sign-up), the phone sign-in and its
 * texted second factor, and the ones that only read one. Invitations are the
 * engine's own route, not a plugin of the library; the library's phone-number
 * plugin is never built (Sovrium's own phone routes are), nor its username one.
 */
const EVERYTHING = {
  strategies: [
    { type: 'emailAndPassword', rejectBreachedPasswords: true },
    { type: 'magicLink' },
    { type: 'oauth', providers: ['google'] },
    { type: 'anonymous', role: 'guest' },
    { type: 'phone', allowSignUp: true },
  ],
  roles: [{ name: 'guest', level: 5 }],
  twoFactor: { issuer: 'Cabinet', phone: true },
  emailTemplates: { emailOtp: { subject: 'Your code', text: 'Your code is $otp' } },
  apiKeys: true,
  passkeys: true,
  sso: [
    {
      id: 'okta',
      type: 'oidc',
      label: 'Okta',
      domains: ['cabinet.example'],
      oidc: { issuer: 'https://idp.example', clientId: 'id', clientSecret: 'secret' },
    },
  ],
} as never

/** The library's endpoints whose body takes a field named like a password, by path. */
const passwordTakingEndpoints = (): ReadonlyMap<string | undefined, readonly string[]> => {
  const auth = betterAuth({
    database: memoryAdapter({ oauthResource: [] }),
    logger: { disabled: true },
    secret: 'unit-test-secret-of-forty-characters-long!!',
    baseURL: 'http://localhost:3000',
    emailAndPassword: { enabled: true },
    plugins: buildAuthPlugins(createEmailHandlers(EVERYTHING, 'Cabinet'), EVERYTHING) as never,
  })
  type Endpoint = { readonly path?: string; readonly options?: { readonly body?: unknown } }
  return new Map(
    Object.values(auth.api as Record<string, Endpoint>).flatMap((endpoint) => {
      const shape = (endpoint.options?.body as { readonly shape?: object } | undefined)?.shape
      const fields = Object.keys(shape ?? {}).filter((key) => /password/i.test(key))
      return fields.length === 0 ? [] : [[endpoint.path, fields] as const]
    })
  )
}

describe('every endpoint of the library that takes a password is classified', () => {
  test('a password-taking endpoint the library gains fails here until it is classified', () => {
    const found = passwordTakingEndpoints()
    expect(found.size).toBeGreaterThan(5)
    const unclassified = [...found.keys()].filter(
      (path) =>
        path !== undefined &&
        !Object.hasOwn(PASSWORD_SETTING_ENDPOINTS, path) &&
        !Object.hasOwn(PASSWORD_READING_ENDPOINTS, path)
    )
    expect(unclassified).toEqual([])
  })

  test('the phone plugin is loaded, and the password routes by number are not served', () => {
    const auth = betterAuth({
      database: memoryAdapter({ oauthResource: [] }),
      logger: { disabled: true },
      secret: 'unit-test-secret-of-forty-characters-long!!',
      baseURL: 'http://localhost:3000',
      emailAndPassword: { enabled: true },
      plugins: buildAuthPlugins(createEmailHandlers(EVERYTHING, 'Cabinet'), EVERYTHING) as never,
    })
    const paths = new Set(
      Object.values(auth.api as Record<string, { readonly path?: string }>).map(
        (endpoint) => endpoint.path
      )
    )
    expect(paths.has('/phone-number/send-otp')).toBe(true)
    expect(paths.has('/phone-number/verify')).toBe(true)
    for (const path of Object.keys(PASSWORD_ABSENT_ENDPOINTS))
      expect(paths.has(path), path).toBe(false)
  })

  test('every endpoint named as setting a password exists, with that field', () => {
    const found = passwordTakingEndpoints()
    for (const [path, field] of Object.entries(PASSWORD_SETTING_ENDPOINTS)) {
      // The sign-up's body is not an object schema the walk can read.
      if (path === '/sign-up/email') continue
      expect(found.get(path), path).toContain(field)
    }
  })
})

/** A request context for `path` with `body`, as the library hands the hook. */
const ctxFor = (path: string, body: Record<string, unknown>, headers = true) =>
  ({
    path,
    body,
    ...(headers ? { headers: new Headers() } : {}),
  }) as unknown as AuthMiddlewareCtx

/** A session held by an account with `role` (`null` below stands for no session). */
const sessionWithRole = (role: string) => ({ user: { id: 'account-1', role } })

const depsAnswering = (verdict: BreachVerdict, session: unknown = sessionWithRole('admin')) => {
  const published: SecurityEventInput[] = []
  const asked: string[] = []
  return {
    published,
    asked,
    deps: {
      readSession: async () => session ?? undefined,
      check: async (password: string) => {
        asked.push(password)
        return verdict
      },
      publisher: {
        streaming: true,
        publish: (event: SecurityEventInput) => {
          published.push(event)
        },
      } as never,
    },
  }
}

const refusalOf = async (run: () => Promise<void>): Promise<APIError | undefined> => {
  try {
    await run()
    return undefined
  } catch (error) {
    expect(error).toBeInstanceOf(APIError)
    return error as APIError
  }
}

describe('applyBreachedPasswordGuard', () => {
  test('refuses a breached password on every road that sets one, and streams the event', async () => {
    for (const [path, field] of Object.entries(PASSWORD_SETTING_ENDPOINTS)) {
      const { deps, published } = depsAnswering('breached')
      const refusal = await refusalOf(() =>
        applyBreachedPasswordGuard(ctxFor(path, { [field]: 'Printemps2024!' }), EVERYTHING, deps)
      )
      expect(refusal?.statusCode, path).toBe(400)
      expect((refusal?.body as { code?: string } | undefined)?.code, path).toBe('PASSWORD_BREACHED')
      expect(published.map((event) => event.name)).toEqual(['auth.password.breached'])
      expect(JSON.stringify(published)).not.toContain('Printemps2024!')
    }
  })

  test('refuses a password that could not be checked, streaming nothing', async () => {
    const { deps, published } = depsAnswering('unavailable')
    const refusal = await refusalOf(() =>
      applyBreachedPasswordGuard(
        ctxFor('/sign-up/email', { password: 'x-password' }),
        EVERYTHING,
        deps
      )
    )
    expect((refusal?.body as { code?: string } | undefined)?.code).toBe(
      'PASSWORD_CHECK_UNAVAILABLE'
    )
    expect(published).toEqual([])
  })

  test('lets through a clear password, a sign-in, a server call and an app that does not check', async () => {
    const breached = depsAnswering('breached').deps
    const clear = depsAnswering('clear').deps
    const noCheck = { strategies: [{ type: 'emailAndPassword' }] } as never
    const passes = [
      () =>
        applyBreachedPasswordGuard(ctxFor('/sign-up/email', { password: 'p' }), EVERYTHING, clear),
      () =>
        applyBreachedPasswordGuard(
          ctxFor('/sign-in/email', { password: 'p' }),
          EVERYTHING,
          breached
        ),
      () =>
        applyBreachedPasswordGuard(
          ctxFor('/admin/create-user', { password: 'p' }, false),
          EVERYTHING,
          breached
        ),
      () =>
        applyBreachedPasswordGuard(ctxFor('/sign-up/email', { password: 'p' }), noCheck, breached),
    ]
    for (const pass of passes) expect(await refusalOf(pass)).toBeUndefined()
  })
})

describe('the endpoint judges its caller first', () => {
  test('a change with no session and an administrator road taken by a member are not checked', async () => {
    const roads: readonly [string, string, unknown][] = [
      ['/change-password', 'newPassword', null],
      ['/admin/set-user-password', 'newPassword', null],
      ['/admin/set-user-password', 'newPassword', sessionWithRole('member')],
      ['/admin/create-user', 'password', sessionWithRole('member')],
    ]
    for (const [path, field, session] of roads) {
      const { deps, published, asked } = depsAnswering('breached', session)
      const refusal = await refusalOf(() =>
        applyBreachedPasswordGuard(ctxFor(path, { [field]: 'Printemps2024!' }), EVERYTHING, deps)
      )
      expect(refusal, path).toBeUndefined()
      expect(asked, `${path}: the list is never asked`).toEqual([])
      expect(published, `${path}: nothing is streamed`).toEqual([])
    }
  })

  test('a sign-up and the resets are checked with no session at all', async () => {
    for (const [path, field] of [
      ['/sign-up/email', 'password'],
      ['/reset-password', 'newPassword'],
      ['/email-otp/reset-password', 'password'],
    ] as const) {
      const { deps } = depsAnswering('breached', null)
      const refusal = await refusalOf(() =>
        applyBreachedPasswordGuard(ctxFor(path, { [field]: 'Printemps2024!' }), EVERYTHING, deps)
      )
      expect(refusal?.statusCode, path).toBe(400)
    }
  })
})

/** An administrator's account creation, by a caller (`headers`) or by the server itself. */
const create = (headers = true) =>
  ctxFor('/admin/create-user', { email: 'apprentie@atelier.invalid' }, headers)

describe('endpointAdmitsRequest: who an administrator road answers on its input', () => {
  test('an administrator is admitted', async () => {
    expect(
      await endpointAdmitsRequest(create(), undefined, async () => sessionWithRole('admin'))
    ).toBe(true)
  })

  test('a member is not: the endpoint answers her itself', async () => {
    expect(
      await endpointAdmitsRequest(create(), undefined, async () => sessionWithRole('member'))
    ).toBe(false)
  })

  test('a caller with no session is not', async () => {
    expect(await endpointAdmitsRequest(create(), undefined, async () => undefined)).toBe(false)
  })

  test("the server's own call is, without reading a session", async () => {
    let reads = 0
    const admitted = await endpointAdmitsRequest(create(false), undefined, async () => {
      reads += 1
      return undefined
    })
    expect(admitted).toBe(true)
    expect(reads).toBe(0)
  })
})
