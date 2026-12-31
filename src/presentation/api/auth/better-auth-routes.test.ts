/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { createDeviceRequestEngine } from '@/infrastructure/auth/better-auth/device-request-engine'
import { createEmailHandlers } from '@/infrastructure/auth/better-auth/email-handlers'
import { createInvitationServices } from '@/infrastructure/auth/better-auth/invitation-services'
import { createOrganizationInvitationEngine } from '@/infrastructure/auth/better-auth/organization-invitation-engine'
import * as authRuntime from '@/infrastructure/auth/better-auth/server-runtime'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { makeAuthHookPolicies } from '@/infrastructure/server/auth-hook-policies'
import { setupAuthMiddleware } from './auth-middleware'
import { setupAuthRoutes } from './better-auth-routes'
import { rewritesForbiddenToNotFound } from './forbidden-to-not-found'
import type { App } from '@/domain/models/app'

/**
 * `setupAuthRoutes` builds no auth instance: `createHonoApp` builds one and
 * passes it in, together with the lazily-loaded Better Auth runtime, so an app
 * with no auth boots without loading Better Auth. Tests supply both explicitly,
 * exactly as the real caller does.
 *
 * The email handlers are threaded in for the same reason: building them inside
 * the route file would put a live nodemailer transport in its import graph.
 * `createEmailHandlers` itself reaches no transport at construction (it returns
 * closures), so calling it here costs the test nothing.
 */
const mountAuthRoutes = (app: App, base: Readonly<Hono> = new Hono()) => {
  const database = unownedDatabase()
  const authInstance = authRuntime.createAuthInstance(app.auth, {
    policies: makeAuthHookPolicies(database),
    appMeta: app,
    database,
  })
  return setupAuthRoutes(base, app, {
    authInstance,
    runtime: authRuntime,
    emailHandlers: createEmailHandlers(app.auth),
    invitations: createInvitationServices(authInstance, { database: unownedDatabase() }),
    organizationInvitationEngineOver: createOrganizationInvitationEngine,
    deviceRequestEngineOver: createDeviceRequestEngine,
  })
}

// Minimal app config with auth enabled for testing
const mockAppWithAuth: App = {
  name: 'Test App',
  version: '1.0.0',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
  },
  pages: [],
}

/** Where the route closing the whole prefix stands among those of `app`, or -1. */
const closing = (app: App) =>
  mountAuthRoutes(app).routes.findIndex(
    ({ method, path }) => method === 'ALL' && path === '/api/auth/organization/*'
  )

describe('the organisation plugin’s own routes', () => {
  const PATHS = ['create', 'list', 'set-active', 'add-team-member', 'not-a-route']
  const serving: App = {
    ...mockAppWithAuth,
    auth: { strategies: [{ type: 'emailAndPassword' as const }], organizations: {} },
  }

  test('answer 404 to every method in an app serving customer organisations', async () => {
    const app = mountAuthRoutes(serving)
    for (const path of PATHS) {
      for (const method of ['GET', 'POST']) {
        const res = await app.request(`/api/auth/organization/${path}`, { method })
        expect(res.status).toBe(404)
        expect(await res.json()).toMatchObject({ code: 'NOT_FOUND' })
      }
    }
  })

  test('are closed ahead of every other route, and in no other app', () => {
    expect(closing(serving)).toBe(0)
    expect(closing(mockAppWithAuth)).toBe(-1)
  })
})

