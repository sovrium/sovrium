/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isPublicPage } from './is-public'
import type { Page } from './page'

/** Build a minimal Page, overriding `access` per test. */
const makePage = (access?: Page['access']): Page =>
  ({ name: 'Test', path: '/', components: [], ...(access === undefined ? {} : { access }) }) as Page

describe('isPublicPage', () => {
  test('treats a missing `access` as public (default)', () => {
    expect(isPublicPage(makePage())).toBe(true)
  })

  test('treats `access: "all"` as public', () => {
    expect(isPublicPage(makePage('all'))).toBe(true)
  })

  test('treats the extended `{ require: "all" }` form as public', () => {
    expect(isPublicPage(makePage({ require: 'all' } as Page['access']))).toBe(true)
  })

  test('treats a page behind a shared password as NOT public', () => {
    const access = { require: 'all', password: '$env.PRESS_KIT_PASSWORD' } as Page['access']
    expect(isPublicPage(makePage(access))).toBe(false)
  })

  test('treats `access: "authenticated"` as NOT public', () => {
    expect(isPublicPage(makePage('authenticated'))).toBe(false)
  })

  test('treats a role array as NOT public', () => {
    expect(isPublicPage(makePage(['admin'] as Page['access']))).toBe(false)
  })

  test('treats the extended `{ require: "authenticated" }` form as NOT public', () => {
    expect(
      isPublicPage(makePage({ require: 'authenticated', redirectTo: '/login' } as Page['access']))
    ).toBe(false)
  })
})
