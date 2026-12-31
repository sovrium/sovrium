/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { BusinessRuleViolationError } from '@/domain/errors/business-rule-violation-error'
import { chainAdminCustomerOrganizationsRoutes } from '@/presentation/api/admin/customer-organizations-routes'
import { inPageLanguage } from '@/presentation/api/runtime/rule-refusal-language'
import { chainOrganizationRoutes } from './organization-routes'
import type { OrganizationEngine } from '@/application/ports/contracts/organization-engine'
import type { App } from '@/domain/models/app'

type AuthInstance = NonNullable<Parameters<typeof chainOrganizationRoutes>[2]>

const AUTH = { strategies: [{ type: 'emailAndPassword' as const }] }
const ONE_ORGANIZATION: App = { name: 'studio', auth: AUTH }
const MANY_ORGANIZATIONS: App = { name: 'studio', auth: { ...AUTH, organizations: {} } }

/** An instance with nobody signed in. */
const nobody = { api: { getSession: () => Promise.resolve(null) } } as unknown as AuthInstance

/** The routes `app` registers, and how many engines were built for them. */
const mounted = (app: App, auth: AuthInstance | undefined = nobody, onto: Hono = new Hono()) => {
  let engines = 0
  const engineOver = () => {
    engines += 1
    return {} as OrganizationEngine
  }
  const hono = chainAdminCustomerOrganizationsRoutes(
    chainOrganizationRoutes(onto, app, auth, { engineOver }),
    app
  )
  return { hono, engines, routes: hono.routes.map(({ method, path }) => `${method} ${path}`) }
}

describe('the organisation routes', () => {
  test('are not registered, nor anything built for them, without `auth.organizations`', () => {
    for (const { routes, engines } of [
      mounted(ONE_ORGANIZATION),
      mounted({ name: 'studio' }, undefined),
    ]) {
      expect(routes).toEqual([])
      expect(engines).toBe(0)
    }
  })

  test('are registered with it, and refuse a visitor', async () => {
    const { hono, engines, routes } = mounted(MANY_ORGANIZATIONS)
    expect(engines).toBe(1)
    expect(routes.filter((route) => !route.startsWith('ALL'))).toEqual([
      'GET /api/organizations',
      'POST /api/organizations',
      'POST /api/organizations/active',
      'PATCH /api/organizations/:id',
      'GET /api/organizations/:id/members',
      'PATCH /api/organizations/:id/members/:memberId',
      'DELETE /api/organizations/:id/members/:memberId',
      'POST /api/organizations/:id/leave',
      'GET /api/organizations/:id/api-keys',
      'DELETE /api/organizations/:id/api-keys/:keyId',
      'POST /api/organizations/:id/close',
      'GET /api/organizations/:id/export',
      'GET /api/admin/organizations',
      'GET /api/admin/organizations/:id',
      'GET /api/admin/organizations/:id/members',
      'POST /api/admin/organizations/:id/close',
      'POST /api/admin/organizations/:id/erase',
    ])
    expect((await hono.request('/api/organizations')).status).toBe(401)
    expect((await hono.request('/api/organizations', { method: 'POST' })).status).toBe(401)
    expect((await hono.request('/api/organizations/x', { method: 'PATCH' })).status).toBe(401)
    expect((await hono.request('/api/organizations/x/members')).status).toBe(401)
    expect((await hono.request('/api/organizations/x/leave', { method: 'POST' })).status).toBe(401)
    expect((await hono.request('/api/organizations/x/export')).status).toBe(401)
  })

  test('say what a rule refuses of the record given with an opening in the language of the page', async () => {
    const inTwoLanguages = {
      ...MANY_ORGANIZATIONS,
      languages: {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English' },
          { code: 'fr', locale: 'fr-FR', label: 'Français' },
        ],
        translations: {
          en: { taken: 'This name is taken.' },
          fr: { taken: 'Ce nom est déjà pris.' },
        },
      },
    } as unknown as App
    const refusal = new BusinessRuleViolationError('customers', [
      { rule: 'taken', message: 'This name is taken.', written: '$t:taken' },
    ])
    // Whatever the route answers, how it would tell this refusal is what it has settled by then.
    const probe = new Hono().use(async (c, next) => {
      await next()
      c.header('x-told', encodeURIComponent(inPageLanguage(c, refusal).message))
    })
    const { hono } = mounted(inTwoLanguages, nobody, probe)
    const toldFrom = async (page: string) => {
      const answer = await hono.request('/api/organizations', {
        method: 'POST',
        headers: { referer: `http://x.test${page}` },
      })
      return decodeURIComponent(answer.headers.get('x-told') ?? '')
    }
    expect(await toldFrom('/fr/organisations')).toBe('Ce nom est déjà pris.')
    expect(await toldFrom('/organisations')).toBe('This name is taken.')
  })
})
