/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { Hono } from 'hono'
import { AppSchema } from '@/domain/models/app'
import { createAdminGuard } from '@/presentation/api/openapi/routes'
import { disclosesDetail } from '@/presentation/api/server/health-routes'
import { resolveCallerTier, type SessionReader } from './caller-tier'
import type { Context } from 'hono'

/**
 * The OpenAPI admin guard and the health endpoint must agree, for every
 * credential, on who is an admin: a caller the guard admits gets the detailed
 * health body, and a caller it refuses does not. Both are run below against
 * the same fixtures, with Better Auth and the role table replaced by fakes.
 */

const authApp = Schema.decodeSync(AppSchema)({
  name: 'tier-probe',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'engineer', level: 80 }],
  },
})

const noAuthApp = Schema.decodeSync(AppSchema)({ name: 'tier-probe' })

const ROLES: Readonly<Record<string, string>> = {
  'user-admin': 'admin',
  'user-member': 'member',
  'user-viewer': 'viewer',
  'user-engineer': 'engineer',
}

/**
 * A stand-in for Better Auth's `getSession`: a session cookie, a raw
 * `authorization` value (the Bearer scheme already stripped) or an
 * `x-api-key` maps to a user; `expired` and anything unknown answer `null`, as
 * Better Auth does; `malformed` throws.
 */
const fakeAuth = (seen: Headers[] = []): SessionReader => ({
  api: {
    getSession: async ({ headers }) => {
      seen.push(headers)
      const credential =
        headers.get('authorization') ??
        headers.get('x-api-key') ??
        headers.get('cookie')?.replace('session=', '')
      if (credential === 'malformed') throw new Error('malformed session token')
      if (credential === undefined || credential === null || credential === 'expired') return null
      if (credential === 'no-session-key') return { user: { id: 'user-admin' } }
      if (credential === 'mcp-only-admin-key') {
        const apiKeyScope = { access: 'full', surfaces: ['mcp'] }
        return { session: { userId: 'user-admin', apiKeyScope } }
      }
      return { session: { userId: credential } }
    },
  },
})

const lookUpRole = async (userId: string): Promise<string> => {
  if (userId === 'user-broken') throw new Error('role lookup failed')
  return ROLES[userId] ?? 'member'
}

/** The role reader every caller receives, bound to no request. */
const readRole = () => lookUpRole

interface Fixture {
  readonly name: string
  readonly headers: Readonly<Record<string, string>>
  readonly tier: 'anonymous' | 'non-admin' | 'admin' | 'rejects'
}

const FIXTURES: readonly Fixture[] = [
  { name: 'no credential', headers: {}, tier: 'anonymous' },
  { name: 'expired session cookie', headers: { cookie: 'session=expired' }, tier: 'anonymous' },
  { name: 'malformed session cookie', headers: { cookie: 'session=malformed' }, tier: 'rejects' },
  {
    name: 'a session result without a session',
    headers: { cookie: 'session=no-session-key' },
    tier: 'anonymous',
  },
  { name: 'admin session cookie', headers: { cookie: 'session=user-admin' }, tier: 'admin' },
  { name: 'member session cookie', headers: { cookie: 'session=user-member' }, tier: 'non-admin' },
  { name: 'viewer session cookie', headers: { cookie: 'session=user-viewer' }, tier: 'non-admin' },
  {
    name: 'custom top role session cookie',
    headers: { cookie: 'session=user-engineer' },
    tier: 'admin',
  },
  { name: 'admin Bearer token', headers: { authorization: 'Bearer user-admin' }, tier: 'admin' },
  {
    name: 'member Bearer token, lower-case scheme',
    headers: { authorization: 'bearer user-member' },
    tier: 'non-admin',
  },
  { name: 'admin API key', headers: { 'x-api-key': 'user-admin' }, tier: 'admin' },
  { name: 'member API key', headers: { 'x-api-key': 'user-member' }, tier: 'non-admin' },
  {
    name: "an admin's API key minted for MCP only",
    headers: { 'x-api-key': 'mcp-only-admin-key' },
    tier: 'anonymous',
  },
  { name: 'role lookup failure', headers: { cookie: 'session=user-broken' }, tier: 'rejects' },
]

/** One app mounting the real guard and the real health disclosure decision. */
const buildProbe = () => {
  const auth = fakeAuth()
  return new Hono()
    .use('/guarded', createAdminGuard(auth, authApp, readRole))
    .get('/guarded', (c) => c.json({ admitted: true }))
    .get('/detail', async (c) =>
      c.json({ detailed: await disclosesDetail(c, authApp, auth, readRole) })
    )
}

const GUARD_STATUS = { anonymous: 401, 'non-admin': 404, admin: 200, rejects: 401 } as const

