/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { accountListOf, isAccountPartOffered } from './account-part-offer-service'
import type { App } from '@/domain/models/app'

const app = { name: 'studio', auth: { strategies: [{ type: 'emailAndPassword' }] } } as never as App
const member = { userId: 'u1', role: 'member' }
const admin = { userId: 'u2', role: 'admin' }

const list = (auth: string) => ({ type: 'table', dataSource: { auth } })
const form = (method: string) => ({ type: 'form', action: { type: 'auth', method } })

describe('accountListOf', () => {
  test('names the list a component is bound to, and nothing for any other binding', () => {
    expect(accountListOf(list('members'))).toBe('members')
    expect(accountListOf({ type: 'table', dataSource: { table: 'orders' } })).toBeUndefined()
    expect(accountListOf({ type: 'table', dataSource: '$source' })).toBeUndefined()
    expect(accountListOf({ type: 'text' })).toBeUndefined()
  })
})

describe('isAccountPartOffered', () => {
  test('keeps the lists of the whole app for an administrator', () => {
    for (const name of ['members', 'invitations']) {
      expect(isAccountPartOffered(list(name), app, admin)).toBe(true)
      expect(isAccountPartOffered(list(name), app, member)).toBe(false)
    }
  })

  test('offers her own lists to anyone signed in, and none to a visitor', () => {
    expect(isAccountPartOffered(list('sessions'), app, member)).toBe(true)
    expect(isAccountPartOffered(list('sessions'), app, undefined)).toBe(false)
  })

  test('offers an account form to whoever may run its method', () => {
    expect(isAccountPartOffered(form('setRole'), app, admin)).toBe(true)
    expect(isAccountPartOffered(form('setRole'), app, member)).toBe(false)
    expect(isAccountPartOffered(form('revokeSession'), app, member)).toBe(true)
    expect(isAccountPartOffered(form('revokeSession'), app, undefined)).toBe(false)
    expect(isAccountPartOffered(form('login'), app, undefined)).toBe(true)
  })

  test('offers the reader of a mounted page the methods of her own account, and no list', () => {
    const viewer = { userId: 'u3' } as never
    expect(isAccountPartOffered(form('revokeSession'), app, undefined, viewer)).toBe(true)
    expect(isAccountPartOffered(form('setRole'), app, undefined, viewer)).toBe(false)
    expect(isAccountPartOffered(list('sessions'), app, undefined, viewer)).toBe(false)
  })

  test('has no say on any other component', () => {
    expect(isAccountPartOffered({ type: 'button', content: 'Ship' }, app, undefined)).toBe(true)
  })
})
