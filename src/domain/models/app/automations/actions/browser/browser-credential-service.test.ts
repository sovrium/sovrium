/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  credentialHostsOf,
  credentialHostsOutside,
  credentialValueOf,
} from './browser-credential-service'

const portalAndId = {
  startUrl: 'https://portal.example.com/login',
  allowedHosts: ['portal.example.com', 'id.example.com'],
}

describe('credentialValueOf', () => {
  test('reads the short form and the long form alike', () => {
    expect(credentialValueOf('$env.PORTAL_PASSWORD')).toBe('$env.PORTAL_PASSWORD')
    expect(
      credentialValueOf({ value: '{{totp $env.PORTAL_TOTP}}', hosts: ['id.example.com'] })
    ).toBe('{{totp $env.PORTAL_TOTP}}')
  })
})

describe('credentialHostsOf', () => {
  test('a declared credential belongs to the hosts it lists', () => {
    expect(
      credentialHostsOf({ value: '$env.ID_PASSWORD', hosts: ['id.example.com'] }, portalAndId)
    ).toEqual(['id.example.com'])
  })

  test('the short form belongs to the entry the written-out start address matches', () => {
    expect(credentialHostsOf('$env.PORTAL_PASSWORD', portalAndId)).toEqual(['portal.example.com'])
  })

  test('the short form keeps every entry the start address matches, wildcards included', () => {
    expect(
      credentialHostsOf('$env.PORTAL_PASSWORD', {
        startUrl: 'https://portal.example.com/login',
        allowedHosts: ['*.example.com', 'portal.example.com', 'cdn.example.net'],
      })
    ).toEqual(['*.example.com', 'portal.example.com'])
  })

  test('with a templated start address, the short form belongs to the only entry', () => {
    expect(
      credentialHostsOf('$env.PORTAL_PASSWORD', {
        startUrl: 'https://{{trigger.data.host}}/login',
        allowedHosts: ['portal.example.com'],
      })
    ).toEqual(['portal.example.com'])
  })

  test('with a templated start address and several entries, the short form belongs to none', () => {
    expect(
      credentialHostsOf('$env.PORTAL_PASSWORD', {
        startUrl: 'https://{{trigger.data.host}}/login',
        allowedHosts: portalAndId.allowedHosts,
      })
    ).toEqual([])
  })
})

describe('credentialHostsOutside', () => {
  test('names each declared host no entry of allowedHosts matches', () => {
    expect(
      credentialHostsOutside(
        {
          portalEmail: '$env.PORTAL_EMAIL',
          portalPassword: {
            value: '$env.PORTAL_PASSWORD',
            hosts: ['id.example.com', 'partner.example.net'],
          },
        },
        portalAndId.allowedHosts
      )
    ).toEqual([{ credential: 'portalPassword', host: 'partner.example.net' }])
  })

  test('is empty when every declared host is allowed', () => {
    expect(
      credentialHostsOutside(
        { idPassword: { value: '$env.ID_PASSWORD', hosts: ['id.example.com'] } },
        ['*.example.com']
      )
    ).toEqual([])
  })
})
