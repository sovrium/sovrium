/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * The Riverside studio: a home page carrying its 192 and 512 pixel icons, a
 * bookings page, and a catch-all `/:slug` page that would answer any address
 * a system route did not claim first. `install` is passed in, so the same app
 * serves with and without it.
 */
const installableStudio = (install: Record<string, unknown> | undefined) =>
  ({
    name: 'riverside-studio',
    displayName: 'Riverside Studio',
    description: 'Bookings and invoices of the Riverside recording studio',
    ...(install !== undefined && { install }),
    pages: [
      {
        name: 'home',
        path: '/',
        meta: {
          lang: 'en-US',
          title: 'Riverside Studio',
          description: 'The studio home',
          favicons: [
            { rel: 'icon', type: 'image/png', sizes: '192x192', href: './icon-192.png' },
            { rel: 'icon', type: 'image/png', sizes: '512x512', href: './icon-512.png' },
          ],
        },
        components: [{ type: 'text', element: 'h1', content: 'Riverside Studio' }],
      },
      {
        name: 'bookings',
        path: '/bookings',
        meta: { lang: 'en-US', title: 'Bookings', description: 'Studio bookings' },
        components: [{ type: 'text', element: 'h1', content: 'Bookings' }],
      },
      {
        name: 'catch-all',
        path: '/:slug',
        meta: { lang: 'en-US', title: 'Page', description: 'Any other page' },
        components: [{ type: 'text', element: 'h1', content: 'Page' }],
      },
    ],
  }) as const

/** What the manifest bodies need from the test. */
type ManifestFixtures = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'page' | 'startServerWithSchema'
>

/** The body of APP-PAGES-FAVICONSET-010, walked by its @spec and the regression. */
async function expectGeneratedManifest({ page, startServerWithSchema }: ManifestFixtures) {
  // GIVEN: a studio app declaring install, whose home page carries 192 and
  // 512 pixel icons, beside a catch-all page that could swallow any address
  await startServerWithSchema(installableStudio({ shortName: 'Studio', display: 'standalone' }))

  // WHEN: a phone asks for the manifest
  const response = await page.request.get('/manifest.webmanifest')

  // THEN: it is a web app manifest made from the app itself
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toMatch(/^application\/manifest\+json/)
  const manifest = (await response.json()) as {
    name: string
    short_name: string
    description: string
    display: string
    start_url: string
    scope: string
    icons: ReadonlyArray<{ src: string; sizes: string; type?: string }>
  }
  expect(manifest).toMatchObject({
    name: 'Riverside Studio',
    short_name: 'Studio',
    description: 'Bookings and invoices of the Riverside recording studio',
    display: 'standalone',
    start_url: '/',
    scope: '/',
  })
  expect(
    manifest.icons.map((icon) => ({
      path: new URL(icon.src, 'http://localhost').pathname,
      sizes: icon.sizes,
    }))
  ).toEqual([
    { path: '/icon-192.png', sizes: '192x192' },
    { path: '/icon-512.png', sizes: '512x512' },
  ])

  // AND: every page links it, the catch-all page included
  for (const path of ['/', '/bookings', '/anything-else']) {
    await page.goto(path)
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest'
    )
  }

  // GIVEN: the same app without install
  await startServerWithSchema(installableStudio(undefined), { freshDatabase: true })

  // THEN: no manifest is served and no page links one
  expect((await page.request.get('/manifest.webmanifest')).status()).toBe(404)
  await page.goto('/')
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)
}

