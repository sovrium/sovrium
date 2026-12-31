/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the resource hints the engine writes for a page
 *
 * Source: src/presentation/render/page/page-head.tsx (the head the engine draws)
 *
 * The engine writes a page's hints from what it already knows when it draws the
 * page: the font files its design draws with are preloaded, one image is fetched
 * first, and the other origins it loads from are connected to early. Nothing in
 * the config lists them: `meta.preload`, `meta.dnsPrefetch` and an analytics
 * provider's `dnsPrefetch` are refused, and `meta.customElements` stays the
 * author's way to add a head element of their own.
 *
 * Test Organization:
 * 1. @spec tests - one per acceptance criterion (PRELOAD-001..010, DNS-001..010)
 * 2. @regression test - ONE workflow: a plain page, then a page with outside fonts
 *    and a head element of the author's own
 */

/** `sovrium validate` on `config`: its exit code and what it printed to stderr. */
const validateReport = async (
  config: object
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** The meta every page below carries: a title and a language, nothing about hints. */
const PAGE_META = { lang: 'en-US', title: 'Trailhead 40', description: 'A pack for long trails' }

/** A product page with three plain images, none of which the author configured. */
const GALLERY_PAGE_APP = {
  name: 'outdoor-shop',
  pages: [
    {
      name: 'product',
      path: '/',
      meta: PAGE_META,
      components: [
        { type: 'text', element: 'h1', content: 'Trailhead 40' },
        {
          type: 'image',
          props: { src: '/images/trailhead-front.jpg', alt: 'Front of the pack' },
        },
        {
          type: 'image',
          props: { src: '/images/trailhead-side.jpg', alt: 'Side of the pack' },
        },
        {
          type: 'image',
          props: { src: '/images/trailhead-back.jpg', alt: 'Back of the pack' },
        },
      ],
    },
  ],
} as const

/** A page with no image and no outside origin: text only, the default design. */
const PLAIN_PAGE_APP = {
  name: 'outdoor-shop',
  pages: [
    {
      name: 'about',
      path: '/',
      meta: PAGE_META,
      components: [
        { type: 'text', element: 'h1', content: 'About Trailhead' },
        { type: 'text', element: 'p', content: 'We make packs for three-day hikes.' },
      ],
    },
  ],
} as const

/**
 * A page whose body text is drawn with a face served from another origin, which
 * also loads Google Fonts and adds a head element of the author's own.
 */
const OUTSIDE_FONTS_APP = {
  name: 'outdoor-shop',
  design: {
    typeScale: {
      families: {
        body: { family: 'Inter', url: 'https://fonts.bunny.net/css?family=inter:400,600' },
      },
    },
  },
  pages: [
    {
      name: 'about',
      path: '/',
      meta: {
        ...PAGE_META,
        googleFonts: 'https://fonts.googleapis.com/css2?family=Lora&display=swap',
        customElements: [
          {
            type: 'link',
            attrs: { rel: 'preconnect', href: 'https://media.trailhead.example' },
          },
        ],
      },
      components: [{ type: 'text', element: 'h1', content: 'About Trailhead' }],
    },
  ],
} as const

/** The Plausible provider, loading its tag from plausible.io. */
const PLAUSIBLE_PROVIDER = {
  name: 'plausible',
  scripts: [{ src: 'https://plausible.io/js/script.js', async: true, defer: true }],
} as const

/** A home page whose `meta.analytics` loads the Plausible tag from another origin. */
const PLAUSIBLE_HOME_PAGE = {
  name: 'home',
  path: '/',
  meta: { ...PAGE_META, analytics: { providers: [PLAUSIBLE_PROVIDER] } },
  components: [{ type: 'text', element: 'h1', content: 'Trailhead 40' }],
} as const

/** The app serving {@link PLAUSIBLE_HOME_PAGE}. */
const PLAUSIBLE_APP = { name: 'outdoor-shop', pages: [PLAUSIBLE_HOME_PAGE] } as const

/** Six script hosts, one per script, in the order a page loads them. */
const SIX_SCRIPT_HOSTS = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://code.jquery.com',
  'https://ajax.googleapis.com',
  'https://cdn.skypack.dev',
] as const

