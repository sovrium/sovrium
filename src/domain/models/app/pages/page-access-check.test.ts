/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { checkPageAccess, isListablePage, withReturnPath } from './page-access-check'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { PageAccess } from '@/domain/models/app/pages/access'

const baseApp: App = { name: 'test-app' } as App

const appWithAuth: App = {
  ...baseApp,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as App

const appWithRoles: App = {
  ...baseApp,
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'editor' }],
  },
} as App

const memberSession: SessionInfo = { userId: 'user-1', role: 'member' }
const adminSession: SessionInfo = { userId: 'admin-1', role: 'admin' }
const editorSession: SessionInfo = { userId: 'editor-1', role: 'editor' }

describe('checkPageAccess', () => {
  test('allows access when no access restriction is set', () => {
    expect(checkPageAccess(undefined, baseApp)).toEqual({ allowed: true })
  })

  test('allows access when access is "all"', () => {
    expect(checkPageAccess('all', baseApp)).toEqual({ allowed: true })
  })

  test('denies with error when "authenticated" but auth not configured', () => {
    const result = checkPageAccess('authenticated', baseApp)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.action).toBe('error')
    }
  })

  test('denies unauthenticated visitors when access is "authenticated"', () => {
    const result = checkPageAccess('authenticated', appWithAuth)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.action).toBe('not-found')
    }
  })

  test('allows authenticated user when access is "authenticated"', () => {
    const result = checkPageAccess('authenticated', appWithAuth, memberSession)
    expect(result).toEqual({ allowed: true })
  })

  test('denies with error for unknown roles', () => {
    const result = checkPageAccess(['nonexistent'], appWithAuth)
    expect(result.allowed).toBe(false)
    if (!result.allowed && result.action === 'error') {
      expect(result.message).toContain('nonexistent')
    }
  })

  test('denies unauthenticated visitors for valid role-based access', () => {
    const result = checkPageAccess(['admin'], appWithAuth)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.action).toBe('not-found')
    }
  })

  test('allows user with matching role', () => {
    const result = checkPageAccess(['admin'], appWithAuth, adminSession)
    expect(result).toEqual({ allowed: true })
  })

  test('denies user with non-matching role', () => {
    const result = checkPageAccess(['admin'], appWithAuth, memberSession)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.action).toBe('not-found')
    }
  })

  test('allows user with custom role defined in app config', () => {
    const result = checkPageAccess(['editor'], appWithRoles, editorSession)
    expect(result).toEqual({ allowed: true })
  })

  test('allows unrestricted global admin on a role-gated page despite non-matching role (US-AUTH-ROLE-LANDING-ON-SUCCESS)', () => {
    const unrestrictedAdmin: SessionInfo = {
      userId: 'admin-2',
      role: 'admin',
      isUnrestricted: true,
    }
    const result = checkPageAccess(['editor'], appWithRoles, unrestrictedAdmin)
    expect(result).toEqual({ allowed: true })
  })

  test('accepts custom roles defined in app config', () => {
    const result = checkPageAccess(['editor'], appWithRoles)
    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.action).toBe('not-found')
    }
  })

  test('redirects when redirectTo is set in extended format', () => {
    const result = checkPageAccess({ require: 'authenticated', redirectTo: '/login' }, appWithAuth)
    expect(result.allowed).toBe(false)
    if (!result.allowed && result.action === 'redirect') {
      expect(result.url).toBe('/login')
    }
  })

  test('handles role array in extended format', () => {
    const result = checkPageAccess({ require: ['admin'], redirectTo: '/forbidden' }, appWithAuth)
    expect(result.allowed).toBe(false)
    if (!result.allowed && result.action === 'redirect') {
      expect(result.url).toBe('/forbidden')
    }
  })

  test('answers a signed-in caller without the role with not-found, never the redirect', () => {
    const result = checkPageAccess(
      { require: ['admin'], redirectTo: '/sign-in' },
      appWithAuth,
      memberSession,
      '/operator/waitlist'
    )
    expect(result).toEqual({ allowed: false, action: 'not-found' })
  })

  test('still redirects an anonymous visitor when redirectTo is set on a role page', () => {
    const result = checkPageAccess(
      { require: ['admin'], redirectTo: '/sign-in' },
      appWithAuth,
      undefined,
      '/operator/waitlist'
    )
    expect(result).toEqual({
      allowed: false,
      action: 'redirect',
      url: '/sign-in?redirect=%2Foperator%2Fwaitlist',
    })
  })

  test('allows authenticated user with redirectTo (does not redirect)', () => {
    const result = checkPageAccess(
      { require: 'authenticated', redirectTo: '/login' },
      appWithAuth,
      memberSession
    )
    expect(result).toEqual({ allowed: true })
  })

  describe('the ?redirect= return path built from currentPath', () => {
    test('appends ?redirect=<encoded path> when currentPath is provided', () => {
      const result = checkPageAccess(
        { require: 'authenticated', redirectTo: '/login' },
        appWithAuth,
        undefined,
        '/portal'
      )
      expect(result.allowed).toBe(false)
      if (!result.allowed && result.action === 'redirect') {
        expect(result.url).toBe('/login?redirect=%2Fportal')
      }
    })

    test('encodes special characters in currentPath', () => {
      const result = checkPageAccess(
        { require: 'authenticated', redirectTo: '/login' },
        appWithAuth,
        undefined,
        '/portal/clients/c 1'
      )
      expect(result.allowed).toBe(false)
      if (!result.allowed && result.action === 'redirect') {
        expect(result.url).toBe('/login?redirect=%2Fportal%2Fclients%2Fc%201')
      }
    })

    test('uses & separator when redirectTo already contains ?', () => {
      const result = checkPageAccess(
        { require: 'authenticated', redirectTo: '/login?next=home' },
        appWithAuth,
        undefined,
        '/portal'
      )
      expect(result.allowed).toBe(false)
      if (!result.allowed && result.action === 'redirect') {
        expect(result.url).toBe('/login?next=home&redirect=%2Fportal')
      }
    })

    test('skips ?redirect= when currentPath equals redirectTo (avoids self-loop)', () => {
      const result = checkPageAccess(
        { require: 'authenticated', redirectTo: '/login' },
        appWithAuth,
        undefined,
        '/login'
      )
      expect(result.allowed).toBe(false)
      if (!result.allowed && result.action === 'redirect') {
        expect(result.url).toBe('/login')
      }
    })

    test('omits ?redirect= when currentPath is undefined (legacy behavior)', () => {
      const result = checkPageAccess(
        { require: 'authenticated', redirectTo: '/login' },
        appWithAuth,
        undefined,
        undefined
      )
      expect(result.allowed).toBe(false)
      if (!result.allowed && result.action === 'redirect') {
        expect(result.url).toBe('/login')
      }
    })

    test('does not inject ?redirect= for not-found denials (no redirectTo configured)', () => {
      // Role-based access without redirectTo should still 404, not redirect
      const result = checkPageAccess(['admin'], appWithAuth, undefined, '/admin')
      expect(result.allowed).toBe(false)
      if (!result.allowed) {
        expect(result.action).toBe('not-found')
      }
    })
  })

  describe('group-based access (US-AUTH-GROUPS-004)', () => {
    const appWithGroups: App = {
      ...baseApp,
      auth: {
        strategies: [{ type: 'emailAndPassword' }],
        groups: [{ name: 'marketing' }, { name: 'executives' }],
      },
    } as App

    const marketingSession: SessionInfo = {
      userId: 'mark-1',
      role: 'member',
      groups: ['marketing'],
    }

    test('allows a user who belongs to the referenced group', () => {
      const result = checkPageAccess(['group:marketing'], appWithGroups, marketingSession)
      expect(result).toEqual({ allowed: true })
    })

    test('denies a user who does not belong to the referenced group', () => {
      const result = checkPageAccess(['group:executives'], appWithGroups, marketingSession)
      expect(result.allowed).toBe(false)
      if (!result.allowed) {
        expect(result.action).toBe('not-found')
      }
    })

    test('denies a user with no group memberships', () => {
      const result = checkPageAccess(['group:marketing'], appWithGroups, memberSession)
      expect(result.allowed).toBe(false)
      if (!result.allowed) {
        expect(result.action).toBe('not-found')
      }
    })

    test('grants access via role even without group membership (most-permissive-wins)', () => {
      const result = checkPageAccess(['admin', 'group:marketing'], appWithGroups, adminSession)
      expect(result).toEqual({ allowed: true })
    })

    test('grants access via group even without a matching role', () => {
      const result = checkPageAccess(['admin', 'group:marketing'], appWithGroups, marketingSession)
      expect(result).toEqual({ allowed: true })
    })

    test('denies with error when a group reference is undefined', () => {
      const result = checkPageAccess(['group:nonexistent'], appWithGroups, marketingSession)
      expect(result.allowed).toBe(false)
      if (!result.allowed && result.action === 'error') {
        expect(result.message).toContain('group:nonexistent')
      }
    })

    test('reports the group error before role validation', () => {
      const result = checkPageAccess(['group:ghost', 'badrole'], appWithGroups)
      expect(result.allowed).toBe(false)
      if (!result.allowed && result.action === 'error') {
        expect(result.message).toContain('undefined group(s)')
      }
    })
  })
})

