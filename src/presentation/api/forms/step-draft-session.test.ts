/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context } from 'effect'
import { Hono } from 'hono'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { publishReach } from '@/infrastructure/logging/request-effect'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import {
  DRAFT_TOKEN_HEADER,
  consumeStepDraft,
  draftSessionOf,
  ensureDraftSession,
} from './step-draft-session'
import { mergeDraft, readDraft } from './step-draft-store'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/**
 * A step fragment continues a draft session, so it carries the session's
 * token and is answered `private, no-store`: no cache between the form and the
 * engine keeps it, a gated form's step included, which is answered per
 * visitor by her address as its page is.
 */
describe('ensureDraftSession', () => {
  test('marks the step fragment it answers private, no-store', async () => {
    const hono = new Hono()
    hono.get('/api/forms/:name/steps/:stepId', (c) => {
      ensureDraftSession(c, c.req.param('name'))
      return c.text('step')
    })
    const response = await hono.request('/api/forms/summer-volunteers/steps/who')
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.get(DRAFT_TOKEN_HEADER)).not.toBeNull()
  })
})

/** An app whose customers each have an organisation. */
const ORGANIZED = {
  name: 'print-shop',
  auth: { organizations: {} },
  tables: [{ id: 1, name: 'jobs', fields: [] }],
} as unknown as App

/**
 * One browser's step requests, each signed in as `x-test-user` names, or signed
 * out, and working in the organisation `x-test-organization` names, if any.
 */
const browser = () => {
  const hono = new Hono<{ Variables: { session: { userId: string } | undefined } }>()
  hono.use('*', domainContextMiddleware(Context.empty() as unknown as DomainContext, ORGANIZED))
  hono.use('*', async (c, next) => {
    const userId = c.req.header('x-test-user')
    c.set('session', userId === undefined ? undefined : { userId })
    const id = c.req.header('x-test-organization')
    if (userId !== undefined && id !== undefined) {
      publishReach(c, reachOfOrganization(ORGANIZED, { id, holder: { userId, role: 'member' } }))
    }
    await next()
  })
  hono.post('/api/forms/:name/steps/:stepId/advance', async (c) => {
    const sessionId = ensureDraftSession(c, c.req.param('name'))
    mergeDraft(sessionId, c.req.param('name'), (await c.req.json()) as Record<string, unknown>)
    return c.body(null, 204)
  })
  hono.post('/api/forms/:name/submissions', (c) => {
    consumeStepDraft(c, c.req.param('name'))
    return c.body(null, 201)
  })
  hono.get('/api/forms/:name/draft', (c) => {
    const sessionId = draftSessionOf(c, c.req.param('name'))
    return c.json(sessionId === undefined ? {} : readDraft(sessionId, c.req.param('name')))
  })
  return hono
}

/**
 * A draft belongs to the sign-in state that wrote it: on a shared browser,
 * with the same cookie and the same token, another account reads none of it,
 * and the account that wrote it reads it again.
 */
describe('a step draft under another account', () => {
  test('is read only under the account, or the signed-out state, that wrote it', async () => {
    const hono = browser()
    const advanced = await hono.request('/api/forms/event-signup/steps/contact/advance', {
      method: 'POST',
      headers: { 'x-test-user': 'amara', 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '+33 6 39 98 64 32' }),
    })
    const cookie = (advanced.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    const token = advanced.headers.get(DRAFT_TOKEN_HEADER) ?? ''
    const readAs = async (user: string | undefined) =>
      (
        await hono.request('/api/forms/event-signup/draft', {
          headers: {
            cookie,
            [DRAFT_TOKEN_HEADER]: token,
            ...(user === undefined ? {} : { 'x-test-user': user }),
          },
        })
      ).json()

    expect(await readAs('ben')).toEqual({})
    expect(await readAs(undefined)).toEqual({})
    expect(await readAs('amara')).toEqual({ phone: '+33 6 39 98 64 32' })
  })

  test('a guest who signs up keeps her draft, since the upgrade keeps her account id', async () => {
    const hono = browser()
    const advanced = await hono.request('/api/forms/event-signup/steps/contact/advance', {
      method: 'POST',
      headers: { 'x-test-user': 'guest-7f3a', 'content-type': 'application/json' },
      body: JSON.stringify({ company: 'Kiln Works' }),
    })
    const cookie = (advanced.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    // After the sign-up her session is new, her account id the same.
    const read = await hono.request('/api/forms/event-signup/draft', {
      headers: { cookie, 'x-test-user': 'guest-7f3a' },
    })
    expect(await read.json()).toEqual({ company: 'Kiln Works' })
    const signedOut = await hono.request('/api/forms/event-signup/draft', { headers: { cookie } })
    expect(await signedOut.json()).toEqual({})
  })
})

/** Amara's request while she works in the organisation `id`. */
const inOrganization = (id: string) => ({ 'x-test-user': 'amara', 'x-test-organization': id })

describe('a step draft of somebody working for two organisations', () => {
  test('stays in the one she answered in, by its cookie and by its token', async () => {
    const hono = browser()
    const advanced = await hono.request('/api/forms/quote-request/steps/product/advance', {
      method: 'POST',
      headers: { ...inOrganization('first'), 'content-type': 'application/json' },
      body: JSON.stringify({ product: 'Leaflet' }),
    })
    const cookie = (advanced.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    const token = advanced.headers.get(DRAFT_TOKEN_HEADER) ?? ''
    for (const carrier of [{ cookie }, { cookie, [DRAFT_TOKEN_HEADER]: token }]) {
      const readIn = async (id: string) =>
        (
          await hono.request('/api/forms/quote-request/draft', {
            headers: { ...carrier, ...inOrganization(id) } as Record<string, string>,
          })
        ).json()
      expect(await readIn('second')).toEqual({})
      expect(await readIn('first')).toEqual({ product: 'Leaflet' })
    }
  })
})

/** Advance one step as a client, submit with `submitHeaders`, and read the draft back. */
const advanceAndSubmit = async (submitHeaders: (cookie: string, token: string) => HeadersInit) => {
  const hono = browser()
  const advanced = await hono.request('/api/forms/event-signup/steps/contact/advance', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone: '+33 6 39 98 64 32' }),
  })
  const cookie = (advanced.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const token = advanced.headers.get(DRAFT_TOKEN_HEADER) ?? ''
  await hono.request('/api/forms/event-signup/submissions', {
    method: 'POST',
    headers: submitHeaders(cookie, token),
  })
  const read = async (headers: HeadersInit) =>
    (await hono.request('/api/forms/event-signup/draft', { headers })).json()
  return { read, cookie, token }
}

/** An accepted submission forgets the draft, whichever carrier named it. */
describe('consumeStepDraft', () => {
  test('forgets a draft the cookie alone carried', async () => {
    const { read, cookie } = await advanceAndSubmit((cookie) => ({ cookie }))
    expect(await read({ cookie })).toEqual({})
  })

  test('forgets a draft its token carried, and the token opens nothing any more', async () => {
    const { read, token } = await advanceAndSubmit((_cookie, token) => ({
      [DRAFT_TOKEN_HEADER]: token,
    }))
    expect(await read({ [DRAFT_TOKEN_HEADER]: token })).toEqual({})
  })
})
