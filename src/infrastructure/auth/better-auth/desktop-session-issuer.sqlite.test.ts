/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import vectors from '@/domain/models/api/config/desktop-session-vectors.json'
import {
  openDesktopChannel,
  type ChannelIo,
} from '@/infrastructure/computer/computer-desktop-channel'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { makeAuthHookPolicies } from '@/infrastructure/server/auth-hook-policies'
import { heldUntilBooted } from '@/infrastructure/server/build-domain-app'
import { desktopSessionsAtBoot } from '@/infrastructure/server/desktop-session-serving'
import { totpHelper } from '@/infrastructure/templates/helper-totp'
import { createAuthInstance } from './auth'
import { endLeftoverDesktopSessions, makeDesktopSessionIssuer } from './desktop-session-issuer'
import { processDesktopSessionLedger } from './desktop-session-ledger'
import * as serverRuntime from './server-runtime'
import type { Auth } from '@/domain/models/app/auth'

/**
 * The desktop app's sessions against a real SQLite database: made for the
 * owner, deleted when the desktop app goes away and the server's release is
 * awaited, deleted at the next boot, and never another kind of session.
 * (The unit harness has no PostgreSQL database; the PostgreSQL side is the
 * same `deleteMany` through the library's adapter.)
 */

const saved = { databaseUrl: process.env.DATABASE_URL, secret: process.env.AUTH_SECRET }
const dir = mkdtempSync(join(tmpdir(), 'sovrium-desktop-session-'))
const dbPath = join(dir, 'desktop.db')

beforeAll(() => {
  process.env.DATABASE_URL = `file:${dbPath}`
  process.env.AUTH_SECRET = randomBytes(32).toString('hex')
  resetDbCache()
})

afterAll(() => {
  if (saved.databaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved.databaseUrl
  if (saved.secret === undefined) delete process.env.AUTH_SECRET
  else process.env.AUTH_SECRET = saved.secret
  rmSync(dir, { recursive: true, force: true })
  resetDbCache()
})

const authConfig = { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] } as Auth

/** The guest sign-in endpoint, as the anonymous strategy mounts it. */
type GuestSignIn = (input: {
  readonly headers: Headers
  readonly returnHeaders: true
}) => Promise<{ readonly headers: Headers }>

const FIRST_ID = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'
const SECOND_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'

/** The desktop marker, on a server listening on this computer only. */
const DESKTOP_ENV = { SOVRIUM_INSTALL_METHOD: 'desktop' }

/** A real server boot's facts: listening nowhere else, taking over or not, this database. */
const boot = (takesOver: boolean) => ({
  bound: undefined,
  takesOver,
  database: unownedDatabase(),
})

/** Make `email` an administrator, by a direct write. */
const makeAdmin = (userId: string): void => {
  const writable = new Database(dbPath)
  writable.run(`UPDATE auth_user SET role = 'admin' WHERE id = ?`, [userId])
  writable.close()
}

/** The token of the session a `Set-Cookie` line of `name` sets, if any. */
const tokenSet = (lines: readonly string[], name: string): string | undefined => {
  const line = lines.find((each) => each.startsWith(`${name}=`) && !/max-age=0/i.test(each))
  const value = (line ?? '').split(';', 1)[0]?.split('=').slice(1).join('=') ?? ''
  return value === '' ? undefined : decodeURIComponent(value).split('.', 1)[0]
}

const signInMethodOf = (token: string): string | null | undefined => {
  const db = new Database(dbPath, { readonly: true })
  try {
    return (
      db.query(`SELECT sign_in_method AS m FROM auth_session WHERE token = ?`).get(token) as {
        m: string | null
      } | null
    )?.m
  } finally {
    db.close()
  }
}

const count = (where: string): number => {
  const db = new Database(dbPath, { readonly: true })
  try {
    return (
      db.query(`SELECT COUNT(*) AS n FROM auth_session WHERE ${where}`).get() as { n: number }
    ).n
  } finally {
    db.close()
  }
}

/** A desktop channel whose stdin the test feeds and closes. */
const channelOver = () => {
  const listeners: { data?: (chunk: Uint8Array) => void; end?: () => void } = {}
  const frames: string[] = []
  const io: ChannelIo = {
    onData: (listener) => {
      listeners.data = listener
    },
    onEnd: (listener) => {
      listeners.end = listener
    },
    writeFrame: (line) => frames.push(line),
    warn: () => undefined,
  }
  const channel = openDesktopChannel(io)
  const send = (frame: object) =>
    listeners.data?.(new TextEncoder().encode(`${JSON.stringify(frame)}\n`))
  return { channel, frames, send, end: () => listeners.end?.() }
}

