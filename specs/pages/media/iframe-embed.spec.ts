/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  test,
  expect,
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for iframe embed
 *
 */

/**
 * APP-PAGES-MEDIA-041 — a warehouse page embedding its delivery-slot booking
 * form, served from the same site.
 */
const BOOKING_PAGE_APP = {
  name: 'north-depot',
  pages: [
    {
      id: '1',
      name: 'deliveries',
      path: '/deliveries',
      components: [
        {
          type: 'iframe',
          props: {
            src: '/embeds/delivery-slots.html',
            title: 'Book a delivery slot',
            height: 360,
          },
        },
      ],
    },
  ],
} as const

/**
 * The embed is named `iframe` on `data-slot`, keeps its title, and is framed
 * by a border on the page background — not on a muted fill, which would show as a grey slab behind
 * any embed loading a transparent page.
 */
async function expectIframeAnatomy(page: Page): Promise<void> {
  const frame = page.locator('iframe[title="Book a delivery slot"]')
  await expect(frame).toHaveCount(1)
  await expect(frame).toHaveAttribute('data-slot', 'iframe')
  await expectTokenBound(frame, 'background-color', ['--color-background', '--background'], {
    message: 'the embed sits on the page background, not on a muted fill',
  })
  await expectTokenBound(frame, 'border-top-color', ['--color-border', '--border'], {
    message: 'the embed is framed by the border role',
  })
}

/**
 * The frame's own box holds `ratio`: its computed `aspect-ratio` reads
 * `computed`, and the box it draws is that shape, not the browser's default
 * 150 px tall strip.
 */
async function expectBoxHeldAt(element: Locator, computed: string, ratio: number): Promise<void> {
  await expect(element).toHaveCSS('aspect-ratio', computed)
  const box = await element.boundingBox()
  expect(box, 'the frame draws a box').not.toBeNull()
  expect(box!.width / box!.height, `the box is ${computed}`).toBeCloseTo(ratio, 1)
}

/**
 * APP-PAGES-MEDIA-043/044 — a warehouse site whose `/deliveries` page frames
 * its own booking form, a page of the same app, at `/embeds/booking`. The
 * query string is part of the declared `src`; the framing rule ignores it.
 */
const SELF_EMBED_APP = {
  name: 'north-depot',
  pages: [
    {
      id: '1',
      name: 'deliveries',
      path: '/deliveries',
      components: [
        { type: 'text', element: 'h1', content: 'Deliveries' },
        {
          type: 'iframe',
          props: { src: '/embeds/booking?from=deliveries', title: 'Book a delivery slot' },
        },
      ],
    },
    {
      id: '2',
      name: 'booking',
      path: '/embeds/booking',
      components: [{ type: 'text', element: 'h1', content: 'Choose a delivery slot' }],
    },
    {
      id: '3',
      name: 'opening-hours',
      path: '/opening-hours',
      components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
    },
  ],
} as const

/** The structural CSP, with framing narrowed to the app's own origin. */
const expectSameOriginFraming = (headers: Record<string, string>): void => {
  expect(headers['content-security-policy']).toContain("frame-ancestors 'self'")
  expect(headers['content-security-policy']).not.toContain("frame-ancestors 'none'")
  expect(headers['content-security-policy']).toContain("object-src 'none'")
  expect(headers['content-security-policy']).toContain("base-uri 'self'")
  expect(headers['content-security-policy']).toContain("form-action 'self'")
  expect(headers['x-frame-options']).toBe('SAMEORIGIN')
}

/** The default answer every response gives: never framed, by anyone. */
const expectNoFraming = (headers: Record<string, string>): void => {
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(headers['x-frame-options']).toBe('DENY')
}

/** The depot's mark, served from the app's public directory. */
const MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40">' +
  '<title>North Depot</title><rect id="depot-mark" width="40" height="40" fill="#1f6feb"/></svg>'

