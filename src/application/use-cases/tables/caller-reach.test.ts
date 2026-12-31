/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { asCaller, resolveCallerReach, resolveOpenCallerReach } from './caller-reach'
import type { App } from '@/domain/models/app'
import type { ReachCaller, ReachSurface } from '@/domain/models/app/auth/organization-reach-service'

const appWith = (passkeys: object): App =>
  ({
    name: 'web-host',
    auth: { organizations: {}, passkeys },
    tables: [{ name: 'projects' }],
  }) as unknown as App

/** Its administrators sign in as they like, or with a passkey. */
const plain = appWith({})
const asking = appWith({ requireForAdmin: true })

/** Nadia administers the app and belongs to nothing; Omar does too, and owns Feldspar. */
const MEMBERSHIPS: Readonly<Record<string, readonly object[]>> = {
  omar: [{ id: 'org-feldspar', name: 'Feldspar', role: 'owner' }],
}

const run = <A, E>(program: Effect.Effect<A, E, AuthRepository | OrganizationRepository>) =>
  Effect.runPromise(
    program.pipe(
      Effect.provideService(AuthRepository, {
        getUserRole: () => Effect.succeed('admin'),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(OrganizationRepository, {
        listMemberships: (userId: string) => Effect.succeed(MEMBERSHIPS[userId] ?? []),
        findMembership: (userId: string) => Effect.succeed(MEMBERSHIPS[userId]?.[0]),
        findChosenBy: () => Effect.succeed('org-feldspar'),
      } as unknown as OrganizationRepository['Service'])
    )
  )

const nadia: ReachCaller = { userId: 'nadia' }
const omar: ReachCaller = { userId: 'omar', activeOrganizationId: 'org-feldspar' }
const withPasskey = (caller: ReachCaller): ReachCaller => ({ ...caller, signInMethod: 'passkey' })

const kindOf = async (app: App, caller: ReachCaller, surface: ReachSurface = 'app') =>
  (await run(resolveCallerReach(app, caller, surface))).kind

/** What a page left open reaches, asked from the console. */
const open = (caller: ReachCaller) =>
  run(resolveOpenCallerReach(asking, { ...caller, sessionId: 's' }, 'console'))

/** What an address or a client of the caller reaches. */
const kindAs = (app: App, caller: ReachCaller) =>
  run(
    Effect.map(OrganizationBoundary, ({ kind }) => kind).pipe(
      asCaller(app, caller),
      withinReach(NEUTRAL_REACH)
    )
  )

/** A calendar address, made where she worked then. */
const address = (userId: string, activeOrganizationId: string | null) => ({
  userId,
  activeOrganizationId,
})

describe('resolveCallerReach', () => {
  test('an administrator reads every organisation, however she signed in, unless the app asks for a passkey', async () => {
    expect(await kindOf(plain, nadia)).toBe('staff')
    expect(await kindOf(plain, omar, 'console')).toBe('staff')
    expect(await kindOf(asking, withPasskey(nadia))).toBe('staff')
    expect(await kindOf(asking, withPasskey(omar), 'console')).toBe('staff')
  })

  test('where it asks for one, by password she works in hers or in none, the console included', async () => {
    for (const surface of ['app', 'console'] as const) {
      expect(await kindOf(asking, nadia, surface)).toBe('none')
      expect(await kindOf(asking, omar, surface)).toBe('one')
    }
  })

  test('a page left open is judged as the session it was opened with', async () => {
    expect((await open(omar)).kind).toBe('one')
    expect((await open(withPasskey(omar))).kind).toBe('staff')
  })
})

describe('asCaller', () => {
  test('the calendar address of an administrator carries what her key does, never a passkey', async () => {
    expect(await kindAs(plain, address('nadia', null))).toBe('staff')
    expect(await kindAs(asking, address('nadia', null))).toBe('none')
    expect(await kindAs(asking, address('omar', 'org-feldspar'))).toBe('one')
  })

  test('a connected client naming none is judged by the session it was allowed from', async () => {
    const client = { ...nadia, byKey: true }
    expect(await kindAs(asking, client)).toBe('none')
    expect(await kindAs(asking, withPasskey(client))).toBe('staff')
    expect(await kindAs(asking, { userId: 'omar', byKey: true })).toBe('one')
  })
})
