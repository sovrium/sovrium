/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  IdentityStamp,
  type CallerFacts,
  type StampedSession,
} from '@/application/ports/services/identity-stamp'
import { pageReaderFactsOf } from '@/infrastructure/server/cache/page-reader-memory'
import {
  readStampedPageSession,
  rememberProvenPageReader,
  sessionInfoOf,
} from './page-stamped-session'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

const COOKIE = 'better-auth.session_token'

const session: UserSession = {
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

const stampedRead = (overrides: Partial<StampedSession> = {}): StampedSession => ({
  session,
  banned: null,
  banExpires: null,
  role: 'admin',
  account: {
    name: 'Ines',
    email: 'ines@coop.example',
    emailVerified: true,
    language: 'fr',
    notifyAutomationAlerts: true,
    notifyWeeklyDigest: false,
    twoFactorEnabled: null,
    isAnonymous: false,
  },
  groups: ['growers'],
  stamp: 7,
  ...overrides,
})

/** A memory answering every fact it holds, and reading the rest. */
const memoryOf = (known: Readonly<Record<string, unknown>>): CallerFacts => ({
  remember: (fact, _userId, read) =>
    fact.kind in known ? Effect.succeed(known[fact.kind] as never) : read,
})

const app = { name: 'coop', auth: { strategies: [] } } as unknown as App

/** The services a page reads its reader with: a stamp, and a directory that counts its reads. */
const servicesOf = (stamp: {
  readonly remembers?: boolean
  readonly read?: StampedSession | undefined
  readonly recalled?: CallerFacts | undefined
}) => {
  const asked = { sessions: 0, groups: 0, remembered: 0 }
  const context = Context.make(
    IdentityStamp,
    IdentityStamp.of({
      remembers: stamp.remembers ?? true,
      readSession: () =>
        Effect.sync(() => {
          asked.sessions += 1
          return stamp.read
        }),
      recall: () => Effect.succeed(stamp.recalled),
      remember: () =>
        Effect.sync(() => {
          asked.remembered += 1
          return memoryOf({ role: 'admin', groups: ['growers'] })
        }),
      newestStamp: () => 7,
    })
  ).pipe(
    Context.add(AuthRepository, {
      getUserGroups: () =>
        Effect.sync(() => {
          asked.groups += 1
          return ['read-live']
        }),
    } as unknown as AuthRepository['Service'])
  )
  return { domainContext: context as unknown as DomainContext, asked }
}

const authInstance = {
  $context: Promise.resolve({
    authCookies: {
      sessionToken: { name: COOKIE },
      dontRememberToken: { name: 'better-auth.dont_remember' },
    },
    sessionConfig: { expiresIn: 604_800, updateAge: 86_400 },
  }),
} as never

const inputOf = (
  domainContext: DomainContext,
  headers: Headers,
  boundHere: (session: UserSession, headers: Headers) => boolean = () => true
) => ({
  authInstance,
  app,
  domainContext,
  headers,
  boundHere,
  ended: new WeakSet<Headers>(),
  resolved: new WeakMap<Headers, UserSession>(),
  attributesOf: async () => ({}),
})

const browser = (cookie = `${COOKIE}=tok.signature`) => new Headers({ cookie })

describe('readStampedPageSession, when the stamp vouches for the cookie', () => {
  test('draws the reader from the stamped read and her memory, reading nothing else', async () => {
    const { domainContext, asked } = servicesOf({
      read: stampedRead(),
      recalled: memoryOf({ groups: ['growers'] }),
    })
    const headers = browser()
    const input = inputOf(domainContext, headers)

    const page = await readStampedPageSession(input)

    expect(page.vouched).toBe(true)
    const info = page.vouched ? page.info : undefined
    expect(info?.userId).toBe('u1')
    expect(info?.role).toBe('admin')
    expect(info?.email).toBe('ines@coop.example')
    expect(info?.name).toBe('Ines')
    expect(info?.language).toBe('fr')
    expect(info?.notifyWeeklyDigest).toBe(false)
    expect(info?.groups).toEqual(['growers'])
    expect(info?.effectiveRoles).toEqual(['admin', 'group:growers'])
    expect(asked).toEqual({ sessions: 1, groups: 0, remembered: 0 })
    expect(input.resolved.get(headers)?.storedRole).toBe('admin')
    expect(input.resolved.get(headers)?.storedLanguage).toBe('fr')
    expect(pageReaderFactsOf(headers)).toBeDefined()
  })

  test('marks the reader of a guest account, and no other', async () => {
    const readerOf = async (isAnonymous: boolean) => {
      const read = stampedRead()
      const { domainContext, asked } = servicesOf({
        read: { ...read, account: { ...read.account, isAnonymous } },
        recalled: memoryOf({ groups: [] }),
      })
      const page = await readStampedPageSession(inputOf(domainContext, browser()))
      expect(asked.sessions).toBe(1)
      return page.vouched ? page.info : undefined
    }

    expect((await readerOf(true))?.guestAccount).toBe(true)
    expect(await readerOf(false)).not.toHaveProperty('guestAccount')
  })

  test('draws no reader, and ends the session, when it was issued to another client', async () => {
    const { domainContext } = servicesOf({ read: stampedRead(), recalled: memoryOf({}) })
    const headers = browser()
    const input = inputOf(domainContext, headers, () => false)

    const page = await readStampedPageSession(input)

    expect(page).toEqual({ vouched: true, info: undefined })
    expect(input.ended.has(headers)).toBe(true)
    expect(pageReaderFactsOf(headers)).toBeUndefined()
  })

  test('draws no reader for an account whose ban is in force', async () => {
    const { domainContext } = servicesOf({
      read: stampedRead({ banned: true }),
      recalled: memoryOf({}),
    })
    const headers = browser()

    const page = await readStampedPageSession(inputOf(domainContext, headers))

    expect(page).toEqual({ vouched: true, info: undefined })
    expect(pageReaderFactsOf(headers)).toBeUndefined()
  })
})

describe('readStampedPageSession, when the auth library must be asked', () => {
  test('a stamp that moved: the library is asked, with what the stamped read found', async () => {
    const read = stampedRead()
    const { domainContext } = servicesOf({ read, recalled: undefined })

    const page = await readStampedPageSession(inputOf(domainContext, browser()))

    expect(page.vouched).toBe(false)
    expect(page.vouched ? undefined : page.stamped?.read).toBe(read)
  })

  test.each([
    ['an API key', new Headers({ cookie: `${COOKIE}=tok.signature`, 'x-api-key': 'k' })],
    [
      'a bearer token',
      new Headers({ cookie: `${COOKIE}=tok.signature`, authorization: 'Bearer t' }),
    ],
    ['two session cookies', browser(`${COOKIE}=tok.signature; ${COOKIE}=other.signature`)],
    ['no session cookie', new Headers()],
  ])('%s: the stamp is not read', async (_, headers) => {
    const { domainContext, asked } = servicesOf({ read: stampedRead(), recalled: memoryOf({}) })

    const page = await readStampedPageSession(inputOf(domainContext, headers))

    expect(page).toEqual({ vouched: false, stamped: undefined })
    expect(asked.sessions).toBe(0)
  })

  test('an app that limits its sessions: the stamp is not read', async () => {
    const { domainContext, asked } = servicesOf({ remembers: false, read: stampedRead() })

    const page = await readStampedPageSession(inputOf(domainContext, browser()))

    expect(page).toEqual({ vouched: false, stamped: undefined })
    expect(asked.sessions).toBe(0)
  })
})

describe('rememberProvenPageReader', () => {
  const stamped = {
    credential: 'tok.signature',
    token: 'tok',
    read: stampedRead(),
    facts: undefined,
  }

  test('starts remembering once the library proves the very session the stamp read', async () => {
    const { domainContext, asked } = servicesOf({ read: stampedRead() })
    const headers = browser()
    const answer = { session: { token: 'tok', id: 's1', userId: 'u1' }, user: { id: 'u1' } }

    const facts = await rememberProvenPageReader({ domainContext, headers }, stamped, answer)

    expect(facts).toBeDefined()
    expect(asked.remembered).toBe(1)
    expect(pageReaderFactsOf(headers)).toBe(facts)
  })

  test('remembers nothing when the library proved another session', async () => {
    const { domainContext, asked } = servicesOf({ read: stampedRead() })
    const headers = browser()
    const answer = { session: { token: 'tok', id: 's2', userId: 'u1' }, user: { id: 'u1' } }

    const facts = await rememberProvenPageReader({ domainContext, headers }, stamped, answer)

    expect(facts).toBeUndefined()
    expect(asked.remembered).toBe(0)
    expect(pageReaderFactsOf(headers)).toBeUndefined()
  })
})

/** What the reader of `session` carries of the key she asks with. */
const keyFactsOf = (session: object) => {
  const { byKey, heldToOrganization } = sessionInfoOf(app, {
    user: { id: 'u1', email: 'ines@coop.example', role: 'admin' },
    session,
    membership: { groups: [], standing: undefined },
    attributes: {},
  })
  return { byKey, heldToOrganization }
}

describe('sessionInfoOf', () => {
  test('an account without an address carries none; an undeclared role grants nothing', () => {
    const info = sessionInfoOf(app, {
      user: { id: 'u2', email: 'guest-u2@sovrium.invalid', role: 'ghost' },
      session: {},
      membership: { groups: [], standing: undefined },
      attributes: {},
    })

    expect(info.email).toBeUndefined()
    expect(info.isUnrestricted).toBe(false)
  })

  test('every key says it is one; one naming an organisation is held to it too', () => {
    expect(keyFactsOf({ apiKeyScope: { organization: 'org-a' } })).toEqual({
      byKey: true,
      heldToOrganization: true,
    })
    expect(keyFactsOf({ apiKeyScope: { access: 'read' } })).toEqual({
      byKey: true,
      heldToOrganization: undefined,
    })
    // A key minted before scopes.
    expect(keyFactsOf({ apiKeyScope: {} }).byKey).toBe(true)
  })

  test('a person signed in carries neither fact', () => {
    expect(keyFactsOf({ activeOrganizationId: 'org-a' })).toEqual({
      byKey: undefined,
      heldToOrganization: undefined,
    })
  })
})
