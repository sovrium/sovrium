/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationTeamRepository } from '@/application/ports/repositories/auth/organization-team-repository'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { chainOrganizationTeamRoutes } from './organization-team-routes'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/**
 * Who reads the roster of a group she is not in. The auth library answers 400
 * to anyone outside the group; the route answers an administrator the roster,
 * and leaves everyone else the library's own answer. Every caller here is
 * stored as the organisation's owner, so only the account decides.
 */

const ROSTER_PATH = '/api/auth/organization/list-team-members?teamId=marketing'
const NOT_IN_THE_GROUP = 'USER_IS_NOT_A_MEMBER_OF_THE_TEAM'

const appWith = (auth: object) =>
  ({
    name: 'studio-groups',
    auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'marketing' }], ...auth },
  }) as unknown as App

/** The roster route, asked by `caller`, whom the library finds outside the group. */
const askForRoster = async (input: {
  readonly app: App
  readonly role: string
  readonly signInMethod?: string
}) => {
  const context = Context.make(AuthRepository, {
    getUserRole: () => Effect.succeed(input.role),
  } as unknown as AuthRepository['Service']).pipe(
    Context.add(OrganizationTeamRepository, {
      findOrganizationRole: () => Effect.succeed('owner'),
      listTeamMembers: (teamId: string) =>
        Effect.succeed([
          { id: 'tm-1', teamId, userId: 'hugo', createdAt: new Date('2026-12-01T09:00:00.000Z') },
        ]),
    } as unknown as OrganizationTeamRepository['Service'])
  ) as unknown as DomainContext
  const library = {
    handler: () => Promise.resolve(Response.json({ code: NOT_IN_THE_GROUP }, { status: 400 })),
    api: {
      getSession: () =>
        Promise.resolve({
          user: { id: 'camille' },
          session: { userId: 'camille', signInMethod: input.signInMethod ?? null },
        }),
    },
  } as unknown as Parameters<typeof chainOrganizationTeamRoutes>[1]
  const hono = new Hono()
  hono.use('*', domainContextMiddleware(context))
  const response = await chainOrganizationTeamRoutes(hono, library, input.app).request(ROSTER_PATH)
  return { status: response.status, body: await response.text() }
}

describe('the roster of a group the caller is not in', () => {
  test('an administrator reads it', async () => {
    const answer = await askForRoster({ app: appWith({}), role: 'admin' })
    expect(answer.status).toBe(200)
    expect(answer.body).toContain('"userId":"hugo"')
  })

  test("a member or a viewer gets the library's own answer, whatever the organisation role says", async () => {
    for (const role of ['member', 'viewer']) {
      const answer = await askForRoster({ app: appWith({}), role })
      expect(answer.status).toBe(400)
      expect(answer.body).toContain(NOT_IN_THE_GROUP)
      expect(answer.body).not.toContain('hugo')
    }
  })

  test('where administrators need a passkey, only the passkey session reads it', async () => {
    const app = appWith({ passkeys: { requireForAdmin: true } })
    const held = await askForRoster({ app, role: 'admin' })
    expect(held.status).toBe(400)
    expect(held.body).not.toContain('hugo')
    const admitted = await askForRoster({ app, role: 'admin', signInMethod: 'passkey' })
    expect(admitted.status).toBe(200)
    expect(admitted.body).toContain('"userId":"hugo"')
  })
})
