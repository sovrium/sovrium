/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { authorizeGetOnly, isRefusedAuthorizeMethod } from './authorize-get-only'

describe('isRefusedAuthorizeMethod', () => {
  test('refuses a POST to the authorization address, in any spelling of it', () => {
    expect(isRefusedAuthorizeMethod('POST', '/api/auth/oauth2/authorize')).toBe(true)
    expect(isRefusedAuthorizeMethod('POST', '/api/auth/oauth2/authorize/')).toBe(true)
    expect(isRefusedAuthorizeMethod('POST', '/API/Auth/OAuth2/Authorize')).toBe(true)
    expect(isRefusedAuthorizeMethod('post', '/api/auth/oauth2/authorize')).toBe(true)
  })

  test('leaves GET, HEAD and OPTIONS, and every other address, alone', () => {
    expect(isRefusedAuthorizeMethod('GET', '/api/auth/oauth2/authorize')).toBe(false)
    expect(isRefusedAuthorizeMethod('HEAD', '/api/auth/oauth2/authorize')).toBe(false)
    expect(isRefusedAuthorizeMethod('OPTIONS', '/api/auth/oauth2/authorize')).toBe(false)
    expect(isRefusedAuthorizeMethod('POST', '/api/auth/oauth2/consent')).toBe(false)
    expect(isRefusedAuthorizeMethod('POST', '/api/auth/oauth2/authorize-extra')).toBe(false)
  })
})

describe('authorizeGetOnly', () => {
  const app = new Hono().use('*', authorizeGetOnly).all('*', (c) => c.text('reached'))

  test('answers a POST 405 naming GET, without reaching any route or redirecting', async () => {
    const response = await app.request('/api/auth/oauth2/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'client_id=c&redirect_uri=https%3A%2F%2Fclient.example%2Fcb',
    })
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET')
    expect(response.headers.get('location')).toBeNull()
  })

  test('lets a GET through', async () => {
    const response = await app.request('/api/auth/oauth2/authorize?client_id=c')
    expect(await response.text()).toBe('reached')
  })
})
