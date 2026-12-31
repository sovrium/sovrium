/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When the identity stamp cannot be consulted at all (the auth library's
 * settings unreadable, or no stamp service among the request's services), the
 * request is answered by the auth library: never a remembered identity, and
 * never a signed-in reader turned away. Not reachable over HTTP on a booted
 * server, so pinned here with stand-ins.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono, type Context as HonoContext } from 'hono'
import {
  IdentityStamp,
  rememberedForCaller,
  type CallerFacts,
} from '@/application/ports/services/identity-stamp'
import { domainContextMiddleware, runDomainPromise } from '@/infrastructure/server/request-services'
import { authMiddleware } from './auth'
import { holdCallerFacts, publishedCallerFacts, type SessionReader } from './stamped-session'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

const COOKIE = 'better-auth.session_token'

const librarySession = {
  id: 's1',
  userId: 'u1',
  token: 'tok',
  expiresAt: new Date(Date.now() + 86_400_000),
  createdAt: new Date(),
  updatedAt: new Date(),
  ipAddress: null,
  userAgent: null,
  impersonatedBy: null,
  activeOrganizationId: null,
  signInMethod: null,
}

const libraryWith = ($context: SessionReader['$context']) => {
  const calls: Headers[] = []
  const auth: SessionReader & { readonly calls: Headers[] } = {
    calls,
    api: {
      getSession: async (options) => {
        calls.push(options.headers)
        return { session: librarySession, user: { id: 'u1' } }
      },
    },
    $context,
  }
  return auth
}

const libraryContext = Promise.resolve({
  authCookies: {
    sessionToken: { name: COOKIE },
    dontRememberToken: { name: 'better-auth.dont_remember' },
  },
  sessionConfig: { expiresIn: 604_800, updateAge: 86_400 },
})

/** The language the request's session says its account chose. */
const languageSeen = async (language: string | null): Promise<unknown> => {
  const auth: SessionReader = {
    api: { getSession: async () => ({ session: librarySession, user: { id: 'u1', language } }) },
  }
  const app = new Hono()
    .use('*', authMiddleware(auth))
    .get('/probe', (c) =>
      c.json((c.get('session' as never) as UserSession | undefined)?.storedLanguage ?? 'none')
    )
  const headers = { cookie: `${COOKIE}=tok.signature` }
  return (await app.request('/probe', { headers })).json()
}

describe('the language an account chose', () => {
  test('comes with the session it was read with', async () => {
    expect(await languageSeen('fr')).toBe('fr')
    expect(await languageSeen(null)).toBe('none')
  })
})

/** Published services that hold no identity stamp. */
const servicesWithoutStamp = Context.empty() as unknown as DomainContext

const serve = (auth: SessionReader) =>
  new Hono()
    .use('*', domainContextMiddleware(servicesWithoutStamp))
    .use('*', authMiddleware(auth))
    .get('/probe', (c) => c.json({ sessionId: (c.get('session' as never) as { id?: string })?.id }))

const probe = (auth: SessionReader) =>
  serve(auth).request('/probe', { headers: { cookie: `${COOKIE}=tok.signature` } })

describe('the identity stamp, when it cannot be consulted', () => {
  test('auth library settings that cannot be read leave the request to the auth library', async () => {
    const unreadable = Promise.reject(new Error('settings unavailable'))
    unreadable.catch(() => undefined) // handled where the middleware awaits it
    const auth = libraryWith(unreadable)

    const response = await probe(auth)

    expect(await response.json()).toEqual({ sessionId: 's1' })
    expect(auth.calls).toHaveLength(1)
  })

  test('services holding no identity stamp leave the request to the auth library', async () => {
    const auth = libraryWith(libraryContext)

    const response = await probe(auth)

    expect(await response.json()).toEqual({ sessionId: 's1' })
    expect(auth.calls).toHaveLength(1)
  })
})

/** The account the stamped read carries beside the session. */
const ACCOUNT = {
  name: 'Ana',
  email: 'ana@example.com',
  emailVerified: true,
  language: null,
  notifyAutomationAlerts: true,
  notifyWeeklyDigest: true,
  twoFactorEnabled: null,
  isAnonymous: false,
}

/** The caller's role as a program on the request reads it: `remembered` from the memory, `live` otherwise. */
const roleOf = (c: Parameters<typeof runDomainPromise>[0]) =>
  runDomainPromise(c, rememberedForCaller({ kind: 'role' }, 'u1', Effect.succeed('live')))

/**
 * A middleware wrapped around the session middleware (the write contract,
 * which judges a write receipt for the caller once the route has answered)
 * reads the caller from the memory the route read while it holds it, and
 * from the database once it has let it go.
 */
