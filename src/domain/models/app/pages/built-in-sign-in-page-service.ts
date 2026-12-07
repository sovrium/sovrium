/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findPageRoute, type DeclaredPagePath } from '@/domain/kernel/matching/localized-path'
import {
  DEFAULT_LOGIN_PAGE,
  isAppRelativeLoginPage,
} from '@/domain/models/app/auth/login-page-service'
import { isSignUpOpen } from '@/domain/models/app/auth/sign-up-service'
import type { Page } from './page'
import type { App } from '@/domain/models/app'
import type { Auth } from '@/domain/models/app/auth'

/**
 * The engine's own sign-in page, for an app with sign-in on and no page at its
 * sign-in path (`auth.loginPage`, default `/login`).
 *
 * Every redirect the engine makes to send a signed-out visitor to sign in (an
 * OAuth authorize request, the consent screen, a page access rule) lands on
 * that path. An app that declares no page there answered all of them with a
 * 404, so nobody could approve an application at all. The engine now serves
 * one there, as it serves the consent screen: no schema key and no
 * environment variable, since nobody would turn it off on purpose and an app
 * without one is simply broken. A page the app declares at that path, dynamic
 * routes included, always wins.
 *
 * The page is an ordinary page of the app, drawn by the same forms an author
 * would declare: exactly the ways in the app enables, in this order — single
 * sign-on and social providers, a passkey, email and password, a mailed
 * sign-in link, the second step when two-step verification is on — then a
 * sign-up form when the app is open to sign-up, else a sentence saying an
 * account is needed. Its own words come from `words` (the `signInPage.*`
 * vocabulary in the app's default language); the forms keep their own.
 */

/** The `signInPage.*` word for a key, in the language the page is drawn in. */
export type SignInPageWords = (key: string) => string

/** The test id of the sentence drawn when the app is closed to sign-up. */
export const SIGN_UP_CLOSED_TEST_ID = 'sign-in-page-sign-up-closed'

type Strategies = NonNullable<Auth['strategies']>

const hasStrategy = (strategies: Strategies, type: string): boolean =>
  strategies.some((strategy) => strategy.type === type)

/** The social providers the `oauth` strategy lists. */
const socialProviders = (strategies: Strategies): readonly string[] =>
  strategies.flatMap((strategy) =>
    strategy.type === 'oauth'
      ? ((strategy as { providers?: readonly string[] }).providers ?? [])
      : []
  )

/** Whether an optional auth setting is on (`true` or an object). */
const isOn = (value: unknown): boolean => value !== undefined && value !== false

/** An auth form signing in by `strategy`, landing on `landing` when no application sent the reader. */
const signInForm = (id: string, landing: string, action: Readonly<Record<string, unknown>>) => ({
  type: 'form' as const,
  props: { id },
  action: {
    type: 'auth' as const,
    method: 'login' as const,
    ...action,
    onSuccess: { navigate: landing },
  },
})

const heading = (element: 'h1' | 'h2', content: string) => ({
  type: 'text' as const,
  element,
  content,
})

/** The ways in, in the order the page offers them. */
function waysIn(auth: Auth, landing: string, words: SignInPageWords): readonly object[] {
  const strategies = auth.strategies ?? []
  const password = hasStrategy(strategies, 'emailAndPassword')
  const link = hasStrategy(strategies, 'magicLink')
  return [
    ...((auth.sso ?? []).length > 0
      ? [signInForm('sign-in-page-sso', landing, { strategy: 'sso' })]
      : []),
    ...socialProviders(strategies).map((provider) =>
      signInForm(`sign-in-page-${provider}`, landing, { strategy: 'oauth', provider })
    ),
    ...(isOn(auth.passkeys)
      ? [signInForm('sign-in-page-passkey', landing, { strategy: 'passkey' })]
      : []),
    ...(password ? [signInForm('sign-in-page-password', landing, { strategy: 'email' })] : []),
    ...(link
      ? [
          signInForm('sign-in-page-link', landing, {
            strategy: 'magicLink',
            submitLabel: words('signInPage.sendLink'),
          }),
        ]
      : []),
    // A password sign-in and a followed sign-in link both stop here when the account owes its code.
    ...(isOn(auth.twoFactor) && (password || link)
      ? [
          heading('h2', words('signInPage.secondStep')),
          {
            type: 'form' as const,
            props: { id: 'sign-in-page-second-step' },
            // The page's way back, read by the code form as by the sign-in forms, wins over it.
            action: {
              type: 'auth' as const,
              method: 'verifyTwoFactor' as const,
              factor: 'totp',
              onSuccess: { navigate: landing },
            },
          },
        ]
      : []),
  ]
}

