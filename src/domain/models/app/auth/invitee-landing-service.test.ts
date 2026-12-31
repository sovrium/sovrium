/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { inviteeAppLanding } from './invitee-landing-service'

describe('inviteeAppLanding', () => {
  test('a role that opens the console lands nowhere in the app', () => {
    expect(inviteeAppLanding('admin', {})).toBeUndefined()
  })

  test('any other role lands on the app root when no landing path is declared', () => {
    expect(inviteeAppLanding('member', {})).toBe('/')
    expect(inviteeAppLanding('viewer', { auth: {} })).toBe('/')
    expect(inviteeAppLanding(null, {})).toBe('/')
  })

  test('a declared landing path comes first', () => {
    expect(inviteeAppLanding('member', { auth: { landingPath: '/workspace' } })).toBe('/workspace')
    expect(inviteeAppLanding('admin', { auth: { landingPath: '/workspace' } })).toBeUndefined()
  })
})