describe('the caller memory held by an outer middleware', () => {
  const stampRead = {
    session: librarySession,
    banned: null,
    banExpires: null,
    role: 'member',
    account: ACCOUNT,
    groups: [],
    stamp: 1,
  }
  /** Services whose stamp vouches for the request, and remembers every fact as `remembered`. */
  const servicesWithStamp = Context.make(
    IdentityStamp,
    IdentityStamp.of({
      remembers: true,
      readSession: () => Effect.succeed(stampRead),
      recall: () =>
        Effect.succeed({
          remember: <A, E, R>(_fact: unknown, _userId: string, _read: Effect.Effect<A, E, R>) =>
            Effect.succeed('remembered' as A),
        }),
      remember: () => Effect.die('the stamp already vouched for this request'),
      newestStamp: () => 1,
    })
  ) as unknown as DomainContext

  const serveWith = (outer: (c: HonoContext, next: () => Promise<void>) => Promise<string>) => {
    const seen: string[] = []
    const app = new Hono()
      .use('*', domainContextMiddleware(servicesWithStamp))
      .use('*', async (c, next) => {
        seen.push(await outer(c, next))
      })
      .use('*', authMiddleware(libraryWith(libraryContext)))
      .get('/probe', async (c) => {
        seen.push(await roleOf(c))
        return c.json({})
      })
    return { app, seen }
  }

  const probeWith = async (
    outer: (c: HonoContext, next: () => Promise<void>) => Promise<string>
  ) => {
    const { app, seen } = serveWith(outer)
    await app.request('/probe', { headers: { cookie: `${COOKIE}=tok.signature` } })
    return seen
  }

  test('while held, what the outer middleware reads after the route answered comes from the memory', async () => {
    const seen = await probeWith((c, next) =>
      holdCallerFacts(c, async () => {
        await next()
        return roleOf(c)
      })
    )

    expect(seen).toEqual(['remembered', 'remembered'])
  })

  test('unheld, the session middleware closes the memory as it returns', async () => {
    const seen = await probeWith(async (c, next) => {
      await next()
      return roleOf(c)
    })

    expect(seen).toEqual(['remembered', 'live'])
  })

  test('the memory handed on from a request answers only while that request is answered', async () => {
    const handed: (CallerFacts | undefined)[] = []
    const app = new Hono()
      .use('*', domainContextMiddleware(servicesWithStamp))
      .use('*', authMiddleware(libraryWith(libraryContext)))
      .get('/probe', async (c) => {
        handed.push(publishedCallerFacts(c))
        return c.json({})
      })
    await app.request('/probe', { headers: { cookie: `${COOKIE}=tok.signature` } })
    const facts = handed[0]
    if (facts === undefined) throw new Error('no memory was published')

    const after = await Effect.runPromise(
      facts.remember({ kind: 'role' }, 'u1', Effect.succeed('live'))
    )

    expect(after).toBe('live')
  })

  test('once the hold ends, the request reads its caller live', async () => {
    const seen = await probeWith(async (c, next) => {
      await holdCallerFacts(c, () => next())
      return roleOf(c)
    })

    expect(seen).toEqual(['remembered', 'live'])
  })
})

/** Services whose stamp reads `session` (banned or not) and vouches for it. */
const stampedAs = (session: UserSession, banned: boolean | null) =>
  Context.make(
    IdentityStamp,
    IdentityStamp.of({
      remembers: true,
      readSession: () =>
        Effect.succeed({
          ...{ session, banned, banExpires: null, role: 'member' },
          ...{ account: ACCOUNT, groups: [], stamp: 1 },
        }),
      recall: () =>
        Effect.succeed({
          remember: <A, E, R>(_fact: unknown, _userId: string, _read: Effect.Effect<A, E, R>) =>
            Effect.succeed('remembered' as A),
        }),
      remember: () => Effect.die('the stamp already vouched for this request'),
      newestStamp: () => 1,
    })
  ) as unknown as DomainContext

/** The session, the caller's role and the handed-on memory, as a route under a held memory sees them. */
const probeAs = async (services: DomainContext, headers: Record<string, string>) => {
  const seen: unknown[] = []
  const app = new Hono()
    .use('*', domainContextMiddleware(services))
    .use('*', async (c, next) => holdCallerFacts(c, () => next()))
    .use('*', authMiddleware(libraryWith(libraryContext)))
    .get('/probe', async (c) => {
      seen.push(c.get('session' as never) ?? null, await roleOf(c), publishedCallerFacts(c))
      return c.json({})
    })
  await app.request('/probe', { headers: { cookie: `${COOKIE}=tok.signature`, ...headers } })
  return seen
}

/**
 * A memory answers only a request that holds the session it was learned for:
 * a request the stamp vouched for but that holds no session (her account is
 * banned now, or the session's binding no longer matches the request) reads
 * every fact live, even under an outer middleware that holds the memory.
 */
describe('the caller memory of a request that holds no session', () => {
  test('a banned account is answered as nobody, and her memory is not published', async () => {
    const seen = await probeAs(stampedAs(librarySession, true), {})

    expect(seen).toEqual([null, 'live', undefined])
  })

  test('a session whose binding no longer matches is answered as nobody, and reads live', async () => {
    const bound = { ...librarySession, userAgent: 'Firefox/120.0' }

    const seen = await probeAs(stampedAs(bound, null), { 'user-agent': 'curl/8.1' })

    expect(seen).toEqual([null, 'live', undefined])
  })

  test('the same session, bound to this request, is answered from the memory', async () => {
    const bound = { ...librarySession, userAgent: 'Firefox/120.0' }

    const seen = await probeAs(stampedAs(bound, null), { 'user-agent': 'Firefox/121.0' })

    expect(seen[1]).toBe('remembered')
    expect(seen[2]).toBeDefined()
  })
})
