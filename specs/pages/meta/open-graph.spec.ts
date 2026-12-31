/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Open Graph Metadata
 *
 * Source: src/domain/models/app/page/meta.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (12 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * A one-page launch site whose only variable is the sharing image — the input
 * APP-PAGES-OG-013 changes between the refused and the accepted config.
 */
const ogImageApp = (image: string) => ({
  name: 'launch-site',
  pages: [
    {
      name: 'Launch',
      path: '/',
      meta: {
        lang: 'en-US',
        title: 'Acme Launch',
        description: 'The spring release, in one page',
        openGraph: {
          title: 'Acme spring release',
          type: 'website',
          url: 'https://acme.example.com/',
          image,
          imageAlt: 'The Acme dashboard on a laptop',
        },
      },
      components: [{ type: 'text', element: 'h1', content: 'Acme spring release' }],
    },
  ],
})

/**
 * A hotel site in three languages, whose about page declares Open Graph in
 * English — the page APP-PAGES-OG-014 expects to name its two other languages.
 */
const TRILINGUAL_HOTEL_APP = {
  name: 'hotel-lac-bleu',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'de', locale: 'de-DE', label: 'Deutsch' },
    ],
  },
  pages: [
    {
      name: 'About',
      path: '/about',
      meta: {
        title: 'About the hotel',
        description: 'A family hotel on the lake since 1962',
        openGraph: {
          title: 'Hotel Lac Bleu',
          type: 'website',
          url: 'https://lacbleu.example.com/en/about',
          locale: 'en_US',
        },
      },
      components: [{ type: 'text', element: 'h1', content: 'About the hotel' }],
    },
  ],
} as const

/**
 * APP-PAGES-OG-015 — the landing-page template's sharing card, one per
 * language, from ONE page. `openGraph.image` takes one absolute URL and no
 * `$t:` key, so the template declares the page twice (`/en/`, `/fr/`) only to
 * give each language its own card, and hard-codes the host it is served at.
 */
const SHARED_CARD_APP = {
  name: 'tablee',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: {
        'meta.title': 'Tablée — table bookings for independent restaurants',
        'og.image': '/og-en.png',
      },
      fr: {
        'meta.title': 'Tablée — les réservations des restaurants indépendants',
        'og.image': '/og-fr.png',
      },
    },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: {
        title: '$t:meta.title',
        description: 'Every table, every evening, in one screen.',
        openGraph: { type: 'website', title: '$t:meta.title', image: '$t:og.image' },
      },
      components: [{ type: 'text', element: 'h1', content: '$t:meta.title' }],
    },
  ],
} as const

/**
 * A bakery journal whose post pages are a collection, each post sharing its own
 * tagline (`-017`, `-018`). The tagline reaches the head through a translation
 * key whose value is itself a `$record` reference: `/journal/pain-au-levain`
 * declares its share descriptions as that key, `/notes/:slug` declares a
 * sharing card and a Twitter card WITHOUT a description of their own.
 */
const journalApp = (shareDescriptions: 'declared' | 'omitted') => ({
  name: 'journal-arlette',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-GB', label: 'English' }],
    translations: { en: { 'post.tagline': '$record.tagline' } },
  },
  tables: [
    {
      id: 1,
      name: 'posts',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'title', type: 'single-line-text' as const },
        { id: 3, name: 'tagline', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'post',
      path: '/journal/:slug',
      collection: { table: 'posts', slugField: 'slug' },
      meta: {
        title: '$record.title',
        description: '$t:post.tagline',
        openGraph:
          shareDescriptions === 'declared'
            ? { type: 'article' as const, title: '$record.title', description: '$t:post.tagline' }
            : { type: 'article' as const, title: '$record.title' },
        twitter:
          shareDescriptions === 'declared'
            ? { card: 'summary' as const, title: '$record.title', description: '$t:post.tagline' }
            : { card: 'summary' as const, title: '$record.title' },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: {
        title: 'About the bakery',
        description: 'A family bakery in Lyon since 1987.',
        openGraph: {
          type: 'website' as const,
          title: 'About the bakery',
          description: 'Baking in Lyon since 1987.',
        },
        twitter: { card: 'summary' as const, title: 'About the bakery' },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'About the bakery' }],
    },
  ],
})

const JOURNAL_SEED =
  "INSERT INTO posts (slug, title, tagline) VALUES ('pain-au-levain', 'Pain au levain', 'Seventy-two hours of patience in one loaf')"

/**
 * A directory of partner workshops whose page for each workshop declares its
 * canonical and its sharing address as the workshop's own `website` value
 * (`-019`). The value is free text an editor types, so it can hold anything,
 * a `javascript:` address included.
 */
const workshopDirectoryApp = {
  name: 'atelier-directory',
  tables: [
    {
      id: 1,
      name: 'workshops',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'name', type: 'single-line-text' as const },
        { id: 3, name: 'website', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'workshop',
      path: '/workshops/:slug',
      collection: { table: 'workshops', slugField: 'slug' },
      meta: {
        title: '$record.name',
        description: 'A partner workshop',
        canonical: '$record.website',
        openGraph: { type: 'website' as const, title: '$record.name', url: '$record.website' },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
  ],
}

/**
 * A furniture workshop's journal whose story pages share the story's cover —
 * a single attachment — as the sharing image of both the Open Graph card and
 * the Twitter card, beside an about page whose card image is a written
 * address. A story written without a cover leaves the attachment empty.
 * Shared by APP-PAGES-OG-020.
 */
const COVERLESS_JOURNAL_APP = {
  name: 'atelier-journal',
  buckets: [{ name: 'covers', public: true }],
  tables: [
    {
      id: 1,
      name: 'stories',
      permissions: { read: 'all' as const, create: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'title', type: 'single-line-text' as const },
        { id: 3, name: 'cover', type: 'single-attachment' as const, bucket: 'covers' },
      ],
    },
  ],
  pages: [
    {
      name: 'story',
      path: '/stories/:slug',
      collection: { table: 'stories', slugField: 'slug' },
      meta: {
        title: '$record.title',
        description: 'From the workshop journal',
        openGraph: { type: 'article' as const, title: '$record.title', image: '$record.cover' },
        twitter: {
          card: 'summary_large_image' as const,
          title: '$record.title',
          image: '$record.cover',
        },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: {
        title: 'About the workshop',
        description: 'Oak furniture made in Annecy',
        openGraph: {
          type: 'website' as const,
          title: 'About the workshop',
          image: 'https://atelier-journal.example/cards/about.png',
        },
        twitter: {
          card: 'summary_large_image' as const,
          title: 'About the workshop',
          image: 'https://atelier-journal.example/cards/about.png',
        },
      },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'About the workshop' },
      ],
    },
  ],
}

