/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context } from 'effect'
import { Hono } from 'hono'
import {
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { publishReach } from '@/infrastructure/logging/request-effect'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import {
  EDITOR_ONLY_WRITES,
  isEditorOnlyWrite,
  isWholeAppWrite,
  NAMES_WHAT_ONE_ORGANIZATION_HOLDS,
  requireAdminEditorOnWrites,
} from './admin-editor-writes'
import type { ContextWithSession } from './auth'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

describe('isEditorOnlyWrite', () => {
  test('names every operational write the read-only tier is refused', () => {
    expect(isEditorOnlyWrite('POST', '/api/admin/automations/runs/run_1/retry')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/automations/nightly-sync/pause')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/automations/nightly-sync/resume')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/links')).toBe(true)
    expect(isEditorOnlyWrite('PATCH', '/api/admin/links/spring-sale')).toBe(true)
    expect(isEditorOnlyWrite('DELETE', '/api/admin/links/spring-sale')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/links/spring-sale/disable')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/links/spring-sale/enable')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/connections/7/authorize')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/connections/7/disconnect')).toBe(true)
    expect(isEditorOnlyWrite('GET', '/api/admin/connections/github/callback')).toBe(true)
    expect(isEditorOnlyWrite('POST', '/api/admin/design-system/shares')).toBe(true)
    expect(isEditorOnlyWrite('DELETE', '/api/admin/design-system/shares/abc')).toBe(true)
    expect(isEditorOnlyWrite('DELETE', '/api/admin/storage/transform-cache')).toBe(true)
    expect(isEditorOnlyWrite('DELETE', '/api/admin/email/suppressions')).toBe(true)
  })

  test('matches HEAD as GET, because Hono routes HEAD to the GET handler', () => {
    expect(isEditorOnlyWrite('HEAD', '/api/admin/connections/github/callback')).toBe(true)
  })

  test('leaves the reads on the same paths open', () => {
    expect(isEditorOnlyWrite('GET', '/api/admin/links')).toBe(false)
    expect(isEditorOnlyWrite('GET', '/api/admin/links/spring-sale')).toBe(false)
    expect(isEditorOnlyWrite('GET', '/api/admin/design-system/shares')).toBe(false)
    expect(isEditorOnlyWrite('GET', '/api/admin/automations/runs/run_1')).toBe(false)
    expect(isEditorOnlyWrite('GET', '/api/admin/connections/7')).toBe(false)
    expect(isEditorOnlyWrite('GET', '/api/admin/storage/transform-cache')).toBe(false)
  })

  test('leaves the documented upload and the bulk read off the list', () => {
    expect(isEditorOnlyWrite('POST', '/api/admin/buckets/system/files')).toBe(false)
    expect(isEditorOnlyWrite('POST', '/api/admin/forms/contact/submissions/_bulk')).toBe(false)
  })

  test('a parameter is exactly one segment', () => {
    expect(isEditorOnlyWrite('PATCH', '/api/admin/links/a/b')).toBe(false)
    expect(isEditorOnlyWrite('POST', '/api/admin/links/x')).toBe(false)
  })

  test('every listed route is under the admin plane', () => {
    expect(EDITOR_ONLY_WRITES.every(([, path]) => path.startsWith('/api/admin/'))).toBe(true)
  })
})

/** A route pattern as an address naming one thing. */
const addressOf = (pattern: string): string => pattern.replaceAll(/:[^/]+/g, 'one')

describe('isWholeAppWrite', () => {
  test('is every operational write but the retry of a run', () => {
    const notOfWholeApp = EDITOR_ONLY_WRITES.filter(
      ([method, path]) => !isWholeAppWrite(method, addressOf(path))
    )
    expect(notOfWholeApp).toEqual([['POST', '/api/admin/automations/runs/:runId/retry']])
  })

  test('is every write mounted beside the list too, and one added later', () => {
    for (const [method, path] of [
      ['PUT', '/api/admin/users/u1/groups'],
      ['POST', '/api/admin/buckets/system/files'],
      ['POST', '/api/admin/invitations/i1/resend'],
      ['DELETE', '/api/admin/invitations/i1'],
      ['POST', '/api/admin/inbound-mail/export'],
      ['POST', '/api/admin/inbound-mail/erase'],
      ['POST', '/api/admin/a-write-nobody-listed'],
    ] as const) {
      expect(isWholeAppWrite(method, path), path).toBe(true)
    }
  })

  test('is no read, and none of those naming a run or records', () => {
    expect(isWholeAppWrite('GET', '/api/admin/links')).toBe(false)
    expect(isWholeAppWrite('HEAD', '/api/admin/users')).toBe(false)
    for (const [method, path] of NAMES_WHAT_ONE_ORGANIZATION_HOLDS) {
      expect(isWholeAppWrite(method, addressOf(path)), path).toBe(false)
    }
  })
})

describe('requireAdminEditorOnWrites, for a key naming one organisation', () => {
  const app = {
    name: 'reserves',
    auth: { organizations: {} },
    tables: [{ name: 'notes' }],
  } as unknown as App
  const services = Context.empty() as unknown as DomainContext

  /** What an unlisted console write answers a caller of `reach` holding `apiKeyScope`. */
  const write = async (
    reach: OrganizationReach,
    apiKeyScope?: { readonly organization?: string }
  ) => {
    const hono = new Hono<{ Variables: { session: unknown } }>()
    hono.use('*', domainContextMiddleware(services, app))
    hono.use('*', async (c, next) => {
      c.set('session', { userId: 'ada', ...(apiKeyScope === undefined ? {} : { apiKeyScope }) })
      publishReach(c, reach)
      await next()
    })
    hono.use('/api/admin/*', (c, next) =>
      requireAdminEditorOnWrites(app)(c as unknown as ContextWithSession, next)
    )
    hono.put('/api/admin/users/:userId/groups', (c) => c.json({ changed: true }))
    const answer = await hono.request('/api/admin/users/u1/groups', { method: 'PUT' })
    return answer.status
  }

  test('a change to what serves the whole app is a missing route', async () => {
    const key = { organization: 'org-a' }
    expect(await write(reachOfOrganization(app, { id: 'org-a' }), key)).toBe(404)
    expect(await write(reachOfNobody(app), key)).toBe(404)
  })

  test('a person signed in, and a key naming none, go on to the route', async () => {
    expect(await write(reachOfStaff(app))).toBe(200)
    expect(await write(reachOfNobody(app))).toBe(200)
    expect(await write(reachOfStaff(app), {})).toBe(200)
  })
})
