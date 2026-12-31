/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Article and FAQ Page Structured Data
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (24 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * The body of a criterion that boots its own bilingual schema, hoisted to
 * module scope so the @regression test runs the SAME assertions as its @spec.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const expectFaq011 = async ({
  page,
  startServerWithSchema,
}: Pick<SpecContext, 'page' | 'startServerWithSchema'>): Promise<void> => {
  // GIVEN: a bilingual home page whose FAQPage question and answer are
  //        translation keys, and whose heading shows the same question
  await startServerWithSchema({
    name: 'tablee-faq',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
      translations: {
        en: { 'faq.q1': 'Can guests book online?', 'faq.a1': 'Yes, from your own page.' },
        fr: {
          'faq.q1': 'Les clients peuvent-ils réserver en ligne ?',
          'faq.a1': 'Oui, depuis votre propre page.',
        },
      },
    },
    pages: [
      {
        name: 'home',
        path: '/',
        meta: {
          title: 'Tablée',
          schema: {
            faqPage: {
              '@context': 'https://schema.org',
              '@type': 'FAQPage',
              mainEntity: [
                {
                  '@type': 'Question',
                  name: '$t:faq.q1',
                  acceptedAnswer: { '@type': 'Answer', text: '$t:faq.a1' },
                },
              ],
            },
          },
        },
        components: [{ type: 'text', element: 'h1', content: '$t:faq.q1' }],
      },
    ],
  })

  // WHEN: a search engine reads the French home page
  await page.goto('/fr/')
  await expect(page.locator('h1')).toHaveText('Les clients peuvent-ils réserver en ligne ?')
  const faqDocument = async (): Promise<string> =>
    (await page.locator('script[type="application/ld+json"]').allTextContents()).find((text) =>
      text.includes('FAQPage')
    ) ?? '{}'
  const faq = JSON.parse(await faqDocument()) as {
    readonly mainEntity?: readonly {
      readonly name?: string
      readonly acceptedAnswer?: { readonly text?: string }
    }[]
  }

  // THEN: the question and its answer are the French translations
  expect(faq.mainEntity?.[0]?.name).toBe('Les clients peuvent-ils réserver en ligne ?')
  expect(faq.mainEntity?.[0]?.acceptedAnswer?.text).toBe('Oui, depuis votre propre page.')

  // WHEN: it reads the English home page
  await page.goto('/en/')
  await expect(page.locator('h1')).toHaveText('Can guests book online?')
  const english = JSON.parse(await faqDocument()) as typeof faq

  // THEN: the same entry is in English
  expect(english.mainEntity?.[0]?.name).toBe('Can guests book online?')
  expect(english.mainEntity?.[0]?.acceptedAnswer?.text).toBe('Yes, from your own page.')
}

