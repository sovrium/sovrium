/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  builtInOrganizationPages,
  withBuiltInOrganizationPages,
} from './built-in-organization-pages-service'
import { declaredApp, engineBuiltPageKind } from './engine-built-page-service'
import type { App } from '@/domain/models/app'

const words = (key: string): string => `[${key}]`

const appOf = (organizations: object | null, pages: readonly object[] = []): App =>
  ({
    name: 'atelier',
    auth: { strategies: [], ...(organizations === null ? {} : { organizations }) },
    pages,
  }) as unknown as App

describe('builtInOrganizationPages', () => {
  test('two signed-in pages, out of the sitemap and of search engines', () => {
    const pages = builtInOrganizationPages(appOf({}), words)
    expect(pages.map(({ path }) => path)).toEqual(['/choose-organization', '/open-organization'])
    expect(pages.map(engineBuiltPageKind)).toEqual(['choose-organization', 'open-organization'])
    expect(pages.map(({ sitemap }) => sitemap)).toEqual([false, false])
    expect(pages[0]?.access).toEqual({ require: 'authenticated', redirectTo: '/login' })
    expect(pages[0]?.meta).toMatchObject({
      title: '[organizations.choose.title]',
      robots: 'noindex',
    })
  })

  test('a page of the app takes the place of the one at its address', () => {
    const own = { name: 'mine', path: '/choose-organization' }
    const pages = builtInOrganizationPages(appOf({}, [own]), words)
    expect(pages.map(({ path }) => path)).toEqual(['/open-organization'])
  })

  test('none in an app that serves no organisation, which stays the same object', () => {
    const app = appOf(null)
    expect(withBuiltInOrganizationPages(app, words)).toBe(app)
  })

  test('no view of the configuration names them', () => {
    const app = appOf({}, [{ name: 'home', path: '/' }])
    expect(declaredApp(withBuiltInOrganizationPages(app, words)).pages).toEqual(app.pages!)
  })
})
