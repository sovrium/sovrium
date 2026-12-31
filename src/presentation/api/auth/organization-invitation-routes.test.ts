/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context } from 'effect'
import { Hono } from 'hono'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { chainOrganizationInvitationRoutes } from './organization-invitation-routes'
import { chainOrganizationRoutes } from './organization-routes'
import type { InvitationServices } from '@/application/ports/contracts/invitation-services'
import type { OrganizationEngine } from '@/application/ports/contracts/organization-engine'
import type { OrganizationInvitationEngine } from '@/application/ports/contracts/organization-invitation-engine'
import type { App } from '@/domain/models/app'

type Deps = Parameters<typeof chainOrganizationInvitationRoutes>[1]

const AUTH = { strategies: [{ type: 'emailAndPassword' as const }] }
const ONE_ORGANIZATION: App = { name: 'studio', auth: AUTH }
const MANY_ORGANIZATIONS: App = { name: 'studio', auth: { ...AUTH, organizations: {} } }

const PAGE = 'GET /join-organization'

/** An instance with nobody signed in. */
const nobody = {
  api: { getSession: () => Promise.resolve(null) },
} as unknown as Deps['authInstance']

/** No service at all: nothing asked for below may reach one. */
const NO_SERVICES = Context.empty() as Parameters<typeof domainContextMiddleware>[0]

/** The routes `app` registers, and how many engines were built for them. */
const mounted = (app: App) => {
  let engines = 0
  const server = new Hono().use(domainContextMiddleware(NO_SERVICES))
  const base = chainOrganizationRoutes(server, app, nobody, {
    engineOver: () => ({}) as OrganizationEngine,
  })
  const before = base.routes.length
  const hono = chainOrganizationInvitationRoutes(base, {
    authInstance: nobody,
    app,
    send: () => Promise.resolve(true),
    invitations: {} as InvitationServices,
    engineOver: () => {
      engines += 1
      // No link proves anything here: every token is refused before a read.
      return { provesMessage: () => false } as unknown as OrganizationInvitationEngine
    },
  })
  const routes = hono.routes
    .slice(before)
    .map(({ method, path }) => `${method} ${path}`)
    .filter((route) => !route.startsWith('ALL'))
  return { hono, engines, routes }
}

/** What the page of an app of this design may load. */
const policyOf = async (design?: App['design']): Promise<string> => {
  const { hono } = mounted({ ...MANY_ORGANIZATIONS, ...(design && { design }) })
  const { headers } = await hono.request('/join-organization?invitation=x&token=y')
  return headers.get('content-security-policy') ?? ''
}

describe('the invitation routes of an organisation', () => {
  test('are not registered, nor anything built for them, without `auth.organizations`', () => {
    const { routes, engines } = mounted(ONE_ORGANIZATION)
    expect(routes).toEqual([])
    expect(engines).toBe(0)
  })

  test('are registered with it, and refuse a visitor', async () => {
    const { hono, engines, routes } = mounted(MANY_ORGANIZATIONS)
    expect(engines).toBe(1)
    expect(routes).toEqual([
      'GET /api/organizations/:id/invitations',
      'POST /api/organizations/:id/invitations',
      'DELETE /api/organizations/:id/invitations/:invitationId',
      'POST /api/organizations/invitations/:invitationId/accept',
      PAGE,
    ])
    const post = { method: 'POST' }
    expect((await hono.request('/api/organizations/x/invitations')).status).toBe(401)
    expect((await hono.request('/api/organizations/x/invitations', post)).status).toBe(401)
    expect((await hono.request('/api/organizations/invitations/x/accept', post)).status).toBe(401)
  })

  test('leave the page to an app that draws its own', () => {
    const { routes } = mounted({
      ...MANY_ORGANIZATIONS,
      pages: [{ name: 'join', path: '/join-organization', components: [] }],
    })
    expect(routes).not.toContain(PAGE)
  })

  test('the page of a link that proves nothing says so, and is never cached', async () => {
    const { hono } = mounted(MANY_ORGANIZATIONS)
    const response = await hono.request('/join-organization?invitation=x&token=y')
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('no longer available')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })

  test('the page loads from this site alone, and an image only for a logo of its own', async () => {
    const policy = await policyOf()
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("style-src 'self'")
    expect(policy).toContain("font-src 'self'")
    expect(policy).not.toContain('unsafe-inline')
    expect(policy).not.toContain('img-src')
    expect(await policyOf({ logo: { src: '/logo.svg', alt: 'Studio' } })).toContain(
      "img-src 'self'"
    )
    expect(
      await policyOf({ logo: { src: 'https://cdn.test/l.svg', alt: 'Studio' } })
    ).not.toContain('img-src')
  })
})