test.describe('US-PAGES-META-STRUCTURED-DATA-004: Article and FAQ Page Structured Data', () => {
  test(
    'APP-PAGES-ARTICLE-001: should validate minimal Article structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with required properties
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Amazing Article Title',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @context is 'https://schema.org', @type is 'Article', and headline is provided
      await page.goto('/')

      // THEN: it should validate minimal Article structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Article"')
      expect(scriptContent).toContain('Amazing Article Title')
    }
  )

  test(
    'APP-PAGES-ARTICLE-002: should categorize content type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with @type enum
      const types = ['Article', 'NewsArticle', 'BlogPosting']
      for (const type of types) {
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
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': type,
                    headline: 'Test Article',
                  },
                },
              },
              components: [],
            },
          ],
        })
        // WHEN: user navigates to the page
        await page.goto('/')
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        // THEN: assertion
        expect(scriptContent).toContain(`"@type":"${type}"`)
      }
    }
  )

  test(
    'APP-PAGES-ARTICLE-003: should provide article title for rich results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with headline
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: '10 Tips for Better Productivity',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @type is 'Article', 'NewsArticle', or 'BlogPosting'
      await page.goto('/')

      // THEN: it should categorize content type
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('10 Tips for Better Productivity')
    }
  )

  test(
    'APP-PAGES-ARTICLE-004: should provide article summary',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with description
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Article Title',
                  description:
                    'This article explores proven strategies for improving daily productivity',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: headline is article title
      await page.goto('/')

      // THEN: it should provide article title for rich results
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('proven strategies for improving daily productivity')
    }
  )

  test(
    'APP-PAGES-ARTICLE-005: should support single or multiple article images',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with image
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  image: ['https://example.com/image1.jpg', 'https://example.com/image2.jpg'],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: description summarizes article content
      await page.goto('/')

      // THEN: it should provide article summary
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('image1.jpg')
      expect(scriptContent).toContain('image2.jpg')
    }
  )

  test(
    'APP-PAGES-ARTICLE-006: should provide simple author name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with author as string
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  author: 'John Doe',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: image is string URL or array of URLs
      await page.goto('/')

      // THEN: it should support single or multiple article images
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('John Doe')
    }
  )

  test(
    'APP-PAGES-ARTICLE-007: should provide structured author information',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with author as Person object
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  author: {
                    '@type': 'Person',
                    name: 'Jane Smith',
                    url: 'https://example.com/jane',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: author is 'John Doe'
      await page.goto('/')

      // THEN: it should provide simple author name
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Person"')
      expect(scriptContent).toContain('Jane Smith')
    }
  )

  test(
    'APP-PAGES-ARTICLE-008: should attribute content to organization',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with author as Organization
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  author: { '@type': 'Organization', name: 'Tech Blog' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: author is object with @type 'Person', name, and url
      await page.goto('/')

      // THEN: it should provide structured author information
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Organization"')
      expect(scriptContent).toContain('Tech Blog')
    }
  )

  test(
    'APP-PAGES-ARTICLE-009: should provide publication date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with datePublished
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  datePublished: '2025-01-15T09:00:00Z',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: author is object with @type 'Organization' and name
      await page.goto('/')

      // THEN: it should attribute content to organization
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('2025-01-15T09:00:00Z')
    }
  )

  test(
    'APP-PAGES-ARTICLE-010: should indicate last update date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with dateModified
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  datePublished: '2025-01-15T09:00:00Z',
                  dateModified: '2025-01-20T14:30:00Z',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: datePublished is ISO 8601 date-time
      await page.goto('/')

      // THEN: it should provide publication date
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('2025-01-20T14:30:00Z')
    }
  )

  test(
    'APP-PAGES-ARTICLE-011: should identify publishing organization',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with publisher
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  publisher: {
                    '@type': 'Organization',
                    name: 'Tech Media',
                    logo: { '@type': 'ImageObject', url: 'https://example.com/logo.png' },
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: dateModified is ISO 8601 date-time
      await page.goto('/')

      // THEN: it should indicate last update date
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Tech Media')
      expect(scriptContent).toContain('logo.png')
    }
  )

  test(
    "APP-PAGES-ARTICLE-012: should specify article's primary page URL",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article with mainEntityOfPage URL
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Test',
                  mainEntityOfPage: 'https://example.com/articles/productivity-tips',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: publisher is object with @type 'Organization', name, and logo (ImageObject)
      await page.goto('/')

      // THEN: it should identify publishing organization
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('https://example.com/articles/productivity-tips')
    }
  )

  test(
    'APP-PAGES-ARTICLE-013: should enable Google News and article rich results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article for rich results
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'NewsArticle',
                  headline: 'Breaking News Story',
                  author: { '@type': 'Person', name: 'Reporter Name' },
                  datePublished: '2025-01-15T09:00:00Z',
                  publisher: {
                    '@type': 'Organization',
                    name: 'News Corp',
                    logo: { '@type': 'ImageObject', url: 'https://example.com/logo.png' },
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: complete article data with author, dates, and publisher is provided
      await page.goto('/')

      // THEN: it should enable Google News and article rich results
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ARTICLE-014: should properly attribute content to authors and publishers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Article for content attribution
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
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'BlogPosting',
                  headline: 'Complete Blog Post',
                  description: 'Comprehensive guide',
                  author: { '@type': 'Person', name: 'John Doe', url: 'https://example.com/john' },
                  datePublished: '2025-01-15T09:00:00Z',
                  publisher: { '@type': 'Organization', name: 'Blog Network' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: Article structured data is included in blog posts
      await page.goto('/')

      // THEN: it should properly attribute content to authors and publishers
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('John Doe')
      expect(scriptContent).toContain('Blog Network')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-001: should validate minimal FAQPage structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage with required properties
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
              schema: {
                faqPage: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [] },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @context is 'https://schema.org', @type is 'FAQPage', and mainEntity is provided
      await page.goto('/')

      // THEN: it should validate minimal FAQPage structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"FAQPage"')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-002: should contain list of Q&A pairs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage with mainEntity array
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'What is the refund policy?',
                      acceptedAnswer: { '@type': 'Answer', text: 'We offer 30-day returns' },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: mainEntity is array of Question objects
      await page.goto('/')

      // THEN: it should contain list of Q&A pairs
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('mainEntity')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-003: should define question structure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage with Question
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'What is the refund policy?',
                      acceptedAnswer: { '@type': 'Answer', text: 'We offer 30-day returns' },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: each item has @type 'Question', name, and acceptedAnswer
      await page.goto('/')

      // THEN: it should define question structure
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Question"')
      expect(scriptContent).toContain('name')
      expect(scriptContent).toContain('acceptedAnswer')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-004: should provide question text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage with Question name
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'What is the refund policy?',
                      acceptedAnswer: { '@type': 'Answer', text: 'Answer text' },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name is 'What is the refund policy?'
      await page.goto('/')

      // THEN: it should provide question text
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('What is the refund policy?')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-005: should provide answer structure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage with acceptedAnswer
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'Test question?',
                      acceptedAnswer: { '@type': 'Answer', text: 'Test answer' },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: acceptedAnswer has @type 'Answer' and text
      await page.goto('/')

      // THEN: it should provide answer structure
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Answer"')
      expect(scriptContent).toContain('text')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-006: should provide answer content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage with Answer text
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'Question?',
                      acceptedAnswer: {
                        '@type': 'Answer',
                        text: 'We offer a 30-day money-back guarantee',
                      },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: text is 'We offer a 30-day money-back guarantee'
      await page.goto('/')

      // THEN: it should provide answer content
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('30-day money-back guarantee')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-007: should support comprehensive FAQ section',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage with multiple Q&A pairs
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'Q1?',
                      acceptedAnswer: { '@type': 'Answer', text: 'A1' },
                    },
                    {
                      '@type': 'Question',
                      name: 'Q2?',
                      acceptedAnswer: { '@type': 'Answer', text: 'A2' },
                    },
                    {
                      '@type': 'Question',
                      name: 'Q3?',
                      acceptedAnswer: { '@type': 'Answer', text: 'A3' },
                    },
                    {
                      '@type': 'Question',
                      name: 'Q4?',
                      acceptedAnswer: { '@type': 'Answer', text: 'A4' },
                    },
                    {
                      '@type': 'Question',
                      name: 'Q5?',
                      acceptedAnswer: { '@type': 'Answer', text: 'A5' },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: mainEntity has 5+ Question objects
      await page.goto('/')

      // THEN: it should support comprehensive FAQ section
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      const questionCount = (scriptContent?.match(/"@type":"Question"/g) || []).length
      expect(questionCount).toBeGreaterThanOrEqual(5)
    }
  )

  test(
    'APP-PAGES-FAQPAGE-008: should display expandable Q&A in Google search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage for rich results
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'How do I return an item?',
                      acceptedAnswer: {
                        '@type': 'Answer',
                        text: 'Visit our returns page and follow the instructions',
                      },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: FAQPage structured data is included in page metadata
      await page.goto('/')

      // THEN: it should display expandable Q&A in Google search results
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAQPAGE-009: should reduce support load by surfacing answers in search',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage for support content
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'Common support question?',
                      acceptedAnswer: {
                        '@type': 'Answer',
                        text: 'Detailed answer to reduce support tickets',
                      },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: FAQ answers common customer questions
      await page.goto('/')

      // THEN: it should reduce support load by surfacing answers in search
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FAQPAGE-010: should increase click-through rate from search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: FAQPage for SERP visibility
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
              schema: {
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [
                    {
                      '@type': 'Question',
                      name: 'Why choose us?',
                      acceptedAnswer: {
                        '@type': 'Answer',
                        text: 'We offer the best service in the industry',
                      },
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: FAQ rich results show in search
      await page.goto('/')

      // THEN: it should increase click-through rate from search results
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('FAQPage')
    }
  )

  test(
    'APP-PAGES-FAQPAGE-011: questions and answers written as $t: keys in a faqPage resolve in the language the page is served in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual home page whose FAQPage question and answer are `:` keys
      // WHEN: a search engine reads the French then the English page
      // THEN: each FAQPage entry is in the language the page is served in
      await expectFaq011({ page, startServerWithSchema })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 24 @spec tests - covers all structured-data scenarios in this group
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // pages[] schema with a distinct path per @spec scenario. Each test.step
  // navigates to its specific page and asserts on the rendered JSON-LD.
  // ============================================================================
  test(
    'APP-PAGES-STRUCTUREDDATA-ARTICLE-FAQ-REGRESSION: user can complete full article and FAQ page structured data workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned pages schema covering all 24 scenarios', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // APP-PAGES-ARTICLE-001
            {
              name: 'article-001',
              path: '/article-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Amazing Article Title',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-002 (one page per @type variant)
            {
              name: 'article-002-article',
              path: '/article-002-article',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test Article',
                  },
                },
              },
              components: [],
            },
            {
              name: 'article-002-news',
              path: '/article-002-news',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'NewsArticle',
                    headline: 'Test Article',
                  },
                },
              },
              components: [],
            },
            {
              name: 'article-002-blog',
              path: '/article-002-blog',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'BlogPosting',
                    headline: 'Test Article',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-003
            {
              name: 'article-003',
              path: '/article-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: '10 Tips for Better Productivity',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-004
            {
              name: 'article-004',
              path: '/article-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Article Title',
                    description:
                      'This article explores proven strategies for improving daily productivity',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-005
            {
              name: 'article-005',
              path: '/article-005',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    image: ['https://example.com/image1.jpg', 'https://example.com/image2.jpg'],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-006
            {
              name: 'article-006',
              path: '/article-006',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    author: 'John Doe',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-007
            {
              name: 'article-007',
              path: '/article-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    author: {
                      '@type': 'Person',
                      name: 'Jane Smith',
                      url: 'https://example.com/jane',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-008
            {
              name: 'article-008',
              path: '/article-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    author: { '@type': 'Organization', name: 'Tech Blog' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-009
            {
              name: 'article-009',
              path: '/article-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    datePublished: '2025-01-15T09:00:00Z',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-010
            {
              name: 'article-010',
              path: '/article-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    datePublished: '2025-01-15T09:00:00Z',
                    dateModified: '2025-01-20T14:30:00Z',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-011
            {
              name: 'article-011',
              path: '/article-011',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    publisher: {
                      '@type': 'Organization',
                      name: 'Tech Media',
                      logo: { '@type': 'ImageObject', url: 'https://example.com/logo.png' },
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-012
            {
              name: 'article-012',
              path: '/article-012',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Test',
                    mainEntityOfPage: 'https://example.com/articles/productivity-tips',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-013
            {
              name: 'article-013',
              path: '/article-013',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'NewsArticle',
                    headline: 'Breaking News Story',
                    author: { '@type': 'Person', name: 'Reporter Name' },
                    datePublished: '2025-01-15T09:00:00Z',
                    publisher: {
                      '@type': 'Organization',
                      name: 'News Corp',
                      logo: { '@type': 'ImageObject', url: 'https://example.com/logo.png' },
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ARTICLE-014
            {
              name: 'article-014',
              path: '/article-014',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'BlogPosting',
                    headline: 'Complete Blog Post',
                    description: 'Comprehensive guide',
                    author: {
                      '@type': 'Person',
                      name: 'John Doe',
                      url: 'https://example.com/john',
                    },
                    datePublished: '2025-01-15T09:00:00Z',
                    publisher: { '@type': 'Organization', name: 'Blog Network' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-001
            {
              name: 'faqpage-001',
              path: '/faqpage-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [] },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-002
            {
              name: 'faqpage-002',
              path: '/faqpage-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'What is the refund policy?',
                        acceptedAnswer: { '@type': 'Answer', text: 'We offer 30-day returns' },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-003
            {
              name: 'faqpage-003',
              path: '/faqpage-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'What is the refund policy?',
                        acceptedAnswer: { '@type': 'Answer', text: 'We offer 30-day returns' },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-004
            {
              name: 'faqpage-004',
              path: '/faqpage-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'What is the refund policy?',
                        acceptedAnswer: { '@type': 'Answer', text: 'Answer text' },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-005
            {
              name: 'faqpage-005',
              path: '/faqpage-005',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'Test question?',
                        acceptedAnswer: { '@type': 'Answer', text: 'Test answer' },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-006
            {
              name: 'faqpage-006',
              path: '/faqpage-006',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'Question?',
                        acceptedAnswer: {
                          '@type': 'Answer',
                          text: 'We offer a 30-day money-back guarantee',
                        },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-007
            {
              name: 'faqpage-007',
              path: '/faqpage-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'Q1?',
                        acceptedAnswer: { '@type': 'Answer', text: 'A1' },
                      },
                      {
                        '@type': 'Question',
                        name: 'Q2?',
                        acceptedAnswer: { '@type': 'Answer', text: 'A2' },
                      },
                      {
                        '@type': 'Question',
                        name: 'Q3?',
                        acceptedAnswer: { '@type': 'Answer', text: 'A3' },
                      },
                      {
                        '@type': 'Question',
                        name: 'Q4?',
                        acceptedAnswer: { '@type': 'Answer', text: 'A4' },
                      },
                      {
                        '@type': 'Question',
                        name: 'Q5?',
                        acceptedAnswer: { '@type': 'Answer', text: 'A5' },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-008
            {
              name: 'faqpage-008',
              path: '/faqpage-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'How do I return an item?',
                        acceptedAnswer: {
                          '@type': 'Answer',
                          text: 'Visit our returns page and follow the instructions',
                        },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-009
            {
              name: 'faqpage-009',
              path: '/faqpage-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'Common support question?',
                        acceptedAnswer: {
                          '@type': 'Answer',
                          text: 'Detailed answer to reduce support tickets',
                        },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-FAQPAGE-010
            {
              name: 'faqpage-010',
              path: '/faqpage-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [
                      {
                        '@type': 'Question',
                        name: 'Why choose us?',
                        acceptedAnswer: {
                          '@type': 'Answer',
                          text: 'We offer the best service in the industry',
                        },
                      },
                    ],
                  },
                },
              },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-ARTICLE-001: Validate minimal Article structured data', async () => {
        // WHEN: @context is 'https://schema.org', @type is 'Article', and headline is provided
        await page.goto('/article-001')

        // THEN: it should validate minimal Article structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Article"')
        expect(scriptContent).toContain('Amazing Article Title')
      })

      await test.step('APP-PAGES-ARTICLE-002: Categorize content type', async () => {
        // GIVEN: Article with @type enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ type: string; path: string }> = [
          { type: 'Article', path: '/article-002-article' },
          { type: 'NewsArticle', path: '/article-002-news' },
          { type: 'BlogPosting', path: '/article-002-blog' },
        ]
        for (const { type, path } of variants) {
          // WHEN: user navigates to the page for this @type variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(`"@type":"${type}"`)
        }
      })

      await test.step('APP-PAGES-ARTICLE-003: Provide article title for rich results', async () => {
        // WHEN: @type is 'Article', 'NewsArticle', or 'BlogPosting'
        await page.goto('/article-003')

        // THEN: it should categorize content type
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('10 Tips for Better Productivity')
      })

      await test.step('APP-PAGES-ARTICLE-004: Provide article summary', async () => {
        // WHEN: headline is article title
        await page.goto('/article-004')

        // THEN: it should provide article title for rich results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('proven strategies for improving daily productivity')
      })

      await test.step('APP-PAGES-ARTICLE-005: Support single or multiple article images', async () => {
        // WHEN: description summarizes article content
        await page.goto('/article-005')

        // THEN: it should provide article summary
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('image1.jpg')
        expect(scriptContent).toContain('image2.jpg')
      })

      await test.step('APP-PAGES-ARTICLE-006: Provide simple author name', async () => {
        // WHEN: image is string URL or array of URLs
        await page.goto('/article-006')

        // THEN: it should support single or multiple article images
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('John Doe')
      })

      await test.step('APP-PAGES-ARTICLE-007: Provide structured author information', async () => {
        // WHEN: author is 'John Doe'
        await page.goto('/article-007')

        // THEN: it should provide simple author name
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Person"')
        expect(scriptContent).toContain('Jane Smith')
      })

      await test.step('APP-PAGES-ARTICLE-008: Attribute content to organization', async () => {
        // WHEN: author is object with @type 'Person', name, and url
        await page.goto('/article-008')

        // THEN: it should provide structured author information
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Organization"')
        expect(scriptContent).toContain('Tech Blog')
      })

      await test.step('APP-PAGES-ARTICLE-009: Provide publication date', async () => {
        // WHEN: author is object with @type 'Organization' and name
        await page.goto('/article-009')

        // THEN: it should attribute content to organization
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('2025-01-15T09:00:00Z')
      })

      await test.step('APP-PAGES-ARTICLE-010: Indicate last update date', async () => {
        // WHEN: datePublished is ISO 8601 date-time
        await page.goto('/article-010')

        // THEN: it should provide publication date
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('2025-01-20T14:30:00Z')
      })

      await test.step('APP-PAGES-ARTICLE-011: Identify publishing organization', async () => {
        // WHEN: dateModified is ISO 8601 date-time
        await page.goto('/article-011')

        // THEN: it should indicate last update date
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Tech Media')
        expect(scriptContent).toContain('logo.png')
      })

      await test.step("APP-PAGES-ARTICLE-012: Specify article's primary page URL", async () => {
        // WHEN: publisher is object with @type 'Organization', name, and logo (ImageObject)
        await page.goto('/article-012')

        // THEN: it should identify publishing organization
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('https://example.com/articles/productivity-tips')
      })

      await test.step('APP-PAGES-ARTICLE-013: Enable Google News and article rich results', async () => {
        // WHEN: complete article data with author, dates, and publisher is provided
        await page.goto('/article-013')

        // THEN: it should enable Google News and article rich results
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-ARTICLE-014: Properly attribute content to authors and publishers', async () => {
        // WHEN: Article structured data is included in blog posts
        await page.goto('/article-014')

        // THEN: it should properly attribute content to authors and publishers
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('John Doe')
        expect(scriptContent).toContain('Blog Network')
      })

      await test.step('APP-PAGES-FAQPAGE-001: Validate minimal FAQPage structured data', async () => {
        // WHEN: @context is 'https://schema.org', @type is 'FAQPage', and mainEntity is provided
        await page.goto('/faqpage-001')

        // THEN: it should validate minimal FAQPage structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"FAQPage"')
      })

      await test.step('APP-PAGES-FAQPAGE-002: Contain list of Q&A pairs', async () => {
        // WHEN: mainEntity is array of Question objects
        await page.goto('/faqpage-002')

        // THEN: it should contain list of Q&A pairs
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('mainEntity')
      })

      await test.step('APP-PAGES-FAQPAGE-003: Define question structure', async () => {
        // WHEN: each item has @type 'Question', name, and acceptedAnswer
        await page.goto('/faqpage-003')

        // THEN: it should define question structure
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Question"')
        expect(scriptContent).toContain('name')
        expect(scriptContent).toContain('acceptedAnswer')
      })

      await test.step('APP-PAGES-FAQPAGE-004: Provide question text', async () => {
        // WHEN: name is 'What is the refund policy?'
        await page.goto('/faqpage-004')

        // THEN: it should provide question text
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('What is the refund policy?')
      })

      await test.step('APP-PAGES-FAQPAGE-005: Provide answer structure', async () => {
        // WHEN: acceptedAnswer has @type 'Answer' and text
        await page.goto('/faqpage-005')

        // THEN: it should provide answer structure
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Answer"')
        expect(scriptContent).toContain('text')
      })

      await test.step('APP-PAGES-FAQPAGE-006: Provide answer content', async () => {
        // WHEN: text is 'We offer a 30-day money-back guarantee'
        await page.goto('/faqpage-006')

        // THEN: it should provide answer content
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('30-day money-back guarantee')
      })

      await test.step('APP-PAGES-FAQPAGE-007: Support comprehensive FAQ section', async () => {
        // WHEN: mainEntity has 5+ Question objects
        await page.goto('/faqpage-007')

        // THEN: it should support comprehensive FAQ section
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        const questionCount = (scriptContent?.match(/"@type":"Question"/g) || []).length
        expect(questionCount).toBeGreaterThanOrEqual(5)
      })

      await test.step('APP-PAGES-FAQPAGE-008: Display expandable Q&A in Google search results', async () => {
        // WHEN: FAQPage structured data is included in page metadata
        await page.goto('/faqpage-008')

        // THEN: it should display expandable Q&A in Google search results
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-FAQPAGE-009: Reduce support load by surfacing answers in search', async () => {
        // WHEN: FAQ answers common customer questions
        await page.goto('/faqpage-009')

        // THEN: it should reduce support load by surfacing answers in search
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-FAQPAGE-010: Increase click-through rate from search results', async () => {
        // WHEN: FAQ rich results show in search
        await page.goto('/faqpage-010')

        // THEN: it should increase click-through rate from search results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('FAQPage')
      })

      await test.step('APP-PAGES-FAQPAGE-011: questions and answers written as $t: keys resolve in the served language', async () => {
        await expectFaq011({ page, startServerWithSchema })
      })
    }
  )
})
