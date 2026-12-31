/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllAdminMountRules } from './admin-mount-validation'

describe('validateAllAdminMountRules', () => {
  test('accepts a config with nothing under any mount', () => {
    expect(validateAllAdminMountRules({})).toBe(true)
    expect(
      validateAllAdminMountRules({
        pages: [{ name: 'home', path: '/' }],
        redirects: [{ from: '/old' }],
      })
    ).toBe(true)
  })

  test('protects the DEFAULT mount even when admin is never declared', () => {
    // The common case, and the one a collision is most likely to surprise
    // someone in: the operator never wrote `admin`, so nothing in their config
    // hints that `/_admin` is taken.
    const result = validateAllAdminMountRules({
      pages: [{ name: 'reports', path: '/_admin/reports' }],
    })
    expect(result).toMatch(/admin mount "\/_admin".*page "reports"/)
  })

  test('names both sides, and the way out the operator actually has', () => {
    const result = validateAllAdminMountRules({
      admin: true,
      pages: [{ name: 'reports', path: '/_admin/reports' }],
    })
    expect(result).toContain('/_admin')
    expect(result).toContain('reports')
    // The base is fixed, so the message must not offer to move it. `admin:
    // false` is the only lever the operator has besides moving the page.
    expect(result).toContain('admin: false')
  })

  test('claims the mount root itself, not only its children', () => {
    expect(validateAllAdminMountRules({ pages: [{ name: 'takeover', path: '/_admin' }] })).toMatch(
      /admin mount "\/_admin"/
    )
  })

  test('leaves a sibling that merely shares a prefix alone', () => {
    // `/_administration` is not inside `/_admin`. A bare `startsWith(mount)`
    // would claim it and refuse a boot over a route that never collided.
    expect(
      validateAllAdminMountRules({ pages: [{ name: 'admin-docs', path: '/_administration' }] })
    ).toBe(true)
  })

  test('catches a language-prefixed page that resolves into a mount', () => {
    // `/fr/_admin/rapports` is served as `/_admin/rapports` once the locale
    // segment is stripped — comparing the raw string would miss it.
    const result = validateAllAdminMountRules({
      languages: { supported: [{ code: 'en' }, { code: 'fr' }] },
      pages: [{ name: 'rapports', path: '/fr/_admin/rapports' }],
    })
    expect(result).toMatch(/admin mount "\/_admin".*page "rapports"/)
  })

  test('catches forms and redirects, not only pages', () => {
    expect(
      validateAllAdminMountRules({ forms: [{ name: 'intake', path: '/_admin/intake' }] })
    ).toMatch(/admin mount "\/_admin".*form "intake"/)
    expect(validateAllAdminMountRules({ redirects: [{ from: '/_admin/old' }] })).toMatch(
      /admin mount "\/_admin".*redirect from "\/_admin\/old"/
    )
  })

  test('a form without a path cannot collide', () => {
    expect(validateAllAdminMountRules({ forms: [{ name: 'internal' }] })).toBe(true)
  })

  test('admin: false frees the whole namespace', () => {
    // Nothing is mounted, so nothing can be shadowed. Refusing here would make
    // switching the console off cost the operator a config rewrite.
    expect(
      validateAllAdminMountRules({
        admin: false,
        pages: [{ name: 'reports', path: '/_admin/reports' }],
      })
    ).toBe(true)
  })

  test('admin: true protects exactly what an absent key does', () => {
    // Writing the default explicitly must change nothing. The two spellings of
    // "the console is served" have to be the same fact, or an operator who
    // states their intent gets a different config than one who does not.
    expect(
      validateAllAdminMountRules({
        admin: true,
        pages: [{ name: 'reports', path: '/_admin/reports' }],
      })
    ).toMatch(/admin mount "\/_admin".*page "reports"/)
    expect(validateAllAdminMountRules({ admin: true, pages: [{ name: 'home', path: '/' }] })).toBe(
      true
    )
  })

  test('the base is fixed, so no other subtree is claimed', () => {
    // `/ops` is an ordinary operator route. Claiming it would refuse a boot
    // over a collision with a console that is not there.
    expect(
      validateAllAdminMountRules({ admin: true, pages: [{ name: 'ops', path: '/ops/reports' }] })
    ).toBe(true)
  })
})