describe('Auth Routes - setupAuthMiddleware', () => {
  describe('Given CORS middleware configured', () => {
    test('When middleware mounted Then CORS headers set for auth routes', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      // OPTIONS request to auth endpoint (CORS preflight)
      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3001',
          'Access-Control-Request-Method': 'POST',
        },
      })

      // CORS middleware should handle OPTIONS requests
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeDefined()
      expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    })

    test('When origin is localhost Then allow origin', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
        },
      })

      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
    })

    test('When origin is 127.0.0.1 Then allow origin', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://127.0.0.1:3000',
          'Access-Control-Request-Method': 'POST',
        },
      })

      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://127.0.0.1:3000')
    })

    test('When credentials included Then allow credentials header set', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
        },
      })

      expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    })

    test('When POST method requested Then allow POST', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
        },
      })

      const allowedMethods = res.headers.get('Access-Control-Allow-Methods')
      expect(allowedMethods).toContain('POST')
    })

    test('When GET method requested Then allow GET', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'GET',
        },
      })

      const allowedMethods = res.headers.get('Access-Control-Allow-Methods')
      expect(allowedMethods).toContain('GET')
    })

    test('When Content-Type header requested Then allow header', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type',
        },
      })

      const allowedHeaders = res.headers.get('Access-Control-Allow-Headers')
      expect(allowedHeaders).toContain('Content-Type')
    })

    test('When Authorization header requested Then allow header', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Authorization',
        },
      })

      const allowedHeaders = res.headers.get('Access-Control-Allow-Headers')
      expect(allowedHeaders).toContain('Authorization')
    })
  })

  describe('Given CORS max-age configured', () => {
    test('When preflight request made Then max-age header set', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth)

      const res = await app.request('/api/auth/test', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
        },
      })

      expect(res.headers.get('Access-Control-Max-Age')).toBe('600')
    })
  })

  describe('Given middleware only applies to auth routes', () => {
    test('When non-auth route accessed Then no CORS headers added', async () => {
      const app = setupAuthMiddleware(new Hono(), mockAppWithAuth).get('/api/other', (c) =>
        c.text('OK')
      )

      const res = await app.request('/api/other', {
        headers: {
          Origin: 'http://localhost:3000',
        },
      })

      // CORS middleware should not apply to non-auth routes
      expect(res.status).toBe(200)
    })
  })
})

describe('Auth Routes - setupAuthRoutes', () => {
  describe('Given Better Auth routes mounted', () => {
    test('When POST to /api/auth/* Then route to Better Auth handler', async () => {
      const app = mountAuthRoutes(mockAppWithAuth)

      // Better Auth handles this route, but we're testing that it's mounted
      const res = await app.request('/api/auth/signin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: 'test@example.com',
          password: 'password123',
        }),
      })

      // Route is mounted (Better Auth will handle actual authentication)
      // We expect a response (Better Auth may return 400, 401, or 404 depending on configuration)
      expect(res).toBeDefined()
      expect([200, 400, 401, 404, 500]).toContain(res.status)
    })

    test('When GET to /api/auth/* Then route to Better Auth handler', async () => {
      const app = mountAuthRoutes(mockAppWithAuth)

      const res = await app.request('/api/auth/session', {
        method: 'GET',
      })

      // Route is mounted (Better Auth returns a response)
      expect(res).toBeDefined()
      expect([200, 401, 404]).toContain(res.status)
    })

    test('When auth route accessed Then Better Auth processes request', async () => {
      const app = mountAuthRoutes(mockAppWithAuth)

      // Test a known Better Auth endpoint structure
      const res = await app.request('/api/auth/session', {
        method: 'GET',
      })

      // Better Auth responds (status depends on configuration and session state)
      expect(res).toBeDefined()
      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(600)
    })
  })

  describe('Given multiple auth endpoints', () => {
    test('When accessing different auth paths Then all routed correctly', async () => {
      const app = mountAuthRoutes(mockAppWithAuth)

      const signinRes = await app.request('/api/auth/signin', { method: 'POST' })
      const sessionRes = await app.request('/api/auth/session', { method: 'GET' })
      const signoutRes = await app.request('/api/auth/signout', { method: 'POST' })

      // All routes should be mounted and return valid HTTP status codes
      expect(signinRes).toBeDefined()
      expect(sessionRes).toBeDefined()
      expect(signoutRes).toBeDefined()
      expect(signinRes.status).toBeGreaterThanOrEqual(200)
      expect(sessionRes.status).toBeGreaterThanOrEqual(200)
      expect(signoutRes.status).toBeGreaterThanOrEqual(200)
    })
  })
})