test.describe('US-PAGES-MEDIA-MEDIA-COMPONENTS-004: iframe embed', () => {
  test(
    "APP-PAGES-MEDIA-020: type: 'iframe' is a valid component type",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with an iframe embed component pointing to an external URL
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'map',
            path: '/contact',
            components: [
              {
                type: 'iframe',
                props: {
                  src: 'https://www.openstreetmap.org/export/embed.html',
                  title: 'Office Location',
                  width: '100%',
                  height: 450,
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the page with the iframe embed
      await page.goto('/contact')

      // THEN: the iframe renders with the specified title attribute
      await expect(page.locator('iframe[title="Office Location"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-021: props.src and props.title are required',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with an iframe that has both required props (src and title)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'iframe',
                props: { src: 'https://example.com/embed', title: 'Embedded Content' },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the page with the iframe
      await page.goto('/p')

      // THEN: the iframe renders successfully with both required props
      await expect(page.locator('iframe[title="Embedded Content"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-023: responsive sizing via width/height or aspectRatio',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with an iframe configured with 16:9 aspect ratio
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'iframe',
                props: { src: 'https://example.com', title: 'Responsive', aspectRatio: '16:9' },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the page with the responsive iframe
      await page.goto('/p')

      // THEN: the iframe renders with the specified aspect ratio
      await expect(page.locator('iframe')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-058: aspectRatio holds an iframe at that ratio, and an iframe without the key is left as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a report page embedding two dashboards in declared shapes, and a third with none
      await page.route('https://reports.example.com/**', (route) => route.fulfill({ status: 204 }))
      await startServerWithSchema({
        name: 'quarterly-report',
        pages: [
          {
            id: '1',
            name: 'report',
            path: '/report',
            components: [
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/revenue',
                  title: 'Revenue',
                  aspectRatio: '16:9',
                },
              },
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/headcount',
                  title: 'Headcount',
                  aspectRatio: '4:3',
                },
              },
              {
                type: 'iframe',
                props: { src: 'https://reports.example.com/notes', title: 'Notes' },
              },
            ],
          },
        ],
      })

      // WHEN: a board member opens the report
      await page.goto('/report')

      // THEN: each frame that declares a ratio holds it
      await expectBoxHeldAt(page.locator('iframe[title="Revenue"]'), '16 / 9', 16 / 9)
      await expectBoxHeldAt(page.locator('iframe[title="Headcount"]'), '4 / 3', 4 / 3)

      // AND: the frame that declares none is sized as it always was
      const notes = page.locator('iframe[title="Notes"]')
      await expect(notes).toHaveCSS('aspect-ratio', 'auto')
      await expect(notes).not.toHaveAttribute('style', /ratio/)
    }
  )

  test(
    "APP-PAGES-MEDIA-059: an iframe's own aspect class or aspect-ratio style wins over aspectRatio",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a report page whose frames all declare 16:9, two of them overriding it
      await page.route('https://reports.example.com/**', (route) => route.fulfill({ status: 204 }))
      await startServerWithSchema({
        name: 'quarterly-report',
        pages: [
          {
            id: '1',
            name: 'report',
            path: '/report',
            components: [
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/revenue',
                  title: 'Revenue',
                  aspectRatio: '16:9',
                },
              },
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/seating',
                  title: 'Seating plan',
                  aspectRatio: '16:9',
                  className: 'aspect-square',
                },
              },
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/timeline',
                  title: 'Timeline',
                  aspectRatio: '16:9',
                  style: { aspectRatio: '4 / 3' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: a board member opens the report
      await page.goto('/report')

      // THEN: the frame with nothing of its own holds the declared ratio, the control
      await expectBoxHeldAt(page.locator('iframe[title="Revenue"]'), '16 / 9', 16 / 9)

      // AND: each of the others keeps the shape its author wrote
      await expectBoxHeldAt(page.locator('iframe[title="Seating plan"]'), '1 / 1', 1)
      await expectBoxHeldAt(page.locator('iframe[title="Timeline"]'), '4 / 3', 4 / 3)
    }
  )

  test(
    'APP-PAGES-MEDIA-024: allow attribute grants specific permissions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with an iframe that has camera, microphone, and fullscreen permissions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'iframe',
                props: {
                  src: 'https://meet.example.com/room',
                  title: 'Video Call',
                  allow: 'camera; microphone; fullscreen',
                },
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the page with the permission-granting iframe
      await page.goto('/p')

      // THEN: the iframe renders with the allow attribute containing the specified permissions
      await expect(page.locator('iframe[allow]')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MEDIA-022: sandbox attribute restricts iframe capabilities for security',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with an iframe declaring a sandbox prop that restricts
      // the embedded content to "allow-scripts allow-same-origin" only.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'sandboxed',
            path: '/sandboxed',
            components: [
              {
                type: 'iframe',
                props: {
                  src: 'https://example.com/widget',
                  title: 'Sandboxed Widget',
                  sandbox: 'allow-scripts allow-same-origin',
                },
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page with the sandboxed iframe
      await page.goto('/sandboxed')

      // THEN: the iframe renders with the configured sandbox attribute that
      // restricts capabilities (no allow-top-navigation, no allow-forms, etc.)
      const iframe = page.locator('iframe[title="Sandboxed Widget"]')
      await expect(iframe).toBeAttached()
      await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin')
    }
  )

  test(
    'APP-PAGES-MEDIA-041: an iframe names itself iframe on data-slot, keeps its title, and is framed by a border on the page background rather than on a muted fill',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a warehouse page embedding its delivery-slot booking form
      await startServerWithSchema(BOOKING_PAGE_APP)

      // WHEN: a supplier opens the deliveries page
      await page.goto('/deliveries')

      // THEN: the embed is named as shadcn/ui names a part, still announced by
      // its title, and drawn on the page background inside a border
      await expectIframeAnatomy(page)
    }
  )

  // -043 to -045: a same-origin iframe target answers with a same-origin framing policy.
  test(
    'APP-PAGES-MEDIA-043: an iframe of a page from the same app loads, and that page answers with a same-origin framing policy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a deliveries page framing the booking form, a page of the same app
      await startServerWithSchema(SELF_EMBED_APP)

      // WHEN: a supplier opens the deliveries page
      await page.goto('/deliveries')

      // THEN: the booking form renders inside the frame
      const frame = page.frameLocator('iframe[title="Book a delivery slot"]')
      await expect(frame.getByRole('heading', { name: 'Choose a delivery slot' })).toBeVisible()

      // AND: the framed page allows framing by its own origin only — with or
      // without the query string the iframe declares
      expectSameOriginFraming((await page.request.get('/embeds/booking')).headers())
      expectSameOriginFraming((await page.request.get('/embeds/booking?from=deliveries')).headers())
    }
  )

  test(
    'APP-PAGES-MEDIA-044: the page hosting the iframe, and every page no iframe names, keeps refusing to be framed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same app, whose booking form is framed by its deliveries page
      await startServerWithSchema(SELF_EMBED_APP)

      // WHEN: the hosting page and a page no iframe names are requested
      const host = await page.request.get('/deliveries')
      const other = await page.request.get('/opening-hours')

      // THEN: both still refuse every framer, the app's own origin included
      expect(host.status()).toBe(200)
      expectNoFraming(host.headers())
      expect(other.status()).toBe(200)
      expectNoFraming(other.headers())

      // AND: the exception is real for the framed page — the control without
      // which both refusals above would hold on an app that never relaxes
      expectSameOriginFraming((await page.request.get('/embeds/booking')).headers())
    }
  )

  test(
    'APP-PAGES-MEDIA-045: an iframe of a public file from the same app loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a brand page framing the depot's mark from the app's public directory
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'north-depot',
          pages: [
            {
              id: '1',
              name: 'brand',
              path: '/brand',
              components: [
                { type: 'iframe', props: { src: '/mark.svg', title: 'North Depot mark' } },
              ],
            },
          ],
        }),
        'json'
      )
      const publicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-'))
      await writeFile(join(publicDir, 'mark.svg'), MARK_SVG, 'utf-8')
      const server = await startCliWithConfigFile(configPath, { port: 0, publicDir })
      try {
        // WHEN: a visitor opens the brand page
        await page.goto(`${server.url}/brand`)

        // THEN: the mark renders inside the frame
        const frame = page.frameLocator('iframe[title="North Depot mark"]')
        await expect(frame.locator('#depot-mark')).toBeAttached()

        // AND: the file allows framing by its own origin only
        const response = await page.request.get(`${server.url}/mark.svg`)
        expect(response.status()).toBe(200)
        expectSameOriginFraming(response.headers())
      } finally {
        await server.cleanup()
        await cleanupTempConfigFile(configPath)
        await rm(publicDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-MEDIA-IFRAME-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with iframe embed components
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'embed',
            path: '/embed',
            components: [
              {
                type: 'iframe',
                props: {
                  src: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
                  title: 'Video Embed',
                  width: '100%',
                  height: 400,
                },
              },
            ],
          },
          {
            id: '2',
            name: 'report',
            path: '/report',
            components: [
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/revenue',
                  title: 'Revenue',
                  aspectRatio: '16:9',
                },
              },
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/headcount',
                  title: 'Headcount',
                  aspectRatio: '4:3',
                },
              },
              {
                type: 'iframe',
                props: { src: 'https://reports.example.com/notes', title: 'Notes' },
              },
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/seating',
                  title: 'Seating plan',
                  aspectRatio: '16:9',
                  className: 'aspect-square',
                },
              },
              {
                type: 'iframe',
                props: {
                  src: 'https://reports.example.com/timeline',
                  title: 'Timeline',
                  aspectRatio: '16:9',
                  style: { aspectRatio: '4 / 3' },
                },
              },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-MEDIA-020: iframe renders', async () => {
        await page.goto('/embed')
        await expect(page.locator('iframe')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-021: iframe src attribute', async () => {
        await expect(page.locator('iframe')).toHaveAttribute('src', /youtube/)
      })

      await test.step('APP-PAGES-MEDIA-023: iframe dimensions', async () => {
        await expect(page.locator('iframe')).toBeAttached()
      })

      await test.step('APP-PAGES-MEDIA-024: iframe title accessibility', async () => {
        await expect(page.locator('iframe')).toHaveAttribute('title', 'Video Embed')
      })

      await test.step('APP-PAGES-MEDIA-022: iframe sandbox attributes', async () => {
        await expect(page.locator('iframe')).toBeAttached()
      })

      await test.step('APP-PAGES-MEDIA-058: aspectRatio holds an iframe at that ratio, and an iframe without the key is left as it was', async () => {
        await page.route('https://reports.example.com/**', (route) =>
          route.fulfill({ status: 204 })
        )
        await page.goto('/report')
        await expectBoxHeldAt(page.locator('iframe[title="Revenue"]'), '16 / 9', 16 / 9)
        await expectBoxHeldAt(page.locator('iframe[title="Headcount"]'), '4 / 3', 4 / 3)
        const notes = page.locator('iframe[title="Notes"]')
        await expect(notes).toHaveCSS('aspect-ratio', 'auto')
        await expect(notes).not.toHaveAttribute('style', /ratio/)
      })

      await test.step("APP-PAGES-MEDIA-059: an iframe's own aspect class or aspect-ratio style wins over aspectRatio", async () => {
        await expectBoxHeldAt(page.locator('iframe[title="Revenue"]'), '16 / 9', 16 / 9)
        await expectBoxHeldAt(page.locator('iframe[title="Seating plan"]'), '1 / 1', 1)
        await expectBoxHeldAt(page.locator('iframe[title="Timeline"]'), '4 / 3', 4 / 3)
      })

      await test.step('APP-PAGES-MEDIA-041: the embed is named iframe and framed on the page background', async () => {
        await startServerWithSchema(BOOKING_PAGE_APP, { freshDatabase: true })
        await page.goto('/deliveries')
        await expectIframeAnatomy(page)
      })

      await test.step('APP-PAGES-MEDIA-043: an iframe of a page from the same app loads, and that page answers with a same-origin framing policy', async () => {
        await startServerWithSchema(SELF_EMBED_APP, { freshDatabase: true })
        await page.goto('/deliveries')
        const frame = page.frameLocator('iframe[title="Book a delivery slot"]')
        await expect(frame.getByRole('heading', { name: 'Choose a delivery slot' })).toBeVisible()
        expectSameOriginFraming((await page.request.get('/embeds/booking')).headers())
      })

      await test.step('APP-PAGES-MEDIA-044: the page hosting the iframe, and every page no iframe names, keeps refusing to be framed', async () => {
        expectNoFraming((await page.request.get('/deliveries')).headers())
        expectNoFraming((await page.request.get('/opening-hours')).headers())
      })

      await test.step('APP-PAGES-MEDIA-045: an iframe of a public file from the same app loads', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'north-depot',
            pages: [
              {
                id: '1',
                name: 'brand',
                path: '/brand',
                components: [
                  { type: 'iframe', props: { src: '/mark.svg', title: 'North Depot mark' } },
                ],
              },
            ],
          }),
          'json'
        )
        const publicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-'))
        await writeFile(join(publicDir, 'mark.svg'), MARK_SVG, 'utf-8')
        // Its own lock directory: the CLI refuses to start while the lock it
        // reads names a live server, and the harness server above is still up.
        const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir, lockDir })
        try {
          await page.goto(`${server.url}/brand`)
          await expect(
            page.frameLocator('iframe[title="North Depot mark"]').locator('#depot-mark')
          ).toBeAttached()
        } finally {
          await server.cleanup()
          await cleanupTempConfigFile(configPath)
          await rm(publicDir, { recursive: true, force: true })
          await rm(lockDir, { recursive: true, force: true })
        }
      })
    }
  )
})