/** The body of APP-PAGES-FAVICONSET-011, walked by its @spec and the regression. */
async function expectDefaultManifestIcon({ page, startServerWithSchema }: ManifestFixtures) {
  // GIVEN: an installable app with no favicon of any kind
  await startServerWithSchema({
    name: 'opening-hours',
    install: {},
    pages: [
      {
        name: 'hours',
        path: '/',
        meta: { lang: 'en-US', title: 'Opening hours', description: 'When we are open' },
        components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
      },
    ],
  })

  // WHEN: a phone reads its manifest
  const manifest = (await (await page.request.get('/manifest.webmanifest')).json()) as {
    name: string
    icons: ReadonlyArray<{ src: string }>
  }

  // THEN: it names the app and lists at least one icon
  expect(manifest.name).toBe('opening-hours')
  expect(manifest.icons.length).toBeGreaterThan(0)

  // AND: every icon it lists answers with an image, never a 404
  for (const icon of manifest.icons) {
    const answered = await page.request.get(icon.src)
    expect(answered.status(), icon.src).toBe(200)
    expect(answered.headers()['content-type']).toMatch(/^image\//)
  }
}

/** The body of APP-PAGES-FAVICONSET-012, walked by its @spec and the regression. */
async function expectOwnManifestKept({ page, startServerWithSchema }: ManifestFixtures) {
  // GIVEN: an installable app whose home page links a hand-written manifest
  await startServerWithSchema({
    name: 'hand-written-manifest',
    install: {},
    pages: [
      {
        name: 'home',
        path: '/',
        meta: {
          lang: 'en-US',
          title: 'Home',
          description: 'A page with its own manifest',
          favicons: [{ rel: 'manifest', href: './site.webmanifest' }],
        },
        components: [{ type: 'text', element: 'h1', content: 'Home' }],
      },
      {
        name: 'about',
        path: '/about',
        meta: { lang: 'en-US', title: 'About', description: 'A page without one' },
        components: [{ type: 'text', element: 'h1', content: 'About' }],
      },
    ],
  })

  // WHEN: the home page loads
  await page.goto('/')

  // THEN: it carries exactly one manifest link, its own
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1)
  const own = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(new URL(own ?? '', page.url()).pathname).toBe('/site.webmanifest')

  // AND: a page declaring none links the generated one
  await page.goto('/about')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest'
  )
}

/**
 * E2E Tests for Favicons & Multi-Device App Icons
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (15 tests) covering both the simple
 *    `favicon` string property and the comprehensive `favicons` array.
 * 2. @regression test - ONE optimized integration test - multi-server scenarios:
 *    Scenario A: simple favicon variants (string property)
 *    Scenario B: comprehensive multi-device favicon set (array property)
 */

