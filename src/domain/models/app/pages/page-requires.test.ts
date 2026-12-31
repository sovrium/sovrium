/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withBuiltInSignInPage } from '@/domain/models/app/pages/built-in-sign-in-page-service'
import { PAGE_CAPABILITIES } from '@/domain/models/app/pages/requires'
import {
  isCapabilityMet,
  pageRequirementsMet,
  passwordResetLandingPath,
  passwordResetRequestPath,
  prunePagesByRequirements,
} from './page-requires'
import type { App } from '@/domain/models/app'

const app = (partial: Readonly<Record<string, unknown>>): App =>
  ({ name: 'host', ...partial }) as unknown as App

/** An app with `auth`, one page drawing `components`, and `templates`. */
const withPages = (auth: unknown, components: unknown[], templates: unknown[] = []): App =>
  app({ auth, components: templates, pages: [{ name: 'p', path: '/p', components }] })

describe('isCapabilityMet', () => {
  test('every published capability has a predicate', () => {
    for (const capability of PAGE_CAPABILITIES) {
      expect(typeof isCapabilityMet(app({}), capability)).toBe('boolean')
    }
  })

  test('an app declaring nothing meets no capability', () => {
    for (const capability of PAGE_CAPABILITIES) {
      expect(isCapabilityMet(app({}), capability)).toBe(false)
    }
  })

  test('auth is met by any auth block', () => {
    expect(isCapabilityMet(app({ auth: { emailAndPassword: true } }), 'auth')).toBe(true)
  })

  test('auth.apiKeys needs the sub-block, not merely auth', () => {
    expect(isCapabilityMet(app({ auth: { emailAndPassword: true } }), 'auth.apiKeys')).toBe(false)
    expect(isCapabilityMet(app({ auth: { apiKeys: true } }), 'auth.apiKeys')).toBe(true)
  })

  // `apiKeys` is a plain `Schema.Boolean`, so `false` is a config an operator
  // can write, and it means the plugin is NOT mounted — every endpoint the
  // API-keys page calls answers 404. Serving the page to that instance would
  // paint controls whose own backend is absent, which is why the predicate
  // tests for `true` rather than for presence.
  test('an explicit false is not a capability', () => {
    expect(isCapabilityMet(app({ auth: { apiKeys: false } }), 'auth.apiKeys')).toBe(false)
    expect(isCapabilityMet(app({ auth: { twoFactor: false } }), 'auth.twoFactor')).toBe(false)
    // An options object still counts: `twoFactor` is `Boolean | Struct`, and
    // only the literal `false` says "off".
    expect(
      isCapabilityMet(app({ auth: { twoFactor: { issuer: 'Acme' } } }), 'auth.twoFactor')
    ).toBe(true)
  })

  test('auth.organizations is met only by an app serving customer organisations', () => {
    const served = app({ auth: { organizations: { sharedTables: ['plans'] } } })
    expect(isCapabilityMet(served, 'auth.organizations')).toBe(true)
    expect(isCapabilityMet(app({ auth: { apiKeys: true } }), 'auth.organizations')).toBe(false)
  })

  test('a declared-but-empty collection counts as absent', () => {
    expect(isCapabilityMet(app({ tables: [] }), 'tables')).toBe(false)
    expect(isCapabilityMet(app({ tables: [{ name: 'contacts' }] }), 'tables')).toBe(true)
  })

  test('the sign-in page the engine adds is not a page the app declares', () => {
    const auth = { strategies: [{ type: 'emailAndPassword' }] }
    const running = withBuiltInSignInPage(app({ auth }), (key) => key)
    expect(running.pages).toHaveLength(1)
    expect(isCapabilityMet(running, 'pages')).toBe(false)
    const declared = app({ auth, pages: [{ name: 'home', path: '/', components: [] }] })
    const runningDeclared = withBuiltInSignInPage(declared, (key) => key)
    expect(isCapabilityMet(runningDeclared, 'pages')).toBe(true)
  })

  test('the sign-in ways are met only by the strategy or block that offers them', () => {
    const configured = app({
      auth: {
        strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
        passkeys: true,
        sso: [{ id: 'okta' }],
      },
    })
    expect(isCapabilityMet(configured, 'auth.magicLink')).toBe(true)
    expect(isCapabilityMet(configured, 'auth.passkeys')).toBe(true)
    expect(isCapabilityMet(configured, 'auth.sso')).toBe(true)
    expect(isCapabilityMet(configured, 'auth.oauth')).toBe(false)
    expect(isCapabilityMet(app({ auth: { passkeys: false } }), 'auth.passkeys')).toBe(false)
  })

  test('sign-up is closed by default and opened only by an explicit true', () => {
    expect(isCapabilityMet(app({ auth: { strategies: [] } }), 'auth.signUp')).toBe(false)
    expect(isCapabilityMet(app({ auth: { allowSignUp: false } }), 'auth.signUp')).toBe(false)
    expect(isCapabilityMet(app({ auth: { allowSignUp: true } }), 'auth.signUp')).toBe(true)
  })

  test('a password reset is offered only when a page draws the reset request form', () => {
    const resetForm = { type: 'form', action: { type: 'auth', method: 'resetPassword' } }
    const password = { strategies: [{ type: 'emailAndPassword' }] }
    expect(isCapabilityMet(withPages(password, []), 'auth.passwordReset')).toBe(false)
    expect(isCapabilityMet(withPages(password, [resetForm]), 'auth.passwordReset')).toBe(true)
    // Placed through a named template, the way an installed block places it
    expect(
      isCapabilityMet(
        withPages(
          password,
          [{ component: 'reset-request' }],
          [{ name: 'reset-request', type: 'container', children: [resetForm] }]
        ),
        'auth.passwordReset'
      )
    ).toBe(true)
    // A declared template no page places draws nothing
    expect(
      isCapabilityMet(
        withPages(
          password,
          [],
          [{ name: 'reset-request', type: 'container', children: [resetForm] }]
        ),
        'auth.passwordReset'
      )
    ).toBe(false)
    // Another auth form is not the reset request
    expect(
      isCapabilityMet(
        withPages(password, [{ type: 'form', action: { type: 'auth', method: 'login' } }]),
        'auth.passwordReset'
      )
    ).toBe(false)
    // No password to reset without the email-and-password strategy
    expect(
      isCapabilityMet(
        withPages({ strategies: [{ type: 'magicLink' }] }, [resetForm]),
        'auth.passwordReset'
      )
    ).toBe(false)
  })

  test('analytics is a block, so its presence alone is the capability', () => {
    expect(isCapabilityMet(app({ analytics: { enabled: true } }), 'analytics')).toBe(true)
  })

  test('analytics.full holds only where analytics is declared with profile: full', () => {
    expect(isCapabilityMet(app({ analytics: { profile: 'full' } }), 'analytics.full')).toBe(true)
    expect(
      isCapabilityMet(app({ analytics: { profile: 'full', retentionDays: 30 } }), 'analytics.full')
    ).toBe(true)
    // The default profile, written out or left unset, does not
    expect(
      isCapabilityMet(app({ analytics: { profile: 'audience-only' } }), 'analytics.full')
    ).toBe(false)
    expect(isCapabilityMet(app({ analytics: true }), 'analytics.full')).toBe(false)
    expect(isCapabilityMet(app({ analytics: { retentionDays: 30 } }), 'analytics.full')).toBe(false)
    // Nor does an app whose analytics is off or absent
    expect(isCapabilityMet(app({ analytics: false }), 'analytics.full')).toBe(false)
    expect(isCapabilityMet(app({}), 'analytics.full')).toBe(false)
  })

  test('scope tables, asked of the whole app, hold when at least one table is scoped', () => {
    const scoped = app({ auth: { scopeTables: ['projects'] } })
    expect(isCapabilityMet(scoped, 'auth.scopeTables')).toBe(true)
    expect(isCapabilityMet(app({ auth: {} }), 'auth.scopeTables')).toBe(false)
  })

  test('scope tables, asked of one table, hold only for a table the app scopes', () => {
    const scoped = app({
      auth: { scopeTables: ['projects'] },
      tables: [{ name: 'projects' }, { name: 'suppliers' }],
    })
    expect(isCapabilityMet(scoped, 'auth.scopeTables', { table: 'projects' })).toBe(true)
    // A plain table of the same app: the app scopes something, but not this
    expect(isCapabilityMet(scoped, 'auth.scopeTables', { table: 'suppliers' })).toBe(false)
    // A name the app does not declare at all is never a scope table
    expect(isCapabilityMet(scoped, 'auth.scopeTables', { table: 'invoices' })).toBe(false)
    expect(isCapabilityMet(app({}), 'auth.scopeTables', { table: 'projects' })).toBe(false)
  })

  test('every other capability is a fact about the app, whatever table is named', () => {
    const host = app({ tables: [{ name: 'projects' }], auth: { apiKeys: true } })
    for (const capability of PAGE_CAPABILITIES) {
      if (capability === 'auth.scopeTables') continue
      expect(isCapabilityMet(host, capability, { table: 'projects' })).toBe(
        isCapabilityMet(host, capability)
      )
    }
  })

  test('decisions, signing flows, pages and component templates are met by a non-empty list', () => {
    for (const key of ['decisions', 'signatures', 'pages', 'components'] as const) {
      expect(isCapabilityMet(app({ [key]: [] }), key)).toBe(false)
      expect(isCapabilityMet(app({ [key]: [{ name: 'one' }] }), key)).toBe(true)
    }
  })

  // A font, a picture or a data file is an asset but renders nothing to
  // preview, so a template surface over them would list nothing.
  test('assets.templates counts only the asset kinds a template is read from', () => {
    const fontsAndData = app({
      assets: [{ path: 'fonts/inter.woff2' }, { path: 'data/sample.json' }],
    })
    expect(isCapabilityMet(fontsAndData, 'assets.templates')).toBe(false)
    expect(
      isCapabilityMet(app({ assets: [{ path: 'templates/invoice.html' }] }), 'assets.templates')
    ).toBe(true)
    expect(
      isCapabilityMet(
        app({ assets: [{ path: 'templates/quote', kind: 'docx' }] }),
        'assets.templates'
      )
    ).toBe(true)
  })

  // Tokens alone are a theme, not an identity: the brand is the charter half.
  test('design.brand is met by the identity half of design, never by tokens alone', () => {
    expect(
      isCapabilityMet(app({ design: { colors: { primary: '#0f172a' } } }), 'design.brand')
    ).toBe(false)
    for (const key of ['logo', 'colorRoles', 'imagery', 'principles', 'zones']) {
      expect(isCapabilityMet(app({ design: { [key]: {} } }), 'design.brand')).toBe(true)
    }
  })

  test('design.voice is met only by a declared voice', () => {
    expect(isCapabilityMet(app({ design: { logo: {} } }), 'design.voice')).toBe(false)
    expect(isCapabilityMet(app({ design: { voice: {} } }), 'design.voice')).toBe(true)
  })

  // `requires` is AND; this is the one capability that reads as ANY.
  test('data is met by any one of tables, forms or buckets', () => {
    expect(isCapabilityMet(app({ auth: {}, links: [{ slug: 'x' }] }), 'data')).toBe(false)
    for (const key of ['tables', 'forms', 'buckets']) {
      expect(isCapabilityMet(app({ [key]: [{ name: 'one' }] }), 'data')).toBe(true)
    }
    expect(isCapabilityMet(app({ tables: [], forms: [], buckets: [] }), 'data')).toBe(false)
  })
})

