/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `authMiddleware` skips the session lookup for a request that carries no
 * credential. Not observable over HTTP — such a request resolves no session
 * either way — so it is pinned here with a recording stand-in for Better Auth.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { authMiddleware, isPublicTableRecordReadRequest } from './auth'

const recordingAuth = () => {
  const calls: Headers[] = []
  return {
    calls,
    api: {
      getSession: async (options: { readonly headers: Headers }): Promise<unknown> => {
        calls.push(options.headers)
        return null
      },
    },
  }
}

const serve = (auth: ReturnType<typeof recordingAuth>) =>
  new Hono()
    .use('*', authMiddleware(auth))
    .get('/probe', (c) => c.json({ hasSession: c.get('session' as never) !== undefined }))

describe('authMiddleware', () => {
  test('a request with no cookie, no authorization and no x-api-key triggers no lookup', async () => {
    const auth = recordingAuth()
    const response = await serve(auth).request('/probe')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ hasSession: false })
    expect(auth.calls).toHaveLength(0)
  })

  test('an empty credential header counts as no credential', async () => {
    const auth = recordingAuth()
    await serve(auth).request('/probe', { headers: { cookie: '' } })

    expect(auth.calls).toHaveLength(0)
  })

  test('a cookie that is not the session cookie triggers no lookup', async () => {
    const auth = recordingAuth()
    await serve(auth).request('/probe', { headers: { cookie: 'lang=fr; consent=1' } })

    expect(auth.calls).toHaveLength(0)
  })

  test.each([
    ['cookie', 'better-auth.session_token=abc'],
    ['cookie', 'lang=fr; __Secure-better-auth.session_token=abc'],
    ['authorization', 'Bearer abc'],
    ['x-api-key', 'sk_abc'],
  ])('a request carrying %p is looked up', async (name, value) => {
    const auth = recordingAuth()
    await serve(auth).request('/probe', { headers: { [name]: value } })

    expect(auth.calls).toHaveLength(1)
  })

  test('a lookup that resolves no session leaves the session undefined', async () => {
    const auth = recordingAuth()
    const response = await serve(auth).request('/probe', {
      headers: { cookie: 'better-auth.session_token=x' },
    })

    expect(await response.json()).toEqual({ hasSession: false })
  })
})

/** Ask the classifier under `method`: 200 when it reads the request as a public records read. */
const asks = (method: string, path: string) =>
  new Hono()
    .on(['GET', 'POST'], '*', (c) => {
      const read = isPublicTableRecordReadRequest(c)
      return c.json({ read }, read ? 200 : 409)
    })
    .request(path, { method })

describe('isPublicTableRecordReadRequest', () => {
  test('a HEAD on a records read is the read its GET is', async () => {
    for (const path of ['/api/tables/regattas/records', '/api/tables/regattas/records/1']) {
      expect(await (await asks('GET', path)).json()).toEqual({ read: true })
      // A HEAD answers no body: its status says whether it read as the GET
      expect((await asks('HEAD', path)).status).toBe(200)
    }
    for (const path of ['/api/tables/regattas/records/trash', '/api/tables/regattas/views']) {
      expect((await asks('HEAD', path)).status).toBe((await asks('GET', path)).status)
    }
  })

  test('a write is no read', async () => {
    expect(await (await asks('POST', '/api/tables/regattas/records')).json()).toEqual({
      read: false,
    })
  })
})
