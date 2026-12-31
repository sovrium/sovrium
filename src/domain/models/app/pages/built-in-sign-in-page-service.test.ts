/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  builtInSignInPage,
  missingSignInPageWarnings,
  SIGN_UP_CLOSED_TEST_ID,
  withBuiltInSignInPage,
} from './built-in-sign-in-page-service'
import { declaredApp, isEngineBuiltPage } from './engine-built-page-service'
import type { App } from '@/domain/models/app'

const words = (key: string): string => `[${key}]`

const app = (auth: Record<string, unknown> | undefined, pages: readonly unknown[] = []): App =>
  ({ name: 'atelier', ...(auth === undefined ? {} : { auth }), pages }) as unknown as App

type Node = {
  readonly type: string
  readonly content?: string
  readonly props?: Record<string, unknown>
  readonly action?: Record<string, unknown>
}

const nodesOf = (target: App): readonly Node[] =>
  (builtInSignInPage(target, words)?.components ?? []) as unknown as readonly Node[]

const formsOf = (target: App) =>
  nodesOf(target)
    .filter((node) => node.type === 'form')
    .map((node) => ({
      method: node.action?.['method'],
      strategy: node.action?.['strategy'],
      provider: node.action?.['provider'],
    }))

/** The auth methods of the page's forms, in order. */
const methodsOf = (auth: Record<string, unknown>) => formsOf(app(auth)).map((form) => form.method)

/** Where the page's first form signs the reader in to, when no application sent her. */
const landing = (auth: Record<string, unknown>) =>
  (
    nodesOf(app(auth)).find((node) => node.type === 'form')?.action?.['onSuccess'] as {
      navigate?: string
    }
  )?.navigate

/** Where the page's code form sends the reader, when no way back names a destination. */
const codeLanding = (auth: Record<string, unknown>) =>
  (
    nodesOf(app(auth)).find((node) => node.action?.['method'] === 'verifyTwoFactor')?.action?.[
      'onSuccess'
    ] as { navigate?: string } | undefined
  )?.navigate

describe('builtInSignInPage', () => {
  test('is served at /login when sign-in is on and no page answers there', () => {
    const page = builtInSignInPage(app({ strategies: [{ type: 'emailAndPassword' }] }), words)
    expect(page?.path).toBe('/login')
    expect(page?.sitemap).toBe(false)
  })

  test('is served at the app’s own sign-in path', () => {
    const page = builtInSignInPage(
      app({ strategies: [{ type: 'emailAndPassword' }], loginPage: '/account/sign-in' }),
      words
    )
    expect(page?.path).toBe('/account/sign-in')
  })

  test('is never served without sign-in, or where a page of the app answers', () => {
    expect(builtInSignInPage(app(undefined), words)).toBeUndefined()
    const declared = app({ strategies: [{ type: 'emailAndPassword' }] }, [
      { name: 'login', path: '/login', components: [] },
    ])
    expect(builtInSignInPage(declared, words)).toBeUndefined()
    expect(withBuiltInSignInPage(declared, words)).toBe(declared)
  })

  test('a dynamic route of the app answering the sign-in path wins too', () => {
    const dynamic = app({ strategies: [{ type: 'emailAndPassword' }] }, [
      { name: 'any', path: '/:slug', components: [] },
    ])
    expect(builtInSignInPage(dynamic, words)).toBeUndefined()
  })

  test('offers exactly the ways in the app enables, in order', () => {
    const target = app({
      allowSignUp: true,
      strategies: [
        { type: 'emailAndPassword' },
        { type: 'magicLink' },
        { type: 'oauth', providers: ['github'] },
      ],
      passkeys: true,
      twoFactor: true,
      sso: [{ id: 'okta', type: 'oidc' }],
    })
    expect(formsOf(target)).toEqual([
      { method: 'login', strategy: 'sso', provider: undefined },
      { method: 'login', strategy: 'oauth', provider: 'github' },
      { method: 'login', strategy: 'passkey', provider: undefined },
      { method: 'login', strategy: 'email', provider: undefined },
      { method: 'login', strategy: 'magicLink', provider: undefined },
      { method: 'verifyTwoFactor', strategy: undefined, provider: undefined },
      { method: 'signup', strategy: undefined, provider: undefined },
    ])
  })

  test('asks for the second step on an app signing in by mailed link alone, where a followed link stops for the code', () => {
    expect(methodsOf({ strategies: [{ type: 'magicLink' }], twoFactor: true })).toContain(
      'verifyTwoFactor'
    )
    expect(methodsOf({ strategies: [{ type: 'magicLink' }] })).not.toContain('verifyTwoFactor')
  })

  test('says an account is needed when sign-up is closed, and draws no sign-up form', () => {
    const nodes = nodesOf(app({ strategies: [{ type: 'emailAndPassword' }] }))
    expect(nodes.some((node) => node.action?.['method'] === 'signup')).toBe(false)
    const closed = nodes.find((node) => node.props?.['data-testid'] === SIGN_UP_CLOSED_TEST_ID)
    expect(closed?.content).toBe('[signInPage.signUpClosed]')
  })

  test('words its heading and its link button from the page vocabulary', () => {
    const nodes = nodesOf(app({ strategies: [{ type: 'magicLink' }] }))
    expect(nodes[0]?.content).toBe('[signInPage.title]')
    const link = nodes.find((node) => node.action?.['strategy'] === 'magicLink')
    expect(link?.action?.['submitLabel']).toBe('[signInPage.sendLink]')
  })

  test('signs in to auth.landingPath, else /', () => {
    expect(landing({ strategies: [{ type: 'emailAndPassword' }] })).toBe('/')
    expect(landing({ strategies: [{ type: 'emailAndPassword' }], landingPath: '/welcome' })).toBe(
      '/welcome'
    )
  })

  test('sends a code checked on the page to the same landing as its sign-in forms', () => {
    const twoStep = { strategies: [{ type: 'emailAndPassword' }], twoFactor: true }
    expect(codeLanding(twoStep)).toBe('/')
    expect(codeLanding({ ...twoStep, landingPath: '/welcome' })).toBe('/welcome')
  })
})

