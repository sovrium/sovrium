/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { resolveRedirect, type RedirectRule } from './redirect-matcher'

const CODES = ['en', 'fr'] as const

describe('resolveRedirect', () => {
  test('returns undefined when no rule declares the path', () => {
    const rules: RedirectRule[] = [{ from: '/products/platform', to: '/' }]

    expect(resolveRedirect(rules, CODES, '/never-existed')).toBeUndefined()
  })

  test('defaults to 301 when a rule omits its status', () => {
    const rules: RedirectRule[] = [{ from: '/products/platform', to: '/' }]

    expect(resolveRedirect(rules, CODES, '/products/platform')).toEqual({
      location: '/',
      status: 301,
    })
  })

  test('honours an explicit status', () => {
    const rules: RedirectRule[] = [{ from: '/login', to: '/_admin/login', status: 302 }]

    expect(resolveRedirect(rules, CODES, '/login')).toEqual({
      location: '/_admin/login',
      status: 302,
    })
  })

  test('matches a locale-agnostic from under a language prefix and re-applies it', () => {
    const rules: RedirectRule[] = [{ from: '/products/platform', to: '/' }]

    expect(resolveRedirect(rules, CODES, '/fr/products/platform')?.location).toBe('/fr/')
    expect(resolveRedirect(rules, CODES, '/en/products/platform')?.location).toBe('/en/')
  })

  test('re-applies the prefix onto a non-root path target', () => {
    const rules: RedirectRule[] = [{ from: '/products/partner', to: '/partner' }]

    expect(resolveRedirect(rules, CODES, '/fr/products/partner')?.location).toBe('/fr/partner')
  })

  test('matches a locale-qualified from literally and never under another locale', () => {
    const rules: RedirectRule[] = [{ from: '/fr/produits', to: '/fr/' }]

    expect(resolveRedirect(rules, CODES, '/fr/produits')?.location).toBe('/fr/')
    expect(resolveRedirect(rules, CODES, '/en/produits')).toBeUndefined()
    expect(resolveRedirect(rules, CODES, '/produits')).toBeUndefined()
  })

  test('emits an absolute target verbatim, with or without a language prefix', () => {
    const rules: RedirectRule[] = [{ from: '/status', to: 'https://status.example.com/sovrium' }]

    expect(resolveRedirect(rules, CODES, '/status')?.location).toBe(
      'https://status.example.com/sovrium'
    )
    expect(resolveRedirect(rules, CODES, '/fr/status')?.location).toBe(
      'https://status.example.com/sovrium'
    )
  })

  test('emits a localizeTarget:false target verbatim under every locale', () => {
    // GIVEN: a retired localized path pointing at a surface OUTSIDE the locale
    // namespace — prefixing it would manufacture a 404
    const rules: RedirectRule[] = [{ from: '/login', to: '/_admin/login', localizeTarget: false }]

    // WHEN/THEN: `from` still matches every locale variant, and every one of
    // them emits the authored target with no language grafted on
    expect(resolveRedirect(rules, CODES, '/login')?.location).toBe('/_admin/login')
    expect(resolveRedirect(rules, CODES, '/en/login')?.location).toBe('/_admin/login')
    expect(resolveRedirect(rules, CODES, '/fr/login')?.location).toBe('/_admin/login')
  })

  test('still localizes when localizeTarget is explicitly true', () => {
    // GIVEN: the default spelled out rather than omitted
    const rules: RedirectRule[] = [{ from: '/products/platform', to: '/', localizeTarget: true }]

    // WHEN/THEN: identical to omitting it — `true` is the documented default
    expect(resolveRedirect(rules, CODES, '/fr/products/platform')?.location).toBe('/fr/')
  })

  test('carries the query string onto a non-localized target', () => {
    // GIVEN: the opt-out combined with campaign attribution on the inbound link
    const rules: RedirectRule[] = [{ from: '/login', to: '/_admin/login', localizeTarget: false }]

    // WHEN/THEN: the query survives, and the target is still unprefixed —
    // the two behaviours compose rather than cancelling
    expect(resolveRedirect(rules, CODES, '/fr/login', '?next=/reports')?.location).toBe(
      '/_admin/login?next=/reports'
    )
  })

  test('preserves the incoming query string onto the target', () => {
    const rules: RedirectRule[] = [{ from: '/products/platform', to: '/' }]

    expect(
      resolveRedirect(rules, CODES, '/products/platform', '?utm_source=newsletter')?.location
    ).toBe('/?utm_source=newsletter')
  })

  test('joins the incoming query with & when the target carries its own', () => {
    const rules: RedirectRule[] = [{ from: '/search', to: '/find?scope=all' }]

    expect(resolveRedirect(rules, CODES, '/search', '?q=sovrium')?.location).toBe(
      '/find?scope=all&q=sovrium'
    )
  })

  test('resolves exactly one hop and never follows a chained target', () => {
    const rules: RedirectRule[] = [
      { from: '/products/platform', to: '/platform' },
      { from: '/platform', to: '/' },
    ]

    expect(resolveRedirect(rules, CODES, '/products/platform')?.location).toBe('/platform')
  })

  test('matches bare paths when the app declares no languages', () => {
    const rules: RedirectRule[] = [{ from: '/products/platform', to: '/' }]

    expect(resolveRedirect(rules, [], '/products/platform')?.location).toBe('/')
    expect(resolveRedirect(rules, [], '/fr/products/platform')).toBeUndefined()
  })

  test('a :name segment captures one segment and writes it where the target names it', () => {
    const rules = [
      { from: '/tables/:table', to: '/records/:table' },
      { from: '/tables/:table/access/:record', to: '/records/:table?record=:record&tab=access' },
    ]
    expect(resolveRedirect(rules, [], '/tables/contacts')?.location).toBe('/records/contacts')
    expect(resolveRedirect(rules, ['fr'], '/fr/tables/x')?.location).toBe('/fr/records/x')
    expect(resolveRedirect(rules, [], '/tables/c/access/7', '?from=alert')?.location).toBe(
      '/records/c?record=7&tab=access&from=alert'
    )
    expect(resolveRedirect(rules, [], '/tables')).toBeUndefined()
    expect(resolveRedirect(rules, [], '/tables/c/export')).toBeUndefined()
  })

  test('a literal from beats a parametrised one, and a captured value is re-encoded', () => {
    const rules = [
      { from: '/users/:email', to: '/users?user=:email' },
      { from: '/users/invitations', to: '/users?tab=invitations' },
    ]
    expect(resolveRedirect(rules, [], '/users/invitations')?.location).toBe(
      '/users?tab=invitations'
    )
    expect(resolveRedirect(rules, [], '/users/ada%40example.com')?.location).toBe(
      '/users?user=ada%40example.com'
    )
    expect(resolveRedirect(rules, [], '/users/ada@example.com')?.location).toBe(
      '/users?user=ada%40example.com'
    )
  })
})

