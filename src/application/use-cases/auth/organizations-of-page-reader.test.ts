/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { reachOfSession } from '@/domain/models/app/auth/organization-reach-service'
import { ORGANIZATIONS_PER_PERSON_VAR } from '@/domain/models/process-env/organizations-per-person'
import { listMyOrganizations } from './customer-organizations'
import { organizationsOfPageReader } from './organizations-of-page-reader'
import type { App } from '@/domain/models/app'
import type { OrganizationCreationMode } from '@/domain/models/app/auth/organization-opening-service'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const AUTH = { strategies: [{ type: 'emailAndPassword' as const }] }
const ONE_ORGANIZATION: App = { name: 'studio', auth: AUTH }
const MANY_ORGANIZATIONS: App = { name: 'studio', auth: { ...AUTH, organizations: {} } }

const HERS = [
  { id: 'org-a', name: 'Atelier', role: 'owner' },
  { id: 'org-b', name: 'Studio', role: 'member' },
]

const LEA: SessionInfo = {
  userId: 'lea',
  role: 'member',
  standing: { kind: 'one', id: 'org-a', role: 'owner' },
}

const LEA_ON_STAFF: SessionInfo = { ...LEA, role: 'admin' }

/** What is stored of a person, and the number the operator allows each one. */
interface Stored {
  readonly hers?: typeof HERS
  readonly role?: string
  readonly groups?: readonly string[]
  readonly limit?: number
}

/** The person a request is answered for, and the app answering it. */
interface Asker {
  readonly app: App
  readonly session: SessionInfo | undefined
}

