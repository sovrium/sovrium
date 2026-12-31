/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keyOf } from '@/presentation/render/resolve/component-rewrite'
import { applyPageComponentFilters } from './page-component-filters'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const home = {
  name: 'home',
  path: '/',
  components: [
    {
      type: 'command',
      props: {
        pages: [
          { name: 'home', path: '/', title: 'Home' },
          { name: 'payroll', path: '/payroll', title: 'Payroll' },
          { name: 'docs', path: 'https://example.com/docs', title: 'External docs' },
        ],
      },
    },
  ],
} as unknown as Page

const payroll = { name: 'payroll', path: '/payroll', access: ['admin'] } as unknown as Page

const app = {
  name: 'demo',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [home, payroll],
} as unknown as App

const palettePages = (page: Page): readonly { readonly path: string }[] => {
  const palette = (page.components ?? []).find(
    (component) => 'type' in component && component.type === 'command'
  )
  return keyOf(keyOf(palette, 'props'), 'pages') as readonly { readonly path: string }[]
}

describe('applyPageComponentFilters — authored command palette', () => {
  test('drops an authored entry naming a page the anonymous caller may not open', () => {
    const filtered = applyPageComponentFilters({
      rawPage: home,
      app,
      session: undefined,
      parentRecord: undefined,
    })
    expect(palettePages(filtered).map((entry) => entry.path)).toEqual([
      '/',
      'https://example.com/docs',
    ])
  })

  test('keeps that entry for a caller holding the required role', () => {
    const session = {
      userId: 'u1',
      role: 'admin',
    } as unknown as Parameters<typeof applyPageComponentFilters>[0]['session']
    const filtered = applyPageComponentFilters({
      rawPage: home,
      app,
      session,
      parentRecord: undefined,
    })
    expect(palettePages(filtered).map((entry) => entry.path)).toEqual([
      '/',
      '/payroll',
      'https://example.com/docs',
    ])
  })
})
