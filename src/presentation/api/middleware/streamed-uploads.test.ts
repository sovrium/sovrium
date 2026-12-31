/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { chainFormRoutes } from '@/presentation/api/forms/routes'
import { spoolsItsFormBody } from '@/presentation/api/runtime/streamed-multipart-body'
import { routeStreamsItsBody } from './streamed-uploads'
import type { App } from '@/domain/models/app'
import type { FormRenderers } from '@/presentation/api/forms/form-renderers'

const MULTIPART = 'multipart/form-data; boundary=----press'

describe('routeStreamsItsBody', () => {
  test('a bucket upload streams its body whatever its type', () => {
    expect(routeStreamsItsBody('POST', '/api/buckets/press/files', MULTIPART)).toBe(true)
    expect(routeStreamsItsBody('PUT', '/api/buckets/press/signed', 'image/png')).toBe(true)
  })

  test('a form post carrying files streams its body', () => {
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/submissions', MULTIPART)).toBe(true)
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/drafts', MULTIPART)).toBe(true)
    expect(routeStreamsItsBody('PUT', '/api/forms/press-kit/autosave', MULTIPART)).toBe(true)
    expect(routeStreamsItsBody('PUT', '/api/forms/press-kit/submissions/edit/t0k', MULTIPART)).toBe(
      true
    )
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/steps/two/advance', MULTIPART)).toBe(
      true
    )
  })

  test('a comment post carrying files streams its body; one sent as JSON is awaited', () => {
    const thread = '/api/tables/orders/records/1043/comments'
    expect(routeStreamsItsBody('POST', thread, MULTIPART)).toBe(true)
    expect(routeStreamsItsBody('POST', thread, 'application/json')).toBe(false)
    expect(routeStreamsItsBody('PATCH', `${thread}/c1`, MULTIPART)).toBe(false)
    expect(routeStreamsItsBody('POST', `${thread}/read`, MULTIPART)).toBe(false)
    expect(routeStreamsItsBody('POST', `${thread}/c1/attachments/a1`, MULTIPART)).toBe(false)
  })

  test('a profile picture streams its body; no other call on the account does', () => {
    expect(routeStreamsItsBody('POST', '/api/account/avatar', MULTIPART)).toBe(true)
    expect(routeStreamsItsBody('DELETE', '/api/account/avatar', MULTIPART)).toBe(false)
    expect(routeStreamsItsBody('POST', '/api/account/avatar', 'application/json')).toBe(false)
  })

  test('a file sent to a chat streams its body; a message to it is awaited', () => {
    expect(routeStreamsItsBody('POST', '/api/ai/chat/attachments', MULTIPART)).toBe(true)
    expect(routeStreamsItsBody('POST', '/api/ai/chat', MULTIPART)).toBe(false)
    expect(routeStreamsItsBody('GET', '/api/ai/chat/attachments/a1', MULTIPART)).toBe(false)
  })

  test('a form answer sent as JSON or url-encoded is awaited before its turn', () => {
    expect(
      routeStreamsItsBody('POST', '/api/forms/press-kit/submissions', 'application/json')
    ).toBe(false)
    const urlEncoded = 'application/x-www-form-urlencoded'
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/submissions', urlEncoded)).toBe(false)
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/submissions', undefined)).toBe(false)
  })

  test('other routes, and other methods on the form routes, are awaited', () => {
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/unlock', MULTIPART)).toBe(false)
    expect(routeStreamsItsBody('GET', '/api/forms/press-kit/submissions', MULTIPART)).toBe(false)
    expect(routeStreamsItsBody('POST', '/api/tables/1/records', MULTIPART)).toBe(false)
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/submissions/x', MULTIPART)).toBe(false)
  })

  test('reads the multipart type as the form route does: any case, a quoted boundary', () => {
    const shouted = 'Multipart/Form-Data; Boundary="press"'
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/submissions', shouted)).toBe(true)
    // No boundary: the route reads the body whole, so it is awaited.
    const bare = 'multipart/form-data'
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/submissions', bare)).toBe(false)
    const mixed = 'multipart/mixed; boundary=press'
    expect(routeStreamsItsBody('POST', '/api/forms/press-kit/submissions', mixed)).toBe(false)
  })
})

/** An app with no forms: the form routes are registered whatever forms it declares. */
const NO_FORMS = { name: 'press-office' } as unknown as App

/** Renderers no route here is ever called with. */
const UNUSED_RENDERERS = {} as unknown as FormRenderers

/** The form router's routes: method, path template, and whether its handler spools its body. */
const formRoutes = (): readonly { method: string; path: string; spools: boolean }[] =>
  chainFormRoutes(new Hono(), NO_FORMS, UNUSED_RENDERERS, {}).routes.map((route) => ({
    method: route.method,
    path: route.path,
    spools: spoolsItsFormBody(route.handler),
  }))

/** A path of the route template `path`, each parameter given a value. */
const concrete = (path: string): string => path.replaceAll(/:[^/]+/g, 'press-kit')

/**
 * For a request of `method` to `path`: what the admission line predicts from
 * the path Hono hands it (`c.req.path`), and whether Hono's own router then
 * reaches a form route that spools its body.
 */
const predictedAndRouted = async (
  method: string,
  path: string
): Promise<{ readonly predicted: boolean; readonly routed: boolean }> => {
  const seen = { predicted: false }
  const probe = new Hono().use('*', async (c, next) => {
    seen.predicted = routeStreamsItsBody(c.req.method, c.req.path, MULTIPART)
    await next()
  })
  formRoutes()
    .filter((route) => route.spools)
    .forEach((route) => probe.on(route.method, route.path, (c) => c.text('spools')))
  const answer = await probe.request(`http://press.test${path}`, { method })
  return { predicted: seen.predicted, routed: answer.status === 200 }
}

describe('routeStreamsItsBody against the form router', () => {
  test('names every form route that spools its body, and no other form route', () => {
    const routes = formRoutes()
    // A floor, so a router read wrongly cannot pass on an empty census.
    expect(routes.filter((route) => route.spools).length).toBeGreaterThanOrEqual(6)
    const misjudged = routes
      .filter(
        (route) =>
          routeStreamsItsBody(route.method, concrete(route.path), MULTIPART) !== route.spools
      )
      .map((route) => `${route.method} ${route.path}`)
    expect(misjudged).toEqual([])
  })

  test('agrees with the router on paths a client may bend', async () => {
    const bent = [
      ['POST', '/api/forms/press-kit/submissions/'],
      ['POST', '/api/forms//submissions'],
      ['POST', '//api/forms/press-kit/submissions'],
      ['POST', '/API/forms/press-kit/submissions'],
      ['POST', '/api/forms/press%2Fkit/submissions'],
      ['POST', '/api/%66orms/press-kit/submissions'],
      ['POST', '/api/forms/press-kit/autosave'],
      ['PATCH', '/api/forms/press-kit/autosave'],
      ['PUT', '/api/forms/press-kit/drafts'],
      ['HEAD', '/api/forms/press-kit/submissions'],
      ['OPTIONS', '/api/forms/press-kit/submissions'],
      ['POST', '/api/forms/press-kit/steps/two/keep'],
    ] as const
    const disagreements = await Promise.all(
      bent.map(async ([method, path]) => {
        const { predicted, routed } = await predictedAndRouted(method, path)
        return routed === predicted ? undefined : `${method} ${path}`
      })
    )
    expect(disagreements.filter((entry) => entry !== undefined)).toEqual([])
  })
})
