/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { AUDIT_LOG_READ_OPERATIONS } from './audit-log-read-operations'
import { CONSOLE_READ_OPERATIONS } from './console-read-operations'
import { ORGANISATION_READ_OPERATIONS, USERS_READ_OPERATIONS } from './people-read-operations'
import { administersWholeApp, isOfWholeApp, ofWholeApp } from './whole-app-read'
import type { AdminReadOperation, AdminReadRequest } from './admin-read-operation'

const app = { auth: { organizations: {} } }
const request = { raw: {} } as unknown as AdminReadRequest
const answered = { _tag: 'Ok', body: 'every account' } as const

const run = (operation: AdminReadOperation, reach: OrganizationReach): Promise<unknown> =>
  Effect.runPromise(
    operation.run(request).pipe(withinReach(reach)) as unknown as Effect.Effect<unknown>
  )

const administers = (role: string, reach: OrganizationReach): Promise<boolean> =>
  Effect.runPromise(administersWholeApp(role, {}).pipe(withinReach(reach)))

describe('who administers the whole app', () => {
  test('is an administrator not held to one organisation', async () => {
    expect(await administers('admin', reachOfStaff(app))).toBe(true)
    expect(await administers('admin', NEUTRAL_REACH)).toBe(true)
    expect(await administers('admin', reachOfOrganization(app, { id: 'org-a' }))).toBe(false)
    expect(await administers('admin', reachOfNobody(app))).toBe(false)
  })

  test('is nobody else, whatever she reaches', async () => {
    expect(await administers('member', reachOfStaff(app))).toBe(false)
    expect(await administers('member', NEUTRAL_REACH)).toBe(false)
  })
})

describe('a read of what the whole app holds', () => {
  const wrapped = ofWholeApp({
    run: () => Effect.succeed(answered),
  } as unknown as AdminReadOperation)

  test('is not found by a key naming one organisation, whether it still belongs to it or not', async () => {
    expect(await run(wrapped, reachOfOrganization(app, { id: 'org-a' }))).toEqual({
      _tag: 'NotFound',
    })
    expect(await run(wrapped, reachOfNobody(app))).toEqual({ _tag: 'NotFound' })
  })

  test('answers staff, and an app without organisations', async () => {
    expect(await run(wrapped, reachOfStaff(app))).toEqual(answered)
    expect(await run(wrapped, NEUTRAL_REACH)).toEqual(answered)
  })

  test('is every read telling who, or how many, use the whole app', async () => {
    const reads = [
      ...AUDIT_LOG_READ_OPERATIONS,
      ...ORGANISATION_READ_OPERATIONS,
      ...USERS_READ_OPERATIONS,
      ...CONSOLE_READ_OPERATIONS.filter(({ id }) => id === 'console.footprint'),
    ]
    expect(reads.map(({ id }) => id)).toEqual([
      'audit-log.list',
      'audit-log.facets',
      'audit-log.read',
      'organisation.graph',
      'users.overview',
      'users.list',
      'invitations.list',
      'roles.list',
      'groups.list',
      'console.footprint',
    ])
    for (const read of reads) {
      expect(isOfWholeApp(read), read.id).toBe(true)
      expect(await run(read, reachOfNobody(app)), read.id).toEqual({ _tag: 'NotFound' })
    }
  })
})