describe('pageRequirementsMet', () => {
  test('a page requiring nothing is always served', () => {
    expect(pageRequirementsMet(app({}), undefined)).toBe(true)
  })

  test('all declared capabilities must hold', () => {
    const host = app({ auth: { apiKeys: true }, tables: [{ name: 'contacts' }] })
    expect(pageRequirementsMet(host, ['auth.apiKeys', 'tables'])).toBe(true)
    expect(pageRequirementsMet(host, ['auth.apiKeys', 'buckets'])).toBe(false)
  })

  test('one unmet capability is enough to withhold the page', () => {
    expect(pageRequirementsMet(app({ auth: {} }), ['auth.apiKeys'])).toBe(false)
  })
})

describe('prunePagesByRequirements', () => {
  const gated = { id: 'k', name: 'k', path: '/api-keys', requires: ['auth.apiKeys'] }
  const ungated = { id: 'a', name: 'a', path: '/about' }

  test('keeps a page whose requirement the host meets', () => {
    const app = {
      name: 'host',
      auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
      pages: [gated, ungated],
    } as unknown as App
    expect(prunePagesByRequirements(app).pages?.map((page) => page.path)).toEqual([
      '/api-keys',
      '/about',
    ])
  })

  test('drops a page whose requirement the host does not meet', () => {
    const app = {
      name: 'host',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      pages: [gated, ungated],
    } as unknown as App
    expect(prunePagesByRequirements(app).pages?.map((page) => page.path)).toEqual(['/about'])
  })

  test('evaluates against the HOST app, not the app being filtered', () => {
    // The case the key exists for: an embedded preset whose own config declares
    // nothing, mounted into an operator app that does.
    const preset = { name: 'preset', pages: [gated, ungated] } as unknown as App
    const operator = {
      name: 'operator',
      auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
    } as unknown as App
    expect(prunePagesByRequirements(preset, operator).pages?.map((page) => page.path)).toEqual([
      '/api-keys',
      '/about',
    ])
    expect(
      prunePagesByRequirements(preset, { name: 'bare' } as unknown as App).pages?.map(
        (page) => page.path
      )
    ).toEqual(['/about'])
  })

  test('returns the same object when nothing is dropped', () => {
    const app = { name: 'host', pages: [ungated] } as unknown as App
    expect(prunePagesByRequirements(app)).toBe(app)
  })

  test('an app declaring no pages is returned untouched', () => {
    const app = { name: 'host' } as unknown as App
    expect(prunePagesByRequirements(app)).toBe(app)
  })
})

