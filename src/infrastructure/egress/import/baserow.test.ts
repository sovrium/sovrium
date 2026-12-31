/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { baserowTarget, parseBaserowAddress } from './baserow'

describe('parseBaserowAddress', () => {
  test('reads a Cloud or self-hosted instance and a database id', () => {
    expect(parseBaserowAddress('https://api.baserow.io#598437')).toEqual({
      ok: true,
      address: { baseUrl: 'https://api.baserow.io', databaseId: '598437' },
    })
    expect(parseBaserowAddress('https://tools.example.com/baserow/#12')).toEqual({
      ok: true,
      address: { baseUrl: 'https://tools.example.com/baserow', databaseId: '12' },
    })
    expect(parseBaserowAddress('http://127.0.0.1:8080#3')).toMatchObject({ ok: true })
  })

  test('refuses plain http off loopback, credentials, a query, or no database id', () => {
    expect(parseBaserowAddress('http://baserow.example.com#3')).toMatchObject({ ok: false })
    const secret = parseBaserowAddress('https://me:pw@baserow.example.com#3')
    expect(secret).toMatchObject({ ok: false })
    expect(JSON.stringify(secret)).not.toContain('pw@')
    expect(parseBaserowAddress('https://baserow.example.com?x=1#3')).toMatchObject({ ok: false })
    expect(parseBaserowAddress('https://baserow.example.com')).toMatchObject({ ok: false })
  })
})

describe('baserowTarget', () => {
  test('sends the database token as Baserow expects it, to the named instance', () => {
    expect(baserowTarget('tok', 'https://baserow.example.com#3')).toMatchObject({
      tool: 'baserow',
      realBaseUrl: 'https://baserow.example.com',
      headers: { authorization: 'Token tok' },
    })
  })
})
