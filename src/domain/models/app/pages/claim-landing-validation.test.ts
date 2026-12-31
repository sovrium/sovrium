/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDomainClaimLanding } from './claim-landing-validation'

describe('validateDomainClaimLanding', () => {
  const claim = { domains: [{ domain: 'atelier-marceau.example', role: 'member' }] }
  const choosePage = {
    path: '/account/choose-password',
    components: [{ type: 'form', action: { type: 'auth', method: 'setNewPassword' } }],
  }

  test('accepts an app without a claim, and a claim with a page choosing the password', () => {
    expect(validateDomainClaimLanding({ pages: [{ path: '/' }] })).toBe(true)
    expect(validateDomainClaimLanding({ auth: claim, pages: [choosePage] })).toBe(true)
  })

  test('refuses a claim with no page drawing setNewPassword, naming the domain and the form', () => {
    const verdict = validateDomainClaimLanding({ auth: claim, pages: [{ path: '/' }] })
    expect(verdict).toContain('atelier-marceau.example')
    expect(verdict).toContain('setNewPassword')
  })
})
