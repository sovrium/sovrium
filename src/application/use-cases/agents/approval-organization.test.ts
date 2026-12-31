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
import { reachOfNobody, reachOfStaff } from '@/domain/models/app/auth/organization-reach-service'
import { askedFrom, inReachOfRequest } from './approval-organization'
import type { App } from '@/domain/models/app'

const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
  automations: [{ name: 'chase-all', organizations: 'all' }, { name: 'chase-mine' }],
} as unknown as App

/** The same, asking its administrators for a passkey. */
const asking = {
  ...app,
  auth: { organizations: {}, passkeys: { requireForAdmin: true } },
} as unknown as App

/** Where a chat call held on `served` is asked from, by a caller of that reach. */
const chatHeldBy = (served: App, reach: ReturnType<typeof reachOfStaff>) =>
  Effect.runPromise(askedFrom(served, { kind: 'chat' }).pipe(withinReach(reach)))

const reachOf = (request: Parameters<typeof inReachOfRequest>[1], served: App = app) =>
  Effect.runPromise(
    Effect.map(OrganizationBoundary, (reach) => reach).pipe(
      inReachOfRequest(served, request),
      Effect.provideService(OrganizationRepository, {
        exists: () => Effect.succeed(true),
        findMembership: (userId: string, id: string) =>
          Effect.succeed(userId === 'lea' ? { id, name: 'Feldspar', role: 'owner' } : undefined),
      } as unknown as OrganizationRepository['Service']),
      Effect.provideService(AuthRepository, {
        getUserRole: (userId: string) => Effect.succeed(userId === 'nadia' ? 'admin' : 'member'),
      } as unknown as AuthRepository['Service'])
    )
  )

const origin = (automation: string) => ({ kind: 'automation' as const, automation })

describe('inReachOfRequest', () => {
  test('an approved call runs in the organisation it was asked in, as who asked', async () => {
    const asked = { organizationId: 'org-feldspar', requestedById: 'lea' }
    expect(await reachOf(asked)).toMatchObject({
      kind: 'one',
      organizationId: 'org-feldspar',
      holder: { userId: 'lea' },
    })
  })

  test('reaches nothing once who asked has left', async () => {
    const asked = { organizationId: 'org-feldspar', requestedById: 'omar' }
    expect((await reachOf(asked)).kind).toBe('none')
  })

  test('a call held in an automation serving every organisation reaches what it does', async () => {
    const asked = { requestedById: undefined }
    expect((await reachOf({ ...asked, origin: origin('chase-all') })).kind).toBe('job')
    expect((await reachOf({ ...asked, origin: origin('chase-mine') })).kind).toBe('none')
  })

  test('where staff need a passkey, their held call reads as staff only if they asked it so', async () => {
    const asked = { requestedById: 'nadia' }
    expect((await reachOf(asked)).kind).toBe('staff')
    expect((await reachOf(asked, asking)).kind).toBe('none')
    const held = await chatHeldBy(asking, reachOfStaff(asking))
    expect(held).toEqual({ origin: { kind: 'chat', asStaff: true } })
    expect((await reachOf({ ...asked, ...held }, asking)).kind).toBe('staff')
  })

  test('says nothing of staff on a call an app asks no passkey for, nor on one of theirs by password', async () => {
    const plainly = { origin: { kind: 'chat' as const } }
    expect(await chatHeldBy(app, reachOfStaff(app))).toEqual(plainly)
    expect(await chatHeldBy(asking, reachOfNobody(asking))).toEqual(plainly)
  })

  test('changes nothing in an app serving no organisations', async () => {
    const plain = { name: 'web-host', tables: [] } as unknown as App
    expect((await reachOf({ requestedById: 'lea' }, plain)).kind).toBe('neutral')
  })
})
