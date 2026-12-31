/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  accountsAreBuiltInWords,
  alreadySignInWords,
  PEOPLE_ALREADY_SIGN_IN,
  anyoneGetsSignedIn,
  asksSignInPage,
  firstAdminWords,
  isAccountsName,
  isSignInPartName,
  isSignInWord,
  signedInPageCall,
  signedInPageWords,
  SIGN_IN_ON_WORDS,
  signInPageWords,
  signInPartOf,
  withPlainSignIn,
} from './edit-operation-sign-in-service'
import type { App } from './app'

const STUDIO = `name: studio
tables:
  - id: 1
    name: bookings
    fields:
      - { id: 1, name: client, type: single-line-text }
`

const PARTS = readAppParts(Bun.YAML.parse(STUDIO))

describe('withPlainSignIn', () => {
  test('turns sign-in on with email and password, sign-up left closed', () => {
    const app = Bun.YAML.parse(withPlainSignIn(STUDIO) ?? '') as Record<string, unknown>
    expect(app['auth']).toEqual({ strategies: [{ type: 'emailAndPassword' }] })
  })

  test('never rewrites sign-in already there', () => {
    expect(withPlainSignIn(`${STUDIO}auth:\n  strategies: []\n`)).toBeUndefined()
  })
})

describe('the words of sign-in', () => {
  test('the accounts people sign in with are recognised, in English and French', () => {
    for (const said of [
      'Users',
      'user',
      'User accounts',
      'Accounts',
      'Logins',
      'Utilisateurs',
      'Comptes utilisateurs',
      'comptes',
    ])
      expect(isAccountsName(said)).toBe(true)
    for (const said of ['Suppliers', 'Members', 'Membres', 'People', 'Contacts', 'Customers'])
      expect(isAccountsName(said)).toBe(false)
  })

  test('a search for sign-in is recognised, a search for a business word is not', () => {
    for (const query of ['login page', 'Sign in', 'password', 'page de connexion'])
      expect(isSignInWord(query)).toBe(true)
    expect(isSignInWord('sound engineer')).toBe(false)
  })
})

describe('turning sign-in on', () => {
  test('is a part of what changed, with the sign-in page', () => {
    expect(signInPartOf(undefined)).toEqual({ kind: 'sign-in', name: 'Sign-in', showMe: '/login' })
    expect(signInPartOf('/connexion').showMe).toBe('/connexion')
  })

  test('the first administrator is worded per door, never the first opening', () => {
    expect(firstAdminWords('terminal')).toContain('sovrium dev')
    expect(firstAdminWords('terminal')).toContain('one-time token')
    expect(firstAdminWords('terminal')).toContain('sovrium admin create')
    expect(firstAdminWords('desktop')).toContain('the app on the right')
    expect(firstAdminWords('desktop')).not.toMatch(/sovrium|token|terminal/i)
    for (const words of [SIGN_IN_ON_WORDS, firstAdminWords('terminal'), firstAdminWords('desktop')])
      expect(words).not.toMatch(/first time the app opens/i)
  })
})

describe('the calls handed over', () => {
  test('a page for signed-in people is a call to make as written', () => {
    expect(JSON.parse(signedInPageCall('Bookings'))).toEqual({
      pattern: 'list',
      entity: 'Bookings',
      who: 'signed-in',
    })
    expect(signedInPageWords(PARTS)).toContain('"entity":"Bookings"')
    expect(signedInPageWords(readAppParts({ name: 'empty' }))).toContain('who "signed-in"')
  })

  test('accounts are refused as built in, naming the page call', () => {
    const words = accountsAreBuiltInWords('Users', PARTS, false)
    expect(words).toContain('Users is not a kind of thing')
    expect(words).toContain('Call add_entities again without it.')
    expect(words).toContain('add_page')
    expect(accountsAreBuiltInWords('Users', PARTS, true)).not.toContain('again without it')
  })
})

const withAuth = (auth: Record<string, unknown>): App =>
  ({ name: 'studio', auth }) as unknown as App

describe('anyoneGetsSignedIn', () => {
  test('no one when every way in is closed to sign-up and none is a guest one', () => {
    expect(anyoneGetsSignedIn({ name: 'studio' } as unknown as App)).toBe(false)
    expect(anyoneGetsSignedIn(withAuth({ strategies: [{ type: 'emailAndPassword' }] }))).toBe(false)
  })

  test('anyone, through a sign-in provider open to sign-up', () => {
    expect(
      anyoneGetsSignedIn(
        withAuth({
          strategies: [{ type: 'emailAndPassword' }],
          sso: [{ id: 'okta', type: 'oidc', label: 'Okta', allowSignUp: true }],
        })
      )
    ).toBe(true)
  })

  test('anyone, when the app opens sign-up even though one way in closes it', () => {
    expect(
      anyoneGetsSignedIn(
        withAuth({
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink', allowSignUp: false }],
        })
      )
    ).toBe(true)
  })

  test('anyone, through a guest way in', () => {
    expect(
      anyoneGetsSignedIn(
        withAuth({
          strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }],
        })
      )
    ).toBe(true)
  })
})

describe('a sign-in page asked of add_page', () => {
  test('is recognised as the kind of page or as the thing shown, never another page', () => {
    expect(asksSignInPage({ pattern: 'sign-in' })).toBe(true)
    expect(asksSignInPage({ pattern: 'form', entity: 'Login' })).toBe(true)
    expect(asksSignInPage({ pattern: 'list', entity: 'Page de connexion' })).toBe(true)
    expect(asksSignInPage({ pattern: 'list', entity: 'Clients' })).toBe(false)
    expect(asksSignInPage('sign-in')).toBe(false)
  })

  test('is recognised as the page to place it on, or as the people signed in', () => {
    expect(asksSignInPage({ entity: 'Clients', page: 'login' })).toBe(true)
    expect(asksSignInPage({ entity: 'signed-in', page: 'Dashboard' })).toBe(true)
    expect(asksSignInPage({ entity: 'Clients', page: 'Dashboard' })).toBe(false)
  })

  test('a who word, a sign-in word or the accounts are never a kind of thing', () => {
    for (const said of ['signed-in', 'Signed in', 'anyone', 'roles', 'login', 'Users'])
      expect(isSignInPartName(said), said).toBe(true)
    for (const said of ['Clients', 'Members', 'Passwords'])
      expect(isSignInPartName(said), said).toBe(false)
  })

  test('is answered with the page sign-in is on, or the call that turns it on', () => {
    expect(signInPageWords(true, '/enter', PARTS)).toMatchObject({
      on: true,
      showMe: '/enter',
      words: expect.stringMatching(/^Sign-in is already on: people already sign in .*\/enter/),
    })
    expect(signInPageWords(true, '/enter', PARTS).words.startsWith(PEOPLE_ALREADY_SIGN_IN)).toBe(
      true
    )
    expect(signInPageWords(true, '/enter', PARTS).words).toContain('Nothing was changed.')
    const off = signInPageWords(false, undefined, PARTS)
    expect(off.on).toBe(false)
    expect(off.words).toContain('"who":"signed-in"')
    expect(off.words).toContain('Nothing was changed.')
  })
})

describe('alreadySignInWords', () => {
  test('says people already sign in, on the page the app names, else the built-in one', () => {
    expect(alreadySignInWords('/connexion')).toContain('at /connexion')
    expect(alreadySignInWords(undefined)).toContain('at /login')
    expect(alreadySignInWords(undefined).startsWith(PEOPLE_ALREADY_SIGN_IN)).toBe(true)
  })
})