/** Sign-up when the app is open to it (with passwords), else the sentence saying an account is needed. */
function signUp(auth: Auth, landing: string, words: SignInPageWords): readonly object[] {
  if (!isSignUpOpen(auth)) {
    return [
      {
        type: 'text' as const,
        element: 'p' as const,
        content: words('signInPage.signUpClosed'),
        props: { 'data-testid': SIGN_UP_CLOSED_TEST_ID },
      },
    ]
  }
  if (!hasStrategy(auth.strategies ?? [], 'emailAndPassword')) return []
  return [
    heading('h2', words('signInPage.signUp')),
    {
      type: 'form' as const,
      props: { id: 'sign-in-page-sign-up' },
      action: {
        type: 'auth' as const,
        method: 'signup' as const,
        onSuccess: { navigate: landing },
      },
    },
  ]
}

/** The path the engine serves its sign-in page at: `auth.loginPage` as written, else `/login`. */
const signInPathOf = (auth: { readonly loginPage?: string }): string =>
  isAppRelativeLoginPage(auth.loginPage) ? auth.loginPage : DEFAULT_LOGIN_PAGE

/** What the sign-in page condition reads of an app, decoded or as written. */
type SignInPageApp = {
  readonly auth?: { readonly loginPage?: string }
  readonly pages?: ReadonlyArray<{ readonly path: DeclaredPagePath }>
}

/**
 * The sign-in path the engine serves its own page at, or `undefined` when
 * sign-in is off or a page of the app answers there. The one condition both
 * the page ({@link builtInSignInPage}) and the warning about it
 * ({@link missingSignInPageWarnings}) read, so the two cannot disagree.
 */
function engineSignInPath(app: SignInPageApp): string | undefined {
  const { auth } = app
  if (auth === undefined) return undefined
  const path = signInPathOf(auth)
  return findPageRoute(app.pages ?? [], path) === undefined ? path : undefined
}

/**
 * The warning `validate` and the server's start print when the engine serves
 * its own sign-in page: the app works there, but unbranded. Not a refusal: a
 * sign-in page served in front of the app (a reverse proxy) is a legitimate setup.
 */
export function missingSignInPageWarnings(app: SignInPageApp): readonly string[] {
  const path = engineSignInPath(app)
  if (path === undefined) return []
  const resolved = app.auth?.loginPage === undefined ? `${path} (the default)` : path
  return [
    `auth.loginPage resolves to ${resolved} and no page of the app is declared there, so the engine serves its own sign-in page at that path. To use your own, declare a page at ${path} or set auth.loginPage to the page that signs in.`,
  ]
}

/**
 * The mark the engine's own pages carry. A symbol rather than a reserved name,
 * so a page an author happens to call `sovrium-sign-in` is still theirs, and
 * so the mark never reaches a serialization of the configuration.
 */
const ENGINE_BUILT_PAGE: unique symbol = Symbol('sovrium.engineBuiltPage')

/**
 * The engine's sign-in page for `app`, or `undefined` when sign-in is off or a
 * page of the app answers at its sign-in path.
 */
export function builtInSignInPage(app: App, words: SignInPageWords): Page | undefined {
  const { auth } = app
  const path = engineSignInPath(app)
  if (auth === undefined || path === undefined) return undefined
  const landing = auth.landingPath ?? '/'
  const title = words('signInPage.title')
  return {
    [ENGINE_BUILT_PAGE]: true,
    name: 'sovrium-sign-in',
    path,
    sitemap: false,
    meta: {
      ...(app.languages?.default === undefined ? {} : { lang: app.languages.default }),
      title,
      robots: 'noindex',
    },
    components: [
      heading('h1', title),
      ...waysIn(auth, landing, words),
      ...signUp(auth, landing, words),
    ],
  } as Page
}

/** `app` with the engine's sign-in page added when it needs one ({@link builtInSignInPage}). */
export function withBuiltInSignInPage<A extends App>(app: A, words: SignInPageWords): A {
  const page = builtInSignInPage(app, words)
  return page === undefined ? app : { ...app, pages: [...(app.pages ?? []), page] }
}

/** Whether `page` is one the engine added ({@link withBuiltInSignInPage}), not one the app declares. */
export function isEngineBuiltPage(page: object): boolean {
  return (page as { readonly [ENGINE_BUILT_PAGE]?: true })[ENGINE_BUILT_PAGE] === true
}

/**
 * `app` as its author declared it: without the pages the engine added to run
 * it. Every view of the configuration (its counts, its serialization, its
 * version, the history of what it ran) reads this, so an operator never meets
 * a page they did not write. The same object when the engine added none.
 */
export function declaredApp<A extends App>(app: A): A {
  const pages = app.pages ?? []
  return pages.some(isEngineBuiltPage)
    ? { ...app, pages: pages.filter((page) => !isEngineBuiltPage(page)) }
    : app
}
