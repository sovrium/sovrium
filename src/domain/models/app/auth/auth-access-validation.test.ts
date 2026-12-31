/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAuthAccessReferences } from './auth-access-validation'

const withRequirement = (required: object, extra: object = {}) => ({
  auth: { twoFactor: { required }, ...extra },
  pages: [{ path: '/' }, { path: '/security' }],
})

describe('validateAuthAccessReferences: auth.twoFactor.required', () => {
  test('accepts a declared enrolment page and known roles', () => {
    expect(validateAuthAccessReferences(withRequirement({ enrolPage: '/security' }))).toBe(true)
    expect(
      validateAuthAccessReferences(
        withRequirement(
          { enrolPage: '/security', roles: ['admin', 'operator', 'bookkeeper'] },
          { roles: [{ name: 'bookkeeper' }] }
        )
      )
    ).toBe(true)
  })

  test('refuses an enrolment page the app does not declare, naming it', () => {
    const verdict = validateAuthAccessReferences(
      withRequirement({ enrolPage: '/account/two-step' })
    )
    expect(verdict).toContain('/account/two-step')
    expect(verdict).toContain('enrolPage')
  })

  test('accepts a page declared under a per-language path', () => {
    expect(
      validateAuthAccessReferences({
        auth: { twoFactor: { required: { enrolPage: '/securite' } } },
        pages: [{ path: { en: '/security', fr: '/securite' } }],
      })
    ).toBe(true)
  })

  test('refuses a role the app does not have, naming it', () => {
    const verdict = validateAuthAccessReferences(
      withRequirement({ enrolPage: '/security', roles: ['bookkeeper'] })
    )
    expect(verdict).toContain('bookkeeper')
  })

  test('ignores an app without the requirement', () => {
    expect(validateAuthAccessReferences({ auth: { twoFactor: true } })).toBe(true)
    expect(validateAuthAccessReferences({})).toBe(true)
  })
})

const claiming = (role: string) => ({
  auth: {
    roles: [{ name: 'contributor', level: 30 }],
    domains: [{ domain: 'atelier-marceau.example', role }],
  },
})

describe('validateAuthAccessReferences: auth.domains', () => {
  test('accepts a declared or built-in role without administration', () => {
    expect(validateAuthAccessReferences(claiming('contributor'))).toBe(true)
    expect(validateAuthAccessReferences(claiming('member'))).toBe(true)
  })

  test('refuses an administrator role, naming the role and the domain', () => {
    for (const role of ['admin', 'operator', 'admin-viewer']) {
      const verdict = validateAuthAccessReferences(claiming(role))
      expect(verdict, role).toContain(role)
      expect(verdict, role).toContain('atelier-marceau.example')
    }
  })

  test('refuses an unknown role, naming the role and the domain', () => {
    const verdict = validateAuthAccessReferences(claiming('bookkeeper'))
    expect(verdict).toContain('bookkeeper')
    expect(verdict).toContain('atelier-marceau.example')
  })

  test('refuses the app top role under another name', () => {
    const verdict = validateAuthAccessReferences({
      auth: {
        roles: [{ name: 'engineer', level: 90 }],
        domains: [{ domain: 'atelier-marceau.example', role: 'engineer' }],
      },
    })
    expect(verdict).toContain('engineer')
  })
})

describe('validateAuthAccessReferences: auth.networkAccess', () => {
  test('accepts built-in, admin-tier and declared roles', () => {
    expect(
      validateAuthAccessReferences({
        auth: {
          roles: [{ name: 'accountant' }],
          networkAccess: [{ roles: ['admin', 'operator', 'accountant'] }, {}],
        },
      })
    ).toBe(true)
  })

  test('refuses a role the app does not have, naming it', () => {
    const verdict = validateAuthAccessReferences({
      auth: { networkAccess: [{ roles: ['bookkeeper'] }] },
    })
    expect(verdict).toContain('bookkeeper')
    expect(verdict).toContain('networkAccess')
  })
})
