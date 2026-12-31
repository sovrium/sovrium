/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Canaries both ways: every rule denies what it names, and lets the ordinary
 * neighbour through. A deny-list that only ever says yes, or only ever says no,
 * looks the same from the outside.
 */

import { describe, expect, test } from 'bun:test'
import { denyReasonOf, liftedByAllowDestructive, type ActionFacts } from './explore-safety'

const ORIGIN = 'http://localhost:6000'
const facts = (over: Partial<ActionFacts>): ActionFacts => ({
  origin: ORIGIN,
  inConfirmDialog: false,
  ...over,
})

describe('denyReasonOf', () => {
  test('external links are kept, never followed; same-origin links run', () => {
    expect(denyReasonOf(facts({ href: 'https://sovrium.com/docs' }))).toBe('external')
    expect(denyReasonOf(facts({ href: 'mailto:ops@x.example' }))).toBe('external')
    expect(denyReasonOf(facts({ href: `${ORIGIN}/_admin/users` }))).toBeUndefined()
    expect(denyReasonOf(facts({ href: '/_admin/users' }))).toBeUndefined()
  })

  test('sign-out ends the session; other auth calls run', () => {
    expect(denyReasonOf(facts({ actionType: 'auth', actionMethod: 'logout' }))).toBe('ends-session')
    expect(denyReasonOf(facts({ endpoint: '/api/auth/sign-out', method: 'POST' }))).toBe(
      'ends-session'
    )
    expect(
      denyReasonOf(facts({ endpoint: '/api/auth/update-user', method: 'POST' }))
    ).toBeUndefined()
  })

  test('OAuth is outward; GDPR erasure is irreversible', () => {
    expect(denyReasonOf(facts({ href: '/api/auth/oauth2/authorize?client=cloud' }))).toBe('outward')
    expect(denyReasonOf(facts({ id: 'gdpr-erase-btn' }))).toBe('irreversible')
    expect(denyReasonOf(facts({ id: 'gdpr-export-btn' }))).toBeUndefined()
  })

  test('a destructive CONFIRM is denied; opening its dialog is not', () => {
    expect(
      denyReasonOf(facts({ endpoint: '/api/auth/admin/ban-user', inConfirmDialog: true }))
    ).toBe('destructive')
    expect(
      denyReasonOf(facts({ endpoint: '/api/auth/admin/ban-user', inConfirmDialog: false }))
    ).toBeUndefined()
    expect(denyReasonOf(facts({ endpoint: '/api/admin/links/promo', method: 'DELETE' }))).toBe(
      'destructive'
    )
    expect(
      denyReasonOf(facts({ endpoint: '/api/admin/links/promo', method: 'PATCH' }))
    ).toBeUndefined()
  })

  test('a destructive menu item is denied; a destructive button (opening a confirm) is not', () => {
    expect(denyReasonOf(facts({ role: 'menuitem', variant: 'destructive' }))).toBe('destructive')
    expect(denyReasonOf(facts({ role: 'button', variant: 'destructive' }))).toBeUndefined()
    expect(denyReasonOf(facts({ role: 'menuitem', variant: 'default' }))).toBeUndefined()
  })

  test('only the destructive reason is lifted by --explore-allow-destructive', () => {
    expect(liftedByAllowDestructive('destructive')).toBe(true)
    expect(liftedByAllowDestructive('irreversible')).toBe(false)
    expect(liftedByAllowDestructive(undefined)).toBe(false)
  })
})