/** The services both answers run on, over what is stored, noting each read in `reads`. */
const servicesOver = (
  { app, session }: Asker,
  { hers = HERS, role, groups = [], limit }: Stored,
  reads: string[]
) => {
  const noted = <A>(read: string, answer: A) =>
    Effect.sync(() => {
      reads.push(read)
      return answer
    })
  return Layer.mergeAll(
    Layer.succeed(OrganizationBoundary, reachOfSession(app, session, 'app')),
    Layer.succeed(OrganizationRepository, {
      listMemberships: (userId: string) => noted(`memberships of ${userId}`, hers),
      findMembership: (userId: string, organizationId: string) =>
        noted(
          `membership of ${userId}`,
          hers.find(({ id }) => id === organizationId)
        ),
    } as unknown as OrganizationRepository['Service']),
    Layer.succeed(AuthRepository, {
      getUserRole: (userId: string) => noted(`role of ${userId}`, role),
      getUserGroups: (userId: string) => noted(`groups of ${userId}`, groups),
      findConfirmedEmailById: (userId: string) => noted(`address of ${userId}`, 'lea@studio.test'),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(
      ProcessEnv,
      limit === undefined ? {} : { [ORGANIZATIONS_PER_PERSON_VAR]: String(limit) }
    )
  )
}

/** What the reader of `session` is answered, and the reads it took. */
const answered = async (app: App, session: SessionInfo | undefined, stored: Stored = {}) => {
  const reads: string[] = []
  const own = await Effect.runPromise(
    organizationsOfPageReader(app, session).pipe(
      Effect.provide(servicesOver({ app, session }, stored, reads))
    )
  )
  return { own, reads }
}

/** What `GET /api/organizations` answers the same person, whose role and groups it reads itself. */
const listed = (app: App, session: SessionInfo, stored: Stored) =>
  Effect.runPromise(
    listMyOrganizations(app, {
      userId: session.userId,
      signInMethod: session.signInMethod,
      activeOrganizationId: session.standing?.kind === 'one' ? session.standing.id : null,
    }).pipe(Effect.provide(servicesOver({ app, session }, { ...stored, role: session.role }, [])))
  )

/** An app whose `creation` says who opens an organisation. */
const openedBy = (creation: OrganizationCreationMode): App => ({
  name: 'studio',
  auth: { ...AUTH, organizations: { creation } },
})

/** An app whose people open organisations, described by a record requiring a status under `rule`. */
const describedWithStatusUnder = (rule: {
  readonly read?: readonly string[]
  readonly write?: readonly string[]
}) =>
  ({
    name: 'studio',
    auth: { ...AUTH, organizations: { creation: 'members', table: 'customers' } },
    tables: [
      {
        id: 1,
        name: 'customers',
        fields: [{ id: 1, name: 'status', type: 'single-line-text', required: true }],
        permissions: { fields: [{ field: 'status', ...rule }] },
      },
    ],
  }) as unknown as App

describe('organizationsOfPageReader', () => {
  test('names every organisation of hers and the one she works in, in one read', async () => {
    const { own, reads } = await answered(MANY_ORGANIZATIONS, LEA)
    expect(own?.organizations.map(({ id }) => id)).toEqual(['org-a', 'org-b'])
    expect(own?.active).toBe('org-a')
    expect(reads).toEqual(['memberships of lea'])
  })

  test('answers nothing to somebody who belongs to none', async () => {
    expect(await answered(MANY_ORGANIZATIONS, LEA, { hers: [] })).toEqual({
      own: undefined,
      reads: ['memberships of lea'],
    })
  })

  test('reads nothing for an API key, whether it names an organisation or none', async () => {
    const nothing = { own: undefined, reads: [] }
    const naming: SessionInfo = { ...LEA, byKey: true, heldToOrganization: true }
    const old: SessionInfo = { ...LEA, byKey: true, standing: { kind: 'none' } }
    expect(await answered(MANY_ORGANIZATIONS, naming)).toEqual(nothing)
    expect(await answered(MANY_ORGANIZATIONS, old)).toEqual(nothing)
  })

  test('reads nothing for a visitor, a guest, nor in an app of one organisation', async () => {
    const nothing = { own: undefined, reads: [] }
    expect(await answered(MANY_ORGANIZATIONS, undefined)).toEqual(nothing)
    expect(await answered(MANY_ORGANIZATIONS, { ...LEA, userId: GUEST_USER_ID })).toEqual(nothing)
    expect(await answered(ONE_ORGANIZATION, LEA)).toEqual(nothing)
  })
})

describe('whether the reader of a page may open an organisation', () => {
  const cases = [
    { creation: 'staff', who: 'a member', session: LEA, limit: undefined, canCreate: false },
    { creation: 'sign-up', who: 'a member', session: LEA, limit: undefined, canCreate: false },
    { creation: 'members', who: 'a member', session: LEA, limit: undefined, canCreate: true },
    { creation: 'members', who: 'a member', session: LEA, limit: 3, canCreate: true },
    { creation: 'members', who: 'a member', session: LEA, limit: 2, canCreate: false },
    { creation: 'staff', who: 'staff', session: LEA_ON_STAFF, limit: undefined, canCreate: true },
    { creation: 'sign-up', who: 'staff', session: LEA_ON_STAFF, limit: undefined, canCreate: true },
    { creation: 'members', who: 'staff', session: LEA_ON_STAFF, limit: undefined, canCreate: true },
    { creation: 'staff', who: 'staff', session: LEA_ON_STAFF, limit: 2, canCreate: false },
  ] as const

  test.each(cases)(
    'is what the list answers $who where $creation open one, limit $limit',
    async ({ creation, session, limit, canCreate }) => {
      const app = openedBy(creation)
      const { own, reads } = await answered(app, session, { limit })
      expect(own?.canCreate).toBe(canCreate)
      expect(own).toEqual(await listed(app, session, { limit }))
      // Her role is her session's and her address is asked of nobody who belongs to one.
      expect(reads).toEqual(['memberships of lea'])
    }
  )

  test('is what the list answers an administrator the app asks a passkey of', async () => {
    const auth = { ...openedBy('staff').auth, ...AUTH, passkeys: { requireForAdmin: true } }
    const app: App = { name: 'studio', auth }
    const proven: SessionInfo = { ...LEA_ON_STAFF, signInMethod: 'passkey' }
    const unproven = await answered(app, LEA_ON_STAFF)
    expect(unproven.own?.canCreate).toBe(false)
    expect(unproven.own).toEqual(await listed(app, LEA_ON_STAFF, {}))
    const { own } = await answered(app, proven)
    expect(own?.canCreate).toBe(true)
    expect(own).toEqual(await listed(app, proven, {}))
  })

  // A field with no `write` rule is set by whoever reads it, through a group too.
  const byRole = { write: ['admin'] }
  const byGroup = { read: ['admin', 'group:sales'] }
  const closed = [
    { rule: byRole, who: 'a member', session: LEA, groups: ['sales'], canCreate: false },
    { rule: byGroup, who: 'a member', session: LEA, groups: [], canCreate: false },
    { rule: byGroup, who: 'a member', session: LEA, groups: ['sales'], canCreate: true },
    { rule: byRole, who: 'staff', session: LEA_ON_STAFF, groups: [], canCreate: true },
  ]

  test.each(closed)(
    'may open none where the record requires a field closed to her, unless a group of hers opens it: $who in $groups, under $rule',
    async ({ rule, session, groups, canCreate }) => {
      const app = describedWithStatusUnder(rule)
      const inList = await listed(app, session, { groups })
      expect(inList.canCreate).toBe(canCreate)

      // Her session holds her groups: nothing more is read, whatever is stored.
      const held = await answered(app, { ...session, groups })
      expect(held.own).toEqual(inList)
      expect(held.reads).toEqual(['memberships of lea'])

      // It does not name them: they are read, and only when a field is closed to her role.
      const unheld = await answered(app, session, { groups })
      expect(unheld.own).toEqual(inList)
      expect(unheld.reads).toEqual([
        'memberships of lea',
        ...(session === LEA ? ['groups of lea'] : []),
      ])
    }
  )
})