describe('resolveCallerTier', () => {
  test.each(FIXTURES.map((f) => [f.name, f] as const))('%s', async (_name, fixture) => {
    const probe = new Hono().get('/', async (c: Context) => {
      try {
        return c.json({ tier: await resolveCallerTier(c, fakeAuth(), authApp, readRole()) })
      } catch {
        return c.json({ tier: 'rejects' })
      }
    })
    const res = await probe.request('/', { headers: fixture.headers })
    expect(await res.json()).toEqual({ tier: fixture.tier })
  })

  test('hands a Bearer credential over without its scheme and drops the other headers', async () => {
    const seen: Headers[] = []
    const probe = new Hono().get('/', async (c) =>
      c.json({ tier: await resolveCallerTier(c, fakeAuth(seen), authApp, readRole()) })
    )
    await probe.request('/', {
      headers: { authorization: 'Bearer user-admin', cookie: 'session=user-member' },
    })
    expect(seen[0]?.get('authorization')).toBe('user-admin')
    expect(seen[0]?.get('cookie')).toBeNull()
  })
})

describe('resolveCallerTier where administrators need a passkey', () => {
  const guardedApp = Schema.decodeSync(AppSchema)({
    name: 'tier-probe',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      passkeys: { requireForAdmin: true },
    },
  })
  const tierOf = async (userId: string, signInMethod?: string | null) => {
    const auth: SessionReader = {
      api: { getSession: async () => ({ session: { userId, signInMethod } }) },
    }
    const probe = new Hono().get('/', async (c) =>
      c.json({ tier: await resolveCallerTier(c, auth, guardedApp, readRole()) })
    )
    const res = await probe.request('/', { headers: { cookie: 'session=any' } })
    return ((await res.json()) as { readonly tier: string }).tier
  }

  test('admits an admin a passkey or the desktop app signed in, and no other session', async () => {
    expect(await tierOf('user-admin', 'passkey')).toBe('admin')
    expect(await tierOf('user-admin', 'desktop')).toBe('admin')
    expect(await tierOf('user-admin', null)).toBe('non-admin')
    expect(await tierOf('user-admin')).toBe('non-admin')
    expect(await tierOf('user-member', 'passkey')).toBe('non-admin')
  })
})

describe('the OpenAPI guard and the health endpoint agree on who is an admin', () => {
  test.each(FIXTURES.map((f) => [f.name, f] as const))('%s', async (_name, fixture) => {
    const probe = buildProbe()
    const guarded = await probe.request('/guarded', { headers: fixture.headers })
    const detail = (await (
      await probe.request('/detail', { headers: fixture.headers })
    ).json()) as {
      readonly detailed: boolean
    }

    expect(guarded.status).toBe(GUARD_STATUS[fixture.tier])
    expect(detail.detailed).toBe(guarded.status === 200)
  })
})

describe('disclosesDetail outside an auth-declaring app', () => {
  test('an app without authentication discloses the detail to every caller', async () => {
    const probe = new Hono().get('/', async (c) =>
      c.json({ detailed: await disclosesDetail(c, noAuthApp, undefined, readRole) })
    )
    expect(await (await probe.request('/')).json()).toEqual({ detailed: true })
  })

  test('an app declaring authentication with no auth instance wired fails closed', async () => {
    const probe = new Hono().get('/', async (c) =>
      c.json({ detailed: await disclosesDetail(c, authApp, undefined, readRole) })
    )
    const res = await probe.request('/', { headers: { cookie: 'session=user-admin' } })
    expect(await res.json()).toEqual({ detailed: false })
  })
})

describe('disclosesDetail with a session store that stops answering', () => {
  test('answers within its budget and treats the caller as anonymous', async () => {
    const silent: SessionReader = {
      api: { getSession: () => new Promise<never>(() => undefined) },
    }
    const probe = new Hono().get('/', async (c) =>
      c.json({ detailed: await disclosesDetail(c, authApp, silent, readRole) })
    )
    const startedAt = performance.now()
    const res = await probe.request('/', { headers: { cookie: 'session=user-admin' } })
    expect(await res.json()).toEqual({ detailed: false })
    // The readiness probe's budget (2 s), plus slack for a loaded machine.
    expect(performance.now() - startedAt).toBeLessThan(5000)
  })
})

describe('the OpenAPI guard keeps what it admits off shared caches', () => {
  const guarded = new Hono()
    .use('/doc', createAdminGuard(fakeAuth(), authApp, readRole))
    .get('/doc', (c) => c.json({ servers: [{ url: 'https://app.example.com' }] }))
    .use('/own', createAdminGuard(fakeAuth(), authApp, readRole))
    .get('/own', (c) => c.json({}, 200, { 'Cache-Control': 'no-store' }))

  test("an admin's answer that declares no caching is sent private and revalidated", async () => {
    const res = await guarded.request('/doc', { headers: { cookie: 'session=user-admin' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-cache')
  })

  test('an answer that declares its own caching keeps it', async () => {
    const res = await guarded.request('/own', { headers: { cookie: 'session=user-admin' } })
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })
})