const WORKSHOP_SEED = `INSERT INTO workshops (slug, name, website) VALUES
  ('rousseau', 'Atelier Rousseau', 'https://atelier-rousseau.example/'),
  ('lefort', 'Maison Lefort', 'javascript:alert(document.cookie)')`

/**
 * Three content-type pages in one app — an article, a video demo and a podcast
 * episode — so the regression checks og:type, og:video and og:audio on ONE boot.
 */
const CONTENT_TYPES_APP = {
  name: 'test-app',
  pages: [
    {
      name: 'Test',
      path: '/',
      meta: {
        lang: 'en-US',
        title: 'Test',
        description: 'Test',
        openGraph: {
          title: '10 Ways to Boost Productivity',
          description: 'Proven strategies for better productivity',
          type: 'article' as const,
          url: 'https://example.com/blog/productivity',
        },
      },
      components: [],
    },
    {
      name: 'Demo',
      path: '/demo',
      meta: {
        lang: 'en-US',
        title: 'Test',
        description: 'Test',
        openGraph: {
          title: 'Product Demo Video',
          description: 'See our product in action',
          type: 'video' as const,
          url: 'https://example.com/demo',
          image: 'https://example.com/video-thumbnail.jpg',
          video: 'https://example.com/demo.mp4',
        },
      },
      components: [],
    },
    {
      name: 'Podcast',
      path: '/podcast',
      meta: {
        lang: 'en-US',
        title: 'Test',
        description: 'Test',
        openGraph: {
          title: 'Podcast Episode #42: Marketing Strategies',
          description: 'Learn advanced marketing from industry experts',
          type: 'music' as const,
          url: 'https://example.com/podcast/42',
          image: 'https://example.com/podcast-cover.jpg',
          audio: 'https://example.com/podcast-42.mp3',
        },
      },
      components: [],
    },
  ],
}

/**
 * The journal (cards declared), the same posts at /notes with no card
 * description, the about page and the workshop directory, in one app — the
 * regression's single boot for APP-PAGES-OG-017, 018 and 019.
 */
const RECORD_CARDS_APP = (() => {
  const declared = journalApp('declared')
  const omitted = journalApp('omitted')
  return {
    ...declared,
    tables: [...declared.tables, { ...workshopDirectoryApp.tables[0]!, id: 2 }],
    pages: [
      declared.pages[0]!,
      { ...omitted.pages[0]!, name: 'note', path: '/notes/:slug' },
      declared.pages[1]!,
      workshopDirectoryApp.pages[0]!,
    ],
  }
})()

/**
 * A bilingual bakery whose language-agnostic `/about` page shares itself with
 * `openGraph.url: '$t:seo.base/about'` — one card address per language, the
 * key resolved and the path kept as written. Shared by APP-PAGES-OG-016.
 */
const BAKERY_SHARED_ADDRESS_APP = {
  name: 'boulangerie-arlette',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'seo.base': 'https://arlette.example/en' },
      fr: { 'seo.base': 'https://arlette.example/fr' },
    },
  },
  pages: [
    {
      name: 'about',
      path: '/about',
      meta: {
        title: 'About Arlette',
        openGraph: { type: 'website', title: 'Boulangerie Arlette', url: '$t:seo.base/about' },
      },
      components: [{ type: 'text', element: 'h1', content: 'Baking since 1987' }],
    },
  ],
} as const

/**
 * A furniture workshop's journal whose story pages name themselves on the host
 * the request arrived on (`$app.origin`) in both the canonical and the sharing
 * address, and share the story's cover — a single attachment in a public
 * bucket — as the image of both cards. Shared by APP-PAGES-OG-021 and -022.
 */
const STORY_CARDS_APP = {
  name: 'atelier-stories',
  buckets: [{ name: 'covers', public: true }],
  tables: [
    {
      id: 1,
      name: 'stories',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'title', type: 'single-line-text' as const },
        { id: 3, name: 'cover', type: 'single-attachment' as const, bucket: 'covers' },
      ],
    },
  ],
  pages: [
    {
      name: 'story',
      path: '/stories/:slug',
      collection: { table: 'stories', slugField: 'slug' },
      meta: {
        title: '$record.title',
        description: 'From the workshop journal',
        canonical: '$app.origin/stories/$record.slug',
        openGraph: {
          type: 'article' as const,
          title: '$record.title',
          url: '$app.origin/stories/$record.slug',
          image: '$record.cover',
        },
        twitter: {
          card: 'summary_large_image' as const,
          title: '$record.title',
          image: '$record.cover',
        },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
}

/** The storage key of the oak bench story's cover, as the bucket filed it. */
const OAK_BENCH_COVER_KEY = 'stories/oak-bench-cover.png'

/** One story whose cover is a stored file, written as the column records it. */
const seedOakBenchStory = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery('INSERT INTO stories (slug, title, cover) VALUES ($1, $2, $3)', [
    'oak-bench',
    'Building an oak bench',
    JSON.stringify({
      key: OAK_BENCH_COVER_KEY,
      url: `/api/buckets/covers/files/${OAK_BENCH_COVER_KEY}`,
      name: 'oak-bench-cover.png',
      size: 48_213,
      mimeType: 'image/png',
    }),
  ])
}

/**
 * A bilingual template gallery whose template pages title their cards from
 * translation keys whose values name the record (`$record.name, a template`),
 * and describe the screenshot the same way. Shared by APP-PAGES-OG-023.
 */
const TEMPLATE_GALLERY_APP = {
  name: 'template-gallery',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'item.title': '$record.name, a template', 'item.alt': 'Screenshot of $record.name' },
      fr: { 'item.title': '$record.name, un modèle', 'item.alt': 'Capture de $record.name' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'items',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'item',
      path: '/items/:slug',
      collection: { table: 'items', slugField: 'slug' },
      meta: {
        title: '$t:item.title',
        openGraph: {
          type: 'website' as const,
          title: '$t:item.title',
          image: 'https://gallery.example/cards/orders.png',
          imageAlt: '$t:item.alt',
        },
        twitter: {
          card: 'summary_large_image' as const,
          title: '$t:item.title',
          image: 'https://gallery.example/cards/orders.png',
          imageAlt: '$t:item.alt',
        },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
  ],
}

/**
 * A bilingual pricing page shared by both languages, whose cards declare
 * neither a title nor a locale — the page APP-PAGES-OG-024 and -026 expect to
 * take both from the page itself. `ogLocale` adds the `$t:` locale of -025.
 */
const pricingApp = (ogLocale: 'derived' | 'translated') => ({
  name: 'tablee-pricing',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'pricing.title': 'Pricing', 'og.locale': 'en_GB' },
      fr: { 'pricing.title': 'Tarifs', 'og.locale': 'fr_BE' },
    },
  },
  pages: [
    {
      name: 'pricing',
      path: '/pricing',
      meta: {
        title: '$t:pricing.title',
        description: 'One plan per restaurant, billed monthly.',
        openGraph:
          ogLocale === 'translated'
            ? { type: 'website' as const, locale: '$t:og.locale' }
            : { type: 'website' as const },
        twitter: { card: 'summary' as const },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:pricing.title' }],
    },
  ],
})

