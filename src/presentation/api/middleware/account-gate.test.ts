/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { CLIENT_ADDRESS_HEADER } from '@/domain/models/app/auth/network-access-service'
import { accountGateFor, isUnjudgedDecisionLink } from './account-gate'
import type { App } from '@/domain/models/app'

const SESSION_COOKIE = 'better-auth.session_token=abc; lang=fr'

/** An app requiring every account to enrol, its enrolment page at `/security`. */
const requiringApp = {
  name: 'gate-test',
  auth: { twoFactor: { required: { enrolPage: '/security' } } },
} as unknown as App

/** What a route behind the gate still sees of the credential. */
const echo = (c: { req: { header: (name: string) => string | undefined } }): string =>
  `cookie=${c.req.header('cookie') ?? ''};key=${c.req.header('x-api-key') ?? ''}`

const neverAsked = async (): Promise<unknown> => {
  throw new Error('a static asset reads no session')
}

const failing = async (): Promise<unknown> => {
  throw new Error('database unavailable')
}

const enrolled = async (): Promise<unknown> => ({
  user: { id: 'u1', role: 'member', twoFactorEnabled: true },
})

/** A Hono app behind the gate, whose routes echo the credential they still see. */
const gatedApp = (getSession: () => Promise<unknown>): Hono => {
  const gate = accountGateFor({
    app: requiringApp,
    authInstance: { api: { getSession } },
    consoleBasePaths: ['/_admin'],
  })
  if (gate === undefined) throw new Error('the gate should be mounted')
  return new Hono()
    .use('*', gate)
    .get('/api/buckets/:bucket/files/:filename{.+}', (c) => c.text(echo(c)))
    .get('/_admin/*', (c) => c.text(echo(c)))
    .get('*', (c) => c.text(echo(c)))
}

const unenrolled = async (): Promise<unknown> => ({
  user: { id: 'u1', role: 'member', twoFactorEnabled: false },
})

const send = (app: Hono, path: string, headers: Record<string, string> = {}) =>
  app.request(path, { headers: { cookie: SESSION_COOKIE, ...headers } })

describe('accountGateFor', () => {
  test('judges an API path that ends in a file name, so a held account cannot read a bucket file', async () => {
    const response = await send(gatedApp(unenrolled), '/api/buckets/docs/files/report.png')
    expect(response.status).toBe(404)
  })

  test('judges a console path that ends in a file name', async () => {
    const response = await send(gatedApp(unenrolled), '/_admin/tables/contacts.svg')
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/security')
  })

  test('passes the engine assets and a public file of a static type without a lookup', async () => {
    const app = gatedApp(neverAsked)
    expect((await send(app, '/assets/islands/app.js')).status).toBe(200)
    expect((await send(app, '/logo.png')).status).toBe(200)
  })

  test('drops the credential when the lookup throws, so the routes behind see none', async () => {
    const response = await send(gatedApp(failing), '/api/tables/1/records', { 'x-api-key': 'k1' })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('cookie=lang=fr;key=')
  })

  test('judges every other API and console path, so the one exemption is exact', async () => {
    const app = gatedApp(unenrolled)
    for (const path of [
      '/api/automations/approvals/email/',
      '/api/automations/approvals/EMAIL',
      '/api/automations/approvals/email/extra',
      '/api/automations/approvals/emails',
      '/api/automations/approvals',
    ]) {
      expect((await send(app, path)).status, path).toBe(404)
    }
  })

  // The one deliberate exemption: an approval email's decision link answers
  // for the recipient its token names, never for the session beside it, so the
  // gate neither holds it nor drops the credential; the decision use-case
  // judges the recipient against both rules itself.
  test('passes the approval email link with its credential untouched and no lookup, every method', async () => {
    const lookups: string[] = []
    const app = gatedApp(async () => {
      lookups.push('asked')
      return unenrolled()
    }).post('/api/automations/approvals/email', (c) => c.text(echo(c)))
    for (const method of ['GET', 'POST']) {
      const response = await app.request('/api/automations/approvals/email?token=t', {
        method,
        headers: { cookie: SESSION_COOKIE },
      })
      expect(response.status, method).toBe(200)
      expect(await response.text(), method).toBe(`cookie=${SESSION_COOKIE};key=`)
    }
    // HEAD answers as GET; OPTIONS reaches no route here, and is not held either
    for (const [method, status] of [
      ['HEAD', 200],
      ['OPTIONS', 404],
    ] as const) {
      const response = await app.request('/api/automations/approvals/email', {
        method,
        headers: { cookie: SESSION_COOKIE },
      })
      expect(response.status, method).toBe(status)
    }
    expect(lookups).toEqual([])
  })

  test('passes an enrolled account with its credential untouched', async () => {
    const response = await send(gatedApp(enrolled), '/api/buckets/docs/files/report.png')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`cookie=${SESSION_COOKIE};key=`)
  })
})

describe('isUnjudgedDecisionLink', () => {
  test("an access request's decision link is left to its use-case for GET and POST only", () => {
    const path = '/api/auth/access-requests/email'
    expect(isUnjudgedDecisionLink('GET', path)).toBe(true)
    expect(isUnjudgedDecisionLink('POST', path)).toBe(true)
    for (const method of ['PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']) {
      expect(isUnjudgedDecisionLink(method, path), method).toBe(false)
    }
    expect(isUnjudgedDecisionLink('GET', `${path}/other`)).toBe(false)
  })
})

describe('the client address stamp', () => {
  /** An app with auth and none of the gate's rules. */
  const plainApp = { name: 'stamp-test', auth: {} } as unknown as App

  /** A Hono app behind the gate whose route echoes the stamped header. */
  const stampedApp = (app: App): Hono => {
    const gate = accountGateFor({
      app,
      authInstance: { api: { getSession: neverAsked } },
      consoleBasePaths: ['/_admin'],
    })
    if (gate === undefined) throw new Error('an app with auth is always stamped')
    return new Hono()
      .use('*', gate)
      .all('*', (c) => c.text(c.req.header(CLIENT_ADDRESS_HEADER) ?? '(none)'))
  }

  test('is mounted for an app with auth and no rule, and asks for no session', async () => {
    const response = await stampedApp(plainApp).request('/api/auth/sign-in/email', {
      method: 'POST',
    })
    expect(await response.text()).not.toBe('(none)')
  })

  test('replaces a copy the client sent with the address the server read', async () => {
    const response = await stampedApp(plainApp).request('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { [CLIENT_ADDRESS_HEADER]: '203.0.113.66' },
    })
    expect(await response.text()).not.toBe('203.0.113.66')
  })

  test('replaces it under the full gate too', async () => {
    const response = await stampedApp(requiringApp).request('/api/auth/get-session', {
      headers: { [CLIENT_ADDRESS_HEADER]: '203.0.113.66' },
    })
    expect(await response.text()).not.toBe('203.0.113.66')
  })

  test('is not mounted for an app without auth', () => {
    expect(
      accountGateFor({ app: plainApp, authInstance: undefined, consoleBasePaths: [] })
    ).toBeUndefined()
  })
})