describe('passwordResetRequestPath', () => {
  const resetForm = { type: 'form', action: { type: 'auth', method: 'resetPassword' } }
  const signIn = { type: 'form', action: { type: 'auth', method: 'login', strategy: 'email' } }

  test('answers the path of the first page drawing a reset request form', () => {
    const host = app({
      pages: [
        { name: 'in', path: '/sign-in', components: [signIn] },
        {
          name: 'forgot',
          path: '/account/forgot',
          components: [{ type: 'card', children: [resetForm] }],
        },
      ],
    })
    expect(passwordResetRequestPath(host)).toBe('/account/forgot')
  })

  test('finds the form through a placed template', () => {
    const host = app({
      components: [{ name: 'reset-card', type: 'card', children: [resetForm] }],
      pages: [{ name: 'forgot', path: '/forgot', components: [{ component: 'reset-card' }] }],
    })
    expect(passwordResetRequestPath(host)).toBe('/forgot')
  })

  test('answers nothing when no page serves one, or only a parameterised one does', () => {
    expect(passwordResetRequestPath(app({}))).toBeUndefined()
    expect(passwordResetRequestPath(withPages(undefined, [signIn]))).toBeUndefined()
    const parameterised = app({
      pages: [{ name: 'forgot', path: '/:lang/forgot', components: [resetForm] }],
    })
    expect(passwordResetRequestPath(parameterised)).toBeUndefined()
  })
})