/** An app consent block declaring the `analytics` purpose. */
const ANALYTICS_CONSENT = {
  purposes: [
    {
      id: 'analytics',
      label: 'Audience measurement',
      description: 'Counts visits to see which pages help our readers.',
    },
  ],
  policyHref: '/privacy',
} as const

/**
 * The regression's one app for the image and origin criteria: each page is the
 * page of one criterion above, at its own address.
 */
const HINTS_SHOWCASE_APP = {
  name: 'outdoor-shop',
  pages: [
    { ...GALLERY_PAGE_APP.pages[0], name: 'gallery', path: '/gallery' },
    {
      ...GALLERY_PAGE_APP.pages[0],
      name: 'badge',
      path: '/badge',
      components: [
        { type: 'image', props: { src: '/images/badge.png', alt: 'Award badge', loading: 'lazy' } },
        ...GALLERY_PAGE_APP.pages[0].components,
      ],
    },
    {
      name: 'nested',
      path: '/nested',
      meta: PAGE_META,
      components: [
        {
          type: 'container',
          children: [
            {
              type: 'card',
              children: [
                { type: 'image', props: { src: '/images/trail.jpg', alt: 'A mountain trail' } },
              ],
            },
          ],
        },
        {
          type: 'grid',
          children: [
            { type: 'image', props: { src: '/images/camp.jpg', alt: 'A camp at dusk' } },
            { type: 'image', props: { src: '/images/river.jpg', alt: 'A river crossing' } },
          ],
        },
      ],
    },
    {
      name: 'stats',
      path: '/stats',
      meta: PAGE_META,
      scripts: {
        externalScripts: [
          { src: 'https://cdn.jsdelivr.net/npm/chartist/dist/index.umd.js' },
          { src: '/js/trail-stats.js' },
        ],
      },
      components: [{ type: 'text', element: 'h1', content: 'Trail statistics' }],
    },
    {
      name: 'libraries',
      path: '/libraries',
      meta: PAGE_META,
      scripts: { externalScripts: SIX_SCRIPT_HOSTS.map((host) => ({ src: `${host}/lib.js` })) },
      components: [{ type: 'text', element: 'h1', content: 'Trail statistics' }],
    },
    {
      ...PLAUSIBLE_HOME_PAGE,
      name: 'plausible',
      path: '/plausible',
      scripts: { externalScripts: [{ src: 'https://plausible.io/js/embed.host.js' }] },
    },
  ],
} as const

