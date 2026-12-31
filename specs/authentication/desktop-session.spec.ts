/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { expect } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { test, type DesktopEngine } from '@/specs/fixtures/computer-desktop'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for the desktop app's session, asked for on the engine's desktop channel
 *
 * Source: docs/user-stories/as-developer/authentication/desktop-session.md
 * US: US-AUTH-DESKTOP-SESSION
 * Contract: src/domain/models/api/config/desktop-session.ts (the frames, frozen)
 * The person's side: docs/user-stories/as-business-owner/desktop/app-pane-sign-in.md
 *
 * The desktop app opens the app's pane already signed in as its owner. It asks
 * for that session on the engine's stdin (`session_request`, keyed with the
 * spawn's key) and reads the answer on stdout (`session`). These specs play the
 * desktop's part with `startDesktopEngine`, write the request themselves, and
 * use the cookie of the answer as the pane would, against the engine's own
 * origin.
 *
 * The fake desktop of the harness does not know the `session` frame, so it files each answer among
 * its contract violations as a frame type it does not know; `sessionAnswer` reads it from there.
 *
 * The specs that restart an app on the same database (-009, -010, -017, -019,
 * -020) name a database of their own through the fixture's `env`. Three criteria need a harness
 * option that `startDesktopEngine` does not have: API-AUTH-DESKTOP-SESSION-005 (a public address
 * set while the engine still binds loopback), -013 (bundling the database) and -023 (an engine
 * watching its file, and a save of it). Their rows say so in the story.
 */

/** The studio's owner, bootstrapped as the app's one admin. */
const OWNER = {
  email: 'camille@atelier-lune.example',
  password: 'Atelier-Lune-2026!',
  name: 'Camille Martin',
} as const

/** A colleague who signs up later. */
const COLLEAGUE = {
  email: 'paul@atelier-lune.example',
  password: 'Paul-Atelier-2026!',
  name: 'Paul Vasseur',
} as const

/** A studio people sign in to: its clients, readable once signed in. */
const STUDIO: AppEncoded = {
  name: 'atelier',
  displayName: 'Atelier Lune',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
}

/** The studio's public price list: nobody signs in to it. */
const PRICE_LIST: AppEncoded = {
  name: 'tarifs',
  displayName: 'Tarifs Atelier Lune',
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Our prices for 2027' }],
    },
  ],
}

interface SessionAnswer {
  readonly type: 'session'
  readonly id: string
  readonly ok: boolean
  readonly cookie?: { readonly name: string; readonly value: string }
  readonly expiresAt?: string
  readonly code?: string
}

/** Write a session request on the engine's stdin, keyed as the desktop does. */
function askSession(desktop: DesktopEngine, id: string, email?: string): void {
  desktop.sendRaw(
    JSON.stringify({
      v: 1,
      k: desktop.key,
      type: 'session_request',
      id,
      ...(email === undefined ? {} : { email }),
    })
  )
}

/** Every `session` answer the engine wrote so far (filed by the fake as an unknown frame type). */
function sessionAnswers(desktop: DesktopEngine): readonly SessionAnswer[] {
  return desktop
    .violations()
    .map((violation) => {
      const start = violation.detail.indexOf('{')
      if (start === -1) return undefined
      try {
        return JSON.parse(violation.detail.slice(start)) as SessionAnswer
      } catch {
        return undefined
      }
    })
    .filter((frame): frame is SessionAnswer => frame?.type === 'session')
}

/** The answer to request `id`, waiting for it. */
async function sessionAnswer(desktop: DesktopEngine, id: string): Promise<SessionAnswer> {
  await expect
    .poll(() => sessionAnswers(desktop).find((answer) => answer.id === id), {
      message: `no session answer for ${id}; engine output: ${desktop.output().slice(-2000)}`,
      timeout: 15_000,
    })
    .toBeDefined()
  return sessionAnswers(desktop).find((answer) => answer.id === id) as SessionAnswer
}

const cookieHeader = (answer: SessionAnswer): string =>
  `${answer.cookie?.name ?? ''}=${answer.cookie?.value ?? ''}`

/** Who the engine says a cookie belongs to, or `null` when it signs nobody in. */
async function whoIs(
  engine: { readonly url: string },
  cookie: string
): Promise<{ readonly email: string; readonly role?: string } | null> {
  return (await sessionOf(engine, cookie))?.user ?? null
}

interface SessionRead {
  readonly user: { readonly email: string; readonly role?: string }
  readonly session: { readonly expiresAt: string }
}

/** The session a cookie opens, as the engine reads it, or `null`. */
async function sessionOf(
  engine: { readonly url: string },
  cookie: string
): Promise<SessionRead | null> {
  const response = await fetch(`${engine.url}/api/auth/get-session`, {
    headers: { Cookie: cookie, Origin: engine.url },
  })
  expect(response.status).toBe(200)
  const body = (await response.json()) as Partial<SessionRead> | null
  return body?.user === undefined || body.session === undefined ? null : (body as SessionRead)
}

/** The `name=value` of the session cookie a response sets, or `undefined`. */
const sessionCookieOf = (response: Response): string | undefined =>
  response.headers
    .getSetCookie()
    .find((cookie) => /session_token=/.test(cookie))
    ?.split(';')[0]

/** Sign the owner in through the app's ordinary sign-in route, as a browser would. */
async function signInOwner(engine: { readonly url: string }): Promise<string> {
  const response = await fetch(`${engine.url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: engine.url },
    body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
  })
  expect(response.status, 'the owner signs in').toBe(200)
  const cookie = sessionCookieOf(response)
  expect(cookie, 'the sign-in set a session cookie').toBeDefined()
  return cookie as string
}

/** A desktop session for the owner: the cookie header the pane would send. */
async function desktopCookie(desktop: DesktopEngine): Promise<string> {
  const id = randomUUID()
  askSession(desktop, id)
  const answer = await sessionAnswer(desktop, id)
  expect(answer.ok).toBe(true)
  return cookieHeader(answer)
}

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000

/** How long from now a session ends, as the engine says, in milliseconds. */
const endsIn = (read: SessionRead | null): number =>
  Date.parse(read?.session.expiresAt ?? '') - Date.now()

/**
 * A database of the spec's own, which one engine after another opens, with the
 * sign-in secret every one of them shares: what a restart of the same app reads.
 */
async function sameAppDatabase(): Promise<{
  readonly dir: string
  readonly path: string
  readonly env: Readonly<Record<string, string>>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-desktop-same-db-'))
  const path = join(dir, 'atelier.db')
  return {
    dir,
    path,
    env: { DATABASE_URL: `file:${path}`, AUTH_SECRET: 'atelier-lune-desktop-secret-2026-0001' },
  }
}

/** How many desktop sessions the database holds. */
function desktopSessionRows(path: string): number {
  const db = new Database(path, { readonly: true })
  try {
    const row = db
      .query("SELECT count(*) AS n FROM auth_session WHERE sign_in_method = 'desktop'")
      .get() as { n: number }
    return row.n
  } finally {
    db.close()
  }
}

/** Sign a colleague up on the engine, as they would from the app's own page. */
async function signUp(
  desktop: DesktopEngine,
  person: { readonly email: string; readonly password: string; readonly name: string }
): Promise<{ readonly id: string }> {
  const response = await fetch(`${desktop.url}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: desktop.url },
    body: JSON.stringify(person),
  })
  expect(response.status, `sign-up of ${person.email}`).toBe(200)
  return ((await response.json()) as { readonly user: { readonly id: string } }).user
}

interface FirstAccountAnswer {
  readonly type: 'first_account'
  readonly id: string
  readonly ok: boolean
  readonly url?: string
  readonly code?: string
}

/** Every keyed frame of `type` the engine wrote so far (filed by the fake as an unknown frame type). */
function answersOfType(
  desktop: DesktopEngine,
  type: string
): ReadonlyArray<{ readonly id?: string }> {
  return desktop
    .violations()
    .map((violation) => {
      const start = violation.detail.indexOf('{')
      if (start === -1) return undefined
      try {
        return JSON.parse(violation.detail.slice(start)) as {
          readonly type?: string
          readonly id?: string
        }
      } catch {
        return undefined
      }
    })
    .filter(
      (frame): frame is { readonly type?: string; readonly id?: string } => frame?.type === type
    )
}

