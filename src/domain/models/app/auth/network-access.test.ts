/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthNetworkAccessSchema } from './network-access'

const decode = Schema.decodeUnknownSync(AuthNetworkAccessSchema)

describe('AuthNetworkAccessSchema', () => {
  test('accepts a rule per role and surface', () => {
    const rules = [
      {
        roles: ['admin'],
        surfaces: ['console', 'api'],
        allow: ['203.0.113.0/24', '2001:db8:42::/48'],
      },
      { allow: ['198.51.100.7'] },
    ] as const
    expect(decode(rules)).toEqual(rules)
  })

  test('refuses a network that is not an address or a range, naming it', () => {
    for (const network of ['203.0.113.0/33', 'office-lan', '203.0.113.7/24', '10.0.0']) {
      expect(() => decode([{ allow: [network] }]), network).toThrow(
        new RegExp(`"${network.replaceAll('.', '\\.')}" is not a network`)
      )
    }
  })

  test('refuses an empty allow, roles or surfaces list, and an empty rule list', () => {
    expect(() => decode([{ allow: [] }])).toThrow(/allow is empty/)
    expect(() => decode([{ allow: ['203.0.113.0/24'], roles: [] }])).toThrow(/roles is empty/)
    expect(() => decode([{ allow: ['203.0.113.0/24'], surfaces: [] }])).toThrow(/surfaces is empty/)
    expect(() => decode([])).toThrow(/networkAccess is empty/)
  })

  test('refuses an unknown surface and a surface named twice', () => {
    expect(() => decode([{ allow: ['203.0.113.0/24'], surfaces: ['admin'] }])).toThrow()
    expect(() => decode([{ allow: ['203.0.113.0/24'], surfaces: ['api', 'api'] }])).toThrow(
      /same surface twice/
    )
  })

  test('refuses a rule without allow', () => {
    expect(() => decode([{ roles: ['admin'] }])).toThrow()
  })
})
