/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census of the guest fence over the engine's own routes: every route the
 * engine registers under `/api/auth/*`, `/api/account/*`, `/api/organizations`
 * and the invite link's page is classified, allowed for a guest session or fenced, with why. A route
 * registration this table does not classify fails here.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { GUEST_ENGINE_ROUTES, guestRouteFenceFor, isFencedForGuest } from './guest-route-fence'

const SRC = join(import.meta.dir, '..', '..', '..')
const SCANNED = [join(SRC, 'presentation', 'api'), join(SRC, 'infrastructure', 'server')]
const CONSTANT_SOURCES = [join(SRC, 'domain', 'models', 'app', 'auth'), ...SCANNED]
const IN_SCOPE = /^\/(?:api\/auth\/|api\/account\/|api\/organizations|invite\/)/

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })

/** `const NAME = '…'` and `` const NAME = `…` `` declarations of one source text. */
const constantsOf = (text: string): ReadonlyMap<string, string> =>
  new Map(
    [...text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(['`])([^'`\n]*)\2/g)].map(
      (match) => [match[1]!, match[3]!] as const
    )
  )

const GLOBAL_CONSTANTS = new Map(
  CONSTANT_SOURCES.flatMap(sourceFiles).flatMap((file) => [
    ...constantsOf(readFileSync(file, 'utf8')),
  ])
)

/** A path argument with every `${NAME}` it holds resolved, or `undefined`. */
const resolvePath = (raw: string, local: ReadonlyMap<string, string>): string | undefined => {
  const lookup = (name: string) => local.get(name) ?? GLOBAL_CONSTANTS.get(name)
  const literal = /^(['`])(.*)\1$/s.exec(raw.trim())
  const expanded = literal
    ? literal[2]!
    : /^[A-Za-z_$][\w$]*$/.test(raw.trim())
      ? lookup(raw.trim())
      : undefined
  if (expanded === undefined) return undefined
  const resolved = expanded.replace(/\$\{([A-Za-z_$][\w$]*)\}/g, (_, name: string) => {
    const value = lookup(name)
    return value === undefined ? '\u0000' : (resolvePath(`'${value}'`, local) ?? '\u0000')
  })
  return resolved.includes('\u0000') ? undefined : resolved
}

/** Every `METHOD path` the engine registers in scope, read from the route chains. */
const registeredRoutes = (): readonly string[] => [
  ...new Set(
    SCANNED.flatMap(sourceFiles).flatMap((file) => {
      const text = readFileSync(file, 'utf8')
      const local = constantsOf(text)
      const simple = [
        ...text.matchAll(
          /\.(get|post|put|patch|delete)\(\s*((['`])[^'`]*\3|[A-Za-z_$][\w$]*)\s*,/g
        ),
      ].map((match) => ({ methods: [match[1]!], raw: match[2]! }))
      // `.on('DELETE', path, …)` and `.on(['GET', 'POST'], path, …)`.
      const onCalls = [
        ...text.matchAll(
          /\.on\(\s*(\[[^\]]*\]|'[A-Z]+')\s*,\s*((['`])[^'`]*\3|[A-Za-z_$][\w$]*)\s*,/g
        ),
      ].map((match) => ({
        methods: [...match[1]!.matchAll(/'([A-Z]+)'/g)].map((method) => method[1]!),
        raw: match[2]!,
      }))
      return [...simple, ...onCalls].flatMap(({ methods, raw }) => {
        const path = resolvePath(raw, local)
        return path !== undefined && IN_SCOPE.test(path) && !path.includes('*')
          ? methods.map((method) => `${method.toUpperCase()} ${path}`)
          : []
      })
    })
  ),
]

/** An app behind the fence, its caller holding a guest session, another, or none. */
const appWith = (isAnonymous: boolean | undefined) => {
  const fence = guestRouteFenceFor(
    { strategies: [{ type: 'anonymous', role: 'guest' }] } as never,
    {
      api: {
        getSession: () =>
          Promise.resolve(isAnonymous === undefined ? null : { user: { isAnonymous } }),
      },
    }
  )
  return new Hono().use('*', fence!).all('*', (c) => c.text('reached'))
}

describe('the guest fence over the engine routes', () => {
  test('the census reads the route registrations', () => {
    const routes = registeredRoutes()
    expect(routes).toContain('POST /api/account/avatar')
    expect(routes).toContain('POST /api/auth/invite-links')
    expect(routes).toContain('POST /invite/:secret')
    expect(routes.length).toBeGreaterThan(25)
  })

  test('every route registered under those prefixes is classified', () => {
    const unclassified = registeredRoutes().filter((route) => !(route in GUEST_ENGINE_ROUTES))
    expect(unclassified).toEqual([])
  })

  test('the table holds no route the engine no longer registers', () => {
    const routes = new Set(registeredRoutes())
    expect(Object.keys(GUEST_ENGINE_ROUTES).filter((route) => !routes.has(route))).toEqual([])
  })

  test('her own data stays open and the rest is fenced', () => {
    expect(isFencedForGuest('GET', '/api/account/export')).toBe(false)
    expect(isFencedForGuest('POST', '/api/account/delete')).toBe(false)
    expect(isFencedForGuest('POST', '/api/auth/admin/accept-invitation')).toBe(false)
    expect(isFencedForGuest('POST', '/invite/abc')).toBe(false)
    expect(isFencedForGuest('POST', '/api/account/avatar')).toBe(true)
    expect(isFencedForGuest('POST', '/api/auth/invite-links')).toBe(true)
    expect(isFencedForGuest('POST', '/api/auth/access-requests/r1/approve')).toBe(true)
    expect(isFencedForGuest('GET', '/api/admin/users')).toBe(true)
    // A library endpoint is the library fence's.
    expect(isFencedForGuest('POST', '/api/auth/sign-up/email')).toBe(false)
  })

  test('answers a guest session 404 on a fenced route', async () => {
    const answer = await appWith(true).request('/api/account/avatar', { method: 'POST' })
    expect(answer.status).toBe(404)
  })

  test('lets a guest session reach an allowed route', async () => {
    const answer = await appWith(true).request('/api/account/export')
    expect(await answer.text()).toBe('reached')
  })

  test('lets every other caller through', async () => {
    for (const caller of [false, undefined]) {
      const answer = await appWith(caller).request('/api/account/avatar', { method: 'POST' })
      expect(await answer.text()).toBe('reached')
    }
  })

  test('is mounted only for an app with guests', () => {
    expect(
      guestRouteFenceFor({ strategies: [] } as never, {
        api: { getSession: () => Promise.resolve(null) },
      })
    ).toBeUndefined()
  })
})