describe('withReturnPath', () => {
  test('names the address asked for as the redirect return path', () => {
    expect(withReturnPath('/sign-in', '/forms/record-delivery')).toBe(
      '/sign-in?redirect=%2Fforms%2Frecord-delivery'
    )
    expect(withReturnPath('/sign-in?next=1', '/a')).toBe('/sign-in?next=1&redirect=%2Fa')
  })

  test('adds nothing for the sign-in page itself or no address', () => {
    expect(withReturnPath('/sign-in', '/sign-in')).toBe('/sign-in')
    expect(withReturnPath('/sign-in', undefined)).toBe('/sign-in')
  })
})

/** A signed-in member reading with this address, confirmed or not. */
const reader = (email: string, emailVerified: boolean): SessionInfo => ({
  userId: 'u1',
  role: 'member',
  email,
  emailVerified,
})

describe('checkPageAccess with email domains', () => {
  const access = {
    require: 'authenticated' as const,
    emailDomains: ['atelier-marceau.example'],
    redirectTo: '/sign-in',
  }
  const domainApp = {
    name: 'intranet',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
  } as App

  test('admits a confirmed address of a listed domain, in any letter case', () => {
    expect(
      checkPageAccess(access, domainApp, reader('Ines@Atelier-Marceau.EXAMPLE', true))
    ).toEqual({
      allowed: true,
    })
  })

  test('answers another domain, a subdomain or an unconfirmed address as not found', () => {
    for (const session of [
      reader('paul@other.example', true),
      reader('lea@paris.atelier-marceau.example', true),
      reader('mallory@atelier-marceau.example', false),
    ]) {
      expect(checkPageAccess(access, domainApp, session)).toEqual({
        allowed: false,
        action: 'not-found',
      })
    }
  })

  test('still sends a signed-out visitor to sign in', () => {
    expect(checkPageAccess(access, domainApp, undefined, '/team')).toEqual({
      allowed: false,
      action: 'redirect',
      url: '/sign-in?redirect=%2Fteam',
    })
  })
})

/** A declared page at `path`, behind `access` when one is given. */
const listedPage = (path: string, access?: PageAccess) => ({
  name: path,
  path,
  ...(access ? { access } : {}),
})

describe('which pages a page list may name to a reader', () => {
  // The judgement the palette and every engine-built page list read.
  test('only a page the reader is served, at an address that opens one page', () => {
    const app = { name: 'harbour-press' } as unknown as App
    expect(isListablePage(listedPage('/archive'), app, undefined)).toBe(true)
    expect(
      isListablePage(
        listedPage('/press-kit', { require: 'all', password: '$env.PRESS' }),
        app,
        undefined
      )
    ).toBe(false)
    expect(isListablePage(listedPage('/files/*'), app, undefined)).toBe(false)
    expect(isListablePage(listedPage('/stories/:slug'), app, undefined)).toBe(false)
    expect(isListablePage(listedPage('/members', 'authenticated'), app, undefined)).toBe(false)
  })
})