test.describe('US-PAGES-META-FAVICONS: Favicons & Multi-Device App Icons', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per acceptance criterion - EXHAUSTIVE coverage
  // ============================================================================

  test(
    'APP-PAGES-FAVICON-001: should reference default favicon file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon path string
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicon: './public/favicon.ico',
            },
            components: [],
          },
        ],
      })

      // WHEN: value is './public/favicon.ico'
      await page.goto('/')

      // THEN: it should reference default favicon file
      await expect(page.locator('link[rel="icon"][href="./public/favicon.ico"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAVICON-002: should support legacy ICO format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with .ico extension
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test', favicon: './favicon.ico' },
            components: [],
          },
        ],
      })

      // WHEN: path ends with .ico
      await page.goto('/')

      // THEN: it should support legacy ICO format
      const href = await page.locator('link[rel="icon"]').getAttribute('href')
      expect(href).toMatch(/\.ico$/)
    }
  )

  test(
    'APP-PAGES-FAVICON-003: should support PNG format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with .png extension
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test', favicon: './favicon.png' },
            components: [],
          },
        ],
      })

      // WHEN: path ends with .png
      await page.goto('/')

      // THEN: it should support PNG format
      const href = await page.locator('link[rel="icon"]').getAttribute('href')
      expect(href).toMatch(/\.png$/)
    }
  )

  test(
    'APP-PAGES-FAVICON-004: should support modern SVG format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with .svg extension
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicon: './assets/favicon.svg',
            },
            components: [],
          },
        ],
      })

      // WHEN: path ends with .svg
      await page.goto('/')

      // THEN: it should support modern SVG format
      const href = await page.locator('link[rel="icon"]').getAttribute('href')
      expect(href).toMatch(/\.svg$/)
    }
  )

  test(
    'APP-PAGES-FAVICON-005: should use relative file paths',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon path starting with ./
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicon: './public/favicon.ico',
            },
            components: [],
          },
        ],
      })

      // WHEN: pattern enforces relative path prefix
      await page.goto('/')

      // THEN: it should use relative file paths
      const href = await page.locator('link[rel="icon"]').getAttribute('href')
      expect(href).toMatch(/^\.\//)
    }
  )

  test(
    'APP-PAGES-FAVICON-006: should enable quick favicon setup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a simple favicon configuration
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test', favicon: './favicon.ico' },
            components: [],
          },
        ],
      })

      // WHEN: single string path is provided
      await page.goto('/')

      // THEN: it should enable quick favicon setup
      await expect(page.locator('link[rel="icon"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAVICON-007: should provide site branding in tabs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon for browser tab
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test Page',
              description: 'Test',
              favicon: './favicon.ico',
            },
            components: [],
          },
        ],
      })

      // WHEN: favicon is displayed in browser UI
      await page.goto('/')

      // THEN: it should provide site branding in tabs
      await expect(page.locator('link[rel="icon"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAVICON-008: should support both simple and complete configurations',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon versus favicons property
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test', favicon: './favicon.ico' },
            components: [],
          },
        ],
      })

      // WHEN: favicon is simple string, favicons is array of objects
      await page.goto('/')

      // THEN: it should support both simple and complete configurations
      const iconCount = await page.locator('link[rel="icon"]').count()
      expect(iconCount).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-FAVICONSET-001: should define browser icon',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with rel 'icon'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: [{ rel: 'icon', href: './favicon.png' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: rel is 'icon' for standard favicon
      await page.goto('/')

      // THEN: it should define browser icon
      await expect(page.locator('link[rel="icon"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAVICONSET-002: should define Apple touch icon',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with rel 'apple-touch-icon'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: [
                { rel: 'apple-touch-icon', sizes: '180x180', href: './apple-touch-icon.png' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: rel is 'apple-touch-icon' for iOS devices
      await page.goto('/')

      // THEN: it should define Apple touch icon
      await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('sizes', '180x180')
    }
  )

  test(
    'APP-PAGES-FAVICONSET-003: should define Safari mask icon with color',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with rel 'mask-icon'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: [{ rel: 'mask-icon', href: './safari-pinned-tab.svg', color: '#FF5733' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: rel is 'mask-icon' for Safari pinned tabs
      await page.goto('/')

      // THEN: it should define Safari mask icon with color
      await expect(page.locator('link[rel="mask-icon"]')).toHaveAttribute('color', '#FF5733')
    }
  )

  test(
    'APP-PAGES-FAVICONSET-004: should specify icon dimensions for different contexts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with sizes attribute
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: [
                { rel: 'icon', type: 'image/png', sizes: '16x16', href: './favicon-16x16.png' },
                { rel: 'icon', type: 'image/png', sizes: '32x32', href: './favicon-32x32.png' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: sizes is '16x16', '32x32', '180x180', or '192x192'
      await page.goto('/')

      // THEN: it should specify icon dimensions for different contexts
      await expect(page.locator('link[rel="icon"][sizes="16x16"]')).toBeAttached()
      await expect(page.locator('link[rel="icon"][sizes="32x32"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAVICONSET-005: should specify MIME type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with type attribute
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: [{ rel: 'icon', type: 'image/svg+xml', href: './icon.svg' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: type is 'image/png', 'image/x-icon', or 'image/svg+xml'
      await page.goto('/')

      // THEN: it should specify MIME type
      await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAVICONSET-006: should define Safari pinned tab color',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a favicon with color for mask-icon
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: [{ rel: 'mask-icon', href: './safari-tab.svg', color: '#4285F4' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: color is hex value like '#FF5733'
      await page.goto('/')

      // THEN: it should define Safari pinned tab color
      const color = await page.locator('link[rel="mask-icon"]').getAttribute('color')
      expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/)
    }
  )

  test(
    'APP-PAGES-FAVICONSET-007: should provide comprehensive multi-device icon support',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a complete favicon set
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: [
                { rel: 'icon', type: 'image/png', sizes: '16x16', href: './favicon-16x16.png' },
                { rel: 'icon', type: 'image/png', sizes: '32x32', href: './favicon-32x32.png' },
                { rel: 'apple-touch-icon', sizes: '180x180', href: './apple-touch-icon.png' },
                { rel: 'manifest', href: './site.webmanifest' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: array contains icons for all devices (16x16, 32x32, 180x180, 192x192, 512x512, manifest)
      await page.goto('/')

      // THEN: it should provide comprehensive multi-device icon support
      await expect(page.locator('link[rel="icon"]')).toHaveCount(2)
      await expect(page.locator('link[rel="apple-touch-icon"]')).toBeAttached()
      await expect(page.locator('link[rel="manifest"]')).toBeAttached()
    }
  )

  // ── An app that declares no favicon ─────────────────────────────────────
  //
  // Browsers ask every site for `/favicon.ico` on the first visit. The engine answers with one
  // neutral default icon, and only when the app declares none, so a first load logs no error and
  // the tab shows an icon.

  test(
    'APP-PAGES-FAVICONSET-008: an app that declares no favicon answers /favicon.ico with a neutral default icon, cached, and its pages load with no favicon error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an opening-hours page that declares no favicon of any kind
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'hours',
            path: '/',
            meta: { lang: 'en-US', title: 'Opening hours', description: 'When we are open' },
            components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
          },
        ],
      })

      // WHEN: a browser asks for the conventional icon address
      const icon = await page.request.get('/favicon.ico')

      // THEN: it is answered with an image, never a 404, and may be cached
      expect(icon.status()).toBe(200)
      expect(icon.headers()['content-type']).toMatch(/^image\//)
      expect((await icon.body()).byteLength).toBeGreaterThan(0)
      expect(icon.headers()['cache-control']).toMatch(/max-age=[1-9]/)

      // WHEN: a reader opens the page
      const consoleErrors: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })
      const failedIcons: string[] = []
      page.on('response', (response) => {
        if (/favicon|icon/i.test(new URL(response.url()).pathname) && response.status() >= 400) {
          failedIcons.push(`${response.status()} ${response.url()}`)
        }
      })
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Opening hours' })).toBeVisible()

      // THEN: every icon the page asks for is found, and the console stays
      // free of a favicon error
      await page.waitForLoadState('load')
      expect(failedIcons).toEqual([])
      expect(consoleErrors.filter((text) => /favicon|icon|404/i.test(text))).toEqual([])
    }
  )

  test(
    'APP-PAGES-FAVICONSET-009: an app that declares a favicon is never served the default icon in its place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the default icon, as an app without a favicon is served it
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'hours',
            path: '/',
            meta: { lang: 'en-US', title: 'Opening hours', description: 'When we are open' },
            components: [],
          },
        ],
      })
      const fallback = await page.request.get('/favicon.ico')
      expect(fallback.status()).toBe(200)
      const defaultIcon = await fallback.body()

      // AND: a bakery whose pages declare their own icon
      await startServerWithSchema(
        {
          name: 'test-app',
          pages: [
            {
              name: 'bakery',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Rue du Four bakery',
                description: 'Bread from four in the morning',
                favicon: './bakery-icon.svg',
              },
              components: [{ type: 'text', element: 'h1', content: 'Rue du Four bakery' }],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: a reader opens the page
      await page.goto('/')

      // THEN: the page names the declared icon, and only that one
      const icons = page.locator('link[rel="icon"], link[rel="shortcut icon"]')
      await expect(icons).toHaveCount(1)
      const href = await icons.first().getAttribute('href')
      expect(new URL(href ?? '', page.url()).pathname).toBe('/bakery-icon.svg')

      // AND: the conventional address never answers with the default icon
      const conventional = await page.request.get('/favicon.ico')
      if (conventional.status() === 200) {
        expect(Buffer.compare(await conventional.body(), defaultIcon)).not.toBe(0)
      }
    }
  )

  // ── An installable app: a generated web app manifest ──────────
  //
  // The top-level `install` key makes the engine serve `/manifest.webmanifest`,
  // generated from the app itself — its display name, description and favicon
  // set — and link it from every page, so the browser offers to install the
  // app and opens it standalone. The neutral default icon answers for an app
  // that declares none. Without `install`, there is no manifest.

  test(
    'APP-PAGES-FAVICONSET-010: with install declared, /manifest.webmanifest is generated from the app name, description and favicon set and linked from every page; without it there is no manifest',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an installable studio with a catch-all page, then the same app without install
      // WHEN: a phone reads the manifest and each page
      // THEN: it is generated from the app and linked everywhere, and absent without install
      await expectGeneratedManifest({ page, startServerWithSchema })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-FAVICONSET-011: an installable app that declares no icon lists the neutral default icon in its manifest',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an installable app with no favicon of any kind
      // WHEN: a phone reads its manifest
      // THEN: it lists the default icon, which answers with an image
      await expectDefaultManifestIcon({ page, startServerWithSchema })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      expect((await page.request.get('/favicon.ico')).status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-FAVICONSET-012: a page whose favicon set links its own manifest keeps it, and is not given a second one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an installable app whose home page links its own manifest
      // WHEN: the home page and the about page load
      // THEN: home keeps its own, about links the generated one
      await expectOwnManifestKept({ page, startServerWithSchema })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
        'href',
        '/manifest.webmanifest'
      )
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Multi-server: scenario A (simple `favicon` string variants) + scenario B
  // (comprehensive `favicons` array). Reset the public schema between server
  // restarts to avoid auth/session bleed.
  // ============================================================================

  test(
    'APP-PAGES-META-FAVICONS-REGRESSION: user can complete full simple-favicon + multi-device favicon workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, generateStaticSite }) => {
      // Two independent server processes cover (a) simple-string favicon variants
      // across formats (.ico/.png/.svg) and (b) the comprehensive multi-device
      // favicons array. Reset the public schema between restarts so checksum/auth
      // state from scenario A does not leak into scenario B.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Scenario A: simple `favicon` string covering ICO format (001, 002, 005-008) ──

      await test.step('Setup A1: simple favicon with ./public/favicon.ico', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'favicons-regression-a1',
          pages: [
            {
              name: 'test_page',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test Page',
                description: 'Test',
                favicon: './public/favicon.ico',
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FAVICON-001: Reference default favicon file', async () => {
        await expect(page.locator('link[rel="icon"][href="./public/favicon.ico"]')).toBeAttached()
      })

      await test.step('APP-PAGES-FAVICON-002: Support legacy ICO format', async () => {
        const href = await page.locator('link[rel="icon"]').getAttribute('href')
        expect(href).toMatch(/\.ico$/)
      })

      await test.step('APP-PAGES-FAVICON-005: Use relative file paths', async () => {
        const href = await page.locator('link[rel="icon"]').getAttribute('href')
        expect(href).toMatch(/^\.\//)
      })

      await test.step('APP-PAGES-FAVICON-006: Enable quick favicon setup', async () => {
        await expect(page.locator('link[rel="icon"]')).toBeAttached()
      })

      await test.step('APP-PAGES-FAVICON-007: Provide site branding in tabs', async () => {
        await expect(page.locator('link[rel="icon"]')).toBeAttached()
      })

      await test.step('APP-PAGES-FAVICON-008: Support both simple and complete configurations', async () => {
        const iconCount = await page.locator('link[rel="icon"]').count()
        expect(iconCount).toBeGreaterThan(0)
      })

      // ── Scenario A2: simple `favicon` string with PNG format (003) ──

      await test.step('Setup A2: simple favicon with ./favicon.png', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'favicons-regression-a2',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                favicon: './favicon.png',
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FAVICON-003: Support PNG format', async () => {
        const href = await page.locator('link[rel="icon"]').getAttribute('href')
        expect(href).toMatch(/\.png$/)
      })

      // ── Scenario A3: simple `favicon` string with SVG format (004) ──

      await test.step('Setup A3: simple favicon with ./assets/favicon.svg', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'favicons-regression-a3',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                favicon: './assets/favicon.svg',
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FAVICON-004: Support modern SVG format', async () => {
        const href = await page.locator('link[rel="icon"]').getAttribute('href')
        expect(href).toMatch(/\.svg$/)
      })

      // ── Scenario B: comprehensive `favicons` array (FAVICONSET 001-007) ──

      await test.step('Setup B: comprehensive multi-device favicons array', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'favicons-regression-b',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                favicons: [
                  // Basic icon (FAVICONSET-001)
                  { rel: 'icon', href: './favicon.png' },
                  // Icons with sizes (FAVICONSET-004)
                  { rel: 'icon', type: 'image/png', sizes: '16x16', href: './favicon-16x16.png' },
                  { rel: 'icon', type: 'image/png', sizes: '32x32', href: './favicon-32x32.png' },
                  // Icon with MIME type (FAVICONSET-005)
                  { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
                  // Apple touch icon (FAVICONSET-002)
                  { rel: 'apple-touch-icon', sizes: '180x180', href: './apple-touch-icon.png' },
                  // Safari mask icon with color (FAVICONSET-003, FAVICONSET-006)
                  { rel: 'mask-icon', href: './safari-pinned-tab.svg', color: '#FF5733' },
                  // Web manifest (FAVICONSET-007)
                  { rel: 'manifest', href: './site.webmanifest' },
                ],
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FAVICONSET-001: Define browser icon', async () => {
        await expect(page.locator('link[rel="icon"]').first()).toBeAttached()
      })

      await test.step('APP-PAGES-FAVICONSET-002: Define Apple touch icon', async () => {
        await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
          'sizes',
          '180x180'
        )
      })

      await test.step('APP-PAGES-FAVICONSET-003: Define Safari mask icon with color', async () => {
        await expect(page.locator('link[rel="mask-icon"]')).toHaveAttribute('color', '#FF5733')
      })

      await test.step('APP-PAGES-FAVICONSET-004: Specify icon dimensions for different contexts', async () => {
        await expect(page.locator('link[rel="icon"][sizes="16x16"]')).toBeAttached()
        await expect(page.locator('link[rel="icon"][sizes="32x32"]')).toBeAttached()
      })

      await test.step('APP-PAGES-FAVICONSET-005: Specify MIME type', async () => {
        await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toBeAttached()
      })

      await test.step('APP-PAGES-FAVICONSET-006: Define Safari pinned tab color', async () => {
        const color = await page.locator('link[rel="mask-icon"]').getAttribute('color')
        expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/)
      })

      await test.step('APP-PAGES-FAVICONSET-007: Provide comprehensive multi-device icon support', async () => {
        // 4 icons declared: basic, 16x16, 32x32, svg
        await expect(page.locator('link[rel="icon"]')).toHaveCount(4)
        await expect(page.locator('link[rel="apple-touch-icon"]')).toBeAttached()
        await expect(page.locator('link[rel="manifest"]')).toBeAttached()
      })

      // ── Scenario C: an app that declares no favicon, then one that does (008, 009) ──
      let defaultIcon: Buffer = Buffer.alloc(0)

      await test.step('APP-PAGES-FAVICONSET-008: an app with no favicon answers /favicon.ico with a cached default icon', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            pages: [
              {
                name: 'hours',
                path: '/',
                meta: { lang: 'en-US', title: 'Opening hours', description: 'When we are open' },
                components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        const icon = await page.request.get('/favicon.ico')
        expect(icon.status()).toBe(200)
        expect(icon.headers()['content-type']).toMatch(/^image\//)
        expect(icon.headers()['cache-control']).toMatch(/max-age=[1-9]/)
        defaultIcon = await icon.body()
        expect(defaultIcon.byteLength).toBeGreaterThan(0)
        const failedIcons: string[] = []
        page.on('response', (response) => {
          if (/favicon|icon/i.test(new URL(response.url()).pathname) && response.status() >= 400) {
            failedIcons.push(`${response.status()} ${response.url()}`)
          }
        })
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Opening hours' })).toBeVisible()
        await page.waitForLoadState('load')
        expect(failedIcons).toEqual([])
      })

      await test.step('APP-PAGES-FAVICONSET-009: an app that declares a favicon is never served the default icon', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            pages: [
              {
                name: 'bakery',
                path: '/',
                meta: {
                  lang: 'en-US',
                  title: 'Rue du Four bakery',
                  description: 'Bread from four in the morning',
                  favicon: './bakery-icon.svg',
                },
                components: [{ type: 'text', element: 'h1', content: 'Rue du Four bakery' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        const icons = page.locator('link[rel="icon"], link[rel="shortcut icon"]')
        await expect(icons).toHaveCount(1)
        const href = await icons.first().getAttribute('href')
        expect(new URL(href ?? '', page.url()).pathname).toBe('/bakery-icon.svg')
        const conventional = await page.request.get('/favicon.ico')
        if (conventional.status() === 200) {
          expect(Buffer.compare(await conventional.body(), defaultIcon)).not.toBe(0)
        }
      })

      {
        await test.step('APP-PAGES-META-FAVICONS-REGRESSION-2: a bilingual site shows its icon in every language', async () => {
          await startServerWithSchema(bilingualLandingApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-FAVICON-009: /fr/ reads the icon at the root', async () => {
          await page.goto('/fr/')
          const href = await page.locator('link[rel="icon"]').first().getAttribute('href')
          expect(new URL(href ?? '', page.url()).pathname).toBe('/favicon.svg')
        })
      }

      await test.step('APP-PAGES-FAVICON-010: a custom 404 page names its ./ favicon from the root, three segments deep or one', async () => {
        await startServerWithSchema(
          { name: 'boulangerie-marceau', pages: bakeryNotFoundPages },
          { freshDatabase: true }
        )
        expect(await notFoundIconAddress(page, '/x/y/z')).toBe('/favicon.svg')
        expect(await notFoundIconAddress(page, '/x')).toBe('/favicon.svg')
      })

      await test.step('APP-PAGES-FAVICON-011: a custom 404 page under a language prefix names its ./ favicon from the root', async () => {
        await startServerWithSchema(
          {
            name: 'boulangerie-marceau',
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-GB', label: 'English' },
                { code: 'fr', locale: 'fr-FR', label: 'Français' },
              ],
            },
            pages: bakeryNotFoundPages,
          },
          { freshDatabase: true }
        )
        expect(await notFoundIconAddress(page, '/fr/x')).toBe('/favicon.svg')
      })

      await test.step('APP-PAGES-FAVICON-012: the static build writes its 404 page naming the ./ favicon from the root', async () => {
        const outputDir = await generateStaticSite({
          name: 'boulangerie-marceau',
          pages: bakeryNotFoundPages,
        })
        const html = await readFile(join(outputDir, '404.html'), 'utf-8')
        const link = /<link\b[^>]*\brel="icon"[^>]*>/.exec(html)?.[0] ?? ''
        expect(/\bhref="([^"]*)"/.exec(link)?.[1]).toBe('/favicon.svg')
      })

      await test.step('APP-PAGES-FAVICONSET-010: install serves a manifest made from the app, linked from every page', async () => {
        await expectGeneratedManifest({
          page,
          startServerWithSchema: (schema, options) =>
            startServerWithSchema(schema, { ...options, freshDatabase: true }),
        })
      })

      await test.step('APP-PAGES-FAVICONSET-011: an installable app with no icon lists the default icon', async () => {
        await expectDefaultManifestIcon({
          page,
          startServerWithSchema: (schema, options) =>
            startServerWithSchema(schema, { ...options, freshDatabase: true }),
        })
      })

      await test.step('APP-PAGES-FAVICONSET-012: a hand-written manifest link is kept, and not doubled', async () => {
        await expectOwnManifestKept({
          page,
          startServerWithSchema: (schema, options) =>
            startServerWithSchema(schema, { ...options, freshDatabase: true }),
        })
      })
    }
  )

  /**
   * APP-PAGES-FAVICON-009 — a bilingual landing page served at `/en/` and
   * `/fr/`. `./favicon.svg` is written relative to the app's `public/`
   * folder, so the head must not carry it as written: the browser would read it from the page's own
   * address, `/fr/favicon.svg`, which 404s, and `./../favicon.svg` is only right one level deep.
   */
  const bilingualLandingApp = {
    name: 'tablee',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-GB', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
    },
    pages: [
      {
        name: 'home',
        path: '/',
        meta: {
          title: 'Tablée',
          description: 'Table bookings for independent restaurants',
          favicon: './favicon.svg',
        },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Tablée' }],
      },
      {
        name: 'essay',
        path: '/blog/:slug',
        meta: { title: 'Tablée', description: 'An essay', favicon: './favicon.svg' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'An essay' }],
      },
    ],
  }

  test(
    'APP-PAGES-FAVICON-009: a ./ favicon reaches the file at the root of public/ from a page served at a nested address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual app whose pages name ./favicon.svg
      await startServerWithSchema(bilingualLandingApp)

      /** The address the browser will fetch the icon from. */
      const iconAddress = async (): Promise<string> => {
        const href = await page.locator('link[rel="icon"]').first().getAttribute('href')
        return new URL(href ?? '', page.url()).pathname
      }

      // WHEN: a visitor opens the English page
      await page.goto('/en/')

      // THEN: the icon is read from the root of public/
      expect(await iconAddress()).toBe('/favicon.svg')

      // WHEN: they open the French page, one level deeper
      await page.goto('/fr/')

      // THEN: it is the same icon, not /fr/favicon.svg
      expect(await iconAddress()).toBe('/favicon.svg')

      // AND: two levels deep, it is too
      await page.goto('/en/blog/first-evening')
      expect(await iconAddress()).toBe('/favicon.svg')
    }
  )

  /**
   * APP-PAGES-FAVICON-010..012 — a bakery site with its own not-found page.
   * The `/404` page answers every address nothing else claims, so it is
   * served wherever the visitor typed: `/x/y/z`, `/fr/x`. Its own path is
   * `/404`, at the root, so a rule that read the page's path would keep `./favicon.svg` as written,
   * and the browser would look for the icon in the directory of the address it asked for.
   */
  const bakeryNotFoundPages = [
    {
      name: 'home',
      path: '/',
      meta: { title: 'Boulangerie Marceau', favicon: './favicon.svg' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Fresh bread daily' }],
    },
    {
      name: 'not-found',
      path: '/404',
      meta: { title: 'Page not found', favicon: './favicon.svg' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'This loaf is not on the shelf' },
      ],
    },
  ]

  /** Where the browser fetches the icon a 404 answer names, read from the address it is shown at. */
  const notFoundIconAddress = async (
    page: Parameters<Parameters<typeof test>[2]>[0]['page'],
    address: string
  ): Promise<string> => {
    const response = await page.goto(address)
    expect(response?.status(), address).toBe(404)
    await expect(page.getByRole('heading', { name: 'This loaf is not on the shelf' })).toBeVisible()
    const href = await page.locator('link[rel="icon"]').first().getAttribute('href')
    return new URL(href ?? '', page.url()).pathname
  }

  test(
    'APP-PAGES-FAVICON-010: a custom 404 page names its ./ favicon from the root of public/ wherever it answers, three segments deep or one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site whose own /404 page names ./favicon.svg
      await startServerWithSchema({ name: 'boulangerie-marceau', pages: bakeryNotFoundPages })

      // WHEN: a visitor follows a dead link three segments deep
      // THEN: the not-found page names the icon at the root of public/,
      // not /x/y/favicon.svg
      expect(await notFoundIconAddress(page, '/x/y/z')).toBe('/favicon.svg')

      // AND: a dead link one segment deep still names the same icon
      expect(await notFoundIconAddress(page, '/x')).toBe('/favicon.svg')
    }
  )

  test(
    'APP-PAGES-FAVICON-011: a custom 404 page answering under a language prefix names its ./ favicon from the root of public/',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same bakery site in English and French
      await startServerWithSchema({
        name: 'boulangerie-marceau',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
        },
        pages: bakeryNotFoundPages,
      })

      // WHEN: a French visitor follows a dead link
      // THEN: the not-found page names the icon at the root, not /fr/favicon.svg
      expect(await notFoundIconAddress(page, '/fr/x')).toBe('/favicon.svg')
    }
  )

  test(
    'APP-PAGES-FAVICON-012: the static build writes its 404 page naming the ./ favicon from the root of public/, as it does for a page below the root',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: the bakery site with a guide page one directory below the
      // root
      // WHEN: the site is built to static files
      const outputDir = await generateStaticSite({
        name: 'boulangerie-marceau',
        pages: [
          ...bakeryNotFoundPages,
          {
            name: 'sourdough-guide',
            path: '/guides/sourdough',
            meta: { title: 'Keeping a sourdough starter', favicon: './favicon.svg' },
            components: [
              { type: 'text' as const, element: 'h1' as const, content: 'Feed it twice a day' },
            ],
          },
        ],
      })

      /** The href of the icon link a built file names. */
      const iconHref = async (file: string): Promise<string | undefined> => {
        const html = await readFile(join(outputDir, file), 'utf-8')
        const link = /<link\b[^>]*\brel="icon"[^>]*>/.exec(html)?.[0] ?? ''
        return /\bhref="([^"]*)"/.exec(link)?.[1]
      }

      // THEN (control): the page below the root names the icon from the root
      expect(await iconHref('guides/sourdough.html')).toBe('/favicon.svg')

      // AND: the 404 page, which a host serves at any missing address, names
      // it the same way rather than as ./favicon.svg
      expect(await iconHref('404.html')).toBe('/favicon.svg')
    }
  )
})
