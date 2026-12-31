/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sign-in as the edit operations know it: the plain default a page or a rule
 * for signed-in people turns on, the accounts of the people who sign in (built
 * into every app with sign-in, never a kind of thing to add), and the words a
 * search for the sign-in page is answered with.
 *
 * The default is email and password and nothing else: sign-up stays closed, so
 * only the accounts the owner makes can sign in, and turning it on opens
 * nothing to anyone new. Every call these answers hand over is written in the
 * compact JSON a model copies as it is.
 */

import {
  isSameBusinessName,
  pluralOf,
  storedNameOf,
} from '@/domain/kernel/matching/business-name-match'
import { WHO, type AppPart } from '@/domain/models/api/config'
import { anonymousStrategyOf } from './auth/anonymous-sign-in-service'
import { addRootEntry } from './edit-operation-yaml-service'
import { anyoneCanSignUp } from './record-exposure-service'
import type { App } from './app'
import type { AppParts } from './edit-operation-app-parts-service'

/** The `auth` block a page or a rule for signed-in people adds: email and password, sign-up closed. */
export const PLAIN_SIGN_IN = { strategies: [{ type: 'emailAndPassword' }] } as const

/** The built-in sign-in page, when the app names no other one. */
export const DEFAULT_LOGIN_PAGE = '/login'

/** `text` with the plain sign-in added at its root; `undefined` when it cannot be placed. */
export const withPlainSignIn = (text: string): string | undefined =>
  addRootEntry(text, 'auth', PLAIN_SIGN_IN)

/** What every answer that turned sign-in on says first, once. */
export const SIGN_IN_ON_WORDS =
  'Sign-in is now on: email and password, and nobody signs up by themselves.'

/** The part every write that turned sign-in on lists first: the sign-in page to open. */
export const signInPartOf = (loginPage: string | undefined): AppPart => ({
  kind: 'sign-in',
  name: 'Sign-in',
  showMe: loginPage ?? DEFAULT_LOGIN_PAGE,
})

/** Where an operation was asked from: a terminal door (op, both MCP forms), or the desktop builder. */
export type EditDoor = 'terminal' | 'desktop'

/**
 * How a first administrator is made, worded for the door the answer goes
 * through: the terminal ways there, the app on the right in the desktop
 * builder, which names no command, token or terminal.
 */
export const firstAdminWords = (door: EditDoor): string =>
  door === 'desktop'
    ? 'Only accounts you make can sign in. If you have none yet, the app on the right asks you to make yours.'
    : 'Only accounts the owner makes can sign in. For their own account, the first administrator, when nobody has one: sovrium dev prints one to use, a started app prints a one-time token for it in its startup banner, and sovrium admin create makes one.'

/**
 * Whether anyone can get a session a page for signed-in people accepts: an
 * open sign-up on any way in (the engine's own reading), or a guest way in.
 */
export const anyoneGetsSignedIn = (app: App): boolean =>
  anyoneCanSignUp(app) || anonymousStrategyOf(app) !== undefined

/**
 * The stored names of the accounts people sign in with, in English and in
 * French. Members, people, contacts and customers are kinds of things like any
 * other: a business keeps track of them whether or not they sign in.
 */
const ACCOUNT_NAMES = new Set([
  'users',
  'user_accounts',
  'accounts',
  'logins',
  'utilisateurs',
  'comptes_utilisateurs',
  'compte_utilisateurs',
  'comptes',
])

/** Whether a kind of thing named `said` would be the accounts of the people who sign in. */
export const isAccountsName = (said: string): boolean =>
  ACCOUNT_NAMES.has(storedNameOf(pluralOf(said)) ?? '')

/** The words a search for the sign-in page is made of, in English and in French. */
const SIGN_IN_WORDS = [
  'login',
  'log in',
  'login page',
  'sign in',
  'signin',
  'sign in page',
  'password',
  'users',
  'accounts',
  'connexion',
  'page de connexion',
  'se connecter',
  'mot de passe',
  'utilisateurs',
  'comptes',
] as const

/** Whether a search for `query` asks where people sign in. */
export const isSignInWord = (query: string): boolean =>
  SIGN_IN_WORDS.some((word) => isSameBusinessName(query, word))

/**
 * The opening of every answer to a page asked for to sign in, in an app where
 * people sign in: found, or refused for naming no kind of thing.
 */
