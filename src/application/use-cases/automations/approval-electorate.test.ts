/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  reachOfNobody,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { electorateOf } from './approval-electorate'
import type { App } from '@/domain/models/app'

const app = { name: 'desk', auth: { organizations: {} }, tables: [] } as unknown as App
const alone = { name: 'desk', auth: {}, tables: [] } as unknown as App

interface Person {
  readonly id: string
  readonly role: string
  readonly organization?: string
}

/** Sixty people of another customer sort before the three of the one asked. */
const people: readonly Person[] = [
  ...Array.from({ length: 60 }, (_, index) => ({
    id: `a-${String(index).padStart(2, '0')}`,
    role: 'member',
    organization: 'moraine',
  })),
  { id: 'lea', role: 'member', organization: 'feldspar' },
  { id: 'omar', role: 'member', organization: 'feldspar' },
  { id: 'staff', role: 'admin' },
]

const addressOf = (id: string) => `${id}@example.test`

type Query = Parameters<AuthRepository['Service']['findActiveAccountsWithRoles']>[0]

const holdersFor = ({ roles, inside, limit }: Query) =>
  people
    .filter(
      ({ role, organization }) =>
        roles.includes(role) ||
        (inside?.roles.includes(role) === true && organization === inside.organizationId)
    )
    .slice(0, limit)
    .map(({ id }) => ({ id, email: addressOf(id) }))

const colleaguesOf = (reach: OrganizationReach, ids: readonly string[]) =>
  new Set(
    ids.filter(
      (id) =>
        reach.kind === 'one' &&
        people.find((person) => person.id === id)?.organization === reach.organizationId
    )
  )

/** The ids counted for `approvers`, by role or by address, raised in `reach`. */
const counted = (
  of: App,
  reach: OrganizationReach,
  approvers: readonly string[] | 'all-admins',
  options?: { readonly reminder: true }
) =>
  Effect.runPromise(
    electorateOf(
      of,
      approvers === 'all-admins'
        ? approvers
        : {
            list: approvers,
            accounts: Object.fromEntries(
              approvers
                .filter((entry) => entry.includes('@'))
                .map((entry) => [entry, entry.split('@')[0] ?? ''])
            ),
          },
      options
    ).pipe(
      withinReach(reach),
      Effect.map((accounts) => accounts.map(({ id }) => id)),
      Effect.provideService(AuthRepository, {
        findActiveAccountsWithRoles: (query: Query) => Effect.succeed(holdersFor(query)),
        getUserRoles: (ids: readonly string[]) =>
          Effect.succeed(
            new Map(ids.map((id) => [id, people.find((person) => person.id === id)?.role ?? '']))
          ),
        colleaguesAmong: (ids: readonly string[]) =>
          Effect.map(OrganizationBoundary, (now) => colleaguesOf(now, ids)),
        // Omar has been banned since the request was raised.
        isActiveUser: (id: string) => Effect.succeed(id !== 'omar'),
      } as unknown as AuthRepository['Service'])
    )
  )

const feldspar = reachOfOrganization(app, { id: 'feldspar' })

describe('electorateOf', () => {
  test('counts the people of the organisation, whom sixty of another do not push out', async () => {
    expect(await counted(app, feldspar, ['member'])).toEqual(['lea', 'omar'])
  })

  test('counts those listed by address only where they may answer, and the staff it names', async () => {
    const listed = ['a-00', 'lea', 'staff'].map(addressOf)
    expect(await counted(app, feldspar, listed)).toEqual(['lea', 'staff'])
    expect(await counted(app, feldspar, ['member', 'admin'])).toEqual(['lea', 'omar', 'staff'])
    expect(await counted(app, feldspar, 'all-admins')).toEqual(['staff'])
  })

  test('reminds the same people, less a listed one since banned', async () => {
    const listed = ['a-00', 'lea', 'omar'].map(addressOf)
    expect(await counted(app, feldspar, listed)).toEqual(['lea', 'omar'])
    expect(await counted(app, feldspar, listed, { reminder: true })).toEqual(['lea'])
  })

  test('counts staff alone for a run of no organisation', async () => {
    const nobody = reachOfNobody(app)
    expect(await counted(app, nobody, ['member', 'admin', addressOf('lea')])).toEqual(['staff'])
  })

  test('counts the first fifty of every account named in an app serving none', async () => {
    const everyone = await counted(alone, reachOfNobody(alone), ['member', addressOf('omar')])
    expect(everyone).toHaveLength(50)
    expect(everyone.slice(0, 2)).toEqual(['omar', 'a-00'])
  })
})
