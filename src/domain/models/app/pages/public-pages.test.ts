/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getPublicPagePaths } from './public-pages'
import type { Page } from './page'

/** Build a minimal Page with a given path + optional access. */
const makePage = (path: string, access?: Page['access']): Page =>
  ({ name: path, path, components: [], ...(access === undefined ? {} : { access }) }) as Page

describe('getPublicPagePaths', () => {
  test('returns an empty array when `pages` is undefined', () => {
    expect(getPublicPagePaths(undefined)).toEqual([])
  })

  test('returns an empty array for an empty `pages` list', () => {
    expect(getPublicPagePaths([])).toEqual([])
  })

  test('keeps public pages and preserves their original schema order', () => {
    const pages = [makePage('/'), makePage('/about'), makePage('/contact')]
    expect(getPublicPagePaths(pages)).toEqual(['/', '/about', '/contact'])
  })

  test('excludes admin/internal pages whose path starts with `/_`', () => {
    const pages = [makePage('/'), makePage('/_admin'), makePage('/blog')]
    expect(getPublicPagePaths(pages)).toEqual(['/', '/blog'])
  })

  test('excludes non-public pages (authenticated / role-gated)', () => {
    const pages = [
      makePage('/', 'all'),
      makePage('/dashboard', 'authenticated'),
      makePage('/admin', ['admin'] as Page['access']),
    ]
    expect(getPublicPagePaths(pages)).toEqual(['/'])
  })

  test('excludes a page that is both internal AND non-public', () => {
    const pages = [makePage('/_secret', 'authenticated'), makePage('/welcome')]
    expect(getPublicPagePaths(pages)).toEqual(['/welcome'])
  })
})
