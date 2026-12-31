/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MANIFEST_ICON,
  appIconsOf,
  buildWebAppManifest,
  declaresFavicon,
} from './install-service'
import type { App } from '../app'

const app = (overrides: Partial<App>) => ({ name: 'riverside-studio', ...overrides }) as App

const HOME_ICONS = [
  { rel: 'icon', type: 'image/png', sizes: '32x32', href: './favicon-32.png' },
  { rel: 'icon', type: 'image/png', sizes: '192x192', href: './icon-192.png' },
  { rel: 'icon', type: 'image/png', sizes: '512x512', href: '/icon-512.png' },
]

/** A home page whose favicon set is `HOME_ICONS`, as the app declares it. */
const PAGES_WITH_ICONS = [
  { name: 'home', path: '/', meta: { favicons: HOME_ICONS } },
] as unknown as App['pages']

describe('buildWebAppManifest', () => {
  test('answers nothing for an app that does not declare install', () => {
    expect(buildWebAppManifest(app({}), HOME_ICONS)).toBeUndefined()
  })

  test('builds the manifest from the app, its home icons and its primary colour', () => {
    const manifest = buildWebAppManifest(
      app({
        displayName: 'Riverside Studio',
        description: 'Bookings of the studio',
        install: { shortName: 'Studio' },
        design: { colors: { primary: '#1f6feb' } } as unknown as App['design'],
        pages: PAGES_WITH_ICONS,
      }),
      HOME_ICONS
    )
    expect(manifest).toEqual({
      name: 'Riverside Studio',
      short_name: 'Studio',
      description: 'Bookings of the studio',
      display: 'standalone',
      start_url: '/',
      scope: '/',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
      theme_color: '#1f6feb',
    })
  })

  test('falls back to the name, and lists the default icon when no page declares a favicon', () => {
    const manifest = buildWebAppManifest(app({ install: { display: 'minimal-ui' } }), [])
    expect(manifest?.name).toBe('riverside-studio')
    expect(manifest?.short_name).toBe('riverside-studio')
    expect(manifest?.display).toBe('minimal-ui')
    expect(manifest?.icons).toEqual([DEFAULT_MANIFEST_ICON])
  })

  test('lists no icon when the app declares a favicon but the home set has no manifest size', () => {
    const pages = [
      { name: 'home', path: '/', meta: { favicon: './favicon.ico' } },
    ] as unknown as App['pages']
    expect(buildWebAppManifest(app({ install: {}, pages }), [])?.icons).toEqual([])
  })
})

describe('declaresFavicon', () => {
  test('is true when any page names a favicon, in either form', () => {
    expect(declaresFavicon(app({ pages: PAGES_WITH_ICONS }))).toBe(true)
  })

  test('is false for an app with no page or no favicon', () => {
    expect(declaresFavicon(app({}))).toBe(false)
    const pages = [{ name: 'home', path: '/' }] as unknown as App['pages']
    expect(declaresFavicon(app({ pages }))).toBe(false)
  })
})

describe('appIconsOf', () => {
  test('keeps the 192, 512 and SVG entries in declared order, leaving the rest out', () => {
    const icons = appIconsOf([
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: './icon-32.png' },
      { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
      { rel: 'icon', type: 'image/png', sizes: '512x512', href: './icon-512.png' },
      { rel: 'mask-icon', sizes: '192x192', href: './mask.svg' },
      { rel: 'apple-touch-icon', sizes: '192x192', href: './touch.png' },
    ])
    expect(icons.map((icon) => icon.href)).toEqual(['./icon.svg', './icon-512.png', './touch.png'])
  })
})