test.describe('US-PAGES-META-OPEN-GRAPH: Open Graph Metadata', () => {
  test(
    'APP-PAGES-OG-001: should validate minimal Open Graph metadata',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph with required properties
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
              openGraph: {
                title: 'Amazing Product Launch',
                description: 'Revolutionary new product changing the industry',
                type: 'website',
                url: 'https://example.com/product',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: title, description, type, and url are provided
      await page.goto('/')

      // THEN: it should validate minimal Open Graph metadata
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Amazing Product Launch'
      )
      // THEN: assertion
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
        'content',
        'Revolutionary new product changing the industry'
      )
      // THEN: assertion
      await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website')
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
        'content',
        'https://example.com/product'
      )
    }
  )

  test(
    'APP-PAGES-OG-002: should enforce title length for social display',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph title with maxLength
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
              openGraph: {
                title: 'Transform Your Business with AI-Powered Analytics - Start Free Trial Today',
                description: 'Test',
                type: 'website',
                url: 'https://example.com',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: title has 90 characters max
      await page.goto('/')

      // THEN: it should enforce title length for social display
      const ogTitle = await page.locator('meta[property="og:title"]').getAttribute('content')
      expect(ogTitle?.length).toBeLessThanOrEqual(90)
    }
  )

  test(
    'APP-PAGES-OG-003: should enforce description length for social cards',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph description with maxLength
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
              openGraph: {
                title: 'Test',
                description:
                  'Discover how our AI-powered platform helps businesses make data-driven decisions. Get real-time insights, automated reporting, and predictive analytics. Start your free 14-day trial today.',
                type: 'website',
                url: 'https://example.com',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: description has 200 characters max
      await page.goto('/')

      // THEN: it should enforce description length for social cards
      const ogDesc = await page.locator('meta[property="og:description"]').getAttribute('content')
      expect(ogDesc?.length).toBeLessThanOrEqual(200)
    }
  )

  test(
    'APP-PAGES-OG-004: should categorize content type for social platforms',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph type enum
      const types = ['website', 'article', 'book', 'profile', 'video', 'music'] as const
      for (const type of types) {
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
                openGraph: { title: 'Test', description: 'Test', type, url: 'https://example.com' },
              },
              components: [],
            },
          ],
        })
        // WHEN: user navigates to the page
        await page.goto('/')
        // THEN: assertion
        await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', type)
      }
    }
  )

  test(
    'APP-PAGES-OG-005: should provide social sharing image',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph image URL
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
              openGraph: {
                title: 'Product Launch',
                description: 'Revolutionary product',
                type: 'website',
                url: 'https://example.com',
                image: 'https://example.com/og-image-1200x630.jpg',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: type is one of: website, article, book, profile, video, music
      await page.goto('/')

      // THEN: it should categorize content type for social platforms
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        'https://example.com/og-image-1200x630.jpg'
      )
    }
  )

  test(
    'APP-PAGES-OG-006: should provide alternative text for social image',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph imageAlt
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
              openGraph: {
                title: 'Product Launch',
                description: 'Revolutionary product',
                type: 'website',
                url: 'https://example.com',
                image: 'https://example.com/og-image.jpg',
                imageAlt: 'Product screenshot showing dashboard with analytics graphs and metrics',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: image is URL with recommended 1200x630px dimensions
      await page.goto('/')

      // THEN: it should provide social sharing image
      await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
        'content',
        'Product screenshot showing dashboard with analytics graphs and metrics'
      )
    }
  )

  test(
    'APP-PAGES-OG-007: should distinguish site from page title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph siteName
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
              openGraph: {
                title: '10 Ways to Boost Productivity',
                description: 'Proven strategies for better productivity',
                type: 'article',
                url: 'https://example.com/blog/productivity',
                siteName: 'Acme Blog',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: imageAlt describes image for accessibility
      await page.goto('/')

      // THEN: it should provide alternative text for social image
      await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute(
        'content',
        'Acme Blog'
      )
    }
  )

  test(
    'APP-PAGES-OG-008: should specify content language for social platforms',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph locale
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
              openGraph: {
                title: 'Atelier de reliure',
                description: 'Apprendre à relier un carnet à la main',
                type: 'website',
                url: 'https://fr.example',
                locale: 'fr_FR',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: siteName identifies the overall website brand
      await page.goto('/')

      // THEN: it should distinguish site from page title
      const locale = await page.locator('meta[property="og:locale"]').getAttribute('content')
      expect(locale).toMatch(/^[a-z]{2}_[A-Z]{2}$/)
    }
  )

  test(
    'APP-PAGES-OG-009: should provide grammatical article before title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph determiner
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
              openGraph: {
                title: 'Ultimate Guide to SEO',
                determiner: 'the',
                description: 'Comprehensive SEO guide',
                type: 'article',
                url: 'https://example.com/guide',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: locale is format 'en_US', 'fr_FR' (language_TERRITORY)
      await page.goto('/')

      // THEN: it should specify content language for social platforms
      await expect(page.locator('meta[property="og:determiner"]')).toHaveAttribute('content', 'the')
    }
  )

  test(
    'APP-PAGES-OG-010: should enable video content sharing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph video URL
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
              openGraph: {
                title: 'Product Demo Video',
                description: 'See our product in action',
                type: 'video',
                url: 'https://example.com/demo',
                image: 'https://example.com/video-thumbnail.jpg',
                video: 'https://example.com/demo.mp4',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: determiner is 'a', 'an', 'the', 'auto', or empty
      await page.goto('/')

      // THEN: it should provide grammatical article before title
      await expect(page.locator('meta[property="og:video"]')).toHaveAttribute(
        'content',
        'https://example.com/demo.mp4'
      )
    }
  )

  test(
    'APP-PAGES-OG-011: should enable audio content sharing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph audio URL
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
              openGraph: {
                title: 'Podcast Episode #42: Marketing Strategies',
                description: 'Learn advanced marketing from industry experts',
                type: 'music',
                url: 'https://example.com/podcast/42',
                image: 'https://example.com/podcast-cover.jpg',
                audio: 'https://example.com/podcast-42.mp3',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: video property contains media URL
      await page.goto('/')

      // THEN: it should enable video content sharing
      await expect(page.locator('meta[property="og:audio"]')).toHaveAttribute(
        'content',
        'https://example.com/podcast-42.mp3'
      )
    }
  )

  test(
    'APP-PAGES-OG-012: should display enhanced social sharing card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Open Graph rich social preview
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
              openGraph: {
                title: 'Transform Your Business with AI-Powered Analytics',
                description:
                  'Get real-time insights, automated reporting, and predictive analytics. Start your free 14-day trial today with no credit card required.',
                type: 'website',
                url: 'https://example.com/product',
                image: 'https://example.com/og-image-1200x630.jpg',
                imageAlt: 'Dashboard screenshot showing analytics graphs',
                siteName: 'Acme Analytics',
                locale: 'en_US',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: audio property contains media URL
      await page.goto('/')

      // THEN: it should enable audio content sharing
      await expect(page.locator('meta[property="og:title"]')).toBeAttached()
      await expect(page.locator('meta[property="og:description"]')).toBeAttached()
      await expect(page.locator('meta[property="og:image"]')).toBeAttached()
      await expect(page.locator('meta[property="og:site_name"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-OG-REGRESSION: user can complete full Open Graph workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // ============================================================================
      // SETUP 1: Comprehensive website OG with ALL additive properties
      // Covers: 001, 002, 003, 005, 006, 007, 008, 009, 012
      // ============================================================================
      await test.step('Setup: Start server with comprehensive website Open Graph configuration', async () => {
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
                openGraph: {
                  // Required properties (001)
                  title: 'Transform Your Business with AI-Powered Analytics',
                  description:
                    'Get real-time insights, automated reporting, and predictive analytics. Start your free 14-day trial today with no credit card required.',
                  type: 'website',
                  url: 'https://example.com/product',
                  // Image properties (005, 006)
                  image: 'https://example.com/og-image-1200x630.jpg',
                  imageAlt: 'Dashboard screenshot showing analytics graphs',
                  // Site identification (007)
                  siteName: 'Acme Analytics',
                  // Locale (008)
                  locale: 'en_US',
                  // Determiner (009)
                  determiner: 'the',
                },
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-OG-001: Validate minimal Open Graph metadata', async () => {
        // Assertions only - no server restart
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Transform Your Business with AI-Powered Analytics'
        )
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          'Get real-time insights, automated reporting, and predictive analytics. Start your free 14-day trial today with no credit card required.'
        )
        await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website')
        await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
          'content',
          'https://example.com/product'
        )
      })

      await test.step('APP-PAGES-OG-002: Enforce title length for social display', async () => {
        // Assertions only - title length check (90 chars max)
        const ogTitle = await page.locator('meta[property="og:title"]').getAttribute('content')
        expect(ogTitle?.length).toBeLessThanOrEqual(90)
      })

      await test.step('APP-PAGES-OG-003: Enforce description length for social cards', async () => {
        // Assertions only - description length check (200 chars max)
        const ogDesc = await page.locator('meta[property="og:description"]').getAttribute('content')
        expect(ogDesc?.length).toBeLessThanOrEqual(200)
      })

      await test.step('APP-PAGES-OG-005: Provide social sharing image', async () => {
        // Assertions only - image property
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
          'content',
          'https://example.com/og-image-1200x630.jpg'
        )
      })

      await test.step('APP-PAGES-OG-006: Provide alternative text for social image', async () => {
        // Assertions only - imageAlt property
        await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
          'content',
          'Dashboard screenshot showing analytics graphs'
        )
      })

      await test.step('APP-PAGES-OG-007: Distinguish site from page title', async () => {
        // Assertions only - siteName property
        await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute(
          'content',
          'Acme Analytics'
        )
      })

      await test.step('APP-PAGES-OG-008: Specify content language for social platforms', async () => {
        // Assertions only - locale property
        const locale = await page.locator('meta[property="og:locale"]').getAttribute('content')
        expect(locale).toMatch(/^[a-z]{2}_[A-Z]{2}$/)
      })

      await test.step('APP-PAGES-OG-009: Provide grammatical article before title', async () => {
        // Assertions only - determiner property
        await expect(page.locator('meta[property="og:determiner"]')).toHaveAttribute(
          'content',
          'the'
        )
      })

      await test.step('APP-PAGES-OG-012: Display enhanced social sharing card', async () => {
        // Assertions only - verify all enhanced properties are attached
        await expect(page.locator('meta[property="og:title"]')).toBeAttached()
        await expect(page.locator('meta[property="og:description"]')).toBeAttached()
        await expect(page.locator('meta[property="og:image"]')).toBeAttached()
        await expect(page.locator('meta[property="og:site_name"]')).toBeAttached()
      })

      // ============================================================================
      // SETUP 2: one app, one page per content type — article, video, music
      // Covers: 004, 010, 011
      // ============================================================================
      await test.step('Setup: Start server with an article, a video and a podcast page', async () => {
        await startServerWithSchema(CONTENT_TYPES_APP)
      })

      await test.step('APP-PAGES-OG-004: Categorize content type for social platforms', async () => {
        await page.goto('/')
        await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'article')
      })

      await test.step('APP-PAGES-OG-010: Enable video content sharing', async () => {
        await page.goto('/demo')
        await expect(page.locator('meta[property="og:video"]')).toHaveAttribute(
          'content',
          'https://example.com/demo.mp4'
        )
      })

      await test.step('APP-PAGES-OG-011: Enable audio content sharing', async () => {
        await page.goto('/podcast')
        await expect(page.locator('meta[property="og:audio"]')).toHaveAttribute(
          'content',
          'https://example.com/podcast-42.mp3'
        )
      })

      {
        await test.step('APP-PAGES-OG-REGRESSION-2: an AVIF sharing image is refused before the app is served — APP-PAGES-OG-013: sovrium validate refuses an .avif openGraph.image', async () => {
          const avifConfig = await createTempConfigFile(
            JSON.stringify(ogImageApp('https://cdn.example.com/launch/og-card.avif?v=3')),
            'json'
          )
          const pngConfig = await createTempConfigFile(
            JSON.stringify(ogImageApp('https://cdn.example.com/launch/og-card.png')),
            'json'
          )
          try {
            const avif = await captureCliCommand('validate', [avifConfig])
            const png = await captureCliCommand('validate', [pngConfig])
            expect(png.exitCode).toBe(0)
            expect(avif.exitCode).toBe(1)
            expect(avif.stderr).toContain('openGraph.image')
            expect(avif.stderr).toContain('AVIF')
          } finally {
            await cleanupTempConfigFile(avifConfig)
            await cleanupTempConfigFile(pngConfig)
          }
        })
      }

      {
        await test.step('APP-PAGES-OG-REGRESSION-3: a shared link names every language the page exists in', async () => {
          await startServerWithSchema(TRILINGUAL_HOTEL_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-OG-014: og:locale:alternate lists the other declared languages', async () => {
          await page.goto('/en/about')
          const alternates = await page
            .locator('meta[property="og:locale:alternate"]')
            .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('content')))
          expect([...alternates].sort()).toEqual(['de_DE', 'fr_FR'])
        })
      }

      {
        await test.step('APP-PAGES-OG-REGRESSION-4: a bilingual page shares a card in each language', async () => {
          await startServerWithSchema(SHARED_CARD_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-OG-015: /fr/ shares og-fr.png as a full address', async () => {
          await page.goto('/fr/')
          const content = await page.locator('meta[property="og:image"]').getAttribute('content')
          expect(new URL(content ?? '').pathname).toBe('/og-fr.png')
        })
      }

      await test.step('APP-PAGES-OG-016: a $t: key in openGraph.url validates, and each language shares its own address', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify(BAKERY_SHARED_ADDRESS_APP),
          'json'
        )
        try {
          const validation = await captureCliCommand('validate', [configPath])
          expect(validation.stderr).toBe('')
          expect(validation.exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
        await startServerWithSchema(BAKERY_SHARED_ADDRESS_APP, { freshDatabase: true })
        await page.goto('/en/about')
        await expect(page.locator('h1')).toHaveText('Baking since 1987')
        await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
          'content',
          'https://arlette.example/en/about'
        )
        await page.goto('/fr/about')
        await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
          'content',
          'https://arlette.example/fr/about'
        )
      })

      // One record-backed app serves 017, 018 and 019: the declared journal
      // cards, the same posts shared without a description under /notes, and
      // the workshop directory.
      await test.step('Setup: Start server with the journal, its notes twin and the workshop directory', async () => {
        await startServerWithSchema(RECORD_CARDS_APP, { freshDatabase: true })
        await executeQuery(JOURNAL_SEED)
        await executeQuery(WORKSHOP_SEED)
      })

      await test.step('APP-PAGES-OG-017: a $record value behind a $t: key reaches og:description and twitter:description', async () => {
        await page.goto('/journal/pain-au-levain')
        await expect(page.locator('h1')).toHaveText('Pain au levain')
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          'Seventy-two hours of patience in one loaf'
        )
        await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute(
          'content',
          'Seventy-two hours of patience in one loaf'
        )
      })

      await test.step('APP-PAGES-OG-018: cards declared without a description fall back, a declared one is kept', async () => {
        await page.goto('/notes/pain-au-levain')
        await expect(page.locator('h1')).toHaveText('Pain au levain')
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          'Seventy-two hours of patience in one loaf'
        )
        await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute(
          'content',
          'Seventy-two hours of patience in one loaf'
        )
        await page.goto('/about')
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          'Baking in Lyon since 1987.'
        )
        await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute(
          'content',
          'Baking in Lyon since 1987.'
        )
      })

      await test.step('APP-PAGES-OG-019: a record address that is not http(s) leaves the canonical and og:url out', async () => {
        await page.goto('/workshops/rousseau')
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          'https://atelier-rousseau.example/'
        )
        await page.goto('/workshops/lefort')
        await expect(page.locator('h1')).toHaveText('Maison Lefort')
        await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
        await expect(page.locator('meta[property="og:url"]')).toHaveCount(0)
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Maison Lefort'
        )
      })

      await test.step('APP-PAGES-OG-020: a sharing image that resolves to an empty value leaves og:image and twitter:image out', async () => {
        await startServerWithSchema(COVERLESS_JOURNAL_APP, { freshDatabase: true })
        const created = await page.request.post('/api/tables/stories/records', {
          data: { fields: { slug: 'oak-bench', title: 'Building an oak bench' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        await page.goto('/stories/oak-bench')
        await expect(page.locator('h1')).toHaveText('Building an oak bench')
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Building an oak bench'
        )
        await expect(page.locator('meta[property="og:image"]')).toHaveCount(0)
        await expect(page.locator('meta[name="twitter:image"]')).toHaveCount(0)
        await page.goto('/about')
        await expect(page.locator('h1')).toHaveText('About the workshop')
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
          'content',
          'https://atelier-journal.example/cards/about.png'
        )
        await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
          'content',
          'https://atelier-journal.example/cards/about.png'
        )
      })

      // One story app serves 021 and 022: its sharing address names
      // `$app.origin` and its sharing image is the story's stored cover.
      await test.step('Setup: Start server with the story journal and its covered story', async () => {
        await startServerWithSchema(STORY_CARDS_APP, { freshDatabase: true })
        await seedOakBenchStory(executeQuery)
      })

      await test.step('APP-PAGES-OG-021: an openGraph.url built from $app.origin and the record shares the canonical address', async () => {
        await page.goto('/stories/oak-bench')
        await expect(page.locator('h1')).toHaveText('Building an oak bench')
        const origin = new URL(page.url()).origin
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          `${origin}/stories/oak-bench`
        )
        await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
          'content',
          `${origin}/stories/oak-bench`
        )
      })

      await test.step('APP-PAGES-OG-022: an attachment sharing image is its file address on the request host', async () => {
        const origin = new URL(page.url()).origin
        const coverAddress = `${origin}/api/buckets/covers/files/${OAK_BENCH_COVER_KEY}`
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
          'content',
          coverAddress
        )
        await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
          'content',
          coverAddress
        )
        const head = await page.locator('head').innerHTML()
        expect(head).not.toContain('mimeType')
        expect(head).not.toContain('&quot;url&quot;')
      })

      await test.step('APP-PAGES-OG-023: a $t: key naming the record resolves in every card title and image text', async () => {
        await startServerWithSchema(TEMPLATE_GALLERY_APP, { freshDatabase: true })
        await executeQuery("INSERT INTO items (name, slug) VALUES ('Orders', 'orders')")
        const cardValues = async (title: string, alt: string): Promise<void> => {
          await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', title)
          await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
            'content',
            alt
          )
          await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', title)
          await expect(page.locator('meta[name="twitter:image:alt"]')).toHaveAttribute(
            'content',
            alt
          )
        }
        await page.goto('/en/items/orders')
        await expect(page.locator('h1')).toHaveText('Orders')
        await expect(page).toHaveTitle('Orders, a template')
        await cardValues('Orders, a template', 'Screenshot of Orders')
        await page.goto('/fr/items/orders')
        await expect(page).toHaveTitle('Orders, un modèle')
        await cardValues('Orders, un modèle', 'Capture de Orders')
      })

      // One pricing app serves 024 and 026: cards declaring neither a locale
      // nor a title take both from the page, in the language it is read in.
      await test.step('Setup: Start server with the bilingual pricing page', async () => {
        await startServerWithSchema(pricingApp('derived'), { freshDatabase: true })
      })

      await test.step('APP-PAGES-OG-024: a card declared without a locale names the served language as og:locale', async () => {
        await page.goto('/fr/pricing')
        await expect(page.locator('h1')).toHaveText('Tarifs')
        await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'fr_FR')
        await expect(page.locator('meta[property="og:locale:alternate"]')).toHaveAttribute(
          'content',
          'en_US'
        )
        await page.goto('/en/pricing')
        await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'en_US')
        await expect(page.locator('meta[property="og:locale:alternate"]')).toHaveAttribute(
          'content',
          'fr_FR'
        )
      })

      await test.step('APP-PAGES-OG-026: cards declared without a title take the resolved page title', async () => {
        await page.goto('/fr/pricing')
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Tarifs')
        await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute(
          'content',
          'Tarifs'
        )
        await page.goto('/en/pricing')
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Pricing'
        )
        await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute(
          'content',
          'Pricing'
        )
      })

      await test.step('APP-PAGES-OG-025: a $t: key in openGraph.locale validates, and each language shares its own locale', async () => {
        const config = pricingApp('translated')
        const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
        try {
          const validation = await captureCliCommand('validate', [configPath])
          expect(validation.stderr).toBe('')
          expect(validation.exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
        await startServerWithSchema(config, { freshDatabase: true })
        await page.goto('/fr/pricing')
        await expect(page.locator('h1')).toHaveText('Tarifs')
        await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'fr_BE')
        await page.goto('/en/pricing')
        await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'en_GB')
      })
    }
  )

  // ── Sharing-image format ────────────────────────────────────

  test(
    'APP-PAGES-OG-013: sovrium validate refuses an openGraph.image whose path ends in .avif',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: A product page whose sharing image is an AVIF file with a cache-busting
      // query string — the shape a CDN URL usually has
      const avifConfig = await createTempConfigFile(
        JSON.stringify(ogImageApp('https://cdn.example.com/launch/og-card.avif?v=3')),
        'json'
      )
      // AND: the same page pointing at a PNG, the positive control that proves the
      // refusal is about the format and not about the rest of the config
      const pngConfig = await createTempConfigFile(
        JSON.stringify(ogImageApp('https://cdn.example.com/launch/og-card.png')),
        'json'
      )

      try {
        // WHEN: Both configs are validated
        const avif = await captureCliCommand('validate', [avifConfig])
        const png = await captureCliCommand('validate', [pngConfig])

        // THEN: the PNG passes
        expect(png.exitCode).toBe(0)

        // AND: the AVIF is refused offline, naming the key and the formats that render
        expect(avif.exitCode).toBe(1)
        expect(avif.stderr).toContain('openGraph.image')
        expect(avif.stderr).toContain('AVIF')
        expect(avif.stderr).toContain('PNG')
        expect(avif.stderr).toContain('JPEG')
        expect(avif.stderr).toContain('WebP')
      } finally {
        await cleanupTempConfigFile(avifConfig)
        await cleanupTempConfigFile(pngConfig)
      }
    }
  )

  // ── Locale alternates ───────────────────────────────────────

  test(
    'APP-PAGES-OG-014: a page in a multi-language app emits og:locale:alternate for every other declared language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a trilingual hotel site whose about page declares Open Graph in English
      await startServerWithSchema(TRILINGUAL_HOTEL_APP)

      // WHEN: a social platform fetches the English page
      await page.goto('/en/about')

      // THEN: the page's own locale is announced (the positive control)…
      await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'en_US')

      // …and each other language is named once, in language_TERRITORY form
      const alternates = await page
        .locator('meta[property="og:locale:alternate"]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('content')))
      expect([...alternates].sort()).toEqual(['de_DE', 'fr_FR'])
    }
  )

  test(
    'APP-PAGES-OG-015: one page gives each language its own sharing image from a $t: key, as a full address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one bilingual page whose sharing image is a translation key
      await startServerWithSchema(SHARED_CARD_APP)

      /** The og:image a social network reads, and the address it resolves to. */
      const sharingImage = async (): Promise<URL> => {
        const content = await page.locator('meta[property="og:image"]').getAttribute('content')
        return new URL(content ?? '')
      }

      // WHEN: a network reads the English page
      await page.goto('/en/')

      // THEN: its card is the English image, named by a full address on this host
      const english = await sharingImage()
      expect(english.pathname).toBe('/og-en.png')
      expect(english.origin).toBe(new URL(page.url()).origin)

      // WHEN: it reads the French page
      await page.goto('/fr/')

      // THEN: its card is the French image
      expect((await sharingImage()).pathname).toBe('/og-fr.png')

      // AND (control): the title follows the language too
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Tablée — les réservations des restaurants indépendants'
      )
    }
  )

  // ── Translated sharing address ───────────────────────────────

  test(
    'APP-PAGES-OG-016: sovrium validate accepts a $t: key in openGraph.url, and each language shares its own address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual about page whose sharing address is `$t:seo.base/about`
      const configPath = await createTempConfigFile(
        JSON.stringify(BAKERY_SHARED_ADDRESS_APP),
        'json'
      )

      try {
        // WHEN: the config is validated offline
        const validation = await captureCliCommand('validate', [configPath])

        // THEN: the key is accepted as an address
        expect(validation.stderr).toBe('')
        expect(validation.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // WHEN: a social network reads the page in each language
      await startServerWithSchema(BAKERY_SHARED_ADDRESS_APP)
      await page.goto('/en/about')
      await expect(page.locator('h1')).toHaveText('Baking since 1987')

      // THEN: each card names its own language's address, the key resolved
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
        'content',
        'https://arlette.example/en/about'
      )
      await page.goto('/fr/about')
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
        'content',
        'https://arlette.example/fr/about'
      )
    }
  )

  // ── Record-bound share descriptions ──────────────────────────

  test(
    'APP-PAGES-OG-017: a collection page shares the record value behind a $t: key in og:description and twitter:description, as meta.description does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a journal post whose description, sharing card and Twitter card
      // all name the key `post.tagline`, whose value is `$record.tagline`
      await startServerWithSchema(journalApp('declared'))
      await executeQuery(JOURNAL_SEED)

      // WHEN: a social network reads the post's page
      await page.goto('/journal/pain-au-levain')

      // THEN (control): the page and its description resolved the record
      await expect(page.locator('h1')).toHaveText('Pain au levain')
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        'content',
        'Seventy-two hours of patience in one loaf'
      )

      // THEN: the sharing card carries the tagline, never the reference
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
        'content',
        'Seventy-two hours of patience in one loaf'
      )

      // AND: so does the Twitter card
      await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute(
        'content',
        'Seventy-two hours of patience in one loaf'
      )
    }
  )

  test(
    'APP-PAGES-OG-018: a sharing card or Twitter card declared without a description falls back to the resolved description, and a declared one is kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same journal post, its sharing card and Twitter card now
      // declaring a title but no description
      await startServerWithSchema(journalApp('omitted'))
      await executeQuery(JOURNAL_SEED)

      // WHEN: a social network reads the post's page
      await page.goto('/journal/pain-au-levain')
      await expect(page.locator('h1')).toHaveText('Pain au levain')

      // THEN: both cards fall back to the page's resolved description
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
        'content',
        'Seventy-two hours of patience in one loaf'
      )
      await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute(
        'content',
        'Seventy-two hours of patience in one loaf'
      )

      // WHEN: it reads the about page, whose sharing card declares its own
      // description and whose Twitter card declares none
      await page.goto('/about')

      // THEN (control): the declared description is kept as written
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
        'content',
        'Baking in Lyon since 1987.'
      )

      // AND: the Twitter card takes the sharing card's description first —
      // what X itself reads when twitter:description is absent — and not the
      // page's meta.description
      await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute(
        'content',
        'Baking in Lyon since 1987.'
      )
    }
  )

  test(
    'APP-PAGES-OG-019: a canonical or sharing address that resolves from the record to anything but an http(s) address is left out of the head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a workshop directory whose canonical and sharing address are the
      //        workshop's own website, one https and one javascript: address
      await startServerWithSchema(workshopDirectoryApp)
      await executeQuery(WORKSHOP_SEED)

      // WHEN (control): a crawler reads the workshop whose website is https
      await page.goto('/workshops/rousseau')

      // THEN (control): both tags carry the address as written
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        'https://atelier-rousseau.example/'
      )
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
        'content',
        'https://atelier-rousseau.example/'
      )

      // WHEN: it reads the workshop whose website is a javascript: address
      await page.goto('/workshops/lefort')
      await expect(page.locator('h1')).toHaveText('Maison Lefort')

      // THEN: neither tag is emitted
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
      await expect(page.locator('meta[property="og:url"]')).toHaveCount(0)

      // AND: the rest of the head is unchanged
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Maison Lefort'
      )
    }
  )

  test(
    'APP-PAGES-OG-020: a sharing image that resolves to an empty value leaves og:image and twitter:image out of the head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a journal whose story cards share the story's cover, and one
      //        story written through the records API without a cover
      await startServerWithSchema(COVERLESS_JOURNAL_APP)
      const created = await page.request.post('/api/tables/stories/records', {
        data: { fields: { slug: 'oak-bench', title: 'Building an oak bench' } },
      })
      expect(created.status(), await created.text()).toBe(201)

      // WHEN: a social network reads the story with no cover
      await page.goto('/stories/oak-bench')
      await expect(page.locator('h1')).toHaveText('Building an oak bench')

      // THEN (control): the cards themselves are there, titled by the record
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Building an oak bench'
      )
      await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute(
        'content',
        'Building an oak bench'
      )

      // AND: neither card names an image, so the network falls back to its own
      //      choice instead of an empty address
      await expect(page.locator('meta[property="og:image"]')).toHaveCount(0)
      await expect(page.locator('meta[name="twitter:image"]')).toHaveCount(0)

      // WHEN (control): it reads a page whose card image is a written address
      await page.goto('/about')
      await expect(page.locator('h1')).toHaveText('About the workshop')

      // THEN (control): both image tags carry that address
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        'https://atelier-journal.example/cards/about.png'
      )
      await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
        'content',
        'https://atelier-journal.example/cards/about.png'
      )
    }
  )

  // ── Record- and app-bound sharing values ─────────────────────

  test(
    'APP-PAGES-OG-021: an openGraph.url built from $app.origin and the record shares the page full address, as the canonical does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a story page whose canonical and sharing address are both
      //        `$app.origin/stories/$record.slug`, and one story
      await startServerWithSchema(STORY_CARDS_APP)
      await seedOakBenchStory(executeQuery)

      // WHEN: a social network reads the story
      await page.goto('/stories/oak-bench')
      await expect(page.locator('h1')).toHaveText('Building an oak bench')
      const origin = new URL(page.url()).origin

      // THEN (control): the canonical names the story on the request host
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        `${origin}/stories/oak-bench`
      )

      // AND: the sharing card names the very same address, the reference resolved
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
        'content',
        `${origin}/stories/oak-bench`
      )
    }
  )

  test(
    'APP-PAGES-OG-022: an attachment field used as the sharing image is shared as its file address on the request host, never as the stored JSON',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a story whose cover — the sharing image of both cards — is a
      //        file stored in the public `covers` bucket
      await startServerWithSchema(STORY_CARDS_APP)
      await seedOakBenchStory(executeQuery)

      // WHEN: a social network reads the story
      await page.goto('/stories/oak-bench')
      await expect(page.locator('h1')).toHaveText('Building an oak bench')
      const origin = new URL(page.url()).origin
      const coverAddress = `${origin}/api/buckets/covers/files/${OAK_BENCH_COVER_KEY}`

      // THEN: the Open Graph image is the cover's full address
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        coverAddress
      )

      // AND: so is the Twitter card's
      await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
        'content',
        coverAddress
      )

      // AND: no tag in the head prints the stored value itself
      const head = await page.locator('head').innerHTML()
      expect(head).not.toContain('mimeType')
      expect(head).not.toContain('&quot;url&quot;')
    }
  )

  test(
    'APP-PAGES-OG-023: a $t: key whose value names the record resolves in og:title, og:image:alt, twitter:title and twitter:image:alt, as meta.title does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual gallery whose card titles and image descriptions
      //        are keys translated to `$record.name, a template` and
      //        `Screenshot of $record.name`, and one template named Orders
      await startServerWithSchema(TEMPLATE_GALLERY_APP)
      await executeQuery("INSERT INTO items (name, slug) VALUES ('Orders', 'orders')")

      // WHEN: a social network reads the English page
      await page.goto('/en/items/orders')
      await expect(page.locator('h1')).toHaveText('Orders')

      // THEN (control): the page title resolved the key, then the record
      await expect(page).toHaveTitle('Orders, a template')

      // AND: both cards carry the same title and image description
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Orders, a template'
      )
      await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
        'content',
        'Screenshot of Orders'
      )
      await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute(
        'content',
        'Orders, a template'
      )
      await expect(page.locator('meta[name="twitter:image:alt"]')).toHaveAttribute(
        'content',
        'Screenshot of Orders'
      )

      // WHEN: it reads the French page
      await page.goto('/fr/items/orders')

      // THEN: every card value is the French translation, the record resolved
      await expect(page).toHaveTitle('Orders, un modèle')
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Orders, un modèle'
      )
      await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
        'content',
        'Capture de Orders'
      )
      await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute(
        'content',
        'Orders, un modèle'
      )
      await expect(page.locator('meta[name="twitter:image:alt"]')).toHaveAttribute(
        'content',
        'Capture de Orders'
      )
    }
  )

  // ── Values a card takes from its page ────────────────────────

  test(
    'APP-PAGES-OG-024: a sharing card declared without a locale names the language it is read in as og:locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a pricing page shared by English (en-US) and French (fr-FR)
      //        whose sharing card declares no locale
      await startServerWithSchema(pricingApp('derived'))

      // WHEN: a social network reads the French page
      await page.goto('/fr/pricing')
      await expect(page.locator('h1')).toHaveText('Tarifs')

      // THEN: the card names French in Open Graph form, once
      await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'fr_FR')

      // AND (control): the other language is still listed as an alternate
      await expect(page.locator('meta[property="og:locale:alternate"]')).toHaveAttribute(
        'content',
        'en_US'
      )

      // WHEN: it reads the English page
      await page.goto('/en/pricing')

      // THEN: the card names English, and French is the alternate
      await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'en_US')
      await expect(page.locator('meta[property="og:locale:alternate"]')).toHaveAttribute(
        'content',
        'fr_FR'
      )
    }
  )

  test(
    'APP-PAGES-OG-025: sovrium validate accepts a $t: key in openGraph.locale, and each language shares its own locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the pricing page whose card locale is the key `og.locale`,
      //        translated to en_GB and fr_BE
      const config = pricingApp('translated')
      const configPath = await createTempConfigFile(JSON.stringify(config), 'json')

      try {
        // WHEN: the config is validated offline
        const validation = await captureCliCommand('validate', [configPath])

        // THEN: the key is accepted as a locale
        expect(validation.stderr).toBe('')
        expect(validation.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // WHEN: a social network reads the page in each language
      await startServerWithSchema(config)
      await page.goto('/fr/pricing')
      await expect(page.locator('h1')).toHaveText('Tarifs')

      // THEN: each card names its translated locale, never the key
      await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'fr_BE')
      await page.goto('/en/pricing')
      await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'en_GB')
    }
  )

  test(
    'APP-PAGES-OG-026: a sharing card or Twitter card declared without a title takes the resolved page title, in the language it is read in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the pricing page titled by the key `pricing.title`, whose
      //        sharing card and Twitter card declare no title
      await startServerWithSchema(pricingApp('derived'))

      // WHEN: a social network reads the French page
      await page.goto('/fr/pricing')
      await expect(page.locator('h1')).toHaveText('Tarifs')

      // THEN: both cards carry the page's French title
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Tarifs')
      await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', 'Tarifs')

      // WHEN: it reads the English page
      await page.goto('/en/pricing')

      // THEN: both cards carry the English title
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Pricing')
      await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', 'Pricing')
    }
  )
})