/** Ask the engine for the owner's first account, keyed as the desktop does (DEC-1942). */
function askFirstAccount(desktop: DesktopEngine, id: string): void {
  desktop.sendRaw(JSON.stringify({ v: 1, k: desktop.key, type: 'first_account_request', id }))
}

/** The `first_account` answer to request `id`, waiting for it. */
async function firstAccountAnswer(desktop: DesktopEngine, id: string): Promise<FirstAccountAnswer> {
  const find = (): FirstAccountAnswer | undefined =>
    answersOfType(desktop, 'first_account').find((answer) => answer.id === id) as
      FirstAccountAnswer | undefined
  await expect
    .poll(find, {
      message: `no first_account answer for ${id}; engine output: ${desktop.output().slice(-2000)}`,
      timeout: 15_000,
    })
    .toBeDefined()
  return find() as FirstAccountAnswer
}

/** The one-time token after `#token=` in a first-account address, or an empty string. */
const tokenOf = (answer: FirstAccountAnswer): string =>
  new URLSearchParams(new URL(answer.url ?? 'about:blank').hash.slice(1)).get('token') ?? ''

/** Send a person's name, email and password with a first-account token, as the engine's page does. */
async function claimFirstAccount(
  desktop: DesktopEngine,
  token: string,
  person: { readonly email: string; readonly password: string; readonly name: string }
): Promise<Response> {
  return fetch(`${desktop.url}/api/admin/bootstrap/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: desktop.url,
      ...(token === '' ? {} : { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(person),
  })
}

/** The loopback names an engine on this machine answers on: the literal one is -033's. */
const LOOPBACK_NAMES = new Set(['127.0.0.1', '[::1]', 'localhost'])

/** Whether an address is on the engine's own port, over http, on a loopback name. */
const isEngineOrigin = (address: URL, desktop: DesktopEngine): boolean =>
  address.protocol === 'http:' &&
  LOOPBACK_NAMES.has(address.hostname) &&
  address.port === String(desktop.port)

/** The path of the engine's first-account page. */
const FIRST_ACCOUNT_PATH = '/auth/first-account'

/** A one-time first-account address and its token, asked for on the channel as the desktop does. */
async function firstAccountAddress(
  desktop: DesktopEngine
): Promise<{ readonly url: string; readonly token: string }> {
  const ask = randomUUID()
  askFirstAccount(desktop, ask)
  const answer = await firstAccountAnswer(desktop, ask)
  expect(answer.ok, `first_account answered ${answer.code ?? ''}`).toBe(true)
  return { url: answer.url ?? '', token: tokenOf(answer) }
}

/** The first-account page as the engine serves it, at its own origin. */
const firstAccountPage = (engine: { readonly url: string }): Promise<Response> =>
  fetch(`${engine.url}${FIRST_ACCOUNT_PATH}`)

/** The directives of a Content-Security-Policy, by name. */
const policyOf = (response: Response): ReadonlyMap<string, string> =>
  new Map(
    (response.headers.get('content-security-policy') ?? '')
      .split(';')
      .map((directive) => directive.trim())
      .filter((directive) => directive !== '')
      .map((directive) => {
        const [name = '', ...values] = directive.split(/\s+/)
        return [name, values.join(' ')] as const
      })
  )

test.describe('US-AUTH-DESKTOP-SESSION: the desktop session on the engine channel', () => {
  test(
    "API-AUTH-DESKTOP-SESSION-001: should answer the desktop's request with a cookie that reads the owner and the owner's role",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio started by the desktop app, with its owner
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const id = randomUUID()

      // WHEN: the desktop asks for a session after hello
      askSession(desktop, id)
      const answer = await sessionAnswer(desktop, id)

      // THEN: the cookie it carries reads the owner, with the owner's own role
      expect(answer.ok).toBe(true)
      const user = await whoIs(desktop, cookieHeader(answer))
      expect(user?.email).toBe(OWNER.email)
      expect(user?.role).toBe('admin')
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-002: should create a session on no HTTP route from a token or a desktop request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio started by the desktop app
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      // AND: the positive control: a normal sign-in does set a session cookie on this engine
      const signedIn = await fetch(`${desktop.url}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: desktop.url },
        body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
      })
      expect(signedIn.headers.getSetCookie().join(';')).toMatch(/session_token=/)

      // WHEN: routes a desktop sign-in might live at are sent the channel's key as a token
      const tried = [
        '/api/auth/desktop-session',
        '/api/auth/sign-in/desktop',
        '/api/desktop/session',
        '/api/auth/one-time-token/verify',
        '/api/auth/magic-link/verify',
      ]
      for (const path of tried) {
        const response = await fetch(`${desktop.url}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: desktop.url },
          body: JSON.stringify({ token: desktop.key, email: OWNER.email }),
        })

        // THEN: none sets a session cookie
        expect(response.headers.getSetCookie().join(';'), path).not.toMatch(/session_token=/)
      }
      // AND: the channel itself is what grants it
      const id = randomUUID()
      askSession(desktop, id)
      expect((await sessionAnswer(desktop, id)).ok).toBe(true)
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-003: should answer no request sent before hello or with another key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio started by the desktop app, hello not yet sent
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, hello: 'manual' })
      const early = randomUUID()
      const foreign = randomUUID()
      const keyed = randomUUID()

      // WHEN: a request comes before hello, then one with another key after it
      askSession(desktop, early)
      desktop.sendHello()
      desktop.sendRaw(
        JSON.stringify({ v: 1, k: 'f'.repeat(64), type: 'session_request', id: foreign })
      )
      // AND: a keyed request, the positive control that the channel answers
      askSession(desktop, keyed)
      await sessionAnswer(desktop, keyed)

      // THEN: only the keyed request was answered
      expect(sessionAnswers(desktop).map((answer) => answer.id)).toEqual([keyed])
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-004: should refuse when a trusted proxy is configured',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the desktop marker and a trusted proxy configured
      const desktop = await startDesktopEngine(STUDIO, {
        adminBootstrap: OWNER,
        env: { TRUSTED_PROXY_HOPS: '1' },
      })
      const id = randomUUID()

      // WHEN: the desktop asks for a session
      askSession(desktop, id)

      // THEN: the answer is refused, with no cookie
      const answer = await sessionAnswer(desktop, id)
      expect(answer).toMatchObject({ ok: false, code: 'refused' })
      expect(answer.cookie).toBeUndefined()
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-006: should answer no-sign-in for an app nobody signs in to',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the public price list, with no sign-in
      const desktop = await startDesktopEngine(PRICE_LIST)
      const id = randomUUID()

      // WHEN: the desktop asks for a session
      askSession(desktop, id)

      // THEN: the answer says nobody signs in here
      expect(await sessionAnswer(desktop, id)).toMatchObject({ ok: false, code: 'no-sign-in' })
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-007: should grant the administrator picked by email and refuse a member who is not one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the owner, a colleague promoted to administrator, and a member
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const ownerId = randomUUID()
      askSession(desktop, ownerId)
      const owner = await sessionAnswer(desktop, ownerId)
      const paul = await signUp(desktop, COLLEAGUE)
      const promoted = await fetch(`${desktop.url}/api/auth/admin/set-role`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: desktop.url,
          Cookie: cookieHeader(owner),
        },
        body: JSON.stringify({ userId: paul.id, role: 'admin' }),
      })
      expect(promoted.status).toBe(200)
      await signUp(desktop, {
        email: 'lea@atelier-lune.example',
        password: 'Lea-Atelier-2026!',
        name: 'Léa Marin',
      })

      // WHEN: the desktop asks for a session for Paul, then for Léa
      const forPaul = randomUUID()
      const forLea = randomUUID()
      askSession(desktop, forPaul, COLLEAGUE.email)
      askSession(desktop, forLea, 'lea@atelier-lune.example')

      // THEN: Paul's session is Paul's; Léa, not an administrator, is refused
      const paulAnswer = await sessionAnswer(desktop, forPaul)
      expect((await whoIs(desktop, cookieHeader(paulAnswer)))?.email).toBe(COLLEAGUE.email)
      expect(await sessionAnswer(desktop, forLea)).toMatchObject({ ok: false, code: 'refused' })
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-008: should end the session within 12 hours and write its value in no line',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio started by the desktop app
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const id = randomUUID()
      const askedAt = Date.now()

      // WHEN: the desktop asks for a session
      askSession(desktop, id)
      const answer = await sessionAnswer(desktop, id)

      // THEN: it ends at most 12 hours from now
      const expiresAt = Date.parse(answer.expiresAt ?? '')
      expect(expiresAt).toBeGreaterThan(askedAt)
      expect(expiresAt - askedAt).toBeLessThanOrEqual(12 * 60 * 60 * 1000 + 60_000)
      // AND: the value is on the answer line only, never in a log line
      const value = answer.cookie?.value ?? ''
      expect(value.length).toBeGreaterThan(16)
      expect(desktop.stderr()).not.toContain(value)
      expect(desktop.strayStdout().join('\n')).not.toContain(value)
    }
  )

  test(
    "API-AUTH-DESKTOP-SESSION-011: should refuse with 403 a request carrying the cookie from another port's page, and serve the app's own",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: a desktop session
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const id = randomUUID()
      askSession(desktop, id)
      const cookie = cookieHeader(await sessionAnswer(desktop, id))
      const addClient = (origin: string) =>
        fetch(`${desktop.url}/api/tables/clients/records`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie },
          body: JSON.stringify({
            fields: { company: 'Brasserie du Port', email: 'contact@brasserieduport.example' },
          }),
        })

      // WHEN: a page served on another loopback port sends it
      const otherPort = desktop.port === 65_000 ? 65_001 : 65_000
      const foreign = await addClient(`http://127.0.0.1:${String(otherPort)}`)

      // THEN: it is refused with 403
      expect(foreign.status).toBe(403)
      // AND: from the app's own origin it is served
      const own = await addClient(desktop.url)
      expect(own.status).toBe(201)
    }
  )

  test(
    "API-AUTH-DESKTOP-SESSION-012: should refuse with 403 a request a first app's page sends a second app",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: two apps open in the desktop app, the second with a desktop session
      const first = await startDesktopEngine(PRICE_LIST)
      const second = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const id = randomUUID()
      askSession(second, id)
      const cookie = cookieHeader(await sessionAnswer(second, id))

      // WHEN: a page of the first app sends the second a new client with that cookie
      const response = await fetch(`${second.url}/api/tables/clients/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: first.url, Cookie: cookie },
        body: JSON.stringify({
          fields: { company: 'Okonjo Textiles', email: 'alice@okonjo.example' },
        }),
      })

      // THEN: the second refuses it, and holds no such client
      expect(response.status).toBe(403)
      const listed = await fetch(`${second.url}/api/tables/clients/records`, {
        headers: { Cookie: cookie, Origin: second.url },
      })
      expect(listed.status).toBe(200)
      expect(JSON.stringify(await listed.json())).not.toContain('Okonjo Textiles')
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-014: should answer no-owner, and make no account, when the app has no owner yet',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio with no account at all
      const desktop = await startDesktopEngine(STUDIO)
      const first = randomUUID()
      const second = randomUUID()

      // WHEN: the desktop asks twice
      askSession(desktop, first)
      const answer = await sessionAnswer(desktop, first)
      askSession(desktop, second)

      // THEN: both answers are no-owner: the first request made no account
      expect(answer).toMatchObject({ ok: false, code: 'no-owner' })
      expect(await sessionAnswer(desktop, second)).toMatchObject({ ok: false, code: 'no-owner' })
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-009: should sign no one in with a desktop session once the desktop went away and the app started again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio started by the desktop app on a database of its own, the pane
      //        signed in, and the owner also signed in from a browser
      const db = await sameAppDatabase()
      try {
        const first = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })
        const pane = await desktopCookie(first)
        const browser = await signInOwner(first)

        // WHEN: the desktop goes away, and the app is started again on the same database
        await first.disappear()
        const again = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })

        // THEN: the pane's session signs no one in
        expect(await whoIs(again, pane)).toBeNull()
        // AND: POSITIVE CONTROL: the browser's session, on the same database, still reads the owner
        expect((await whoIs(again, browser))?.email).toBe(OWNER.email)
      } finally {
        await rm(db.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-010: should sign no one in with a desktop session left by an engine that stopped abruptly, once the app starts without the desktop',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the pane signed in, and the owner signed in from a browser
      const db = await sameAppDatabase()
      const folder = await mkdtemp(join(tmpdir(), 'sovrium-desktop-app-'))
      try {
        const first = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })
        const pane = await desktopCookie(first)
        const browser = await signInOwner(first)

        // WHEN: the engine is stopped abruptly, leaving its desktop session behind
        process.kill(first.pid, 'SIGKILL')
        await expect.poll(() => desktopSessionRows(db.path), { timeout: 15_000 }).toBe(1)
        // AND: the app is started again without the desktop, on the same database
        const configPath = join(folder, 'app.json')
        await writeFile(configPath, JSON.stringify(STUDIO), 'utf-8')
        const server = await startCliWithConfigFile(configPath, {
          databaseUrl: db.env.DATABASE_URL,
          env: { AUTH_SECRET: db.env.AUTH_SECRET as string },
        })
        try {
          // THEN: the pane's session signs no one in, and no desktop session is left
          expect(await whoIs(server, pane)).toBeNull()
          expect(desktopSessionRows(db.path)).toBe(0)
          // AND: POSITIVE CONTROL: the browser's session still reads the owner
          expect((await whoIs(server, browser))?.email).toBe(OWNER.email)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(folder, { recursive: true, force: true })
        await rm(db.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-015: should set the session cookie again with no lifetime after a use, and end the session 12 hours after its last use',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: a desktop session
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const pane = await desktopCookie(desktop)

      // WHEN: the pane uses it
      const used = await fetch(`${desktop.url}/api/auth/get-session`, {
        headers: { Cookie: pane, Origin: desktop.url },
      })
      expect(used.status).toBe(200)

      // THEN: any session cookie the answer sets again carries no lifetime, so it dies with the pane
      const reset = used.headers.getSetCookie().filter((cookie) => /session_token=/.test(cookie))
      for (const cookie of reset) expect(cookie).not.toMatch(/max-age|expires/i)
      // AND: the session ends at most 12 hours after this use
      expect(endsIn(await sessionOf(desktop, pane))).toBeLessThanOrEqual(TWELVE_HOURS_MS + 60_000)
      // AND: POSITIVE CONTROL: a browser sign-in's cookie does carry a lifetime
      const browser = await fetch(`${desktop.url}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: desktop.url },
        body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
      })
      const set = browser.headers.getSetCookie().find((cookie) => /session_token=/.test(cookie))
      expect(set).toMatch(/max-age|expires/i)
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-016: should refuse with 403 a sign-in with no cookie sent from another local port',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio started by the desktop app
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const signIn = (origin: string) =>
        fetch(`${desktop.url}/api/auth/sign-in/email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: origin },
          body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
        })

      // WHEN: a page on another 127.0.0.1 port posts the owner's credentials, with no cookie
      const otherPort = desktop.port === 65_000 ? 65_001 : 65_000
      const foreign = await signIn(`http://127.0.0.1:${String(otherPort)}`)

      // THEN: it is refused with 403, and no session cookie is set
      // 403 OK: the cross-site guard refuses another local origin, not a resource-enumeration boundary
      expect(foreign.status).toBe(403)
      expect(sessionCookieOf(foreign)).toBeUndefined()
      // AND: POSITIVE CONTROL: from the app's own origin the same sign-in is served
      expect((await signIn(desktop.url)).status).toBe(200)
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-017: should answer a desktop session this engine did not make as no session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio on a database of its own, the owner signed in from a browser,
      //        and a desktop session the engine made itself
      const db = await sameAppDatabase()
      try {
        const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })
        const pane = await desktopCookie(desktop)
        const browser = await signInOwner(desktop)
        expect((await whoIs(desktop, browser))?.email).toBe(OWNER.email)

        // WHEN: the browser's session is marked a desktop session in the database, by
        //       someone other than this engine
        const marked = new Database(db.path)
        try {
          marked.run(
            "UPDATE auth_session SET sign_in_method = 'desktop' WHERE sign_in_method IS NULL OR sign_in_method <> 'desktop'"
          )
        } finally {
          marked.close()
        }

        // THEN: it signs no one in
        expect(await whoIs(desktop, browser)).toBeNull()
        // AND: POSITIVE CONTROL: the desktop session this engine made still reads the owner
        expect((await whoIs(desktop, pane))?.email).toBe(OWNER.email)
      } finally {
        await rm(db.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-018: should keep a session opened from a desktop session a desktop session, ending within 12 hours',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: a desktop session
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const pane = await desktopCookie(desktop)

      // WHEN: the owner changes their password from the pane, ending their other sessions,
      //       which opens a new session for the pane
      const changed = await fetch(`${desktop.url}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: desktop.url, Cookie: pane },
        body: JSON.stringify({
          currentPassword: OWNER.password,
          newPassword: 'Atelier-Lune-2027!',
          revokeOtherSessions: true,
        }),
      })
      expect(changed.status).toBe(200)
      const opened = sessionCookieOf(changed)
      expect(opened, 'the change opened a new session').toBeDefined()

      // THEN: the new session reads the owner and ends within 12 hours, as a desktop session does
      const read = await sessionOf(desktop, opened as string)
      expect(read?.user.email).toBe(OWNER.email)
      expect(endsIn(read)).toBeLessThanOrEqual(TWELVE_HOURS_MS + 60_000)
      // AND: POSITIVE CONTROL: a browser sign-in with the new password lasts longer than that
      const browser = await fetch(`${desktop.url}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: desktop.url },
        body: JSON.stringify({ email: OWNER.email, password: 'Atelier-Lune-2027!' }),
      })
      expect(browser.status).toBe(200)
      expect(endsIn(await sessionOf(desktop, sessionCookieOf(browser) as string))).toBeGreaterThan(
        TWELVE_HOURS_MS + 60_000
      )
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-019: should leave a live desktop session signing the owner in while the app is built on the same database',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the pane signed in, on a database of the app's own
      const db = await sameAppDatabase()
      const folder = await mkdtemp(join(tmpdir(), 'sovrium-desktop-build-'))
      try {
        const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })
        const pane = await desktopCookie(desktop)
        const configPath = join(folder, 'app.json')
        await writeFile(configPath, JSON.stringify(STUDIO), 'utf-8')

        // WHEN: the app is built as a static site, reading the same database
        const built = await captureCliCommand('build', [configPath], {
          env: { ...db.env, SOVRIUM_OUTPUT_DIR: join(folder, 'dist') },
        })
        expect(built.exitCode, `the build failed: ${built.stderr}`).toBe(0)

        // THEN: the pane's session still reads the owner, and is still in the database
        expect((await whoIs(desktop, pane))?.email).toBe(OWNER.email)
        expect(desktopSessionRows(db.path)).toBe(1)
      } finally {
        await rm(folder, { recursive: true, force: true })
        await rm(db.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-020: should sign no one in with the session of an engine that stopped abruptly, once the desktop starts the app again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the pane signed in, on a database of the app's own
      const db = await sameAppDatabase()
      try {
        const first = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })
        const pane = await desktopCookie(first)

        // WHEN: the engine is stopped abruptly, leaving its desktop session behind
        process.kill(first.pid, 'SIGKILL')
        await expect.poll(() => desktopSessionRows(db.path), { timeout: 15_000 }).toBe(1)
        // AND: the desktop app starts the app again on the same database
        const again = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })

        // THEN: the old session signs no one in, and only a new request signs the pane in
        expect(await whoIs(again, pane)).toBeNull()
        expect(desktopSessionRows(db.path)).toBe(0)
        expect((await whoIs(again, await desktopCookie(again)))?.email).toBe(OWNER.email)
      } finally {
        await rm(db.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    "API-AUTH-DESKTOP-SESSION-021: should admit the owner's desktop session to the admin plane when admins must sign in with a passkey",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: an app whose admins must sign in with a passkey, started by the desktop app
      const desktop = await startDesktopEngine(
        { ...STUDIO, auth: { ...STUDIO.auth, passkeys: { requireForAdmin: true } } },
        { adminBootstrap: OWNER }
      )
      const pane = await desktopCookie(desktop)
      const admin = (path: string, cookie: string) =>
        fetch(`${desktop.url}${path}`, { headers: { Cookie: cookie, Origin: desktop.url } })

      // WHEN: the pane opens the admin plane with the owner's desktop session
      const users = await admin('/api/auth/admin/list-users', pane)
      const console = await admin('/_admin', pane)

      // THEN: both are served
      expect(users.status).toBe(200)
      expect(console.status).toBe(200)
      // AND: POSITIVE CONTROL: the owner's password session from a browser is still held at the door
      const browser = await signInOwner(desktop)
      expect((await admin('/api/auth/admin/list-users', browser)).status).toBe(404)
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-022: should keep the desktop session and a browser session side by side when an account holds one session at a time',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: an app where a new sign-in ends the account's other sessions, the pane signed in
      const desktop = await startDesktopEngine(
        { ...STUDIO, auth: { ...STUDIO.auth, sessions: { single: true } } },
        { adminBootstrap: OWNER }
      )
      const pane = await desktopCookie(desktop)

      // WHEN: the owner signs in from a browser
      const browser = await signInOwner(desktop)

      // THEN: the pane's session still reads the owner
      expect((await whoIs(desktop, pane))?.email).toBe(OWNER.email)

      // WHEN: the desktop asks for a new session for the pane
      const paneAgain = await desktopCookie(desktop)

      // THEN: the browser's session still reads the owner, and so does the new pane session
      expect((await whoIs(desktop, browser))?.email).toBe(OWNER.email)
      expect((await whoIs(desktop, paneAgain))?.email).toBe(OWNER.email)
      // AND: POSITIVE CONTROL: a second browser sign-in still ends the first browser session
      const browserAgain = await signInOwner(desktop)
      expect(await whoIs(desktop, browser)).toBeNull()
      expect((await whoIs(desktop, browserAgain))?.email).toBe(OWNER.email)
    }
  )

  test.fixme(
    'API-AUTH-DESKTOP-SESSION-023: should keep the pane signed in when a saved change restarts the app in place',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // Waits on the harness: `startDesktopEngine` cannot start the engine on a file it watches nor
      // save that file (options `watch` and `saveConfig`); the save below is written once they
      // exist.
      // GIVEN: a desktop session for the owner
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const pane = await desktopCookie(desktop)

      // WHEN: the person saves a change that restarts the app in place (harness option pending)

      // THEN: the pane's session still reads the owner
      expect((await whoIs(desktop, pane))?.email).toBe(OWNER.email)
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-REGRESSION: the desktop session is granted on the channel, refused off it, and contained to its origin',
    { tag: ['@regression', '@domain:auth'] },
    async ({ startDesktopEngine, page }) => {
      const desktop = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })
      const id = randomUUID()
      const askedAt = Date.now()
      let cookie = ''

      await test.step('API-AUTH-DESKTOP-SESSION-001: the owner is signed in through the channel', async () => {
        askSession(desktop, id)
        const answer = await sessionAnswer(desktop, id)
        cookie = cookieHeader(answer)
        const user = await whoIs(desktop, cookie)
        expect(user?.email).toBe(OWNER.email)
        expect(user?.role).toBe('admin')
      })

      await test.step('API-AUTH-DESKTOP-SESSION-008: the session ends within 12 hours and its value is logged nowhere', async () => {
        const answer = sessionAnswers(desktop).find((candidate) => candidate.id === id)
        const expiresAt = Date.parse(answer?.expiresAt ?? '')
        expect(expiresAt).toBeGreaterThan(askedAt)
        expect(expiresAt - askedAt).toBeLessThanOrEqual(12 * 60 * 60 * 1000 + 60_000)
        const value = answer?.cookie?.value ?? ''
        expect(value.length).toBeGreaterThan(16)
        expect(desktop.stderr()).not.toContain(value)
        expect(desktop.strayStdout().join('\n')).not.toContain(value)
      })

      await test.step('API-AUTH-DESKTOP-SESSION-002: no HTTP route makes a session from a token', async () => {
        for (const path of ['/api/auth/desktop-session', '/api/auth/one-time-token/verify']) {
          const response = await fetch(`${desktop.url}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: desktop.url },
            body: JSON.stringify({ token: desktop.key, email: OWNER.email }),
          })
          expect(response.headers.getSetCookie().join(';'), path).not.toMatch(/session_token=/)
        }
      })

      await test.step('API-AUTH-DESKTOP-SESSION-003: a foreign key gets no answer', async () => {
        const foreign = randomUUID()
        desktop.sendRaw(
          JSON.stringify({ v: 1, k: 'f'.repeat(64), type: 'session_request', id: foreign })
        )
        const control = randomUUID()
        askSession(desktop, control)
        await sessionAnswer(desktop, control)
        expect(sessionAnswers(desktop).some((answer) => answer.id === foreign)).toBe(false)
      })

      await test.step('API-AUTH-DESKTOP-SESSION-007: the administrator picked by email, and a member refused', async () => {
        const paul = await signUp(desktop, COLLEAGUE)
        const promoted = await fetch(`${desktop.url}/api/auth/admin/set-role`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: desktop.url, Cookie: cookie },
          body: JSON.stringify({ userId: paul.id, role: 'admin' }),
        })
        expect(promoted.status).toBe(200)
        await signUp(desktop, {
          email: 'lea@atelier-lune.example',
          password: 'Lea-Atelier-2026!',
          name: 'Léa Marin',
        })
        const forPaul = randomUUID()
        const forLea = randomUUID()
        askSession(desktop, forPaul, COLLEAGUE.email)
        askSession(desktop, forLea, 'lea@atelier-lune.example')
        const paulAnswer = await sessionAnswer(desktop, forPaul)
        expect((await whoIs(desktop, cookieHeader(paulAnswer)))?.email).toBe(COLLEAGUE.email)
        expect(await sessionAnswer(desktop, forLea)).toMatchObject({ ok: false, code: 'refused' })
      })

      await test.step("API-AUTH-DESKTOP-SESSION-011: another port's page is refused", async () => {
        const response = await fetch(`${desktop.url}/api/tables/clients/records`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'http://127.0.0.1:65000',
            Cookie: cookie,
          },
          body: JSON.stringify({ fields: { company: 'Vasseur & Fils' } }),
        })
        // 403 OK: the cross-site guard refuses another origin with 403, as on every posture
        expect(response.status).toBe(403)
        const own = await fetch(`${desktop.url}/api/tables/clients/records`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: desktop.url, Cookie: cookie },
          body: JSON.stringify({ fields: { company: 'Brasserie du Port' } }),
        })
        expect(own.status).toBe(201)
      })

      // A second app open beside the studio: the price list nobody signs in to.
      const priceList = await startDesktopEngine(PRICE_LIST)

      await test.step('API-AUTH-DESKTOP-SESSION-006: an app nobody signs in to answers no-sign-in', async () => {
        const asked = randomUUID()
        askSession(priceList, asked)
        expect(await sessionAnswer(priceList, asked)).toMatchObject({
          ok: false,
          code: 'no-sign-in',
        })
      })

      await test.step("API-AUTH-DESKTOP-SESSION-012: the first app's page is refused by the second", async () => {
        const response = await fetch(`${desktop.url}/api/tables/clients/records`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: priceList.url, Cookie: cookie },
          body: JSON.stringify({
            fields: { company: 'Okonjo Textiles', email: 'alice@okonjo.example' },
          }),
        })
        // 403 OK: the cross-site guard refuses another origin with 403, as on every posture
        expect(response.status).toBe(403)
        const listed = await fetch(`${desktop.url}/api/tables/clients/records`, {
          headers: { Cookie: cookie, Origin: desktop.url },
        })
        expect(listed.status).toBe(200)
        expect(JSON.stringify(await listed.json())).not.toContain('Okonjo Textiles')
      })

      await test.step('API-AUTH-DESKTOP-SESSION-004: a trusted proxy configured refuses', async () => {
        const proxied = await startDesktopEngine(STUDIO, {
          adminBootstrap: OWNER,
          env: { TRUSTED_PROXY_HOPS: '1' },
        })
        const asked = randomUUID()
        askSession(proxied, asked)
        const answer = await sessionAnswer(proxied, asked)
        expect(answer).toMatchObject({ ok: false, code: 'refused' })
        expect(answer.cookie).toBeUndefined()
      })

      // The studio again, with no account at all: its owner's first account is made here.
      const ownerless = await startDesktopEngine(STUDIO)

      await test.step('API-AUTH-DESKTOP-SESSION-014: an app with no owner yet answers no-owner and makes no account', async () => {
        const first = randomUUID()
        const second = randomUUID()
        askSession(ownerless, first)
        const answer = await sessionAnswer(ownerless, first)
        askSession(ownerless, second)
        expect(answer).toMatchObject({ ok: false, code: 'no-owner' })
        expect(await sessionAnswer(ownerless, second)).toMatchObject({
          ok: false,
          code: 'no-owner',
        })
      })

      await test.step('API-AUTH-DESKTOP-SESSION-032: a desktop boot prints no first-administrator token', async () => {
        await expect.poll(() => ownerless.output()).toContain(String(ownerless.port))
        expect(ownerless.output()).not.toMatch(/first-admin token/i)
        expect(ownerless.output()).not.toContain('/api/admin/bootstrap/claim')
      })

      await test.step('API-AUTH-DESKTOP-SESSION-033: a literal bind names its address, a localhost bind is refused', async () => {
        // Boot: the studio on the literal loopback address, then bound by the host name localhost
        const literal = await startDesktopEngine(STUDIO, {
          env: { SOVRIUM_BIND_HOST: '127.0.0.1' },
        })
        const address = new URL((await firstAccountAddress(literal)).url)
        expect(address.hostname).toBe('127.0.0.1')
        expect(address.port).toBe(String(literal.port))
        expect((await fetch(`${address.origin}${address.pathname}`)).status).toBe(200)
        const named = await startDesktopEngine(STUDIO, { env: { SOVRIUM_BIND_HOST: 'localhost' } })
        expect((await firstAccountPage(named)).status).toBe(200)
        const ask = randomUUID()
        askFirstAccount(named, ask)
        const answer = await firstAccountAnswer(named, ask)
        expect(answer).toMatchObject({ ok: false, code: 'refused' })
        expect(answer.url).toBeUndefined()
      })

      await test.step('API-AUTH-DESKTOP-SESSION-027: the page runs only its own script, unframed, uncached, without a referrer', async () => {
        await firstAccountAddress(ownerless)
        const served = await firstAccountPage(ownerless)
        expect(served.status).toBe(200)
        const policy = policyOf(served)
        expect(policy.get('default-src')).toBe("'none'")
        const nonce = /'nonce-([^']+)'/.exec(policy.get('script-src') ?? '')?.[1] ?? ''
        expect(policy.get('script-src')).toBe(`'nonce-${nonce}'`)
        expect(policy.get('frame-ancestors')).toBe("'none'")
        expect(served.headers.get('cache-control')).toBe('no-store')
        expect(served.headers.get('referrer-policy')).toBe('no-referrer')
        const scripts = [...(await served.text()).matchAll(/<script\b([^>]*)>/g)]
        const runnable = scripts.filter((tag) => !/type="application\/json"/.test(tag[1] ?? ''))
        expect(runnable.length).toBeGreaterThan(0)
        for (const tag of runnable) expect(tag[1]).toContain(`nonce="${nonce}"`)
      })

      await test.step('API-AUTH-DESKTOP-SESSION-031: started without the desktop, no first-account page', async () => {
        // Boot: the same app under `sovrium start`, whose desktop channel is not armed
        const folder = await mkdtemp(join(tmpdir(), 'sovrium-first-account-start-'))
        const configPath = join(folder, 'app.json')
        await writeFile(configPath, JSON.stringify(STUDIO), 'utf-8')
        const server = await startCliWithConfigFile(configPath)
        try {
          expect((await firstAccountPage(server)).status).toBe(404)
          expect((await firstAccountPage(ownerless)).status).toBe(200)
        } finally {
          await server.cleanup()
          await rm(folder, { recursive: true, force: true })
        }
      })

      await test.step('API-AUTH-DESKTOP-SESSION-029: the token is in no byte of the page and no line the engine writes', async () => {
        const { token } = await firstAccountAddress(ownerless)
        const served = await firstAccountPage(ownerless)
        expect(await served.text()).not.toContain(token)
        expect(JSON.stringify([...served.headers.entries()])).not.toContain(token)
        expect(ownerless.stderr()).not.toContain(token)
        expect(ownerless.strayStdout().join('\n')).not.toContain(token)
      })

      await test.step('API-AUTH-DESKTOP-SESSION-030: once loaded, the window no longer carries the token', async () => {
        const { url, token } = await firstAccountAddress(ownerless)
        await page.goto(url)
        await expect(page.locator('input[name="password"]')).toBeVisible()
        await expect.poll(() => new URL(page.url()).hash).toBe('')
        expect(page.url()).not.toContain(token)
      })

      await test.step('API-AUTH-DESKTOP-SESSION-024: a one-time first-account address makes the owner an administrator', async () => {
        const ask = randomUUID()
        askFirstAccount(ownerless, ask)
        const answer = await firstAccountAnswer(ownerless, ask)
        expect(answer.ok).toBe(true)
        const address = new URL(answer.url ?? 'about:blank')
        expect(isEngineOrigin(address, ownerless)).toBe(true)
        expect(address.search).toBe('')
        const token = new URLSearchParams(address.hash.slice(1)).get('token') ?? ''
        expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/)
        const page = await fetch(`${address.origin}${address.pathname}`)
        expect(page.status).toBe(200)
        expect(page.headers.get('content-type') ?? '').toContain('text/html')
        expect(await page.text()).not.toContain(token)
        expect((await claimFirstAccount(ownerless, token, OWNER)).status).toBe(200)
        const who = await whoIs(ownerless, await desktopCookie(ownerless))
        expect(who?.email).toBe(OWNER.email)
        expect(who?.role).toBe('admin')
      })

      await test.step('API-AUTH-DESKTOP-SESSION-025: no address off the channel or once an owner exists, no account without a live token', async () => {
        const unclaimed = await startDesktopEngine(STUDIO)
        const foreign = randomUUID()
        unclaimed.sendRaw(
          JSON.stringify({ v: 1, k: 'f'.repeat(64), type: 'first_account_request', id: foreign })
        )
        const replaced = randomUUID()
        askFirstAccount(unclaimed, replaced)
        const firstToken = tokenOf(await firstAccountAnswer(unclaimed, replaced))
        expect(answersOfType(unclaimed, 'first_account').map((frame) => frame.id)).toEqual([
          replaced,
        ])
        const live = randomUUID()
        askFirstAccount(unclaimed, live)
        const liveToken = tokenOf(await firstAccountAnswer(unclaimed, live))
        expect((await claimFirstAccount(unclaimed, '', OWNER)).status).not.toBe(200)
        expect((await claimFirstAccount(unclaimed, 'a'.repeat(43), OWNER)).status).not.toBe(200)
        expect((await claimFirstAccount(unclaimed, firstToken, OWNER)).status).not.toBe(200)
        const stillNoOwner = randomUUID()
        askSession(unclaimed, stillNoOwner)
        expect(await sessionAnswer(unclaimed, stillNoOwner)).toMatchObject({ code: 'no-owner' })
        expect((await claimFirstAccount(unclaimed, liveToken, OWNER)).status).toBe(200)
        expect((await claimFirstAccount(unclaimed, liveToken, COLLEAGUE)).status).not.toBe(200)
        const late = randomUUID()
        askFirstAccount(unclaimed, late)
        const lateAnswer = await firstAccountAnswer(unclaimed, late)
        expect(lateAnswer).toMatchObject({ ok: false, code: 'has-owner' })
        expect(lateAnswer.url).toBeUndefined()
      })

      await test.step('API-AUTH-DESKTOP-SESSION-028: no first-account page without sign-in or once an administrator exists', async () => {
        expect((await firstAccountPage(priceList)).status).toBe(404)
        expect((await firstAccountPage(desktop)).status).toBe(404)
        expect((await firstAccountPage(ownerless)).status).toBe(404)
      })

      await test.step('API-AUTH-DESKTOP-SESSION-015: a used session keeps a cookie with no lifetime, 12 hours', async () => {
        const pane = await desktopCookie(desktop)
        const used = await fetch(`${desktop.url}/api/auth/get-session`, {
          headers: { Cookie: pane, Origin: desktop.url },
        })
        const reset = used.headers.getSetCookie().filter((set) => /session_token=/.test(set))
        for (const set of reset) expect(set).not.toMatch(/max-age|expires/i)
        expect(endsIn(await sessionOf(desktop, pane))).toBeLessThanOrEqual(TWELVE_HOURS_MS + 60_000)
      })

      await test.step('API-AUTH-DESKTOP-SESSION-016: a cookie-less sign-in from another local port is refused', async () => {
        const otherPort = desktop.port === 65_000 ? 65_001 : 65_000
        const foreign = await fetch(`${desktop.url}/api/auth/sign-in/email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: `http://127.0.0.1:${String(otherPort)}`,
          },
          body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
        })
        // 403 OK: the cross-site guard refuses another local origin, not a resource-enumeration boundary
        expect(foreign.status).toBe(403)
        expect(sessionCookieOf(foreign)).toBeUndefined()
      })

      await test.step('API-AUTH-DESKTOP-SESSION-018: a session opened from a desktop session stays one', async () => {
        const pane = await desktopCookie(desktop)
        const changed = await fetch(`${desktop.url}/api/auth/change-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: desktop.url, Cookie: pane },
          body: JSON.stringify({
            currentPassword: OWNER.password,
            newPassword: 'Atelier-Lune-2027!',
            revokeOtherSessions: true,
          }),
        })
        expect(changed.status).toBe(200)
        const read = await sessionOf(desktop, sessionCookieOf(changed) as string)
        expect(read?.user.email).toBe(OWNER.email)
        expect(endsIn(read)).toBeLessThanOrEqual(TWELVE_HOURS_MS + 60_000)
      })

      // Re-boot: an app whose admins must sign in with a passkey is what -021 tests
      await test.step('API-AUTH-DESKTOP-SESSION-021: the desktop session opens the admin plane under the passkey rule', async () => {
        const guarded = await startDesktopEngine(
          { ...STUDIO, auth: { ...STUDIO.auth, passkeys: { requireForAdmin: true } } },
          { adminBootstrap: OWNER }
        )
        const pane = await desktopCookie(guarded)
        const admin = (path: string, cookie: string) =>
          fetch(`${guarded.url}${path}`, { headers: { Cookie: cookie, Origin: guarded.url } })
        expect((await admin('/api/auth/admin/list-users', pane)).status).toBe(200)
        expect((await admin('/_admin', pane)).status).toBe(200)
        const browser = await signInOwner(guarded)
        expect((await admin('/api/auth/admin/list-users', browser)).status).toBe(404)
      })

      // Re-boot: an app holding one session per account is what -022 tests
      await test.step('API-AUTH-DESKTOP-SESSION-022: one session at a time leaves the desktop session out', async () => {
        const single = await startDesktopEngine(
          { ...STUDIO, auth: { ...STUDIO.auth, sessions: { single: true } } },
          { adminBootstrap: OWNER }
        )
        const pane = await desktopCookie(single)
        const browser = await signInOwner(single)
        expect((await whoIs(single, pane))?.email).toBe(OWNER.email)
        const paneAgain = await desktopCookie(single)
        expect((await whoIs(single, browser))?.email).toBe(OWNER.email)
        expect((await whoIs(single, paneAgain))?.email).toBe(OWNER.email)
        const browserAgain = await signInOwner(single)
        expect(await whoIs(single, browser)).toBeNull()
        expect((await whoIs(single, browserAgain))?.email).toBe(OWNER.email)
      })

      // ── Story: one app's database, opened by one engine after another ──
      {
        const db = await sameAppDatabase()
        const folder = await mkdtemp(join(tmpdir(), 'sovrium-desktop-same-app-'))
        const configPath = join(folder, 'app.json')
        await writeFile(configPath, JSON.stringify(STUDIO), 'utf-8')
        try {
          const first = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })
          const pane = await desktopCookie(first)
          const browser = await signInOwner(first)

          await test.step('API-AUTH-DESKTOP-SESSION-019: building the app leaves the live desktop session valid', async () => {
            const built = await captureCliCommand('build', [configPath], {
              env: { ...db.env, SOVRIUM_OUTPUT_DIR: join(folder, 'dist') },
            })
            expect(built.exitCode, `the build failed: ${built.stderr}`).toBe(0)
            expect((await whoIs(first, pane))?.email).toBe(OWNER.email)
          })

          // Re-boot: the desktop going away and the app starting again is what -009 tests
          await first.disappear()
          const second = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })

          await test.step('API-AUTH-DESKTOP-SESSION-009: once the desktop went away, its session signs no one in', async () => {
            expect(await whoIs(second, pane)).toBeNull()
            expect((await whoIs(second, browser))?.email).toBe(OWNER.email)
          })

          await test.step('API-AUTH-DESKTOP-SESSION-017: a desktop session this engine did not make is no session', async () => {
            const secondPane = await desktopCookie(second)
            const marked = new Database(db.path)
            try {
              marked.run(
                "UPDATE auth_session SET sign_in_method = 'desktop' WHERE sign_in_method IS NULL OR sign_in_method <> 'desktop'"
              )
            } finally {
              marked.close()
            }
            expect(await whoIs(second, browser)).toBeNull()
            expect((await whoIs(second, secondPane))?.email).toBe(OWNER.email)
          })

          // Re-boot: an engine stopped abruptly, then started again by the desktop, is what -020 tests
          const left = await desktopCookie(second)
          process.kill(second.pid, 'SIGKILL')
          await expect
            .poll(() => desktopSessionRows(db.path), { timeout: 15_000 })
            .toBeGreaterThan(0)
          const third = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER, env: db.env })

          await test.step('API-AUTH-DESKTOP-SESSION-020: after an abrupt stop, the old session signs no one in', async () => {
            expect(await whoIs(third, left)).toBeNull()
            expect(desktopSessionRows(db.path)).toBe(0)
          })

          // Re-boot: an abrupt stop, then the app started without the desktop, is what -010 tests
          const thirdPane = await desktopCookie(third)
          const thirdBrowser = await signInOwner(third)
          process.kill(third.pid, 'SIGKILL')
          await expect.poll(() => desktopSessionRows(db.path), { timeout: 15_000 }).toBe(1)
          const server = await startCliWithConfigFile(configPath, {
            databaseUrl: db.env.DATABASE_URL,
            env: { AUTH_SECRET: db.env.AUTH_SECRET as string },
          })
          try {
            await test.step('API-AUTH-DESKTOP-SESSION-010: started without the desktop, a left session is no session', async () => {
              expect(await whoIs(server, thirdPane)).toBeNull()
              expect(desktopSessionRows(db.path)).toBe(0)
              expect((await whoIs(server, thirdBrowser))?.email).toBe(OWNER.email)
            })
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(folder, { recursive: true, force: true })
          await rm(db.dir, { recursive: true, force: true })
        }
      }
    }
  )

  // ---------------------------------------------------------------------------
  // The owner's first account (DEC-1942)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-DESKTOP-SESSION-024: should hand the desktop a one-time first-account address on the app, whose claim makes the owner an administrator, then sign the pane in as that owner',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio with no account at all, started by the desktop app, whose
      //        session request is answered no-owner
      const desktop = await startDesktopEngine(STUDIO)
      const noOwner = randomUUID()
      askSession(desktop, noOwner)
      expect(await sessionAnswer(desktop, noOwner)).toMatchObject({ ok: false, code: 'no-owner' })

      // WHEN: the desktop asks for the owner's first account
      const ask = randomUUID()
      askFirstAccount(desktop, ask)
      const answer = await firstAccountAnswer(desktop, ask)

      // THEN: the answer is an address on the app's own origin, its token after #
      expect(answer.ok).toBe(true)
      const address = new URL(answer.url ?? 'about:blank')
      expect(isEngineOrigin(address, desktop)).toBe(true)
      expect(address.search).toBe('')
      const token = new URLSearchParams(address.hash.slice(1)).get('token') ?? ''
      expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/)

      // AND: the page at that address is the engine's own, and carries no token
      const page = await fetch(`${address.origin}${address.pathname}`)
      expect(page.status).toBe(200)
      expect(page.headers.get('content-type') ?? '').toContain('text/html')
      expect(await page.text()).not.toContain(token)

      // WHEN: the owner's name, email and password are sent with that token, as the page does
      const claimed = await claimFirstAccount(desktop, token, OWNER)

      // THEN: the owner's account is made
      expect(claimed.status).toBe(200)
      // AND: the next session the desktop asks for reads that owner, an administrator
      const who = await whoIs(desktop, await desktopCookie(desktop))
      expect(who?.email).toBe(OWNER.email)
      expect(who?.role).toBe('admin')
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-025: should give no first-account address off the channel or once an owner exists, and make no account without a live token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio with no account at all, started by the desktop app
      const desktop = await startDesktopEngine(STUDIO)

      // WHEN: a first-account request carries another key, then a keyed one comes
      const foreign = randomUUID()
      desktop.sendRaw(
        JSON.stringify({ v: 1, k: 'f'.repeat(64), type: 'first_account_request', id: foreign })
      )
      const replaced = randomUUID()
      askFirstAccount(desktop, replaced)
      const firstToken = tokenOf(await firstAccountAnswer(desktop, replaced))

      // THEN: only the keyed request was answered
      expect(answersOfType(desktop, 'first_account').map((frame) => frame.id)).toEqual([replaced])

      // WHEN: the desktop asks again, replacing the first token
      const live = randomUUID()
      askFirstAccount(desktop, live)
      const liveToken = tokenOf(await firstAccountAnswer(desktop, live))

      // THEN: no token, a made-up one and the replaced one make no account
      expect((await claimFirstAccount(desktop, '', OWNER)).status).not.toBe(200)
      expect((await claimFirstAccount(desktop, 'a'.repeat(43), OWNER)).status).not.toBe(200)
      expect((await claimFirstAccount(desktop, firstToken, OWNER)).status).not.toBe(200)
      const stillNoOwner = randomUUID()
      askSession(desktop, stillNoOwner)
      expect(await sessionAnswer(desktop, stillNoOwner)).toMatchObject({ code: 'no-owner' })

      // AND: POSITIVE CONTROL: the live token makes the owner, once
      expect((await claimFirstAccount(desktop, liveToken, OWNER)).status).toBe(200)
      expect((await claimFirstAccount(desktop, liveToken, COLLEAGUE)).status).not.toBe(200)

      // WHEN: the desktop asks for a first account once the owner exists
      const late = randomUUID()
      askFirstAccount(desktop, late)

      // THEN: it is answered has-owner, with no address
      const lateAnswer = await firstAccountAnswer(desktop, late)
      expect(lateAnswer).toMatchObject({ ok: false, code: 'has-owner' })
      expect(lateAnswer.url).toBeUndefined()
    }
  )

  // ---------------------------------------------------------------------------
  // The first-account page's own guarantees (DEC-1952)
  // ---------------------------------------------------------------------------

  test(
    'API-AUTH-DESKTOP-SESSION-027: should serve the first-account page with a policy that runs only its own script and loads nothing else, forbids framing, and keeps it uncached and without a referrer',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio with no account at all, started by the desktop app, which has
      //        asked for the owner's first account
      const desktop = await startDesktopEngine(STUDIO)
      await firstAccountAddress(desktop)

      // WHEN: the pane loads the first-account page
      const served = await firstAccountPage(desktop)

      // THEN: it is served, under a policy that loads nothing but the scripts it names
      expect(served.status).toBe(200)
      const policy = policyOf(served)
      expect(policy.get('default-src')).toBe("'none'")
      // AND: the only scripts it runs carry this answer's own nonce, never inline text at large
      const nonce = /'nonce-([^']+)'/.exec(policy.get('script-src') ?? '')?.[1] ?? ''
      expect(nonce.length).toBeGreaterThan(15)
      expect(policy.get('script-src')).toBe(`'nonce-${nonce}'`)
      const scripts = [...(await served.text()).matchAll(/<script\b([^>]*)>/g)]
      const runnable = scripts.filter((tag) => !/type="application\/json"/.test(tag[1] ?? ''))
      expect(runnable.length).toBeGreaterThan(0)
      for (const tag of runnable) expect(tag[1]).toContain(`nonce="${nonce}"`)
      // AND: no page may frame it
      expect(policy.get('frame-ancestors')).toBe("'none'")
      // AND: it is never cached and sends no referrer
      expect(served.headers.get('cache-control')).toBe('no-store')
      expect(served.headers.get('referrer-policy')).toBe('no-referrer')
      // AND: POSITIVE CONTROL: the next answer carries another nonce
      const again = policyOf(await firstAccountPage(desktop)).get('script-src')
      expect(again).not.toBe(policy.get('script-src'))
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-028: should answer 404 for the first-account page of an app nobody signs in to, and of an app that already has its first administrator',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the price list nobody signs in to, and the studio whose owner exists, both
      //        started by the desktop app
      const priceList = await startDesktopEngine(PRICE_LIST)
      const owned = await startDesktopEngine(STUDIO, { adminBootstrap: OWNER })

      // WHEN: each is asked for its first-account page
      const noSignIn = await firstAccountPage(priceList)
      const hasOwner = await firstAccountPage(owned)

      // THEN: both answer 404
      expect(noSignIn.status).toBe(404)
      expect(hasOwner.status).toBe(404)

      // AND: POSITIVE CONTROL: the studio with no account yet serves it
      const ownerless = await startDesktopEngine(STUDIO)
      expect((await firstAccountPage(ownerless)).status).toBe(200)
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-029: should keep the first-account token out of every byte of the page and its headers, and out of every line the engine writes',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio with no account at all, started by the desktop app, and a
      //        one-time first-account address
      const desktop = await startDesktopEngine(STUDIO)
      const { token } = await firstAccountAddress(desktop)
      expect(token.length).toBeGreaterThan(39)

      // WHEN: the page is served, and the owner's account is made with the token
      const served = await firstAccountPage(desktop)
      const html = await served.text()
      expect((await claimFirstAccount(desktop, token, OWNER)).status).toBe(200)

      // THEN: the token is in no byte of the page nor of its headers
      expect(html).not.toContain(token)
      expect(JSON.stringify([...served.headers.entries()])).not.toContain(token)
      // AND: in no line the engine wrote
      expect(desktop.stderr()).not.toContain(token)
      expect(desktop.strayStdout().join('\n')).not.toContain(token)
      // AND: POSITIVE CONTROL: the page served is the first-account form
      expect(html).toContain('name="password"')
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-030: should leave no token in the window address once the first-account page has loaded',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine, page }) => {
      // GIVEN: the studio with no account at all, started by the desktop app, and a
      //        one-time first-account address
      const desktop = await startDesktopEngine(STUDIO)
      const { url, token } = await firstAccountAddress(desktop)
      expect(new URL(url).hash).toContain(token)

      // WHEN: the pane opens the address
      await page.goto(url)

      // THEN: the page asks for the owner's account
      await expect(page.locator('input[name="password"]')).toBeVisible()
      // AND: the address in the window no longer carries the token
      await expect.poll(() => new URL(page.url()).hash).toBe('')
      expect(page.url()).not.toContain(token)
      expect(new URL(page.url()).pathname).toBe(FIRST_ACCOUNT_PATH)
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-031: should answer 404 for the first-account page of an app started without the desktop app, while the desktop engine of the same app serves it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio, people signing in and no administrator yet, started with
      //        `sovrium start` and no desktop app
      const folder = await mkdtemp(join(tmpdir(), 'sovrium-first-account-start-'))
      const configPath = join(folder, 'app.json')
      await writeFile(configPath, JSON.stringify(STUDIO), 'utf-8')
      const server = await startCliWithConfigFile(configPath)
      try {
        // WHEN: its first-account page is asked for
        const served = await firstAccountPage(server)

        // THEN: it answers 404
        expect(served.status).toBe(404)

        // AND: POSITIVE CONTROL: the desktop's engine of the same app serves it
        const desktop = await startDesktopEngine(STUDIO)
        expect((await firstAccountPage(desktop)).status).toBe(200)
      } finally {
        await server.cleanup()
        await rm(folder, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-032: should print no first-administrator token in the startup banner of an app with no administrator started by the desktop app',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio with no account at all
      // WHEN: the desktop app starts it
      const desktop = await startDesktopEngine(STUDIO)

      // THEN: POSITIVE CONTROL first: the banner was written, naming the served port
      await expect.poll(() => desktop.output()).toContain(String(desktop.port))
      // AND: it prints no first-administrator token, nor the claim it would be sent to
      expect(desktop.output()).not.toMatch(/first-admin token/i)
      expect(desktop.output()).not.toContain('/api/admin/bootstrap/claim')
    }
  )

  test(
    'API-AUTH-DESKTOP-SESSION-033: should name the literal address the engine is bound to in a first-account address, and refuse the ask when bound by the host name localhost',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the studio with no account at all, started by the desktop app on the literal
      //        loopback address, as the desktop always binds it
      const literal = await startDesktopEngine(STUDIO, { env: { SOVRIUM_BIND_HOST: '127.0.0.1' } })

      // WHEN: the desktop asks for the owner's first account
      const { url } = await firstAccountAddress(literal)

      // THEN: the address names 127.0.0.1, never localhost, on the engine's port
      const address = new URL(url)
      expect(address.hostname).toBe('127.0.0.1')
      expect(address.port).toBe(String(literal.port))
      // AND: POSITIVE CONTROL: that address serves the page
      expect((await fetch(`${address.origin}${address.pathname}`)).status).toBe(200)

      // GIVEN: the same studio started by the desktop app, bound by the host name localhost
      const named = await startDesktopEngine(STUDIO, { env: { SOVRIUM_BIND_HOST: 'localhost' } })
      // AND: POSITIVE CONTROL: that engine serves the first-account page, so a refusal below
      //      is about the address, not a page that is missing
      expect((await firstAccountPage(named)).status).toBe(200)

      // WHEN: the desktop asks for the owner's first account
      const ask = randomUUID()
      askFirstAccount(named, ask)

      // THEN: the ask is refused and no address is handed out
      const answer = await firstAccountAnswer(named, ask)
      expect(answer).toMatchObject({ ok: false, code: 'refused' })
      expect(answer.url).toBeUndefined()
    }
  )
})