describe('desktop sessions on SQLite', () => {
  test('a session made for the owner is deleted once stdin closes and the release is awaited', async () => {
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
    const database = unownedDatabase()
    const auth = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const password = randomBytes(16).toString('hex')
    const owner = await auth.api.signUpEmail({
      body: { email: 'owner@example.com', password, name: 'Owner' },
    })
    const writable = new Database(dbPath)
    writable.run(`UPDATE auth_user SET role = 'admin' WHERE id = ?`, [String(owner.user.id)])
    writable.close()
    const browser = count(`sign_in_method IS NULL OR sign_in_method <> 'desktop'`)

    const issuer = makeDesktopSessionIssuer(auth, true)
    const answer = await Effect.runPromise(issuer.issue('owner@example.com'))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    expect(count(`sign_in_method = 'desktop'`)).toBe(1)
    const cookie = `${answer.cookie.name}=${answer.cookie.value}`
    const signedIn = await auth.api.getSession({ headers: new Headers({ cookie }) })
    expect(signedIn?.user.email).toBe('owner@example.com')

    const { channel, end } = channelOver()
    const release = channel.serveSessions(makeDesktopSessionIssuer(auth, true))
    end()
    await Effect.runPromise(release.end)

    expect(count(`sign_in_method = 'desktop'`)).toBe(0)
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull()
    // The owner's other sessions are untouched.
    expect(count(`sign_in_method IS NULL OR sign_in_method <> 'desktop'`)).toBe(browser)

    // A killed engine's session is deleted by the next boot.
    const left = await Effect.runPromise(issuer.issue(undefined))
    if (!left.ok) throw new Error(`no session: ${left.code}`)
    expect(count(`sign_in_method = 'desktop'`)).toBe(1)
    await Effect.runPromise(endLeftoverDesktopSessions(auth))
    expect(count(`sign_in_method = 'desktop'`)).toBe(0)
    const leftCookie = `${left.cookie.name}=${left.cookie.value}`
    expect(await auth.api.getSession({ headers: new Headers({ cookie: leftCookie }) })).toBeNull()
    await Effect.runPromise(issuer.endAll)
  })

  test('a refreshing read re-sets the cookie with no lifetime and keeps the expiry within 12 hours', async () => {
    const database = unownedDatabase()
    const auth = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const issuer = makeDesktopSessionIssuer(auth, true)
    const answer = await Effect.runPromise(issuer.issue(undefined))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const hour = 60 * 60 * 1000
    const writable = new Database(dbPath)
    writable.run(
      `UPDATE auth_session SET updated_at = ?, expires_at = ? WHERE sign_in_method = 'desktop'`,
      [Date.now() - hour, Date.now() + 11 * hour]
    )
    writable.close()
    const cookie = `${answer.cookie.name}=${answer.cookie.value}`
    const read = await auth.api.getSession({
      headers: new Headers({ cookie }),
      returnHeaders: true,
    })
    expect(read.response?.user.email).toBe('owner@example.com')
    const set = read.headers
      .getSetCookie()
      .find((line) => line.startsWith(`${answer.cookie.name}=`))
    expect(set).toBeDefined()
    expect(set).not.toMatch(/max-age/i)
    expect(set).not.toMatch(/expires/i)
    const db = new Database(dbPath, { readonly: true })
    const row = db
      .query(`SELECT expires_at AS e FROM auth_session WHERE sign_in_method = 'desktop'`)
      .get() as { e: number }
    db.close()
    expect(Number(row.e)).toBeLessThanOrEqual(Date.now() + 12 * hour + 1000)
    expect(Number(row.e)).toBeGreaterThan(Date.now() + 11.9 * hour)

    // Read again at once: nothing is written, nothing is set.
    const again = await auth.api.getSession({
      headers: new Headers({ cookie }),
      returnHeaders: true,
    })
    expect(again.response?.user.email).toBe('owner@example.com')
    expect(again.headers.getSetCookie()).toEqual([])
    await Effect.runPromise(issuer.endAll)
  })

  test('a session opened by turning two-step on from a desktop session stays a desktop session', async () => {
    const database = unownedDatabase()
    const auth = createAuthInstance({ ...authConfig, twoFactor: true } as Auth, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const password = randomBytes(16).toString('hex')
    const owner = await auth.api.signUpEmail({
      body: { email: 'two-step@example.com', password, name: 'Two Step' },
    })
    const writable = new Database(dbPath)
    writable.run(`UPDATE auth_user SET role = 'admin' WHERE id = ?`, [String(owner.user.id)])
    writable.close()
    const issuer = makeDesktopSessionIssuer(auth, true)
    const answer = await Effect.runPromise(issuer.issue('two-step@example.com'))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const headers = new Headers({ cookie: `${answer.cookie.name}=${answer.cookie.value}` })

    const enabled = await auth.api.enableTwoFactor({ body: { password }, headers })
    const secret =
      new URL('totpURI' in enabled ? enabled.totpURI : 'otpauth://x').searchParams.get('secret') ??
      ''
    const verified = await auth.api.verifyTOTP({
      body: { code: totpHelper(secret) },
      headers,
      returnHeaders: true,
    })

    const set = verified.headers
      .getSetCookie()
      .find((line) => line.startsWith(`${answer.cookie.name}=`) && !line.includes('Max-Age=0'))
    expect(set).toBeDefined()
    expect(set).not.toMatch(/max-age/i)
    expect(set).not.toMatch(/expires/i)
    const value = (set ?? '').split(';', 1)[0]?.split('=').slice(1).join('=') ?? ''
    const token = decodeURIComponent(value).split('.', 1)[0] ?? ''
    expect(token).not.toBe('')
    const db = new Database(dbPath, { readonly: true })
    const row = db
      .query(`SELECT sign_in_method AS m, expires_at AS e FROM auth_session WHERE token = ?`)
      .get(token) as { m: string | null; e: number }
    db.close()
    expect(row.m).toBe('desktop')
    expect(Number(row.e)).toBeLessThanOrEqual(Date.now() + 12 * 60 * 60 * 1000 + 1000)
    const signedIn = await auth.api.getSession({
      headers: new Headers({ cookie: (set ?? '').split(';', 1)[0] ?? '' }),
    })
    expect(signedIn?.user.email).toBe('two-step@example.com')
    await Effect.runPromise(issuer.endAll)
    expect(count(`sign_in_method = 'desktop'`)).toBe(0)
  })

  test('after a hot swap, the issuer kept from before signs in through the new auth instance', async () => {
    // A swap never changes `auth` (a change of it restarts the server); it
    // builds a new auth instance over the same database and secret.
    const database = unownedDatabase()
    const before = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const after = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const issuer = makeDesktopSessionIssuer(before, true)
    const answer = await Effect.runPromise(issuer.issue('owner@example.com'))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const cookie = `${answer.cookie.name}=${answer.cookie.value}`
    const signedIn = await after.api.getSession({ headers: new Headers({ cookie }) })
    expect(signedIn?.user.email).toBe('owner@example.com')
    await Effect.runPromise(issuer.endAll)
    expect(await after.api.getSession({ headers: new Headers({ cookie }) })).toBeNull()
  })
  test('a restart in place hands the desktop sessions to the next server, which keeps them', async () => {
    // A `--watch` restart stops one server and boots the next in the same process,
    // over the same database and secret, with a new auth instance.
    const database = unownedDatabase()
    const instance = () =>
      createAuthInstance(authConfig, { policies: makeAuthHookPolicies(database), database })
    const first = instance()
    const { channel } = channelOver()
    const firstRelease = channel.serveSessions(makeDesktopSessionIssuer(first, true))
    const issuer = makeDesktopSessionIssuer(first, true)
    const answer = await Effect.runPromise(issuer.issue('owner@example.com'))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    await Effect.runPromise(issuer.handOver)
    const cookie = `${answer.cookie.name}=${answer.cookie.value}`

    const token = decodeURIComponent(answer.cookie.value).split('.', 1)[0] ?? ''

    // The first server stops for the restart: the session is kept, and while no
    // server serves the desktop app the ledger vouches for nothing.
    await Effect.runPromise(firstRelease.handOver)
    expect(count(`sign_in_method = 'desktop'`)).toBe(1)
    expect(processDesktopSessionLedger.accepts(token)).toBe(false)

    // The next server boots taking over: it deletes nothing, and once it serves
    // the desktop app the pane's session reads the owner again.
    const next = instance()
    const nextAuth = { runtime: serverRuntime, authInstance: next }
    const booted = await Effect.runPromise(
      desktopSessionsAtBoot(nextAuth, DESKTOP_ENV, { ...boot(true), channel: () => channel })
    )
    expect(count(`sign_in_method = 'desktop'`)).toBe(1)
    expect(processDesktopSessionLedger.accepts(token)).toBe(true)
    const signedIn = await next.api.getSession({ headers: new Headers({ cookie }) })
    expect(signedIn?.user.email).toBe('owner@example.com')

    // A stop that is not a restart ends them, as a boot that takes over nothing does.
    await Effect.runPromise(booted.end)
    expect(count(`sign_in_method = 'desktop'`)).toBe(0)
    const left = makeDesktopSessionIssuer(next, true)
    const again = await Effect.runPromise(left.issue(undefined))
    if (!again.ok) throw new Error(`no session: ${again.code}`)
    await Effect.runPromise(desktopSessionsAtBoot(nextAuth, {}, boot(false)))
    expect(count(`sign_in_method = 'desktop'`)).toBe(0)
    await Effect.runPromise(left.endAll)
  })

  test('a takeover boot that fails after it served the desktop app ends its sessions before its runtime goes', async () => {
    const database = unownedDatabase()
    const instance = () =>
      createAuthInstance(authConfig, { policies: makeAuthHookPolicies(database), database })
    const { channel, frames, send } = channelOver()
    send({ v: 1, k: vectors.key, type: 'hello', os: 'macos', ops: [] })
    // The server before it hands its session over for a restart.
    const first = instance()
    const firstRelease = channel.serveSessions(makeDesktopSessionIssuer(first, true))
    const firstIssuer = makeDesktopSessionIssuer(first, true)
    const answer = await Effect.runPromise(firstIssuer.issue(undefined))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const token = decodeURIComponent(answer.cookie.value).split('.', 1)[0] ?? ''
    await Effect.runPromise(firstIssuer.handOver)
    await Effect.runPromise(firstRelease.handOver)
    expect(processDesktopSessionLedger.accepts(token)).toBe(false)

    // The next boot takes it over, serves the desktop app, then a later step fails.
    const next = instance()
    const seen: string[] = []
    const refused = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const desktopSessions = yield* desktopSessionsAtBoot(
            { runtime: serverRuntime, authInstance: next },
            DESKTOP_ENV,
            { ...boot(true), channel: () => channel }
          )
          const runtime = {
            dispose: () => {
              seen.push(`runtime released, ${String(count(`sign_in_method = 'desktop'`))} left`)
              return Promise.resolve()
            },
          }
          yield* heldUntilBooted(Effect.succeed({ runtime, desktopSessions }))
          expect(processDesktopSessionLedger.accepts(token)).toBe(true)
          return yield* Effect.fail('the port is taken')
        })
      )
    )
    expect(refused._tag).toBe('Failure')
    // Ended while the auth instance still lived, then the runtime went.
    expect(seen).toEqual(['runtime released, 0 left'])
    expect(processDesktopSessionLedger.accepts(token)).toBe(false)
    // The channel no longer answers through the refused boot.
    send({ v: 1, k: vectors.key, type: 'session_request', id: FIRST_ID })
    await Bun.sleep(20)
    expect(frames.at(-1)).toContain('"refused"')

    // The fallback boot after it serves and ends cleanly.
    const fallback = instance()
    const served = await Effect.runPromise(
      desktopSessionsAtBoot({ runtime: serverRuntime, authInstance: fallback }, DESKTOP_ENV, {
        ...boot(true),
        channel: () => channel,
      })
    )
    send({ v: 1, k: vectors.key, type: 'session_request', id: SECOND_ID })
    await Bun.sleep(100)
    expect(frames.at(-1)).toContain(SECOND_ID)
    expect(frames.at(-1)).toContain('"ok":true')
    expect(count(`sign_in_method = 'desktop'`)).toBe(1)
    await Effect.runPromise(served.end)
    expect(count(`sign_in_method = 'desktop'`)).toBe(0)
  })

  test('a takeover boot that will not serve desktop sessions deletes the handed-over rows', async () => {
    const database = unownedDatabase()
    const first = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const issuer = makeDesktopSessionIssuer(first, true)
    const answer = await Effect.runPromise(issuer.issue(undefined))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const token = decodeURIComponent(answer.cookie.value).split('.', 1)[0] ?? ''
    await Effect.runPromise(issuer.handOver)
    expect(count(`sign_in_method = 'desktop'`)).toBe(1)

    // Sign-in turned off in the new config: no auth instance, the rows go anyway.
    const { channel } = channelOver()
    const release = await Effect.runPromise(
      desktopSessionsAtBoot({ runtime: undefined, authInstance: undefined }, DESKTOP_ENV, {
        ...boot(true),
        channel: () => channel,
      })
    )
    expect(count(`sign_in_method = 'desktop'`)).toBe(0)
    // And this process vouches for none of them again, even once a server serves.
    const disarm = processDesktopSessionLedger.arm()
    expect(processDesktopSessionLedger.accepts(token)).toBe(false)
    disarm()
    await Effect.runPromise(release.end)
  })

  test('a sign-up made from the pane opens an ordinary session for the new account', async () => {
    const database = unownedDatabase()
    const auth = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const issuer = makeDesktopSessionIssuer(auth, true)
    const answer = await Effect.runPromise(issuer.issue(undefined))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const headers = new Headers({ cookie: `${answer.cookie.name}=${answer.cookie.value}` })

    const made = await auth.api.signUpEmail({
      body: {
        email: 'visitor@example.com',
        password: randomBytes(16).toString('hex'),
        name: 'Visitor',
      },
      headers,
      returnHeaders: true,
    })
    const lines = made.headers.getSetCookie()
    const token = tokenSet(lines, answer.cookie.name)
    expect(token).toBeDefined()
    expect(signInMethodOf(token ?? '')).not.toBe('desktop')
    expect(processDesktopSessionLedger.accepts(token ?? '')).toBe(false)
    expect(lines.find((line) => line.startsWith(`${answer.cookie.name}=`))).toMatch(/max-age=/i)
    await Effect.runPromise(issuer.endAll)
  })

  test('a guest sign-in sent from the pane never opens a desktop session', async () => {
    const database = unownedDatabase()
    const config = {
      ...authConfig,
      strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }],
    } as Auth
    const auth = createAuthInstance(config, { policies: makeAuthHookPolicies(database), database })
    const issuer = makeDesktopSessionIssuer(auth, true)
    const answer = await Effect.runPromise(issuer.issue(undefined))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const headers = new Headers({ cookie: `${answer.cookie.name}=${answer.cookie.value}` })
    const before = count(`sign_in_method = 'desktop'`)
    // The guest plugin's endpoint is mounted only with the anonymous strategy, so the
    // inferred API does not name it.
    const api = auth.api as unknown as { readonly signInAnonymous: GuestSignIn }
    const guest = await api
      .signInAnonymous({ headers, returnHeaders: true })
      .then((result) => tokenSet(result.headers.getSetCookie(), answer.cookie.name))
      .catch(() => undefined)
    expect(count(`sign_in_method = 'desktop'`)).toBe(before)
    if (guest !== undefined) {
      expect(signInMethodOf(guest)).not.toBe('desktop')
      expect(processDesktopSessionLedger.accepts(guest)).toBe(false)
    }
    await Effect.runPromise(issuer.endAll)
  })

  test('a password change and an impersonation by the owner stay desktop sessions', async () => {
    const database = unownedDatabase()
    const auth = createAuthInstance(authConfig, {
      policies: makeAuthHookPolicies(database),
      database,
    })
    const password = randomBytes(16).toString('hex')
    const owner = await auth.api.signUpEmail({
      body: { email: 'keeper@example.com', password, name: 'Keeper' },
    })
    makeAdmin(String(owner.user.id))
    const member = await auth.api.signUpEmail({
      body: { email: 'potter@example.com', password, name: 'Potter' },
    })
    const issuer = makeDesktopSessionIssuer(auth, true)
    const answer = await Effect.runPromise(issuer.issue('keeper@example.com'))
    if (!answer.ok) throw new Error(`no session: ${answer.code}`)
    const name = answer.cookie.name
    const headers = new Headers({ cookie: `${name}=${answer.cookie.value}` })

    const impersonated = await auth.api.impersonateUser({
      body: { userId: String(member.user.id) },
      headers,
      returnHeaders: true,
    })
    const asMember = tokenSet(impersonated.headers.getSetCookie(), name) ?? ''
    expect(signInMethodOf(asMember)).toBe('desktop')
    expect(processDesktopSessionLedger.accepts(asMember)).toBe(true)

    const changed = await auth.api.changePassword({
      body: {
        currentPassword: password,
        newPassword: randomBytes(16).toString('hex'),
        revokeOtherSessions: true,
      },
      headers,
      returnHeaders: true,
    })
    const renewed = tokenSet(changed.headers.getSetCookie(), name) ?? ''
    expect(renewed).not.toBe('')
    expect(signInMethodOf(renewed)).toBe('desktop')
    expect(processDesktopSessionLedger.accepts(renewed)).toBe(true)
    await Effect.runPromise(issuer.endAll)
  })
})