describe('passwordResetLandingPath', () => {
  const newPasswordForm = { type: 'form', action: { type: 'auth', method: 'setNewPassword' } }

  test('answers the path of the first page drawing a setNewPassword form', () => {
    const host = app({
      pages: [
        { name: 'home', path: '/', components: [] },
        { name: 'choose', path: '/account/choose-password', components: [newPasswordForm] },
      ],
    })
    expect(passwordResetLandingPath(host)).toBe('/account/choose-password')
  })

  test('finds the form through a placed template', () => {
    const host = app({
      components: [{ name: 'choose-card', type: 'card', children: [newPasswordForm] }],
      pages: [{ name: 'choose', path: '/choose', components: [{ component: 'choose-card' }] }],
    })
    expect(passwordResetLandingPath(host)).toBe('/choose')
  })

  test('falls back to the documented address when no page serves one', () => {
    expect(passwordResetLandingPath(app({}))).toBe('/reset-password/new')
    const parameterised = app({
      pages: [{ name: 'choose', path: '/:lang/choose', components: [newPasswordForm] }],
    })
    expect(passwordResetLandingPath(parameterised)).toBe('/reset-password/new')
    const wildcard = app({
      pages: [{ name: 'choose', path: '/account/*', components: [newPasswordForm] }],
    })
    expect(passwordResetLandingPath(wildcard)).toBe('/reset-password/new')
  })

  test("finds the page whose new-password form sits in a card's footer", () => {
    const footer = [{ type: 'container', children: [newPasswordForm] }]
    const subject = app({
      pages: [{ name: 'choose', path: '/account/choose', components: [{ type: 'card', footer }] }],
    })
    expect(passwordResetLandingPath(subject)).toBe('/account/choose')
  })
})