describe('a target ending in a fragment', () => {
  const rules: RedirectRule[] = [
    { from: '/old-questions', to: '/#questions' },
    { from: '/plans', to: '/pricing?ref=old#plans' },
    { from: '/topics/:topic', to: '/t/:topic#:topic' },
  ]

  test('writes the fragment last, after the prefix and every query', () => {
    expect(resolveRedirect(rules, [], '/old-questions')?.location).toBe('/#questions')
    expect(resolveRedirect(rules, ['fr'], '/fr/old-questions')?.location).toBe('/fr/#questions')
    expect(resolveRedirect(rules, [], '/plans', '?utm=x')?.location).toBe(
      '/pricing?ref=old&utm=x#plans'
    )
  })

  test('never fills the fragment from what the request captured', () => {
    expect(resolveRedirect(rules, [], '/topics/news')?.location).toBe('/t/news#:topic')
  })

  test('an incoming query carries no fragment into the address', () => {
    expect(resolveRedirect(rules, [], '/old-questions', '?a=1')?.location).toBe('/?a=1#questions')
  })
})

describe('an incoming query holding a #', () => {
  test('keeps the target fragment the only one', () => {
    expect(resolveRedirect([{ from: '/old', to: '/#q' }], [], '/old', '?a=1#x')?.location).toBe(
      '/?a=1#q'
    )
    expect(resolveRedirect([{ from: '/old', to: '/p' }], [], '/old', '?a=1#x')?.location).toBe(
      '/p?a=1'
    )
  })
})