describe('withBuiltInSignInPage', () => {
  test('adds the page after the app’s own', () => {
    const target = app({ strategies: [{ type: 'emailAndPassword' }] }, [
      { name: 'home', path: '/', components: [] },
    ])
    expect(withBuiltInSignInPage(target, words).pages?.map((page) => page.path)).toEqual([
      '/',
      '/login',
    ])
  })
})

describe('declaredApp', () => {
  const password = { strategies: [{ type: 'emailAndPassword' }] }

  test('takes back the page the engine added, keeping the app’s own in order', () => {
    const declared = app(password, [
      { name: 'home', path: '/', components: [] },
      { name: 'about', path: '/about', components: [] },
    ])
    const running = withBuiltInSignInPage(declared, words)
    expect(running.pages?.filter(isEngineBuiltPage)).toHaveLength(1)
    expect(declaredApp(running).pages).toEqual(declared.pages)
  })

  test('keeps a page the author named like the engine’s, which is still theirs', () => {
    const declared = app(password, [{ name: 'sovrium-sign-in', path: '/login', components: [] }])
    expect(isEngineBuiltPage(declared.pages![0]!)).toBe(false)
    expect(declaredApp(withBuiltInSignInPage(declared, words))).toBe(declared)
  })

  test('answers the same app when the engine added nothing', () => {
    const declared = app(undefined, [{ name: 'home', path: '/', components: [] }])
    expect(declaredApp(declared)).toBe(declared)
  })

  test('leaves the mark out of the serialized page', () => {
    const page = builtInSignInPage(app(password), words)!
    expect(isEngineBuiltPage(JSON.parse(JSON.stringify(page)))).toBe(false)
    expect(Object.keys(page)).not.toContain('sovrium.engineBuiltPage')
  })
})

describe('missingSignInPageWarnings', () => {
  const password = { strategies: [{ type: 'emailAndPassword' }] }

  test('names auth.loginPage, the default path and the engine page when nothing answers at /login', () => {
    const [warning, ...rest] = missingSignInPageWarnings(app(password))
    expect(rest).toHaveLength(0)
    expect(warning).toContain('auth.loginPage')
    expect(warning).toContain('/login (the default)')
    expect(warning).toContain('the engine serves its own sign-in page')
  })

  test('names the configured path', () => {
    const [warning] = missingSignInPageWarnings(app({ ...password, loginPage: '/account/sign-in' }))
    expect(warning).toContain('/account/sign-in')
    expect(warning).not.toContain('(the default)')
  })

  test('says nothing when a page answers at the sign-in path, or sign-in is off', () => {
    const declared = app({ ...password, loginPage: '/account/sign-in' }, [
      { name: 'sign-in', path: '/account/sign-in', components: [] },
    ])
    expect(missingSignInPageWarnings(declared)).toEqual([])
    expect(missingSignInPageWarnings(app(undefined))).toEqual([])
  })

  test('agrees with the page: a warning exactly when the engine adds its own', () => {
    const apps = [
      app(password),
      app(undefined),
      app(password, [{ name: 'login', path: '/login', components: [] }]),
      app(password, [{ name: 'any', path: '/:slug', components: [] }]),
    ]
    apps.forEach((target) =>
      expect(missingSignInPageWarnings(target).length > 0).toBe(
        builtInSignInPage(target, words) !== undefined
      )
    )
  })
})
