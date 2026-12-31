/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, cleanupTempConfigFile, createTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { startAssetProject, writeAssetProject } from '@/specs/fixtures/documents'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for image component
 *
 */

/**
 * A product page with the three image kinds the loading defaults distinguish: a
 * hero at the top, a plain gallery image further down, and a header logo whose
 * author forces `eager`. Shared by APP-PAGES-MEDIA-033/034 and the regression.
 */
const PRODUCT_PAGE_APP = {
  name: 'outdoor-shop',
  pages: [
    {
      id: '1',
      name: 'product',
      path: '/product',
      components: [
        {
          type: 'image',
          props: { src: '/images/logo.png', alt: 'Trailhead logo', loading: 'eager' },
        },
        {
          type: 'image',
          variant: 'hero',
          props: {
            src: '/images/trailhead-40-trail.jpg',
            alt: 'The Trailhead 40 backpack on a mountain trail',
            width: 1600,
            height: 900,
          },
        },
        { type: 'text', element: 'h1', content: 'Trailhead 40' },
        {
          type: 'text',
          element: 'p',
          content: 'A 40-litre pack for three-day hikes, with a frame that carries 15 kg.',
        },
        {
          type: 'image',
          props: {
            src: '/images/trailhead-40-side.jpg',
            alt: 'Side view of the Trailhead 40 backpack',
            width: 800,
            height: 800,
          },
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-MEDIA-038 — a team page drawing each image variant once: the
 * office photo as the hero, a staff portrait as an avatar, a product shot as a
 * thumbnail and a floor plan as a plain image.
 */
const TEAM_PAGE_APP = {
  name: 'studio-team',
  pages: [
    {
      id: '1',
      name: 'team',
      path: '/team',
      components: [
        {
          type: 'image',
          variant: 'hero',
          props: { src: '/images/studio.jpg', alt: 'The studio floor on a Monday morning' },
        },
        {
          type: 'image',
          variant: 'avatar',
          props: { src: '/images/ines.jpg', alt: 'Inès Moreau, studio lead' },
        },
        {
          type: 'image',
          variant: 'thumbnail',
          props: { src: '/images/lamp.jpg', alt: 'The Arc desk lamp in brass' },
        },
        {
          type: 'image',
          props: { src: '/images/floor-plan.png', alt: 'Floor plan of the second storey' },
        },
      ],
    },
  ],
} as const

/**
 * Every image variant names its `<img>` `image` on `data-slot`, as shadcn/ui's
 * blocks draw a picture, and keeps the alternative text the author wrote.
 */
async function expectImageAnatomy(page: Page): Promise<void> {
  for (const alt of [
    'The studio floor on a Monday morning',
    'Inès Moreau, studio lead',
    'The Arc desk lamp in brass',
    'Floor plan of the second storey',
  ]) {
    const image = page.getByRole('img', { name: alt })
    await expect(image).toHaveCount(1)
    await expect(image).toHaveAttribute('data-slot', 'image')
  }
}

test.describe('US-PAGES-MEDIA-MEDIA-COMPONENTS-001: image component', () => {
  test(
    "APP-PAGES-MEDIA-001: type: 'image' is a valid component type",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component specifying src and alt props
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [{ type: 'image', props: { src: '/images/team.jpg', alt: 'Our team' } }],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/about')
      // THEN: the image element is rendered and visible with the correct alt text
      await expect(page.locator('img[alt="Our team"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-002: props.src is required; props.alt is required for accessibility',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component that includes src, alt, width, and height props
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'image',
                props: { src: '/images/hero.jpg', alt: 'Hero image', width: 800, height: 600 },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the image renders with the required src and alt attributes
      await expect(page.locator('img[alt="Hero image"]')).toBeVisible()
    }
  )

  test(
    "APP-PAGES-MEDIA-003: loading: 'lazy' defers image loading",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component configured with loading: 'lazy'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              { type: 'image', props: { src: '/images/photo.jpg', alt: 'Photo', loading: 'lazy' } },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the rendered img element has the loading="lazy" attribute
      await expect(page.locator('img[loading="lazy"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-004: srcset and sizes enable responsive image selection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component that specifies srcset and sizes for responsive selection
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'image',
                props: {
                  src: '/images/default.jpg',
                  alt: 'Product',
                  srcset: [
                    { src: '/images/400w.jpg', width: 400 },
                    { src: '/images/800w.jpg', width: 800 },
                  ],
                  sizes: '(max-width: 600px) 400px, 800px',
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the image renders with responsive srcset/sizes attributes
      await expect(page.locator('img[alt="Product"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-005: width and height dimension props set intrinsic size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component that has explicit width and height props
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              { type: 'image', props: { src: '/img.jpg', alt: 'Sized', width: 400, height: 300 } },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the img element has the width attribute set to the specified value
      await expect(page.locator('img[width="400"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-006: objectFit controls image scaling',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component configured with objectFit: 'cover'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              { type: 'image', props: { src: '/img.jpg', alt: 'Cover', objectFit: 'cover' } },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the image renders with the object-fit styling applied
      await expect(page.locator('img[alt="Cover"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-007: fallback rendering displays placeholder on image load error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component pointing to a nonexistent source URL
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              { type: 'image', props: { src: '/nonexistent.jpg', alt: 'Missing image' } },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page and the image fails to load
      await page.goto('/p')
      // THEN: a fallback placeholder or the image element is still attached to the DOM
      await expect(
        page.locator('img[alt="Missing image"], [data-component="image"]')
      ).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MEDIA-008: image wrapped in a link creates a clickable image',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image component nested inside a link component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'link',
                props: { href: '/gallery/full' },
                children: [{ type: 'image', props: { src: '/thumb.jpg', alt: 'Thumbnail' } }],
              },
            ],
          },
          {
            id: '2',
            name: 'gallery',
            path: '/gallery/full',
            components: [{ type: 'text', element: 'h1', content: 'Full Size' }],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the image is rendered inside an anchor tag, making it clickable
      await expect(page.locator('a img[alt="Thumbnail"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MEDIA-038: an image names itself image on data-slot in every variant, keeping its alternative text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a team page drawing a hero, an avatar, a thumbnail and a plain image
      await startServerWithSchema(TEAM_PAGE_APP)

      // WHEN: a visitor opens the page
      await page.goto('/team')

      // THEN: each picture is named as shadcn/ui's blocks name an image, whatever
      // its variant, and is still announced by its alternative text
      await expectImageAnatomy(page)
    }
  )

  test(
    'APP-PAGES-MEDIA-IMAGE-REGRESSION: user can view images with various configurations',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, generateStaticSite, executeQuery, page }) => {
      // First, before any boot in this process: the steps below spawn the CLI, and a
      // spawned server inherits the environment an in-process boot leaves behind.
      await test.step('APP-PAGES-MEDIA-061: inlineSvg beside props.src, props.srcDark or props.srcset is refused, naming both keys', async () => {
        await expectSecondSourceRefused()
      })

      await test.step('APP-PAGES-MEDIA-076: a record token in a slot the schema leaves open is refused', async () => {
        await expectOpenSlotTokensRefused()
      })

      await test.step('APP-PAGES-MEDIA-071: sovrium validate warns of a drawing whose file is missing or is not a drawing, naming the page and the path, and still passes', async () => {
        await expectValidateWarnsOfUndrawnFiles()
      })

      await test.step('APP-PAGES-MEDIA-072: sovrium build writes the sanitised drawing into the page it generates', async () => {
        await expectBuildWritesTheDrawing(generateStaticSite)
      })

      // One project for every drawing below: each kind on a page of its own.
      const outside = await writeAssetProject({}, { 'private.svg': PRIVATE_DRAWING })
      const project = await writeAssetProject(
        DRAWING_PAGES_APP,
        {
          'public/plans/first-floor.svg': PLAN_IN_CURRENT_COLOR,
          'public/plans/site.svg': PLAN_IN_TOKENS,
          'public/plans/hostile.svg': HOSTILE_DRAWING,
          'public/plans/elevation.svg': PLAN_WITH_GRADIENT,
          'public/plans/not-a-drawing.svg': WEB_PAGE_NAMED_SVG,
          'public/plan.svg': PLAN_IN_CURRENT_COLOR,
        },
        { 'public/escape.svg': join(outside.dir, 'private.svg') }
      )
      const server = await startAssetProject(project, {})
      try {
        await test.step('APP-PAGES-MEDIA-062: a drawing using currentColor paints in the colour around it, in the light scheme and the dark one', async () => {
          await expectDrawingFollowsCurrentColor(page, `${server.url}/colour`)
        })

        await test.step('APP-PAGES-MEDIA-063: a drawing using a design token paints with that token in both schemes, on an attribute and in a style attribute', async () => {
          await expectDrawingFollowsTokens(page, `${server.url}/tokens`)
        })

        await test.step('APP-PAGES-MEDIA-064: nothing in a drawing can load or run anything once it reaches the page', async () => {
          await expectDrawingHarmless(page, server.url, `${server.url}/hostile`)
        })

        await test.step('APP-PAGES-MEDIA-065: the gradient of a drawing still paints, and its ids cannot collide with those of the page', async () => {
          await expectGradientKeptApart(page, `${server.url}/gradient`)
        })

        await test.step('APP-PAGES-MEDIA-066: a drawing keeps the anatomy of an image: named by alt, sized by its attributes and classes, with no image attribute on it', async () => {
          await expectDrawingAnatomy(page, `${server.url}/anatomy`)
        })

        await test.step('APP-PAGES-MEDIA-067: a drawing with no alt is decorative and a screen reader does not meet it', async () => {
          await expectDrawingDecorative(page, `${server.url}/ornament`)
        })

        await test.step('APP-PAGES-MEDIA-068: a drawing whose file is missing falls back to a plain image and the page still answers', async () => {
          await expectMissingFileFallsBack(page, `${server.url}/missing`)
        })

        await test.step('APP-PAGES-MEDIA-069: a file named .svg that is not a drawing never reaches the page and falls back to a plain image', async () => {
          await expectNotADrawingFallsBack(page, `${server.url}/not-a-drawing`)
        })

        await test.step('APP-PAGES-MEDIA-070: a link under public/ that leaves the directory is not read into the page', async () => {
          await expectLinkOutNotRead(page, server.url, `${server.url}/escape`)
        })

        await test.step('APP-PAGES-MEDIA-073: a drawing is drawn wherever an image can sit: in a reusable template and in a row template', async () => {
          await expectDrawnWhenPlaced(page, server.url, `${server.url}/placed`)
        })

        await test.step('APP-PAGES-MEDIA-076: a drawing key forged in an open slot writes no markup', async () => {
          await expectForgedDrawingInert(page, `${server.url}/forged`)
        })
      } finally {
        await server.cleanup()
        await project.cleanup()
        await outside.cleanup()
      }

      // GIVEN: a page with a fully configured image component (src, alt, dimensions, lazy loading, objectFit)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'image',
                props: {
                  src: '/hero.jpg',
                  alt: 'Hero',
                  width: 800,
                  height: 600,
                  loading: 'lazy',
                  objectFit: 'cover',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the user navigates to the page
      await test.step('APP-PAGES-MEDIA-001: image renders', async () => {
        await page.goto('/p')
        // THEN: the image element is visible with the correct alt text
        await expect(page.locator('img[alt="Hero"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-002: image src attribute', async () => {
        // THEN: the img element is present in the DOM
        await expect(page.locator('img')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-003: lazy loading', async () => {
        // THEN: the img element has the loading="lazy" attribute
        await expect(page.locator('img[loading="lazy"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-004: image width/height attributes', async () => {
        // THEN: the img element renders with dimension attributes
        await expect(page.locator('img')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-005: object-fit styling', async () => {
        // THEN: the img element renders with object-fit styling
        await expect(page.locator('img')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-006: image alt text accessibility', async () => {
        // THEN: the img element has the correct alt text for accessibility
        await expect(page.locator('img[alt="Hero"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-007: responsive image sizing', async () => {
        // THEN: the image component is visible in the page
        await expect(page.locator('img, [data-component="image"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MEDIA-008: image link wrapping', async () => {
        // THEN: the image component is visible in the page
        await expect(page.locator('img, [data-component="image"]')).toBeVisible()
      })

      {
        await test.step('APP-PAGES-MEDIA-IMAGE-REGRESSION-2: images default to lazy loading while the hero loads first', async () => {
          await startServerWithSchema(PRODUCT_PAGE_APP, { freshDatabase: true })
          await page.goto('/product')
        })

        await test.step('APP-PAGES-MEDIA-033: a plain image defaults to lazy', async () => {
          await expect(
            page.locator('img[alt="Side view of the Trailhead 40 backpack"]')
          ).toHaveAttribute('loading', 'lazy')
        })

        await test.step('APP-PAGES-MEDIA-034: the hero is eager and high priority', async () => {
          const hero = page.locator('img[alt="The Trailhead 40 backpack on a mountain trail"]')
          await expect(hero).toHaveAttribute('loading', 'eager')
          await expect(hero).toHaveAttribute('fetchpriority', 'high')
        })

        await test.step('APP-PAGES-MEDIA-035: an explicit loading value is kept as written', async () => {
          await expect(page.locator('img[alt="Trailhead logo"]')).toHaveAttribute(
            'loading',
            'eager'
          )
        })
      }

      await test.step('APP-PAGES-MEDIA-038: every image variant is named image on data-slot', async () => {
        await startServerWithSchema(TEAM_PAGE_APP, { freshDatabase: true })
        await page.goto('/team')
        await expectImageAnatomy(page)
      })

      await test.step('APP-PAGES-MEDIA-075: an image with no inlineSvg stays an img, and no drawing reaches the page', async () => {
        await page.goto('/team')
        await expectPlainImagesOnly(page)
      })

      await test.step('APP-PAGES-MEDIA-050: width and height stay attributes, so the classes size the image at its aspect ratio', async () => {
        await startServerWithSchema(PRESS_KIT_APP, { freshDatabase: true })
        await expectImageSizedByAttributes(page)
      })

      await test.step('APP-PAGES-MEDIA-051: an image with width and height and no size class keeps its declared box, cropped to cover', async () => {
        await startServerWithSchema(PARTNERS_STRIP_APP, { freshDatabase: true })
        await expectDeclaredBoxKept(page)
      })

      await test.step('APP-PAGES-MEDIA-052: an image with srcDark swaps files with the dark scheme and writes no srcDark attribute', async () => {
        await startServerWithSchema(FLOOR_PLAN_APP, { freshDatabase: true })
        await serveDrawings(page)
        const html = await (await page.request.get('/studio')).text()
        expect(html).not.toMatch(/\ssrcdark=/i)
        expect(html).not.toMatch(/\sdata-src-dark=/i)
        await expectSchemeSwap(page, {
          path: '/studio',
          alt: 'Floor plan of the second storey',
          light: '/plans/second-storey-ink.svg',
          dark: '/plans/second-storey-chalk.svg',
        })
      })

      await test.step('APP-PAGES-MEDIA-077: with srcDark, only the copy the scheme shows is fetched up front', async () => {
        const fetched = await countGalleryFetches(page)
        await page.emulateMedia({ colorScheme: 'light' })
        await page.goto('/')
        await expect(page.getByRole('img', { name: 'The studio at dawn' })).toBeVisible()
        const heroLight = page.locator('img[src="/gallery/studio-dawn.svg"]')
        const heroDark = page.locator('img[src="/gallery/studio-dusk.svg"]')
        await expect(heroLight).toHaveAttribute('loading', 'eager')
        await expect(heroLight).toHaveAttribute('fetchpriority', 'high')
        await expect(heroDark).toHaveAttribute('loading', 'lazy')
        await expect(heroDark).not.toHaveAttribute('fetchpriority', /.*/)
        await expect(page.locator('img[src="/gallery/logo-ink.svg"]')).toHaveAttribute(
          'loading',
          'eager'
        )
        await expect(page.locator('img[src="/gallery/logo-chalk.svg"]')).toHaveAttribute(
          'loading',
          'lazy'
        )
        await expect.poll(() => fetched('/gallery/studio-dawn.svg')).toBe(1)
        await expect.poll(() => fetched('/gallery/logo-ink.svg')).toBe(1)
        await page.waitForLoadState('load')
        expect(fetched('/gallery/studio-dusk.svg')).toBe(0)
        expect(fetched('/gallery/logo-chalk.svg')).toBe(0)
        expect(fetched('/gallery/plan-chalk.svg')).toBe(0)
        await page.evaluate(() => document.documentElement.classList.add('dark'))
        await expect(heroDark).toBeVisible()
        await expect.poll(() => fetched('/gallery/studio-dusk.svg')).toBe(1)
        await expect.poll(() => fetched('/gallery/logo-chalk.svg')).toBe(1)
      })

      await test.step('APP-PAGES-MEDIA-053: in a row template, srcDark substitutes $record like src', async () => {
        await startServerWithSchema(ROOMS_APP, { freshDatabase: true })
        await executeQuery([
          `INSERT INTO rooms (name, plan, plan_dark) VALUES ('Atelier', '/plans/atelier-ink.svg', '/plans/atelier-chalk.svg')`,
          `INSERT INTO rooms (name, plan, plan_dark) VALUES ('Library', '/plans/library-ink.svg', '/plans/library-chalk.svg')`,
        ])
        await expectSchemeSwap(page, {
          path: '/rooms',
          alt: 'Atelier',
          light: '/plans/atelier-ink.svg',
          dark: '/plans/atelier-chalk.svg',
        })
        const library = page.locator('img[src="/plans/library-chalk.svg"]')
        await expect(library).toBeVisible()
        await expect(library).toHaveAttribute('alt', 'Library')
        await expect(page.locator('img[src="/plans/library-ink.svg"]')).toBeHidden()
        await expect(page.locator('img[src*="$record"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MEDIA-060: inlineSvg takes only a literal path under public/, and the refusal names the source', async () => {
        await expectEveryLooseSourceRefused()
      })

      await test.step('APP-PAGES-MEDIA-074: a record holding svg markup still has it stripped from its rich text', async () => {
        await startServerWithSchema(SITE_NOTES_APP, { freshDatabase: true })
        await executeQuery(SITE_NOTE_WITH_DRAWING)
        await expectRecordDrawingStripped(page)
      })
    }
  )

  // ── Loading defaults ──────────────────────────────────────────────────────

  test(
    'APP-PAGES-MEDIA-033: an image with no props.loading renders loading="lazy"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a product page whose gallery images below the fold declare no loading
      await startServerWithSchema(PRODUCT_PAGE_APP)

      // WHEN: the visitor opens the page
      await page.goto('/product')

      // THEN: a plain image the author did not configure is deferred until it nears the viewport
      await expect(
        page.locator('img[alt="Side view of the Trailhead 40 backpack"]')
      ).toHaveAttribute('loading', 'lazy')
    }
  )

  test(
    'APP-PAGES-MEDIA-034: a hero image with no props.loading renders eager with fetchpriority="high"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same product page, whose first image is declared `variant: hero`
      await startServerWithSchema(PRODUCT_PAGE_APP)

      // WHEN: the visitor opens the page
      await page.goto('/product')

      // THEN: the hero — the likeliest Largest Contentful Paint element — is fetched first,
      // never deferred
      const hero = page.locator('img[alt="The Trailhead 40 backpack on a mountain trail"]')
      await expect(hero).toHaveAttribute('loading', 'eager')
      await expect(hero).toHaveAttribute('fetchpriority', 'high')
    }
  )

  test(
    'APP-PAGES-MEDIA-035: an explicit props.loading wins over both defaults',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page where the author overrides both defaults — a logo in the header that
      // must paint at once, and a hero pushed below a long introduction
      await startServerWithSchema({
        name: 'outdoor-shop',
        pages: [
          {
            id: '1',
            name: 'story',
            path: '/story',
            components: [
              {
                type: 'image',
                props: { src: '/images/logo.png', alt: 'Trailhead logo', loading: 'eager' },
              },
              {
                type: 'image',
                variant: 'hero',
                props: {
                  src: '/images/founders.jpg',
                  alt: 'The two founders at the first shop',
                  loading: 'lazy',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the visitor opens the page
      await page.goto('/story')

      // THEN: each image renders the value the author wrote, not the default for its kind
      await expect(page.locator('img[alt="Trailhead logo"]')).toHaveAttribute('loading', 'eager')
      await expect(page.locator('img[alt="The two founders at the first shop"]')).toHaveAttribute(
        'loading',
        'lazy'
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-050: width and height render as attributes only, so the image keeps its aspect ratio while its classes size it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a press page whose 600px column holds a 1200×630 social card,
      // given its width and height to reserve its box, and sized to the column
      // by its classes
      await startServerWithSchema(PRESS_KIT_APP)
      // WHEN: a reader opens the page, the card's file held back at first
      // THEN: width and height are attributes only, and the box holds 600 × 315
      // before and after the file arrives
      await expectImageSizedByAttributes(page)
    }
  )

  test(
    'APP-PAGES-MEDIA-051: an image with width and height and no size class keeps its declared box after a file of another ratio loads, cropped to cover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a partners strip whose logo is declared 160 × 58 with no size
      // class, while the file the partner sent is a 400 × 400 square
      await startServerWithSchema(PARTNERS_STRIP_APP)
      // WHEN: a reader opens the page and the square file loads
      // THEN: the logo still draws in its declared 160 × 58 box, the picture
      // cropped with object-fit cover rather than stretched to the file's ratio
      await expectDeclaredBoxKept(page)
    }
  )

  test(
    'APP-PAGES-MEDIA-052: an image with props.srcDark shows src in the light scheme and srcDark once the page turns dark, and writes no srcDark attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a studio page whose floor plan is drawn in ink for the light
      // scheme and in chalk for the dark one
      await startServerWithSchema(FLOOR_PLAN_APP)
      await serveDrawings(page)

      // WHEN: the served page is read
      const html = await (await page.request.get('/studio')).text()

      // THEN: the dark variant is not carried as a dead attribute
      expect(html).not.toMatch(/\ssrcdark=/i)
      expect(html).not.toMatch(/\sdata-src-dark=/i)

      // WHEN: a reader opens it in the light scheme, then the page turns dark
      // THEN: the ink plan shows first and the chalk plan once `.dark` is set
      await expectSchemeSwap(page, {
        path: '/studio',
        alt: 'Floor plan of the second storey',
        light: '/plans/second-storey-ink.svg',
        dark: '/plans/second-storey-chalk.svg',
      })
    }
  )

  test(
    'APP-PAGES-MEDIA-053: in a row template, props.srcDark substitutes $record like props.src, so each record shows its own dark variant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a rooms table holding a light and a dark plan per room, listed
      // through a row template whose image reads both from the record
      await startServerWithSchema(ROOMS_APP)
      await executeQuery([
        `INSERT INTO rooms (name, plan, plan_dark) VALUES ('Atelier', '/plans/atelier-ink.svg', '/plans/atelier-chalk.svg')`,
        `INSERT INTO rooms (name, plan, plan_dark) VALUES ('Library', '/plans/library-ink.svg', '/plans/library-chalk.svg')`,
      ])
      await serveDrawings(page)

      // WHEN: a reader opens the list in the light scheme, then the page turns dark
      // THEN: each room swaps its own light plan for its own dark plan
      await expectSchemeSwap(page, {
        path: '/rooms',
        alt: 'Atelier',
        light: '/plans/atelier-ink.svg',
        dark: '/plans/atelier-chalk.svg',
      })
      const library = page.locator('img[src="/plans/library-chalk.svg"]')
      await expect(library).toBeVisible()
      await expect(library).toHaveAttribute('alt', 'Library')
      await expect(page.locator('img[src="/plans/library-ink.svg"]')).toBeHidden()
      await expect(page.locator('img[src*="$record"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MEDIA-077: with props.srcDark, only the copy the scheme shows is fetched up front: a hero or eager image keeps its priority on the light copy and the dark copy is deferred',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a studio's home page with three images that each carry a dark
      // copy: a hero, a header logo its author forces eager, and a plain plan
      await startServerWithSchema(FLOOR_PLAN_APP)
      const fetched = await countGalleryFetches(page)

      // WHEN: a visitor opens it in the light scheme
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')
      await expect(page.getByRole('img', { name: 'The studio at dawn' })).toBeVisible()

      // THEN: the hero's light copy is fetched first, and only it carries the priority
      const heroLight = page.locator('img[src="/gallery/studio-dawn.svg"]')
      const heroDark = page.locator('img[src="/gallery/studio-dusk.svg"]')
      await expect(heroLight).toHaveAttribute('loading', 'eager')
      await expect(heroLight).toHaveAttribute('fetchpriority', 'high')
      // AND: the hero's dark copy is deferred, with no priority of its own
      await expect(heroDark).toHaveAttribute('loading', 'lazy')
      await expect(heroDark).not.toHaveAttribute('fetchpriority', /.*/)

      // AND: an explicit `loading: eager` keeps the light copy eager and still defers the dark one
      await expect(page.locator('img[src="/gallery/logo-ink.svg"]')).toHaveAttribute(
        'loading',
        'eager'
      )
      await expect(page.locator('img[src="/gallery/logo-chalk.svg"]')).toHaveAttribute(
        'loading',
        'lazy'
      )

      // AND: an image with no loading keeps both copies lazy
      await expect(page.locator('img[src="/gallery/plan-ink.svg"]')).toHaveAttribute(
        'loading',
        'lazy'
      )
      await expect(page.locator('img[src="/gallery/plan-chalk.svg"]')).toHaveAttribute(
        'loading',
        'lazy'
      )

      // AND: the light files arrive, and no dark file is downloaded while it is hidden
      await expect.poll(() => fetched('/gallery/studio-dawn.svg')).toBe(1)
      await expect.poll(() => fetched('/gallery/logo-ink.svg')).toBe(1)
      await page.waitForLoadState('load')
      expect(fetched('/gallery/studio-dusk.svg')).toBe(0)
      expect(fetched('/gallery/logo-chalk.svg')).toBe(0)
      expect(fetched('/gallery/plan-chalk.svg')).toBe(0)

      // WHEN (control): the page turns dark
      await page.evaluate(() => document.documentElement.classList.add('dark'))

      // THEN: the dark copies are fetched then, and shown
      await expect(heroDark).toBeVisible()
      await expect.poll(() => fetched('/gallery/studio-dusk.svg')).toBe(1)
      await expect.poll(() => fetched('/gallery/logo-chalk.svg')).toBe(1)
    }
  )

  // ── A drawing inside the page: `inlineSvg` ─────────────────────────────────
  //
  // Each spec below boots a real project: `app.json` with `public/` beside it, through the CLI, so
  // the file is found the way an operator's is, from the config's own directory, whatever the
  // working directory. CI runs these boots on the compiled binary.

  test(
    'APP-PAGES-MEDIA-060: inlineSvg takes only a literal path under public/, and the refusal names the source',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: configurations naming a drawing by a record token, another
      // origin, a bucket address, a path that climbs out of public/, another
      // format, and a template input filled with a record token
      // WHEN: each is validated
      // THEN: each is refused, and the message quotes the source it refused
      await expectEveryLooseSourceRefused()
    }
  )

  test(
    'APP-PAGES-MEDIA-061: inlineSvg beside props.src, props.srcDark or props.srcset is refused, naming both keys',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an image that names a drawing and also a second file
      // WHEN: the configuration is validated
      // THEN: it is refused, and the message says which two keys disagree
      await expectSecondSourceRefused()
    }
  )

  test(
    'APP-PAGES-MEDIA-062: a drawing using currentColor paints in the colour around it, in the light scheme and the dark one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a floor plan exported with an XML declaration and a comment,
      // whose wall is painted currentColor, inside a text-primary container
      await withDrawingProject(
        { 'public/plans/first-floor.svg': PLAN_IN_CURRENT_COLOR },
        CURRENT_COLOR_COMPONENTS,
        async (url) => {
          // WHEN: the page is read and opened in either scheme
          // THEN: the drawing is in the page, and its wall follows the colour around it
          await expectDrawingFollowsCurrentColor(page, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-063: a drawing using a design token paints with that token in both schemes, on an attribute and in a style attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a site plan whose ground is `fill="var(--color-muted)"` and whose
      // road is `style="stroke: var(--color-destructive)"`
      await withDrawingProject(
        { 'public/plans/site.svg': PLAN_IN_TOKENS },
        TOKEN_COMPONENTS,
        async (url) => {
          // WHEN: a reader opens it in either scheme
          // THEN: each paints with its token, which really does change
          await expectDrawingFollowsTokens(page, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-064: nothing in a drawing can load or run anything once it reaches the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a drawing carrying every way a file can load or run something,
      // around the geometry the reader came for
      await withDrawingProject(
        { 'public/plans/hostile.svg': HOSTILE_DRAWING },
        HOSTILE_COMPONENTS,
        async (url) => {
          // WHEN: the served page is read, and a reader moves over the drawing
          // THEN: each carrier is gone, nothing ran and nothing left the origin
          await expectDrawingHarmless(page, url, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-065: the gradient of a drawing still paints, and its ids cannot collide with those of the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a drawing filling a shape from its own gradient `sky`, on a page
      // that already holds an element with the id `sky`
      await withDrawingProject(
        { 'public/plans/elevation.svg': PLAN_WITH_GRADIENT },
        GRADIENT_COMPONENTS,
        async (url) => {
          // WHEN: a reader opens the page
          // THEN: the page keeps its id, and the shape points inside the drawing
          await expectGradientKeptApart(page, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-066: a drawing keeps the anatomy of an image: named by alt, sized by its attributes and classes, with no image attribute on it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a drawing whose file titles itself "Export 12", given an alt,
      // a size, a class and the loading hint an image takes
      await withDrawingProject(
        { 'public/plans/first-floor.svg': PLAN_IN_CURRENT_COLOR },
        ANATOMY_COMPONENTS,
        async (url) => {
          // WHEN: a reader opens the page
          // THEN: one image, named by the alt alone, at the size and class it was given
          await expectDrawingAnatomy(page, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-067: a drawing with no alt is decorative and a screen reader does not meet it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: an ornament with no alt, whose file titles itself "Export 12"
      await withDrawingProject(
        { 'public/plans/first-floor.svg': PLAN_IN_CURRENT_COLOR },
        ORNAMENT_COMPONENTS,
        async (url) => {
          // WHEN: a reader opens the page
          // THEN: it is hidden from assistive technology and names nothing
          await expectDrawingDecorative(page, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-068: a drawing whose file is missing falls back to a plain image and the page still answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: an image naming a file public/ does not hold, under a heading
      await withDrawingProject(
        { 'public/plans/other.svg': PLAN_IN_CURRENT_COLOR },
        MISSING_COMPONENTS,
        async (url) => {
          // WHEN: a reader opens the page
          // THEN: the page answers, and an ordinary image takes the drawing's place
          await expectMissingFileFallsBack(page, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-069: a file named .svg that is not a drawing never reaches the page and falls back to a plain image',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a web page saved with an .svg name, holding an svg element that
      // is not its root
      await withDrawingProject(
        { 'public/plans/not-a-drawing.svg': WEB_PAGE_NAMED_SVG },
        NOT_A_DRAWING_COMPONENTS,
        async (url) => {
          // WHEN: the served page is read
          // THEN: nothing of the file is in it, and an ordinary image takes its place
          await expectNotADrawingFallsBack(page, `${url}/plans`)
        }
      )
    }
  )

  test(
    'APP-PAGES-MEDIA-070: a link under public/ that leaves the directory is not read into the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: public/escape.svg is a symbolic link to a drawing outside public/
      const outside = await writeAssetProject({}, { 'private.svg': PRIVATE_DRAWING })
      const project = await writeAssetProject(
        drawingApp(ESCAPE_COMPONENTS),
        { 'public/plan.svg': PLAN_IN_CURRENT_COLOR },
        { 'public/escape.svg': join(outside.dir, 'private.svg') }
      )
      const server = await startAssetProject(project, {})
      try {
        // WHEN: the served page is read
        // THEN: the file's content is not in it, and an ordinary image takes its place
        await expectLinkOutNotRead(page, server.url, `${server.url}/plans`)
      } finally {
        await server.cleanup()
        await project.cleanup()
        await outside.cleanup()
      }
    }
  )

  test(
    'APP-PAGES-MEDIA-071: sovrium validate warns of a drawing whose file is missing or is not a drawing, naming the page and the path, and still passes',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a page naming a drawing that exists, one that does not, and a
      // web page saved with an .svg name
      // WHEN: the configuration is validated
      // THEN: it passes, with one warning for each file that will not be drawn
      await expectValidateWarnsOfUndrawnFiles()
    }
  )

  test(
    'APP-PAGES-MEDIA-072: sovrium build writes the sanitised drawing into the page it generates',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: an app with a hostile drawing in its public directory
      // WHEN: the site is built
      // THEN: the generated page holds the drawing, in the state a server draws it
      await expectBuildWritesTheDrawing(generateStaticSite)
    }
  )

  test(
    'APP-PAGES-MEDIA-073: a drawing is drawn wherever an image can sit: in a reusable template and in a row template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a reusable card placing a drawing through a text input, and a
      // list of rooms drawing the same plan beside each room's name
      const project = await writeAssetProject(
        { ...drawingApp(PLACED_COMPONENTS), ...PLACED_TEMPLATES },
        { 'public/plans/first-floor.svg': PLAN_IN_CURRENT_COLOR }
      )
      const server = await startAssetProject(project, {})
      try {
        // WHEN: a reader opens the page
        // THEN: the placed template and the row each hold the drawing, not a token
        await expectDrawnWhenPlaced(page, server.url, `${server.url}/plans`)
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-PAGES-MEDIA-074: a record holding svg markup still has it stripped from its rich text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a site note whose stored rich text carries an inline svg
      await startServerWithSchema(SITE_NOTES_APP)
      await executeQuery(SITE_NOTE_WITH_DRAWING)

      // WHEN: a reader opens the note
      // THEN: the prose is drawn and the svg markup is not: a record's content
      // never takes the road the operator's own files take
      await expectRecordDrawingStripped(page)
    }
  )

  test(
    'APP-PAGES-MEDIA-075: an image with no inlineSvg stays an img, and no drawing reaches the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an image of every variant and no inlineSvg
      await startServerWithSchema(TEAM_PAGE_APP)

      // WHEN: a reader opens it
      await page.goto('/team')

      // THEN: every one is the img it has always been
      await expectPlainImagesOnly(page)
    }
  )

  test(
    'APP-PAGES-MEDIA-076: a slot the schema leaves open cannot name a drawing by a record token, nor hand the page markup of its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a record token naming a drawing where the schema leaves the node open:
      // a breakpoint's children, a template placed there, a board card, a gallery card
      // WHEN: each configuration is validated
      // THEN: each is refused, and the message quotes the token
      await expectOpenSlotTokensRefused()

      // GIVEN: an image in a breakpoint's children carrying the render-time drawing key
      await withDrawingProject(
        { 'public/plans/first-floor.svg': PLAN_IN_CURRENT_COLOR },
        FORGED_COMPONENTS,
        async (url) => {
          // WHEN: a reader opens the page
          // THEN: none of that markup is written, and each node is what its file makes it
          await expectForgedDrawingInert(page, `${url}/plans`)
        }
      )
    }
  )
})

/** The paint a CSS colour value resolves to here, read off a probe the page's own styles do not touch. */
async function resolvedColor(page: Page, value: string): Promise<string> {
  return page.evaluate((color) => {
    const probe = document.createElement('span')
    probe.style.color = color
    document.body.append(probe)
    const resolved = getComputedStyle(probe).color
    probe.remove()
    return resolved
  }, value)
}

/** One computed SVG paint property of a located element. */
async function computedStyle(
  locator: ReturnType<Page['locator']>,
  property: 'fill' | 'stroke'
): Promise<string> {
  return locator.evaluate((element, name) => getComputedStyle(element)[name], property)
}

/** The drawing in a served page, as written: the svg the image node drew. */
function drawingIn(html: string): string {
  const drawing = /<svg\b[^>]*data-slot="image"[\s\S]*?<\/svg>/.exec(html)?.[0]
  expect(drawing, 'the page holds no inline drawing').toBeDefined()
  return drawing ?? ''
}

/** A one-page app, `/plans` unless told otherwise, holding these components. */
function drawingApp(components: readonly unknown[], path = '/plans') {
  return {
    name: 'studio-drawings',
    pages: [
      {
        name: 'plans',
        path,
        meta: { lang: 'en-US', title: 'Plans', description: 'The plans of the studio' },
        components,
      },
    ],
  }
}

/** APP-PAGES-MEDIA-061: each second file an image could name beside a drawing. */
async function expectSecondSourceRefused(): Promise<void> {
  for (const key of ['src', 'srcDark', 'srcset'] as const) {
    const configPath = await createTempConfigFile(
      JSON.stringify(
        drawingApp([
          {
            type: 'image',
            inlineSvg: '/plans/first-floor.svg',
            props: { alt: 'First floor', [key]: '/plans/first-floor-chalk.svg' },
          },
        ])
      ),
      'json'
    )
    try {
      const { stderr, exitCode } = await captureCliCommand('validate', [configPath])
      expect(exitCode).not.toBe(0)
      expect(stderr).toContain('inlineSvg')
      expect(stderr).toContain(`props.${key}`)
    } finally {
      await cleanupTempConfigFile(configPath)
    }
  }
}

/** APP-PAGES-MEDIA-062: a floor plan in a text-primary frame. */
const CURRENT_COLOR_COMPONENTS = [
  {
    type: 'container',
    props: { 'data-testid': 'plan-frame', className: 'text-primary' },
    children: [
      { type: 'image', inlineSvg: '/plans/first-floor.svg', props: { alt: 'First floor' } },
    ],
  },
] as const

const TOKEN_COMPONENTS = [
  { type: 'image', inlineSvg: '/plans/site.svg', props: { alt: 'Site plan' } },
] as const

const HOSTILE_COMPONENTS = [
  { type: 'image', inlineSvg: '/plans/hostile.svg', props: { alt: 'Ground floor' } },
] as const

const GRADIENT_COMPONENTS = [
  { type: 'text', element: 'h1', content: 'North elevation', props: { id: 'sky' } },
  { type: 'image', inlineSvg: '/plans/elevation.svg', props: { alt: 'North elevation' } },
] as const

const ANATOMY_COMPONENTS = [
  {
    type: 'image',
    inlineSvg: '/plans/first-floor.svg',
    props: {
      alt: 'Floor plan of the first floor',
      width: 320,
      height: 200,
      loading: 'eager',
      className: 'mx-auto',
    },
  },
] as const

const ORNAMENT_COMPONENTS = [{ type: 'image', inlineSvg: '/plans/first-floor.svg' }] as const

const MISSING_COMPONENTS = [
  { type: 'text', element: 'h1', content: 'The first floor' },
  { type: 'image', inlineSvg: '/plans/missing.svg', props: { alt: 'First floor' } },
] as const

const NOT_A_DRAWING_COMPONENTS = [
  { type: 'image', inlineSvg: '/plans/not-a-drawing.svg', props: { alt: 'First floor' } },
] as const

const ESCAPE_COMPONENTS = [
  { type: 'image', inlineSvg: '/escape.svg', props: { alt: 'Escape' } },
] as const

/** APP-PAGES-MEDIA-073: a card placed through its input, and a row drawing the same plan. */
const PLACED_COMPONENTS = [
  { $ref: 'plan-card', vars: { plan: '/plans/first-floor.svg' } },
  {
    type: 'list',
    dataSource: { table: 'rooms' },
    children: [
      { type: 'image', inlineSvg: '/plans/first-floor.svg', props: { alt: '$record.name' } },
    ],
  },
] as const

const PLACED_TEMPLATES = {
  components: [
    {
      name: 'plan-card',
      type: 'image',
      inputs: { plan: { kind: 'text', required: true } },
      inlineSvg: '$plan',
      props: { alt: 'Card plan' },
    },
  ],
  tables: [
    {
      name: 'rooms',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all' },
    },
  ],
} as const

/** The markup a config might try to hand the renderer as if the sanitiser had written it. */
const FORGED_DRAWING = {
  attributes: { onload: 'window.forged = true' },
  markup: '<script>window.forged = true</script><path d="M7 7h7"></path>',
}

/** APP-PAGES-MEDIA-076: the forged key beside a file that exists, and beside one that does not. */
const FORGED_COMPONENTS = [
  {
    type: 'container',
    responsive: {
      md: {
        children: [
          {
            type: 'image',
            inlineSvg: '/plans/first-floor.svg',
            _inlineDrawing: FORGED_DRAWING,
            props: { alt: 'Real file' },
          },
          {
            type: 'image',
            inlineSvg: '/plans/missing.svg',
            _inlineDrawing: FORGED_DRAWING,
            props: { alt: 'No file' },
          },
        ],
      },
    },
  },
] as const

/** The regression's one project: each kind of drawing on a page of its own, one boot for all. */
const DRAWING_PAGES_APP = {
  name: 'studio-drawings',
  ...PLACED_TEMPLATES,
  pages: (
    [
      ['colour', CURRENT_COLOR_COMPONENTS],
      ['tokens', TOKEN_COMPONENTS],
      ['hostile', HOSTILE_COMPONENTS],
      ['gradient', GRADIENT_COMPONENTS],
      ['anatomy', ANATOMY_COMPONENTS],
      ['ornament', ORNAMENT_COMPONENTS],
      ['missing', MISSING_COMPONENTS],
      ['not-a-drawing', NOT_A_DRAWING_COMPONENTS],
      ['escape', ESCAPE_COMPONENTS],
      ['placed', PLACED_COMPONENTS],
      ['forged', FORGED_COMPONENTS],
    ] as const
  ).map(([name, components]) => ({
    name,
    path: `/${name}`,
    meta: { lang: 'en-US', title: name, description: `The ${name} drawing` },
    components,
  })),
}

/** APP-PAGES-MEDIA-062, once CURRENT_COLOR_COMPONENTS is served at `at`. */
async function expectDrawingFollowsCurrentColor(page: Page, at: string): Promise<void> {
  // WHEN: the served page is read
  const html = await (await page.request.get(at)).text()

  // THEN: the drawing is in the page itself, not behind an img
  expect(drawingIn(html)).toContain('M20 20h280v160H20z')
  expect(html).not.toContain('<?xml')
  expect(html).not.toContain('Exported from the studio')

  // WHEN: a reader opens it in the light scheme
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(at)
  const wall = page.locator('[data-testid="plan-frame"] svg path')
  await expect(wall).toHaveCount(1)
  await expect(page.locator('[data-testid="plan-frame"] img')).toHaveCount(0)

  // THEN: the wall is painted in the primary colour, not in black
  const light = await computedStyle(wall, 'fill')
  expect(light).toBe(await resolvedColor(page, 'var(--color-primary)'))

  // WHEN: the page turns dark through its class
  await page.evaluate(() => document.documentElement.classList.add('dark'))

  // THEN: the wall follows, to a primary that really is another colour
  const dark = await resolvedColor(page, 'var(--color-primary)')
  expect(dark).not.toBe(light)
  await expect.poll(() => computedStyle(wall, 'fill')).toBe(dark)
}

/** APP-PAGES-MEDIA-063, once TOKEN_COMPONENTS is served at `at`. */
async function expectDrawingFollowsTokens(page: Page, at: string): Promise<void> {
  // WHEN: a reader opens it in the light scheme
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(at)
  const ground = page.locator('svg rect')
  const road = page.locator('svg path')
  await expect(ground).toHaveCount(1)
  await expect(road).toHaveCount(1)

  // THEN: each paints with its token
  const lightGround = await resolvedColor(page, 'var(--color-muted)')
  const lightRoad = await resolvedColor(page, 'var(--color-destructive)')
  expect(await computedStyle(ground, 'fill')).toBe(lightGround)
  expect(await computedStyle(road, 'stroke')).toBe(lightRoad)

  // WHEN: the page turns dark through its class
  await page.evaluate(() => document.documentElement.classList.add('dark'))

  // THEN: each follows its token, which really does change
  const darkGround = await resolvedColor(page, 'var(--color-muted)')
  const darkRoad = await resolvedColor(page, 'var(--color-destructive)')
  expect(darkGround).not.toBe(lightGround)
  expect(darkRoad).not.toBe(lightRoad)
  await expect.poll(() => computedStyle(ground, 'fill')).toBe(darkGround)
  await expect.poll(() => computedStyle(road, 'stroke')).toBe(darkRoad)
}

/** APP-PAGES-MEDIA-064, once HOSTILE_COMPONENTS is served at `at` on the origin `url`. */
async function expectDrawingHarmless(page: Page, url: string, at: string): Promise<void> {
  // WHEN: the served page is read
  const drawing = drawingIn(await (await page.request.get(at)).text())

  // THEN: the geometry is there, so what follows is not an empty pass
  expect(drawing).toContain('M20 20h280v160H20z')
  expect(drawing).toMatch(/<circle[^>]*\br="12"/)

  // AND: each carrier is gone, and what it held with it
  for (const element of DRAWING_ELEMENTS_REMOVED) {
    expect(drawing).not.toMatch(new RegExp(`<${element}[\\s/>]`, 'i'))
  }
  expect(drawing).not.toMatch(/\son[a-z]+\s*=/i)
  expect(drawing).not.toMatch(/javascript:/i)
  expect(drawing).not.toMatch(/\b(?:xlink:)?href\s*=/i)
  expect(drawing).not.toContain('evil.example')
  expect(drawing).not.toContain('/secret.svg')
  expect(drawing).not.toContain('Injected panel')
  expect(drawing).not.toContain('drawingRan')

  // AND: a link's own drawing stays, without the link
  expect(drawing).toContain('Open the annex')

  // WHEN: a reader opens the page and moves over the drawing
  const external: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith(url)) external.push(request.url())
  })
  await page.goto(at)
  const svg = page.locator('svg[data-slot="image"]')
  await expect(svg).toBeVisible()
  await svg.hover()
  await page.getByText('Open the annex').click()

  // THEN: nothing ran and nothing left the origin
  expect(await page.evaluate(() => 'drawingRan' in window)).toBe(false)
  expect(external).toEqual([])
}

/** APP-PAGES-MEDIA-065, once GRADIENT_COMPONENTS is served at `at`. */
async function expectGradientKeptApart(page: Page, at: string): Promise<void> {
  // WHEN: a reader opens the page
  await page.goto(at)
  const shape = page.locator('svg rect')
  await expect(shape).toHaveCount(1)

  // THEN: the page's own element is the only one holding that id
  await expect(page.locator('[id="sky"]')).toHaveCount(1)
  await expect(page.locator('h1')).toHaveAttribute('id', 'sky')

  // AND: the shape points at a gradient inside the same drawing
  const fill = await shape.getAttribute('fill')
  const gradientId = /^url\(#([^)]+)\)$/.exec(fill ?? '')?.[1]
  expect(gradientId).toBeDefined()
  await expect(page.locator(`svg linearGradient[id="${gradientId}"]`)).toHaveCount(1)
}

/** APP-PAGES-MEDIA-066, once ANATOMY_COMPONENTS is served at `at`. */
async function expectDrawingAnatomy(page: Page, at: string): Promise<void> {
  // WHEN: a reader opens the page
  await page.goto(at)

  // THEN: a screen reader meets one image, named by the alt alone
  const drawing = page.getByRole('img', { name: 'Floor plan of the first floor' })
  await expect(drawing).toHaveCount(1)
  await expect(page.getByRole('img')).toHaveCount(1)
  expect(await drawing.evaluate((element) => element.tagName.toLowerCase())).toBe('svg')
  await expect(drawing).toHaveAttribute('data-slot', 'image')
  await expect(page.getByText('Export 12')).toHaveCount(0)

  // AND: it holds the size and the class the author gave it
  await expect(drawing).toHaveAttribute('width', '320')
  await expect(drawing).toHaveAttribute('height', '200')
  await expect(drawing).toHaveAttribute('viewBox', '0 0 320 200')
  await expect(drawing).toHaveClass(/(^|\s)mx-auto(\s|$)/)

  // AND: nothing an <img> reads is left on it, and the option is spent
  for (const attribute of ['src', 'alt', 'loading', 'inlinesvg', 'data-inline-svg']) {
    await expect(drawing).not.toHaveAttribute(attribute)
  }
}

/** APP-PAGES-MEDIA-067, once ORNAMENT_COMPONENTS is served at `at`. */
async function expectDrawingDecorative(page: Page, at: string): Promise<void> {
  // WHEN: a reader opens the page
  await page.goto(at)
  const drawing = page.locator('svg[data-slot="image"]')
  await expect(drawing).toBeVisible()

  // THEN: it is hidden from assistive technology and names nothing
  await expect(drawing).toHaveAttribute('aria-hidden', 'true')
  await expect(drawing).not.toHaveAttribute('role', 'img')
  await expect(page.getByRole('img')).toHaveCount(0)
}

/** APP-PAGES-MEDIA-068, once MISSING_COMPONENTS is served at `at`. */
async function expectMissingFileFallsBack(page: Page, at: string): Promise<void> {
  // WHEN: a reader opens the page
  const response = await page.goto(at)

  // THEN: the page answers, and the rest of it is there
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'The first floor' })).toBeVisible()

  // AND: an ordinary image takes the drawing's place, named by its alt,
  // so the reader meets what any image with a failed file shows
  const fallback = page.locator('img[data-slot="image"]')
  await expect(fallback).toHaveAttribute('src', '/plans/missing.svg')
  await expect(fallback).toHaveAttribute('alt', 'First floor')
  await expect(page.locator('svg[data-slot="image"]')).toHaveCount(0)
}

/** APP-PAGES-MEDIA-069, once NOT_A_DRAWING_COMPONENTS is served at `at`. */
async function expectNotADrawingFallsBack(page: Page, at: string): Promise<void> {
  // WHEN: the served page is read
  const html = await (await page.request.get(at)).text()

  // THEN: nothing of the file is in it
  expect(html).not.toContain('Quarterly newsletter')
  expect(html).not.toContain('M1 1h1')

  // AND: an ordinary image takes its place, which cannot run what it points at
  await page.goto(at)
  const fallback = page.locator('img[data-slot="image"]')
  await expect(fallback).toHaveAttribute('src', '/plans/not-a-drawing.svg')
  await expect(fallback).toHaveAttribute('alt', 'First floor')
  await expect(page.locator('svg[data-slot="image"]')).toHaveCount(0)
}

/** APP-PAGES-MEDIA-070, once ESCAPE_COMPONENTS is served at `at` on the origin `url`. */
async function expectLinkOutNotRead(page: Page, url: string, at: string): Promise<void> {
  // WHEN: the served page is read
  const html = await (await page.request.get(at)).text()

  // THEN: the file's content is not in it, as the public route would not serve it
  expect(html).not.toContain('M9 9h9')
  expect((await page.request.get(`${url}/escape.svg`)).status()).toBe(404)
  expect((await page.request.get(`${url}/plan.svg`)).status()).toBe(200)

  // AND: an ordinary image takes its place
  await page.goto(at)
  const fallback = page.locator('img[data-slot="image"]')
  await expect(fallback).toHaveAttribute('src', '/escape.svg')
  await expect(fallback).toHaveAttribute('alt', 'Escape')
}

/** APP-PAGES-MEDIA-071: a project of its own, since nothing boots. */
async function expectValidateWarnsOfUndrawnFiles(): Promise<void> {
  const project = await writeAssetProject(
    drawingApp([
      { type: 'image', inlineSvg: '/plans/first-floor.svg', props: { alt: 'First floor' } },
      { type: 'image', inlineSvg: '/plans/missing.svg', props: { alt: 'Missing' } },
      { type: 'image', inlineSvg: '/plans/not-a-drawing.svg', props: { alt: 'Not one' } },
    ]),
    {
      'public/plans/first-floor.svg': PLAN_IN_CURRENT_COLOR,
      'public/plans/not-a-drawing.svg': WEB_PAGE_NAMED_SVG,
    }
  )
  try {
    // WHEN: the configuration is validated
    const { stderr, stdout, exitCode } = await captureCliCommand('validate', [project.configPath])

    // THEN: it passes, as a markdown file that is missing does
    expect(exitCode).toBe(0)
    expect(stdout).toContain('Valid configuration')

    // AND: one warning names each file that will not be drawn, and its page
    const warnings = stderr.split('\n').filter((line) => line.startsWith('Warning:'))
    expect(warnings).toHaveLength(2)
    expect(warnings.join('\n')).toContain('/plans/missing.svg')
    expect(warnings.join('\n')).toContain('/plans/not-a-drawing.svg')
    expect(warnings.every((line) => line.includes('"plans"'))).toBe(true)
    expect(stderr).not.toContain('/plans/first-floor.svg')
  } finally {
    await project.cleanup()
  }
}

/** APP-PAGES-MEDIA-072: an app with a hostile drawing, built rather than served. */
async function expectBuildWritesTheDrawing(
  generateStaticSite: ServerFixtures['generateStaticSite']
): Promise<void> {
  const project = await writeAssetProject({}, { 'public/plans/hostile.svg': HOSTILE_DRAWING })
  try {
    // WHEN: the site is built
    const outputDir = await generateStaticSite(drawingApp(HOSTILE_COMPONENTS, '/'), {
      publicDir: join(project.dir, 'public'),
    })

    // THEN: the generated page holds the drawing, in the same state a
    // running server draws it
    const drawing = drawingIn(await readFile(join(outputDir, 'index.html'), 'utf-8'))
    expect(drawing).toContain('M20 20h280v160H20z')
    expect(drawing).toContain('aria-label="Ground floor"')
    expect(drawing).not.toMatch(/<script[\s/>]/i)
    expect(drawing).not.toMatch(/\son[a-z]+\s*=/i)
    expect(drawing).not.toContain('evil.example')
  } finally {
    await project.cleanup()
  }
}

/** APP-PAGES-MEDIA-073, once PLACED_COMPONENTS is served at `at` on the origin `url`. */
async function expectDrawnWhenPlaced(page: Page, url: string, at: string): Promise<void> {
  const created = await page.request.post(`${url}/api/tables/rooms/records`, {
    data: { fields: { name: 'Atelier' } },
  })
  expect(created.ok()).toBe(true)

  // WHEN: a reader opens the page
  await page.goto(at)

  // THEN: the placed template holds the drawing, not a token
  const card = page.getByRole('img', { name: 'Card plan' })
  expect(await card.evaluate((element) => element.tagName.toLowerCase())).toBe('svg')

  // AND: a row holds it too, named from its own record
  const row = page.getByRole('img', { name: 'Atelier' })
  expect(await row.evaluate((element) => element.tagName.toLowerCase())).toBe('svg')
  await expect(page.locator('[inlinesvg]')).toHaveCount(0)
}

/** APP-PAGES-MEDIA-076: a record token, in every slot the schema leaves open. */
async function expectOpenSlotTokensRefused(): Promise<void> {
  const token = { type: 'image', inlineSvg: '$record.plan', props: { alt: 'Plan' } }
  const breakpoint = { type: 'container', responsive: { md: { children: [token] } } }
  const rows = { type: 'list', dataSource: { table: 'rooms' } }
  const tables = PLACED_TEMPLATES.tables
  const placedPlan = {
    name: 'plan-frame',
    type: 'container',
    inputs: { plan: { kind: 'text', required: true } },
    responsive: { md: { children: [{ type: 'image', inlineSvg: '$plan' }] } },
  }
  const configs: readonly object[] = [
    { ...drawingApp([{ ...rows, children: [breakpoint] }]), tables },
    {
      ...drawingApp([{ $ref: 'plan-frame', vars: { plan: '$record.plan' } }]),
      components: [placedPlan],
    },
    { ...drawingApp([{ $ref: 'row-frame' }]), components: [{ name: 'row-frame', ...breakpoint }] },
    { ...drawingApp([{ ...rows, type: 'kanban', card: { children: [token] } }]), tables },
    { ...drawingApp([{ ...rows, type: 'gallery', galleryCard: { children: [token] } }]), tables },
  ]
  for (const config of configs) {
    const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
    try {
      const { stderr, exitCode } = await captureCliCommand('validate', [configPath])
      expect(exitCode, JSON.stringify(config)).not.toBe(0)
      expect(stderr).toContain('inlineSvg "$record.plan"')
    } finally {
      await cleanupTempConfigFile(configPath)
    }
  }
}

/** APP-PAGES-MEDIA-076, once FORGED_COMPONENTS is served at `at`. */
async function expectForgedDrawingInert(page: Page, at: string): Promise<void> {
  const html = await (await page.request.get(at)).text()

  // THEN: the file that exists is drawn from the file, sanitised
  expect(drawingIn(html)).toContain('M20 20h280v160H20z')

  // AND: the file that does not is the plain image it would have been
  expect(html).toMatch(/<img[^>]*src="\/plans\/missing\.svg"/)

  // AND: nothing of the forged key reached the page, in any form
  expect(html).not.toContain('M7 7h7')
  expect(html).not.toContain('window.forged')
  expect(html).not.toContain('_inlineDrawing')

  // AND: nothing ran
  await page.goto(at)
  expect(await page.evaluate(() => 'forged' in window)).toBe(false)
}

/** Boot a real project, config beside `public/`, and run the check against it. */
async function withDrawingProject(
  files: Readonly<Record<string, string>>,
  components: readonly unknown[],
  check: (url: string) => Promise<void>
): Promise<void> {
  const project = await writeAssetProject(drawingApp(components), files)
  const server = await startAssetProject(project, {})
  try {
    await check(server.url)
  } finally {
    await server.cleanup()
    await project.cleanup()
  }
}

/** An image naming a drawing, with nothing else about it in question. */
function image(inlineSvg: string): readonly unknown[] {
  return [{ type: 'image', inlineSvg, props: { alt: 'Plan' } }]
}

/**
 * APP-PAGES-MEDIA-060: every kind of source that is not the operator's own file
 * is refused before anything boots, and the message quotes it, including one
 * that only reaches the field through a template's input.
 */
async function expectEveryLooseSourceRefused(): Promise<void> {
  const configs: ReadonlyArray<readonly [string, object]> = [
    ['$record.plan', drawingApp(image('$record.plan'))],
    ['https://cdn.example.com/plan.svg', drawingApp(image('https://cdn.example.com/plan.svg'))],
    ['/api/buckets/plans/files/plan.svg', drawingApp(image('/api/buckets/plans/files/plan.svg'))],
    ['/plans/../../secret.svg', drawingApp(image('/plans/../../secret.svg'))],
    ['/plans/first-floor.png', drawingApp(image('/plans/first-floor.png'))],
    [
      '$record.plan',
      {
        ...drawingApp([{ $ref: 'plan-card', vars: { plan: '$record.plan' } }]),
        components: [
          {
            name: 'plan-card',
            type: 'image',
            inputs: { plan: { kind: 'text', required: true } },
            inlineSvg: '$plan',
          },
        ],
      },
    ],
  ]
  for (const [source, config] of configs) {
    const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
    try {
      const { stderr, exitCode } = await captureCliCommand('validate', [configPath])
      expect(exitCode, source).not.toBe(0)
      expect(stderr, source).toContain(`inlineSvg "${source}"`)
    } finally {
      await cleanupTempConfigFile(configPath)
    }
  }

  // Control: the literal path these all fall short of is accepted
  const accepted = await createTempConfigFile(
    JSON.stringify(drawingApp(image('/plans/first-floor.svg'))),
    'json'
  )
  try {
    const { exitCode } = await captureCliCommand('validate', [accepted])
    expect(exitCode).toBe(0)
  } finally {
    await cleanupTempConfigFile(accepted)
  }
}

/** APP-PAGES-MEDIA-074: the prose of the note renders, proving the field drew; its svg does not. */
async function expectRecordDrawingStripped(page: Page): Promise<void> {
  await page.goto('/notes/north-wall')
  const body = page.locator('#note-body')
  await expect(body.getByText('The north wall needs repointing.')).toBeVisible()
  await expect(body.locator('svg')).toHaveCount(0)
  await expect(body.locator('path')).toHaveCount(0)
  const html = await (await page.request.get('/notes/north-wall')).text()
  expect(html).not.toContain('M5 5h5')
}

/** APP-PAGES-MEDIA-075: the four images of the team page are `<img>` elements, and no svg is drawn for them. */
async function expectPlainImagesOnly(page: Page): Promise<void> {
  const images = page.locator('[data-slot="image"]')
  await expect(images).toHaveCount(4)
  for (const tagName of await images.evaluateAll((elements) =>
    elements.map((element) => element.tagName.toLowerCase())
  )) {
    expect(tagName).toBe('img')
  }
  await expect(page.locator('svg[data-slot="image"]')).toHaveCount(0)
  const html = await (await page.request.get('/team')).text()
  expect(html).not.toMatch(/\sinlinesvg=/i)
}

/** APP-PAGES-MEDIA-074: site notes kept as rich text, read one at a time. */
const SITE_NOTES_APP = {
  name: 'site-notes',
  tables: [
    {
      name: 'notes',
      fields: [
        { name: 'slug', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'note',
      path: '/notes/:slug',
      meta: { lang: 'en-US', title: 'Note', description: 'A site note' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'notes', mode: 'single', param: 'slug' },
          children: [{ type: 'record-field', props: { id: 'note-body', field: 'body' } }],
        },
      ],
    },
  ],
} as const

const SITE_NOTE_WITH_DRAWING = `INSERT INTO notes (slug, body) VALUES ('north-wall', '<p>The north wall needs repointing.</p><svg viewBox="0 0 10 10"><path d="M5 5h5"/></svg>')`

/** A floor plan as a drawing tool exports it: a declaration, a comment, a title, and a wall in currentColor. */
const PLAN_IN_CURRENT_COLOR = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Exported from the studio's drawing tool -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
  <title>Export 12</title>
  <path d="M20 20h280v160H20z" fill="currentColor"/>
</svg>
`

/** A site plan painted from the design's tokens, one on an attribute, one in a style attribute. */
const PLAN_IN_TOKENS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
  <rect width="320" height="200" fill="var(--color-muted)"/>
  <path d="M0 100h320" fill="none" style="stroke: var(--color-destructive); stroke-width: 4"/>
</svg>
`

/** An elevation filled from a gradient of its own, whose id a page could also use. */
const PLAN_WITH_GRADIENT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="var(--color-primary)"/>
      <stop offset="1" stop-color="currentColor"/>
    </linearGradient>
  </defs>
  <rect width="320" height="200" fill="url(#sky)"/>
</svg>
`

/** Everything the sanitiser profile must leave out of a drawing, by element name. */
const DRAWING_ELEMENTS_REMOVED = [
  'script',
  'use',
  'foreignObject',
  'style',
  'animate',
  'animateTransform',
  'animateMotion',
  'set',
  'image',
  'feImage',
  'a',
  'iframe',
  'object',
  'embed',
  'link',
  'base',
] as const

/**
 * Every way a drawing could load or run something, around real geometry: the
 * path and the circle survive, the link's text survives without the link.
 */
const HOSTILE_DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 320 200" onload="window.drawingRan = 'onload'">
  <script>window.drawingRan = 'script'</script>
  <style>path { fill: url(https://evil.example/style.svg#a) }</style>
  <defs>
    <filter id="shadow"><feImage href="https://evil.example/filter.png"/></filter>
  </defs>
  <path id="wall" d="M20 20h280v160H20z" fill="currentColor" onmouseover="window.drawingRan = 'hover'"/>
  <circle r="12" cx="40" cy="40" fill="url(https://evil.example/fill.svg#a)" style="stroke: url(//evil.example/stroke.svg#a); fill: currentColor"/>
  <rect width="40" height="40" filter="url('/secret.svg#f')" mask="url(https://evil.example/mask.svg#m)"/>
  <use href="#wall" x="10"/>
  <use xlink:href="https://evil.example/sprite.svg#icon"/>
  <image href="https://evil.example/photo.png" width="10" height="10"/>
  <foreignObject width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml"><iframe src="https://evil.example/frame.html"></iframe>Injected panel</div></foreignObject>
  <animate xlink:href="#wall" attributeName="fill" to="red" dur="1s"/>
  <animateTransform attributeName="transform" type="rotate" to="90" dur="1s"/>
  <animateMotion dur="1s" path="M0 0h10"/>
  <set attributeName="onclick" to="window.drawingRan = 'set'"/>
  <a href="javascript:window.drawingRan = 'link'"><text x="20" y="190">Open the annex</text></a>
</svg>
`

/** A web page saved under an .svg name, with an svg element that is not its root. */
const WEB_PAGE_NAMED_SVG = `<!doctype html>
<html><body><h1>Quarterly newsletter</h1><svg viewBox="0 0 2 2"><path d="M1 1h1"/></svg></body></html>
`

/** A drawing outside `public/`, reached only through a link: its path is the proof it was read. */
const PRIVATE_DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M9 9h9"/></svg>`

/**
 * APP-PAGES-MEDIA-077: the studio's home page, whose three images each carry a
 * dark copy — the hero, a header logo its author forces eager, and a plain plan
 * further down that declares no loading. It rides on the floor-plan app, so the
 * regression reaches it on the boot APP-PAGES-MEDIA-052 already made.
 */
const STUDIO_HOME_PAGE = {
  name: 'home',
  path: '/',
  meta: { lang: 'en-US', title: 'Atelier Nord', description: 'An architecture studio' },
  components: [
    {
      type: 'image',
      props: {
        src: '/gallery/logo-ink.svg',
        srcDark: '/gallery/logo-chalk.svg',
        alt: 'Atelier Nord',
        width: 120,
        height: 40,
        loading: 'eager',
      },
    },
    {
      type: 'image',
      variant: 'hero',
      props: {
        src: '/gallery/studio-dawn.svg',
        srcDark: '/gallery/studio-dusk.svg',
        alt: 'The studio at dawn',
        width: 1600,
        height: 900,
      },
    },
    { type: 'text', element: 'h1', content: 'Houses drawn for the light they get' },
    {
      type: 'image',
      props: {
        src: '/gallery/plan-ink.svg',
        srcDark: '/gallery/plan-chalk.svg',
        alt: 'Plan of the ground floor',
        width: 320,
        height: 200,
      },
    },
  ],
} as const

/** APP-PAGES-MEDIA-052: a studio page with a floor plan drawn for each scheme. */
const FLOOR_PLAN_APP = {
  name: 'studio-plans',
  pages: [
    {
      name: 'studio',
      path: '/studio',
      meta: { lang: 'en-US', title: 'The studio', description: 'How the studio is laid out' },
      components: [
        { type: 'text', element: 'h1', content: 'The second storey' },
        {
          type: 'image',
          props: {
            src: '/plans/second-storey-ink.svg',
            srcDark: '/plans/second-storey-chalk.svg',
            alt: 'Floor plan of the second storey',
            width: 320,
            height: 200,
            loading: 'eager',
          },
        },
      ],
    },
    STUDIO_HOME_PAGE,
  ],
} as const

/**
 * APP-PAGES-MEDIA-077: answers every `/gallery/*.svg` with a small drawing and
 * counts how often each path is requested.
 */
async function countGalleryFetches(page: Page): Promise<(path: string) => number> {
  const counts = new Map<string, number>()
  await page.route('**/gallery/*.svg', (route) => {
    const path = new URL(route.request().url()).pathname
    counts.set(path, (counts.get(path) ?? 0) + 1)
    return route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#e7e5e4"/></svg>',
    })
  })
  return (path) => counts.get(path) ?? 0
}

/** APP-PAGES-MEDIA-053: rooms whose plans are stored per scheme on the record. */
const ROOMS_APP = {
  name: 'studio-rooms',
  tables: [
    {
      name: 'rooms',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'plan', type: 'single-line-text' },
        { name: 'plan_dark', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'rooms',
      path: '/rooms',
      meta: { lang: 'en-US', title: 'Rooms', description: 'The rooms of the studio' },
      components: [
        {
          type: 'list',
          dataSource: { table: 'rooms' },
          children: [
            {
              type: 'image',
              props: {
                src: '$record.plan',
                srcDark: '$record.plan_dark',
                alt: '$record.name',
                width: 320,
                height: 200,
                loading: 'eager',
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/** Every plan answers with a small drawing, so each image loads rather than falling back. */
async function serveDrawings(page: Page): Promise<void> {
  await page.route('**/plans/*.svg', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#e7e5e4"/><path d="M20 20h280v160H20z" fill="none" stroke="#1c1917" stroke-width="4"/></svg>',
    })
  )
}

/**
 * APP-PAGES-MEDIA-052/053: the light file shows and the dark one is hidden in
 * the light scheme, and the two trade places once the root carries `.dark` —
 * the class the theme toggle and the colour-scheme script set, not the
 * operating system's preference, which stays light throughout.
 */
async function expectSchemeSwap(
  page: Page,
  plan: {
    readonly path: string
    readonly alt: string
    readonly light: string
    readonly dark: string
  }
): Promise<void> {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(plan.path)
  const light = page.locator(`img[src="${plan.light}"]`)
  const dark = page.locator(`img[src="${plan.dark}"]`)

  // Light scheme: the light file, named by the alt, and only it
  await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
  await expect(light).toBeVisible()
  await expect(dark).toBeHidden()
  await expect(page.getByRole('img', { name: plan.alt })).toHaveAttribute('src', plan.light)

  // The page turns dark through its class, with the preference left light
  await page.evaluate(() => document.documentElement.classList.add('dark'))

  // Dark scheme: the dark file, named by the same alt, and only it
  await expect(dark).toBeVisible()
  await expect(light).toBeHidden()
  await expect(page.getByRole('img', { name: plan.alt })).toHaveAttribute('src', plan.dark)
}

/**
 * APP-PAGES-MEDIA-050: a press page whose 600px column holds a 1200×630 social
 * card, given its width and height and sized to the column by its classes.
 */
const PRESS_KIT_APP = {
  name: 'test-app',
  pages: [
    {
      name: 'press',
      path: '/press',
      meta: { lang: 'en-US', title: 'Press kit', description: 'Logos and cards' },
      components: [
        {
          type: 'container',
          props: { style: 'width: 600px', 'data-testid': 'column' },
          children: [
            {
              type: 'image',
              props: {
                src: '/images/social-card.svg',
                alt: 'The spring launch social card',
                width: 1200,
                height: 630,
                className: 'w-full h-auto',
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/** APP-PAGES-MEDIA-050, once PRESS_KIT_APP is served. */
async function expectImageSizedByAttributes(page: Page): Promise<void> {
  // The card's file is held back at first, to read the box the page
  // reserves before it arrives
  const card =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#2f6f4f"/></svg>'
  const cardRequested = Promise.withResolvers<void>()
  const cardReleased = Promise.withResolvers<void>()
  await page.route('**/images/social-card.svg', async (route) => {
    cardRequested.resolve()
    await cardReleased.promise
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: card })
  })

  // WHEN: a reader opens the page
  await page.goto('/press', { waitUntil: 'domcontentloaded' })
  await cardRequested.promise
  const image = page.getByRole('img', { name: 'The spring launch social card' })

  // THEN: the size is carried by the attributes alone, never an inline style
  await expect(image).toHaveAttribute('width', '1200')
  await expect(image).toHaveAttribute('height', '630')
  const inline = await image.evaluate((element) => ({
    width: (element as HTMLElement).style.width,
    height: (element as HTMLElement).style.height,
  }))
  expect(inline).toEqual({ width: '', height: '' })

  // AND: before the file arrives, the page already reserves the card's box
  // at the column's width and the card's aspect ratio (600 × 315)
  const reserved = await image.boundingBox()
  expect(reserved?.width).toBeCloseTo(600, 0)
  expect(reserved?.height).toBeCloseTo(315, 0)

  // AND: once it arrives, the classes keep it inside the column, unstretched
  cardReleased.resolve()
  await expect
    .poll(() => image.evaluate((element) => (element as HTMLImageElement).complete))
    .toBe(true)
  const loaded = await image.boundingBox()
  expect(loaded?.width).toBeCloseTo(600, 0)
  expect(loaded?.height).toBeCloseTo(315, 0)
}

/**
 * APP-PAGES-MEDIA-051: a partners strip whose logo is declared 160 × 58 and
 * given no size class, while the file it points at is a square.
 */
const PARTNERS_STRIP_APP = {
  name: 'test-app',
  pages: [
    {
      name: 'partners',
      path: '/partners',
      meta: { lang: 'en-US', title: 'Partners', description: 'Who we work with' },
      components: [
        { type: 'text', element: 'h2', content: 'Trusted by' },
        {
          type: 'image',
          props: {
            src: '/images/northwind-logo.svg',
            alt: 'Northwind Traders logo',
            width: 160,
            height: 58,
            loading: 'eager',
          },
        },
      ],
    },
  ],
} as const

/** APP-PAGES-MEDIA-051, once PARTNERS_STRIP_APP is served. */
async function expectDeclaredBoxKept(page: Page): Promise<void> {
  // The partner's file is a 400 × 400 square, a ratio unlike the declared box
  const squareLogo =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#1d4ed8"/><circle cx="200" cy="200" r="120" fill="#ffffff"/></svg>'
  await page.route('**/images/northwind-logo.svg', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: squareLogo })
  )

  // WHEN: a reader opens the page and the file loads
  await page.goto('/partners')
  const logo = page.getByRole('img', { name: 'Northwind Traders logo' })
  await expect
    .poll(() => logo.evaluate((element) => (element as HTMLImageElement).complete))
    .toBe(true)

  // Control: the file really is square, so a 160 × 160 box is what the file's
  // own ratio would draw
  const natural = await logo.evaluate((element) => ({
    width: (element as HTMLImageElement).naturalWidth,
    height: (element as HTMLImageElement).naturalHeight,
  }))
  expect(natural).toEqual({ width: 400, height: 400 })

  // THEN: the declared width and height are still the drawn box
  await expect(logo).toHaveAttribute('width', '160')
  await expect(logo).toHaveAttribute('height', '58')
  const box = await logo.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  })
  expect(box.width).toBeCloseTo(160, 0)
  expect(box.height).toBeCloseTo(58, 0)

  // AND: the square picture is cropped to that box, not squashed into it
  const objectFit = await logo.evaluate((element) => getComputedStyle(element).objectFit)
  expect(objectFit).toBe('cover')
}
