/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import {
  organizationOfPageReader,
  organizationRoleOf,
  organizationsOfDrawnPage,
  ownedOrganization,
  resolveActiveOrganization,
} from './active-organization'
import type { OrganizationCaller } from './active-organization'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const AUTH = { strategies: [{ type: 'emailAndPassword' as const }] }
const ONE_ORGANIZATION: App = { name: 'studio', auth: AUTH }
const MANY_ORGANIZATIONS: App = { name: 'studio', auth: { ...AUTH, organizations: {} } }

interface Stored {
  readonly id: string
  readonly name: string
  readonly role: string
}

/** What `ask` answers where her membership is `stored`, and the membership reads it took. */
const counted = async <A, E>(
  ask: Effect.Effect<A, E, OrganizationRepository>,
  stored: Stored | undefined
) => {
  const reads: (readonly [string, string])[] = []
  const repository = Layer.succeed(OrganizationRepository, {
    findMembership: (userId: string, organizationId: string) =>
      Effect.sync(() => {
        reads.push([userId, organizationId])
        return stored
      }),
  } as unknown as OrganizationRepository['Service'])
  const active = await Effect.runPromise(ask.pipe(Effect.provide(repository)))
  return { active, reads }
}

/** Resolve for `caller`, counting the membership reads it took. */
const resolved = (app: App, caller: OrganizationCaller | undefined, stored?: Stored) =>
  counted(resolveActiveOrganization(app, caller), stored)

const LEA = { userId: 'lea', activeOrganizationId: 'org-a' }

describe('resolveActiveOrganization', () => {
  test('reads nothing in an app that serves no organisations', async () => {
    expect(await resolved(ONE_ORGANIZATION, LEA)).toEqual({ active: undefined, reads: [] })
  })

  test('reads nothing for a visitor, nor for a session that names none', async () => {
    const none = { active: undefined, reads: [] }
    expect(await resolved(MANY_ORGANIZATIONS, undefined)).toEqual(none)
    expect(
      await resolved(MANY_ORGANIZATIONS, { userId: 'lea', activeOrganizationId: null })
    ).toEqual(none)
  })

  test('reads her membership once, and answers her role there', async () => {
    const stored = { id: 'org-a', name: 'Atelier', role: 'owner' }
    expect(await resolved(MANY_ORGANIZATIONS, LEA, stored)).toEqual({
      active: { id: 'org-a', name: 'Atelier', role: 'owner' },
      reads: [['lea', 'org-a']],
    })
  })

  test('a session naming an organisation she no longer belongs to works in none', async () => {
    expect(await resolved(MANY_ORGANIZATIONS, LEA, undefined)).toEqual({
      active: undefined,
      reads: [['lea', 'org-a']],
    })
  })

  test('a stored role that is neither of the two is a plain member', () => {
    expect(organizationRoleOf('owner')).toBe('owner')
    for (const stored of ['member', 'admin', 'owner,member', '']) {
      expect(organizationRoleOf(stored)).toBe('member')
    }
  })
})

/** Ask whether Léa owns `org-a`, counting the membership reads it took. */
const owned = (stored?: Stored) => counted(ownedOrganization('lea', 'org-a'), stored)

describe('ownedOrganization', () => {
  test('answers her membership when she owns it, in one read', async () => {
    const stored = { id: 'org-a', name: 'Atelier', role: 'owner' }
    expect(await owned(stored)).toEqual({ active: stored, reads: [['lea', 'org-a']] })
  })

  test('answers nothing to a member, to an unknown role, nor to somebody who is not in it', async () => {
    for (const role of ['member', 'admin', 'owner,member', '']) {
      expect((await owned({ id: 'org-a', name: 'Atelier', role })).active).toBeUndefined()
    }
    expect(await owned()).toEqual({ active: undefined, reads: [['lea', 'org-a']] })
  })
})

describe('organizationOfPageReader', () => {
  const STORED = { id: 'org-a', name: 'Atelier', role: 'member' }
  const READER: SessionInfo = {
    userId: 'lea',
    role: 'member',
    standing: { kind: 'one', id: 'org-a', role: 'owner' },
  }
  const read = (app: App, session: SessionInfo | undefined, stored?: Stored) =>
    counted(organizationOfPageReader(app, session), stored)

  test('reads her membership once, and believes it over what her session says she is', async () => {
    expect(await read(MANY_ORGANIZATIONS, READER, STORED)).toEqual({
      active: { id: 'org-a', name: 'Atelier', role: 'member', userId: 'lea' },
      reads: [['lea', 'org-a']],
    })
  })

  test('answers nothing to somebody removed from it since', async () => {
    expect(await read(MANY_ORGANIZATIONS, READER, undefined)).toEqual({
      active: undefined,
      reads: [['lea', 'org-a']],
    })
  })

  test('reads nothing for a visitor, a guest, somebody who works in none, nor in an app of one', async () => {
    const nothing = { active: undefined, reads: [] }
    expect(await read(MANY_ORGANIZATIONS, undefined, STORED)).toEqual(nothing)
    expect(await read(MANY_ORGANIZATIONS, { ...READER, userId: GUEST_USER_ID }, STORED)).toEqual(
      nothing
    )
    for (const kind of ['staff', 'none'] as const) {
      expect(await read(MANY_ORGANIZATIONS, { ...READER, standing: { kind } }, STORED)).toEqual(
        nothing
      )
    }
    expect(await read(ONE_ORGANIZATION, READER, STORED)).toEqual(nothing)
  })

  test('reads nothing for an API key, whoever holds it and whether it names an organisation', async () => {
    const nothing = { active: undefined, reads: [] }
    const keyed: SessionInfo = { ...READER, byKey: true }
    expect(await read(MANY_ORGANIZATIONS, keyed, STORED)).toEqual(nothing)
    expect(await read(MANY_ORGANIZATIONS, { ...keyed, heldToOrganization: true }, STORED)).toEqual(
      nothing
    )
  })
})

describe('organizationsOfDrawnPage', () => {
  const ATELIER = { id: 'org-a', name: 'Atelier', role: 'owner' }
  const STUDIO = { id: 'org-b', name: 'Studio', role: 'member' }

  /** What Lea, belonging to `hers`, is told of a page drawn in `drawnIn`. */
  const told = (hers: readonly (typeof ATELIER)[], drawnIn: string) => {
    const repository = Layer.succeed(OrganizationRepository, {
      findMembership: (_: string, id: string) => Effect.succeed(hers.find((one) => one.id === id)),
      listMemberships: () => Effect.succeed(hers),
    } as unknown as OrganizationRepository['Service'])
    return Effect.runPromise(
      organizationsOfDrawnPage(MANY_ORGANIZATIONS, LEA, (id) => id === drawnIn).pipe(
        Effect.provide(repository)
      )
    )
  }

  test('names the one she works in and the one the page was drawn in', async () => {
    expect(await told([ATELIER, STUDIO], 'org-b')).toEqual({
      organization: { id: 'org-a', name: 'Atelier' },
      drawnIn: { id: 'org-b', name: 'Studio' },
    })
  })

  test('names none she does not belong to, and none she works in when she left it', async () => {
    expect(await told([ATELIER], 'org-b')).toEqual({
      organization: { id: 'org-a', name: 'Atelier' },
      drawnIn: null,
    })
    expect(await told([STUDIO], 'org-b')).toEqual({
      organization: null,
      drawnIn: { id: 'org-b', name: 'Studio' },
    })
  })
})
