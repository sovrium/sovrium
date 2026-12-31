/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { n8nTarget, parseN8nAddress, refuseN8nSource } from './n8n'

describe('parseN8nAddress', () => {
  test('reads an n8n Cloud or self-hosted instance, with or without its scheme', () => {
    expect(parseN8nAddress('https://acme.app.n8n.cloud')).toEqual({
      ok: true,
      baseUrl: 'https://acme.app.n8n.cloud',
    })
    expect(parseN8nAddress('acme.app.n8n.cloud')).toEqual({
      ok: true,
      baseUrl: 'https://acme.app.n8n.cloud',
    })
    expect(parseN8nAddress('https://tools.example.com/n8n/api/v1/')).toEqual({
      ok: true,
      baseUrl: 'https://tools.example.com/n8n',
    })
    expect(parseN8nAddress('http://127.0.0.1:5678')).toEqual({
      ok: true,
      baseUrl: 'http://127.0.0.1:5678',
    })
  })

  test('refuses plain http off loopback, credentials, a query and private hosts, never echoing them', () => {
    expect(parseN8nAddress('http://n8n.example.com')).toMatchObject({ ok: false })
    const secret = parseN8nAddress('https://me:pw@n8n.example.com')
    expect(secret).toMatchObject({ ok: false })
    expect(JSON.stringify(secret)).not.toContain('pw@')
    const query = parseN8nAddress('https://n8n.example.com?token=s3cret')
    expect(query).toMatchObject({ ok: false })
    expect(JSON.stringify(query)).not.toContain('s3cret')
    expect(parseN8nAddress('https://169.254.169.254')).toMatchObject({ ok: false })
    expect(parseN8nAddress('https://10.0.0.5')).toMatchObject({ ok: false })
    expect(parseN8nAddress('')).toMatchObject({ ok: false })
    expect(refuseN8nSource('ftp://n8n.example.com')).toContain('https')
    expect(refuseN8nSource('https://n8n.example.com')).toBeUndefined()
  })
})

describe('n8nTarget', () => {
  test('sends the API key in the X-N8N-API-KEY header, to the named instance', () => {
    expect(n8nTarget('key', 'https://n8n.example.com')).toMatchObject({
      tool: 'n8n',
      realBaseUrl: 'https://n8n.example.com',
      headers: { 'x-n8n-api-key': 'key' },
    })
  })
})
