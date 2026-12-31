/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { unknownNameIn } from '@/domain/kernel/config-parsing/unknown-name'
import { LIBRARY_REQUESTS, type LibraryRequestPath } from './library-requests'

const ACCOUNT_FIELDS = ['name', 'email', 'role', 'language']

const unknownIn = (path: LibraryRequestPath, body: unknown): string | undefined =>
  unknownNameIn(LIBRARY_REQUESTS[path](ACCOUNT_FIELDS))(body)?.path

/**
 * Every name a caller may send the two password doors, with who sends it. A
 * page that worked must not lose its sign-in, so a name leaves this list only
 * with the caller that sends it.
 */
const SIGN_IN_NAMES = {
  email: 'every caller',
  password: 'every caller',
  callbackURL:
    'the sign-in form, for an account that owes a code; the library’s client, for where to go next',
  rememberMe: 'the library’s client; an accepted invitation, which signs in with false',
} as const

const SIGN_UP_NAMES = {
  ...SIGN_IN_NAMES,
  callbackURL: 'the sign-up form, on a page an application opened; the library’s client',
  rememberMe: 'the library’s client',
  name: 'the sign-up form and every other caller',
  image: 'the library’s client',
  language: 'a field every account has: a page that signs people up in their language',
  role: 'a field every account has: the library answers itself that nobody sets her own',
} as const

describe('the names the password sign-in and sign-up take', () => {
  test.each(Object.entries(SIGN_IN_NAMES))('sign-in takes %s, sent by %s', (name) => {
    expect(unknownIn('/sign-in/email', { [name]: 'x' })).toBeUndefined()
  })

  test.each(Object.entries(SIGN_UP_NAMES))('sign-up takes %s, sent by %s', (name) => {
    expect(unknownIn('/sign-up/email', { [name]: 'x' })).toBeUndefined()
  })

  test('and each names any other, with the one it looks like', () => {
    const { path, message } = unknownNameIn(LIBRARY_REQUESTS['/sign-in/email']())({
      email: 'claire@example.com',
      password: 'x',
      rememberme: false,
    })!
    expect(path).toBe('rememberme')
    expect(message).toBe(
      "This request does not take the name 'rememberme'. Did you mean 'rememberMe'?"
    )
    expect(unknownIn('/sign-up/email', { company: 'Lefort' })).toBe('company')
  })
})

describe('LIBRARY_REQUESTS', () => {
  test('leaves the value of a name to the library', () => {
    expect(unknownIn('/change-password', { newPassword: 4 })).toBeUndefined()
    expect(unknownIn('/oauth2/create-client', { redirect_uris: 'nowhere' })).toBeUndefined()
  })

  test('reads the names of a member too', () => {
    expect(unknownIn('/admin/create-user', { data: { role: 'viewer', id: 'x' } })).toBeUndefined()
    expect(unknownIn('/admin/create-user', { data: { rol: 'viewer' } })).toBe('data.rol')
    expect(unknownIn('/admin/update-user', { userId: 'x', role: 'viewer' })).toBe('role')
    expect(unknownIn('/oauth2/update-client', { update: { scopes: 'openid' } })).toBe(
      'update.scopes'
    )
    expect(
      unknownIn('/api-key/create', { scope: { records: { table: 'a', ids: ['1'], view: 'b' } } })
    ).toBe('scope.records.view')
    expect(unknownIn('/device/code', { client_id: 'x', key_scope: { acces: 'read' } })).toBe(
      'key_scope.acces'
    )
  })

  test('a scope goes in the creation of a key, never in its update', () => {
    expect(unknownIn('/api-key/create', { scope: { access: 'read' } })).toBeUndefined()
    expect(unknownIn('/api-key/update', { keyId: 'x', scope: { access: 'read' } })).toBe('scope')
  })
})