test.describe('US-PAGES-META-PERFORMANCE-HINTS-RESOURCE-HINTS: Resource Hints (Preload, Prefetch, Preconnect, DNS Prefetch)', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — fonts, images, refusals (PRELOAD-001..010)
  // ============================================================================

  test(
    'APP-PAGES-PRELOAD-001: validation refuses meta.preload, saying the engine preloads what a page draws with',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a config written for an older release that preloads a font file by hand
      // WHEN: the config is validated
      const refused = await validateReport({
        name: 'outdoor-shop',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: {
              ...PAGE_META,
              preload: [{ href: '/fonts/inter.woff2', as: 'font', type: 'font/woff2' }],
            },
            components: [],
          },
        ],
      })

      // THEN: it is refused, naming the key and the head element the author can still write
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('`preload` has been removed')
      expect(refused.stderr).toContain('`meta.customElements`')
    }
  )

  test(
    'APP-PAGES-PRELOAD-002: a page drawn with the default design preloads its one self-hosted font file, as a font fetched in CORS mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose design names no face of its own
      await startServerWithSchema(PLAIN_PAGE_APP)

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the head preloads exactly one font file, the self-hosted sans face
      const fontPreloads = page.locator('link[rel="preload"][as="font"]')
      await expect(fontPreloads).toHaveCount(1)
      await expect(fontPreloads).toHaveAttribute(
        'href',
        /^\/assets\/fonts\/geist-[0-9a-f]+\.woff2$/
      )
      await expect(fontPreloads).toHaveAttribute('type', 'font/woff2')
      await expect(fontPreloads).toHaveAttribute('crossorigin', 'anonymous')
    }
  )

  test(
    'APP-PAGES-PRELOAD-003: a page whose body face is served from another origin preloads no self-hosted font file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a design whose body text uses a face from a font service
      await startServerWithSchema(OUTSIDE_FONTS_APP)

      // WHEN: a visitor opens the page
      await page.goto('/')

      // THEN: no self-hosted font is preloaded, since no text is drawn with it
      await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PRELOAD-004: a font preload is written once per file, never twice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page drawn with the default design that also names the default sans
      // face for its headings
      await startServerWithSchema({
        ...PLAIN_PAGE_APP,
        design: { typeScale: { families: { title: { family: 'Geist' } } } },
      })

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the body and the headings share one file, preloaded once; the mono face,
      // which no text on the page draws with, is not preloaded
      await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(1)
      await expect(
        page.locator('link[rel="preload"][as="font"][href*="/assets/fonts/geist-mono-"]')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PRELOAD-005: the first image of a page is fetched with high priority and not lazily, and the images after it load lazily',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a product page with three plain images, none configured by the author
      await startServerWithSchema(GALLERY_PAGE_APP)

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the first image is fetched first, the two others wait for the viewport
      const first = page.locator('img[alt="Front of the pack"]')
      await expect(first).toHaveAttribute('fetchpriority', 'high')
      await expect(first).not.toHaveAttribute('loading', 'lazy')
      await expect(page.locator('img[alt="Side of the pack"]')).toHaveAttribute('loading', 'lazy')
      await expect(page.locator('img[alt="Back of the pack"]')).toHaveAttribute('loading', 'lazy')
    }
  )

  test(
    "APP-PAGES-PRELOAD-006: an image the author set to load lazily keeps it, and the next image takes the page's priority",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose first image the author deliberately deferred
      await startServerWithSchema({
        ...GALLERY_PAGE_APP,
        pages: [
          {
            ...GALLERY_PAGE_APP.pages[0],
            components: [
              {
                type: 'image',
                props: { src: '/images/badge.png', alt: 'Award badge', loading: 'lazy' },
              },
              ...GALLERY_PAGE_APP.pages[0].components,
            ],
          },
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the deferred image stays deferred with no priority, and the first image
      // the author left unconfigured is the one fetched first
      const badge = page.locator('img[alt="Award badge"]')
      await expect(badge).toHaveAttribute('loading', 'lazy')
      await expect(badge).not.toHaveAttribute('fetchpriority', /.*/)
      await expect(page.locator('img[alt="Front of the pack"]')).toHaveAttribute(
        'fetchpriority',
        'high'
      )
    }
  )

  test(
    'APP-PAGES-PRELOAD-007: a page with no image and no outside origin carries no priority or preconnect hint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a text-only page on the default design, loading nothing from another origin
      await startServerWithSchema(PLAIN_PAGE_APP)

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the head connects to no origin early and nothing claims a fetch priority
      await expect(page.locator('link[rel="preconnect"]')).toHaveCount(0)
      await expect(page.locator('link[rel="dns-prefetch"]')).toHaveCount(0)
      await expect(page.locator('[fetchpriority]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PRELOAD-008: exactly one image per page is fetched with high priority, the first in reading order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose images sit in two blocks, the first one nested in a card
      await startServerWithSchema({
        name: 'outdoor-shop',
        pages: [
          {
            name: 'product',
            path: '/',
            meta: PAGE_META,
            components: [
              {
                type: 'container',
                children: [
                  {
                    type: 'card',
                    children: [
                      {
                        type: 'image',
                        props: { src: '/images/trail.jpg', alt: 'A mountain trail' },
                      },
                    ],
                  },
                ],
              },
              {
                type: 'grid',
                children: [
                  { type: 'image', props: { src: '/images/camp.jpg', alt: 'A camp at dusk' } },
                  { type: 'image', props: { src: '/images/river.jpg', alt: 'A river crossing' } },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: one image only is fetched first, and it is the first one the reader meets
      await expect(page.locator('img[fetchpriority="high"]')).toHaveCount(1)
      await expect(page.locator('img[alt="A mountain trail"]')).toHaveAttribute(
        'fetchpriority',
        'high'
      )
    }
  )

  test(
    'APP-PAGES-PRELOAD-009: in low-data mode a page carries no font preload, no preconnect and no fetch priority',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with images, an outside analytics tag and the default design, on an
      // instance whose operator serves the low-data variant to every visitor
      await startServerWithSchema(
        {
          ...PLAUSIBLE_APP,
          pages: [{ ...PLAUSIBLE_HOME_PAGE, components: GALLERY_PAGE_APP.pages[0].components }],
        },
        { env: { ECO_LOW_DATA_DEFAULT: 'on' } }
      )

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the page still draws its images, but the engine spends nothing ahead of need:
      // no font file preloaded, no early connection, no image raised in priority
      await expect(page.locator('img[alt="Front of the pack"]')).toBeAttached()
      await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(0)
      await expect(page.locator('link[rel="preconnect"]')).toHaveCount(0)
      await expect(page.locator('[fetchpriority]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PRELOAD-010: a head element the author writes in meta.customElements is drawn as written, a preconnect included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page that adds its own preconnect to the host serving its media
      await startServerWithSchema(OUTSIDE_FONTS_APP)

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the author's element is in the head, once
      await expect(
        page.locator('link[rel="preconnect"][href="https://media.trailhead.example"]')
      ).toHaveCount(1)
    }
  )

  // ============================================================================
  // SPECIFICATION TESTS (@spec) — origins and refusals (DNS-001..010)
  // ============================================================================

  test(
    'APP-PAGES-DNS-001: validation refuses meta.dnsPrefetch, saying the engine connects early to the origins a page loads from',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a config written for an older release that lists origins to resolve early
      // WHEN: the config is validated
      const refused = await validateReport({
        name: 'outdoor-shop',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { ...PAGE_META, dnsPrefetch: ['https://cdn.example.com'] },
            components: [],
          },
        ],
      })

      // THEN: it is refused, naming the key and the head element the author can still write
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('`dnsPrefetch` has been removed')
      expect(refused.stderr).toContain('`meta.customElements`')
    }
  )

  test(
    'APP-PAGES-DNS-002: a page loading Google Fonts connects early to both of its origins, the font files one in CORS mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose meta loads a Google Fonts stylesheet
      await startServerWithSchema(OUTSIDE_FONTS_APP)

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the stylesheet's origin and the font files' origin are each connected to once
      await expect(
        page.locator('link[rel="preconnect"][href="https://fonts.googleapis.com"]')
      ).toHaveCount(1)
      const fontFiles = page.locator('link[rel="preconnect"][href="https://fonts.gstatic.com"]')
      await expect(fontFiles).toHaveCount(1)
      await expect(fontFiles).toHaveAttribute('crossorigin', 'anonymous')
    }
  )

  test(
    'APP-PAGES-DNS-003: a page whose analytics tag loads from another origin connects early to that origin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page loading the Plausible tag from plausible.io
      await startServerWithSchema(PLAUSIBLE_APP)

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the head connects to plausible.io once, before the tag is requested
      await expect(page.locator('link[rel="preconnect"][href="https://plausible.io"]')).toHaveCount(
        1
      )
    }
  )

  test(
    "APP-PAGES-DNS-004: a page loading an external script from a CDN connects early to the CDN's origin",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page that loads a charting library from a CDN
      await startServerWithSchema({
        name: 'outdoor-shop',
        pages: [
          {
            name: 'stats',
            path: '/',
            meta: PAGE_META,
            scripts: {
              externalScripts: [{ src: 'https://cdn.jsdelivr.net/npm/chartist/dist/index.umd.js' }],
            },
            components: [{ type: 'text', element: 'h1', content: 'Trail statistics' }],
          },
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the head connects to the CDN's origin, without the path
      await expect(
        page.locator('link[rel="preconnect"][href="https://cdn.jsdelivr.net"]')
      ).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DNS-005: a page never connects early to its own origin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page loading one script from a CDN and one from its own address
      await startServerWithSchema({
        name: 'outdoor-shop',
        pages: [
          {
            name: 'stats',
            path: '/',
            meta: PAGE_META,
            scripts: {
              externalScripts: [
                { src: 'https://cdn.jsdelivr.net/npm/chartist/dist/index.umd.js' },
                { src: '/js/trail-stats.js' },
              ],
            },
            components: [{ type: 'text', element: 'h1', content: 'Trail statistics' }],
          },
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the only early connection is the CDN's; the page's own origin gets none
      const preconnects = page.locator('link[rel="preconnect"]')
      await expect(preconnects).toHaveCount(1)
      await expect(preconnects).toHaveAttribute('href', 'https://cdn.jsdelivr.net')
    }
  )

  test(
    "APP-PAGES-DNS-006: validation refuses an analytics provider's dnsPrefetch, saying the engine connects early to the provider's origin",
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a config written for an older release whose provider lists an origin to resolve
      const provider = { ...PLAUSIBLE_PROVIDER, dnsPrefetch: 'https://plausible.io' }

      // WHEN: the config is validated
      const refused = await validateReport({
        ...PLAUSIBLE_APP,
        pages: [
          {
            ...PLAUSIBLE_HOME_PAGE,
            meta: { ...PLAUSIBLE_HOME_PAGE.meta, analytics: { providers: [provider] } },
          },
        ],
      })

      // THEN: it is refused, naming the key and saying the origin of its scripts is
      // connected to without it; the same provider without the key validates
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('`dnsPrefetch` has been removed')
      expect(refused.stderr).toContain('`scripts`')
      expect((await validateReport(PLAUSIBLE_APP)).exitCode).toBe(0)
    }
  )

  test(
    'APP-PAGES-DNS-007: two resources from one origin give one early connection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page loading its analytics tag and a widget script from the same host
      await startServerWithSchema({
        ...PLAUSIBLE_APP,
        pages: [
          {
            ...PLAUSIBLE_HOME_PAGE,
            scripts: { externalScripts: [{ src: 'https://plausible.io/js/embed.host.js' }] },
          },
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: the host is connected to once
      await expect(page.locator('link[rel="preconnect"][href="https://plausible.io"]')).toHaveCount(
        1
      )
    }
  )

  test(
    'APP-PAGES-DNS-008: a page connects early to at most four origins, the first ones it uses',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page loading six scripts, each from its own host
      const hosts = [
        'https://cdn.jsdelivr.net',
        'https://unpkg.com',
        'https://cdnjs.cloudflare.com',
        'https://code.jquery.com',
        'https://ajax.googleapis.com',
        'https://cdn.skypack.dev',
      ]
      await startServerWithSchema({
        name: 'outdoor-shop',
        pages: [
          {
            name: 'stats',
            path: '/',
            meta: PAGE_META,
            scripts: { externalScripts: hosts.map((host) => ({ src: `${host}/lib.js` })) },
            components: [{ type: 'text', element: 'h1', content: 'Trail statistics' }],
          },
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/')

      // THEN: four early connections, to the first four hosts, in that order
      const preconnects = page.locator('link[rel="preconnect"]')
      await expect(preconnects).toHaveCount(4)
      for (const [index, host] of hosts.slice(0, 4).entries()) {
        await expect(preconnects.nth(index)).toHaveAttribute('href', host)
      }
    }
  )

  test(
    'APP-PAGES-DNS-009: an analytics provider held until the visitor accepts gets no early connection before then',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the Plausible page with no consent purpose (the control)
      await startServerWithSchema(PLAUSIBLE_APP)
      await page.goto('/')
      // THEN: its host is connected to early
      await expect(page.locator('link[rel="preconnect"][href="https://plausible.io"]')).toHaveCount(
        1
      )

      // GIVEN: the same page on an app declaring an analytics purpose
      await startServerWithSchema({
        ...PLAUSIBLE_APP,
        consent: {
          purposes: [
            {
              id: 'analytics',
              label: 'Audience measurement',
              description: 'Counts visits to see which pages help our readers.',
            },
          ],
          policyHref: '/privacy',
        },
      })

      // WHEN: a first-time visitor opens it, without answering the banner
      await page.context().clearCookies()
      await page.goto('/')

      // THEN: nothing reaches the provider's host, not even an early connection
      await expect(page.locator('link[rel="preconnect"][href="https://plausible.io"]')).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-PAGES-DNS-010: a page whose design face is served from another origin connects early to that origin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a design whose body face comes from a font service
      await startServerWithSchema(OUTSIDE_FONTS_APP)

      // WHEN: a visitor opens a page
      await page.goto('/')

      // THEN: the font service's origin is connected to once
      await expect(
        page.locator('link[rel="preconnect"][href="https://fonts.bunny.net"]')
      ).toHaveCount(1)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Six boots: a plain page on the default design; a page whose fonts come from
  // other origins and which adds a head element of its own; the default face
  // named twice; one app whose pages load images and outside scripts; the
  // analytics page held for consent; and the low-data variant. The three
  // refusals of the removed keys come first: they validate a file and boot nothing.
  // ============================================================================

  test(
    'APP-PAGES-META-RESOURCE-HINTS-REGRESSION: user can complete full resource-hints workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-PAGES-PRELOAD-001: validation refuses meta.preload', async () => {
        const refused = await validateReport({
          name: 'outdoor-shop',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: {
                ...PAGE_META,
                preload: [{ href: '/fonts/inter.woff2', as: 'font', type: 'font/woff2' }],
              },
              components: [],
            },
          ],
        })
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('`preload` has been removed')
        expect(refused.stderr).toContain('`meta.customElements`')
      })

      await test.step('APP-PAGES-DNS-001: validation refuses meta.dnsPrefetch', async () => {
        const refused = await validateReport({
          name: 'outdoor-shop',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { ...PAGE_META, dnsPrefetch: ['https://cdn.example.com'] },
              components: [],
            },
          ],
        })
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('`dnsPrefetch` has been removed')
        expect(refused.stderr).toContain('`meta.customElements`')
      })

      await test.step("APP-PAGES-DNS-006: validation refuses an analytics provider's dnsPrefetch", async () => {
        const provider = { ...PLAUSIBLE_PROVIDER, dnsPrefetch: 'https://plausible.io' }
        const refused = await validateReport({
          ...PLAUSIBLE_APP,
          pages: [
            {
              ...PLAUSIBLE_HOME_PAGE,
              meta: { ...PLAUSIBLE_HOME_PAGE.meta, analytics: { providers: [provider] } },
            },
          ],
        })
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('`dnsPrefetch` has been removed')
        expect(refused.stderr).toContain('`scripts`')
        expect((await validateReport(PLAUSIBLE_APP)).exitCode).toBe(0)
      })

      await test.step('Setup A: a text-only page on the default design', async () => {
        await startServerWithSchema(PLAIN_PAGE_APP)
        await page.goto('/')
      })

      await test.step('APP-PAGES-PRELOAD-002: the self-hosted font file is preloaded once', async () => {
        const fontPreloads = page.locator('link[rel="preload"][as="font"]')
        await expect(fontPreloads).toHaveCount(1)
        await expect(fontPreloads).toHaveAttribute(
          'href',
          /^\/assets\/fonts\/geist-[0-9a-f]+\.woff2$/
        )
        await expect(fontPreloads).toHaveAttribute('crossorigin', 'anonymous')
      })

      await test.step('APP-PAGES-PRELOAD-007: no priority or preconnect hint without an image or an outside origin', async () => {
        await expect(page.locator('link[rel="preconnect"]')).toHaveCount(0)
        await expect(page.locator('[fetchpriority]')).toHaveCount(0)
      })

      await test.step('Setup B: outside fonts and a head element of the author', async () => {
        await startServerWithSchema(OUTSIDE_FONTS_APP)
        await page.goto('/')
      })

      await test.step('APP-PAGES-PRELOAD-003: no self-hosted font preload when the body face is served elsewhere', async () => {
        await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-PRELOAD-010: the author preconnect is drawn as written', async () => {
        await expect(
          page.locator('link[rel="preconnect"][href="https://media.trailhead.example"]')
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-DNS-002: both Google Fonts origins are connected to early', async () => {
        await expect(
          page.locator('link[rel="preconnect"][href="https://fonts.googleapis.com"]')
        ).toHaveCount(1)
        await expect(
          page.locator('link[rel="preconnect"][href="https://fonts.gstatic.com"]')
        ).toHaveAttribute('crossorigin', 'anonymous')
      })

      await test.step('APP-PAGES-DNS-010: the origin of a design face is connected to early', async () => {
        await expect(
          page.locator('link[rel="preconnect"][href="https://fonts.bunny.net"]')
        ).toHaveCount(1)
      })

      await test.step('Setup C: the default face named for the headings too', async () => {
        await startServerWithSchema({
          ...PLAIN_PAGE_APP,
          design: { typeScale: { families: { title: { family: 'Geist' } } } },
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-PRELOAD-004: one preload per file, and none for the unused mono face', async () => {
        await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(1)
        await expect(
          page.locator('link[rel="preload"][as="font"][href*="/assets/fonts/geist-mono-"]')
        ).toHaveCount(0)
      })

      await test.step('Setup D: one app whose pages load images and outside scripts', async () => {
        await startServerWithSchema(HINTS_SHOWCASE_APP)
      })

      await test.step('APP-PAGES-PRELOAD-005: the first image is fetched first, the others lazily', async () => {
        await page.goto('/gallery')
        const first = page.locator('img[alt="Front of the pack"]')
        await expect(first).toHaveAttribute('fetchpriority', 'high')
        await expect(first).not.toHaveAttribute('loading', 'lazy')
        await expect(page.locator('img[alt="Side of the pack"]')).toHaveAttribute('loading', 'lazy')
        await expect(page.locator('img[alt="Back of the pack"]')).toHaveAttribute('loading', 'lazy')
      })

      await test.step('APP-PAGES-PRELOAD-006: an image the author deferred passes the priority on', async () => {
        await page.goto('/badge')
        const badge = page.locator('img[alt="Award badge"]')
        await expect(badge).toHaveAttribute('loading', 'lazy')
        await expect(badge).not.toHaveAttribute('fetchpriority', /.*/)
        await expect(page.locator('img[alt="Front of the pack"]')).toHaveAttribute(
          'fetchpriority',
          'high'
        )
      })

      await test.step('APP-PAGES-PRELOAD-008: one image only, the first in reading order', async () => {
        await page.goto('/nested')
        await expect(page.locator('img[fetchpriority="high"]')).toHaveCount(1)
        await expect(page.locator('img[alt="A mountain trail"]')).toHaveAttribute(
          'fetchpriority',
          'high'
        )
      })

      await test.step('APP-PAGES-DNS-004: a CDN script connects early to its origin, without the path', async () => {
        await page.goto('/stats', { waitUntil: 'domcontentloaded' })
        await expect(
          page.locator('link[rel="preconnect"][href="https://cdn.jsdelivr.net"]')
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-DNS-005: never an early connection to the page origin', async () => {
        const preconnects = page.locator('link[rel="preconnect"]')
        await expect(preconnects).toHaveCount(1)
        await expect(preconnects).toHaveAttribute('href', 'https://cdn.jsdelivr.net')
      })

      await test.step('APP-PAGES-DNS-008: at most four early connections, the first ones used', async () => {
        await page.goto('/libraries', { waitUntil: 'domcontentloaded' })
        const preconnects = page.locator('link[rel="preconnect"]')
        await expect(preconnects).toHaveCount(4)
        for (const [index, host] of SIX_SCRIPT_HOSTS.slice(0, 4).entries()) {
          await expect(preconnects.nth(index)).toHaveAttribute('href', host)
        }
      })

      await test.step('APP-PAGES-DNS-003: the analytics tag origin is connected to early', async () => {
        await page.goto('/plausible', { waitUntil: 'domcontentloaded' })
        await expect(
          page.locator('link[rel="preconnect"][href="https://plausible.io"]')
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-DNS-007: two resources from one origin give one connection', async () => {
        await expect(
          page.locator('link[rel="preconnect"][href="https://plausible.io"]')
        ).toHaveCount(1)
      })

      await test.step('Setup E: the Plausible page on an app declaring an analytics purpose', async () => {
        await startServerWithSchema({ ...PLAUSIBLE_APP, consent: ANALYTICS_CONSENT })
        await page.context().clearCookies()
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-PAGES-DNS-009: a provider held for consent gets no early connection', async () => {
        await expect(
          page.locator('link[rel="preconnect"][href="https://plausible.io"]')
        ).toHaveCount(0)
      })

      await test.step('Setup F: images and an outside tag served in low-data mode', async () => {
        await startServerWithSchema(
          {
            ...PLAUSIBLE_APP,
            pages: [{ ...PLAUSIBLE_HOME_PAGE, components: GALLERY_PAGE_APP.pages[0].components }],
          },
          { env: { ECO_LOW_DATA_DEFAULT: 'on' } }
        )
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-PAGES-PRELOAD-009: no font preload, preconnect or fetch priority in low-data mode', async () => {
        await expect(page.locator('img[alt="Front of the pack"]')).toBeAttached()
        await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(0)
        await expect(page.locator('link[rel="preconnect"]')).toHaveCount(0)
        await expect(page.locator('[fetchpriority]')).toHaveCount(0)
      })
    }
  )
})