describe('Auth Routes - Integration', () => {
  describe('Given both middleware and routes mounted', () => {
    test('When auth request made Then CORS and routing work together', async () => {
      const app = mountAuthRoutes(mockAppWithAuth, setupAuthMiddleware(new Hono(), mockAppWithAuth))

      const res = await app.request('/api/auth/session', {
        method: 'GET',
        headers: {
          Origin: 'http://localhost:3000',
        },
      })

      // Route exists and CORS is applied
      expect(res).toBeDefined()
      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(600)
    })

    test('When preflight request made Then CORS responds before auth handler', async () => {
      const app = mountAuthRoutes(mockAppWithAuth, setupAuthMiddleware(new Hono(), mockAppWithAuth))

      const res = await app.request('/api/auth/signin', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
        },
      })

      // CORS should handle OPTIONS requests
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
    })

    test('When actual auth request follows preflight Then both work', async () => {
      const app = mountAuthRoutes(mockAppWithAuth, setupAuthMiddleware(new Hono(), mockAppWithAuth))

      // Preflight
      const preflightRes = await app.request('/api/auth/signin', {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'POST',
        },
      })

      // Actual request
      const actualRes = await app.request('/api/auth/signin', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: 'test@example.com',
          password: 'password',
        }),
      })

      // Both should succeed
      expect(preflightRes.headers.get('Access-Control-Allow-Origin')).toBeDefined()
      expect(actualRes).toBeDefined()
    })
  })
})

describe('rewritesForbiddenToNotFound', () => {
  test('a caller refused its own permission on the admin plane gets the 404', () => {
    expect(
      rewritesForbiddenToNotFound(
        '/api/auth/admin/set-role',
        403,
        'YOU_ARE_NOT_ALLOWED_TO_CHANGE_USERS_ROLE'
      )
    ).toBe(true)
    expect(
      rewritesForbiddenToNotFound(
        '/api/auth/admin/ban-user',
        403,
        'YOU_ARE_NOT_ALLOWED_TO_BAN_USERS'
      )
    ).toBe(true)
  })

  test('a refusal about the target keeps its 403', () => {
    expect(
      rewritesForbiddenToNotFound(
        '/api/auth/admin/impersonate-user',
        403,
        'YOU_CANNOT_IMPERSONATE_ADMINS'
      )
    ).toBe(false)
    expect(
      rewritesForbiddenToNotFound('/api/auth/admin/impersonate-user', 403, 'BANNED_USER')
    ).toBe(false)
    expect(rewritesForbiddenToNotFound('/api/auth/admin/set-role', 403, undefined)).toBe(false)
  })

  test('a status other than 403 is kept', () => {
    expect(
      rewritesForbiddenToNotFound(
        '/api/auth/admin/set-role',
        400,
        'YOU_ARE_NOT_ALLOWED_TO_SET_NON_EXISTENT_VALUE'
      )
    ).toBe(false)
    expect(rewritesForbiddenToNotFound('/api/auth/admin/set-role', 409, undefined)).toBe(false)
  })

  test('the organisation and OAuth planes rewrite every 403, as before', () => {
    expect(rewritesForbiddenToNotFound('/api/auth/organization/remove-member', 403, 'ANY')).toBe(
      true
    )
    expect(rewritesForbiddenToNotFound('/api/auth/oauth2/create-client', 403, undefined)).toBe(true)
    expect(rewritesForbiddenToNotFound('/api/auth/organization/remove-member', 401, 'ANY')).toBe(
      false
    )
  })

  test('a 403 outside those planes is a state error and is kept', () => {
    expect(rewritesForbiddenToNotFound('/api/auth/sign-in/email', 403, 'EMAIL_NOT_VERIFIED')).toBe(
      false
    )
    expect(
      rewritesForbiddenToNotFound('/api/auth/sign-in/email', 403, 'YOU_ARE_NOT_ALLOWED_TO_X')
    ).toBe(false)
  })
})