export const PEOPLE_ALREADY_SIGN_IN = 'Sign-in is already on: people already sign in to this app'

/** What a page asked for to sign in answers: the app's own sign-in page, at its address. */
export const alreadySignInWords = (loginPage: string | undefined): string =>
  `${PEOPLE_ALREADY_SIGN_IN}, on the engine's own sign-in page, at ${loginPage ?? DEFAULT_LOGIN_PAGE}, so no page and no kind of thing is needed for it.`

/** The `add_page` call that shows `entity` to signed-in people, as a model sends it. */
export const signedInPageCall = (entity: string): string =>
  JSON.stringify({ pattern: 'list', entity, who: 'signed-in' })

/** The `set_access` call that keeps `entity` for signed-in people, as a model sends it. */
export const keepForSignedInCall = (entity: string): string =>
  JSON.stringify({ entity, can: 'see', who: 'signed-in' })

/** "call add_page, as in {…}", for the first kind of thing the app has; the bare call when it has none. */
export const signedInPageWords = (parts: AppParts): string => {
  const first = parts.entities[0]?.display
  return first === undefined
    ? 'call add_page with who "signed-in"'
    : `call add_page, as in ${signedInPageCall(first)}`
}

/** What `add_entities` says of a kind of thing named for the accounts of people who sign in. */
export const accountsAreBuiltInWords = (said: string, parts: AppParts, alone: boolean): string =>
  `People who sign in are built into the app, with their email and password: ${said} is not a kind of thing to add, so nothing was changed. ${alone ? '' : 'Call add_entities again without it. '}To show something only to people who sign in, ${signedInPageWords(parts)}; it turns sign-in on when the app has none.`

/** What `rename_label` says of a kind of thing renamed for the accounts of people who sign in. */
export const accountsNameIsBuiltInWords = (said: string, current: string): string =>
  `People who sign in are built into the app, with their email and password: ${said} would name them, so ${current} keeps its name and nothing was changed. Rename ${current} to a name of what the business keeps track of.`

/** The words a page people sign in on is asked by, in English and in French. */
const SIGN_IN_PAGE_WORDS = [
  'login',
  'log in',
  'login page',
  'sign in',
  'signin',
  'sign in page',
  'connexion',
  'page de connexion',
  'se connecter',
] as const

const isSignInPageWord = (said: unknown): boolean =>
  typeof said === 'string' && SIGN_IN_PAGE_WORDS.some((word) => isSameBusinessName(said, word))

/** Whether `said` names the people who are signed in, the `who` a page for them takes. */
const isSignedInWord = (said: unknown): boolean =>
  typeof said === 'string' && isSameBusinessName(said, 'signed-in')

/**
 * Whether `add_page` was asked for the page people sign in on: as the kind of
 * page (`pattern`), as the page to place it on (`page`), or as the thing it
 * shows (`entity`), the people signed in included.
 */
export const asksSignInPage = (args: unknown): boolean => {
  if (typeof args !== 'object' || args === null) return false
  const { pattern, entity, page } = args as Readonly<Record<string, unknown>>
  return [pattern, entity, page].some(isSignInPageWord) || isSignedInWord(entity)
}

/**
 * Whether a kind of thing named `said` would be the people who sign in, or how
 * they do: a `who` word (anyone, signed-in, roles), a sign-in page's word, or
 * their accounts. Never a kind of thing to add.
 */
export const isSignInPartName = (said: string): boolean =>
  isAccountsName(said) ||
  isSignInPageWord(said) ||
  WHO.some((word) => isSameBusinessName(said, word))

/**
 * The answer to a sign-in page asked of `add_page`, nothing written: with
 * sign-in on, its page; without, the page for signed-in people that turns it on.
 */
export const signInPageWords = (
  signIn: boolean,
  loginPage: string | undefined,
  parts: AppParts
): { readonly on: boolean; readonly words: string; readonly showMe: string } => {
  const showMe = loginPage ?? DEFAULT_LOGIN_PAGE
  return signIn
    ? {
        on: true,
        words: `${PEOPLE_ALREADY_SIGN_IN}, on its page, ${showMe}, with the accounts the app holds. Nothing was changed.`,
        showMe,
      }
    : {
        on: false,
        words: `Nobody signs in to this app yet, and its sign-in page comes with sign-in: ${signedInPageWords(parts)}; who "signed-in" turns it on. Nothing was changed.`,
        showMe,
      }
}
