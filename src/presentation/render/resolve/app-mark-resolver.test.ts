/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolvePageAppMark } from './app-mark-resolver'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const tile = { type: 'container', props: { 'data-app-mark': 'tile' } }

/** A page holding the tile in a sidebar's `header` slot, as the console does. */
const page = {
  name: 'home',
  path: '/',
  components: [{ type: 'sidebar', header: [{ type: 'link', children: [tile] }] }],
} as unknown as Page

const tileOf = (resolved: Page): Record<string, unknown> =>
  (
    (resolved.components as unknown as Record<string, unknown>[])[0]!['header'] as Record<
      string,
      unknown
    >[]
  )[0]!['children'] as unknown as Record<string, unknown>

describe('resolvePageAppMark', () => {
  test('without a logo, writes the monogram into the tile and hides it from assistive technology', () => {
    const app = { name: 'acme-crm', displayName: 'Acme Customer Desk' } as App
    const [filled] = tileOf(resolvePageAppMark(page, app)) as unknown as Record<string, unknown>[]
    expect(filled!['children']).toEqual(['AD'])
    expect(filled!['props']).toMatchObject({
      'data-app-mark': 'monogram',
      'data-testid': 'sidebar-monogram',
      'aria-hidden': 'true',
    })
  })

  test('with a logo, draws it once per scheme, named by its alt', () => {
    const app = {
      name: 'acme-crm',
      design: { logo: { src: '/logos/ink.svg', srcDark: '/logos/paper.svg', alt: 'Acme' } },
    } as unknown as App
    const [filled] = tileOf(resolvePageAppMark(page, app)) as unknown as Record<string, unknown>[]
    const images = filled!['children'] as readonly { readonly props: Record<string, string> }[]
    expect(images.map((image) => image.props['src'])).toEqual([
      '/logos/ink.svg',
      '/logos/paper.svg',
    ])
    expect(images.every((image) => image.props['alt'] === 'Acme')).toBe(true)
  })

  test('returns a page reserving no tile by reference', () => {
    const plain = { name: 'home', path: '/', components: [{ type: 'text', content: 'Hi' }] }
    expect(resolvePageAppMark(plain as unknown as Page, { name: 'x' } as App)).toBe(
      plain as unknown as Page
    )
  })
})
