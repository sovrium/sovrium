/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { Hono } from 'hono'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { publishReach } from '@/infrastructure/logging/request-effect'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { organizationStandingOf } from './subscription-grant'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/**
 * How an open connection learns that its holder no longer works where it was
 * opened: everything is read again, whatever door changed it.
 */

const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  tables: [{ id: 1, name: 'projects', fields: [] }],
} as unknown as App

const session = {
  id: 'session-1',
  userId: 'ada',
  activeOrganizationId: 'org-a',
} as unknown as UserSession

/** What the database says of her now, changed by each test as another door would. */
interface Stored {
  chosen: string | null | undefined
  memberships: Record<string, string>
  readonly reads: string[]
}

/** The standing of a connection she opened in `org-a`, as a member, over `stored`. */
const standingOver = async (stored: Stored) => {
  const services = await Effect.runPromise(
    Effect.scoped(
      Layer.build(
        Layer.mergeAll(
          Layer.succeed(AuthRepository, {
            getUserRole: () => Effect.succeed('member'),
          } as unknown as typeof AuthRepository.Service),
          Layer.succeed(OrganizationRepository, {
            findChosenBy: (id: string) =>
              Effect.sync(() => {
                stored.reads.push(id)
                return stored.chosen
              }),
            findMembership: (_user: string, id: string) =>
              Effect.sync(() => {
                const role = stored.memberships[id]
                return role === undefined ? undefined : { id, name: id, role }
              }),
          } as unknown as typeof OrganizationRepository.Service)
        )
      )
    )
  )
  const held: { standing?: (() => Promise<boolean>) | undefined } = {}
  const server = new Hono()
  server.use('*', domainContextMiddleware(services as unknown as DomainContext, app))
  server.get('/', (c) => {
    const holder = { userId: 'ada', role: 'member' as const }
    publishReach(c, reachOfOrganization(app, { id: 'org-a', holder }))
    held.standing = organizationStandingOf(c, session)
    return c.text('open')
  })
  await server.request('/')
  return held.standing
}

const member = (): Stored => ({ chosen: 'org-a', memberships: { 'org-a': 'member' }, reads: [] })

describe('organizationStandingOf — whether a connection still works where it was opened', () => {
  test('stands while she belongs there, and one reading answers a burst', async () => {
    const stored = member()
    const standing = await standingOver(stored)
    expect(await standing?.()).toBe(true)
    expect(await standing?.()).toBe(true)
    expect(stored.reads).toEqual(['session-1'])
  })

  test('ends with her membership', async () => {
    const stored = member()
    const standing = await standingOver(stored)
    stored.memberships = {}
    expect(await standing?.()).toBe(false)
  })

  test('ends when she is given the other role', async () => {
    const stored = member()
    const standing = await standingOver(stored)
    stored.memberships = { 'org-a': 'owner' }
    expect(await standing?.()).toBe(false)
  })

  test('ends when her session names another organisation, though its own copy does not', async () => {
    const stored = member()
    const standing = await standingOver(stored)
    stored.chosen = 'org-b'
    stored.memberships = { 'org-a': 'member', 'org-b': 'member' }
    expect(await standing?.()).toBe(false)
  })

  test('ends with a session that is gone', async () => {
    const stored = member()
    const standing = await standingOver(stored)
    stored.chosen = undefined
    expect(await standing?.()).toBe(false)
  })
})
