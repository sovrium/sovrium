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
 * E2E Tests for Generic and Breadcrumb Structured Data
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (20 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * Bodies for the criteria listed below, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runSd019 = async ({
  page,
  startServerWithSchema,
}: Pick<SpecContext, 'page' | 'startServerWithSchema'>): Promise<void> => {
  // GIVEN: A direct Schema.org object (`{ '@context', '@type', ... }`) in page meta — the format
  // APP-PAGES-STRUCTUREDDATA-001..010 above exercise — carrying a `</script>` sequence inside a
  // string value.
  //
  // `JSON.stringify` escapes for JSON, and JSON has nothing to say about `<`, while the HTML parser
  // scans a script body for the literal `</script`. The page's serializer therefore escapes that
  // sequence, and the value stays inside its element.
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
            '@context': 'https://schema.org',
            '@type': 'Organization',
            name: 'Acme</script><img src=x onerror="alert(1)">',
            url: 'https://example.com',
          },
        },
        components: [],
      },
    ],
  })

  // WHEN: A visitor loads the page.
  await page.goto('/')

  // THEN: No element escaped into the document. Asserted FIRST because it is the security property.
  await expect(page.locator('img[src="x"]')).toHaveCount(0)
  await expect(page.locator('[onerror]')).toHaveCount(0)

  // AND: The JSON-LD block still parses as JSON — deliberately not a string comparison, because
  // whichever escape is used (`<\/`, `<`, or another) the block must simply remain valid JSON.
  const ldJson = page.locator('script[type="application/ld+json"]').first()
  await expect(ldJson).toBeAttached()
  const parsed = JSON.parse((await ldJson.textContent()) ?? '') as Record<string, unknown>

  // AND: The authored value round-tripped whole — the characters are escaped, never stripped or
  // truncated: structured data does not silently lose content.
  expect(parsed['name']).toBe('Acme</script><img src=x onerror="alert(1)">')
}

const runSd020 = async ({
  page,
  startServerWithSchema,
}: Pick<SpecContext, 'page' | 'startServerWithSchema'>): Promise<void> => {
  // GIVEN: The orchestrator format (`{ organization: {...}, ... }`) — the shape
  // APP-PAGES-STRUCTUREDDATA-001 uses — carrying the same value. It is rendered by a different
  // branch of `renderAuthoredStructuredData` than -019, so both are held.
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
            organization: {
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: 'Acme</script><img src=y onerror="alert(2)">',
              url: 'https://example.com',
            },
          },
        },
        components: [],
      },
    ],
  })

  // WHEN: A visitor loads the page.
  await page.goto('/')

  // THEN: Nothing broke out into the document — the security property,
  // asserted first for the same reason as in -019.
  await expect(page.locator('img[src="y"]')).toHaveCount(0)
  await expect(page.locator('[onerror]')).toHaveCount(0)

  // AND: The block parses as JSON and keeps the value whole.
  const ldJson = page.locator('script[type="application/ld+json"]').first()
  await expect(ldJson).toBeAttached()
  const parsed = JSON.parse((await ldJson.textContent()) ?? '') as Record<string, unknown>
  expect(parsed['name']).toBe('Acme</script><img src=y onerror="alert(2)">')
}

const expectSd027 = async ({
  page,
  startServerWithSchema,
}: Pick<SpecContext, 'page' | 'startServerWithSchema'>): Promise<void> => {
  // GIVEN: a bilingual download page whose SoftwareApplication names the
  //        app and the engine version with `$app.*`, and describes itself
  //        with a translated key
  await startServerWithSchema({
    name: 'tablee',
    displayName: 'Tablée',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
      translations: {
        en: { 'download.summary': 'Table bookings for independent restaurants' },
        fr: { 'download.summary': 'Les réservations des restaurants indépendants' },
      },
    },
    pages: [
      {
        name: 'download',
        path: '/download',
        meta: {
          title: 'Download',
          schema: {
            softwareApplication: {
              '@context': 'https://schema.org',
              '@type': 'SoftwareApplication',
              name: '$app.label',
              softwareVersion: '$app.engineVersion',
              description: '$t:download.summary',
            },
          },
        },
        components: [
          {
            type: 'text',
            element: 'h1',
            props: { id: 'engine' },
            content: '$app.engineVersion',
          },
        ],
      },
    ],
  })

  // WHEN: a search engine reads the French page
  await page.goto('/fr/download')
  const engineVersion = (await page.locator('#engine').textContent()) ?? ''
  const raw =
    (await page.locator('script[type="application/ld+json"]').allTextContents()).find((text) =>
      text.includes('SoftwareApplication')
    ) ?? '{}'
  const software = JSON.parse(raw) as Readonly<Record<string, unknown>>

  // THEN (control): the page body resolved the engine version
  expect(engineVersion).toMatch(/^\d+\.\d+\.\d+/)

  // AND: the JSON-LD names the app and that same version, never the token
  expect(software['name']).toBe('Tablée')
  expect(software['softwareVersion']).toBe(engineVersion)

  // AND: the translated description is the French one
  expect(software['description']).toBe('Les réservations des restaurants indépendants')
  expect(raw).not.toContain('$app.')
  expect(raw).not.toContain('$t:')
}

test.describe('US-PAGES-META-STRUCTURED-DATA-001: Generic and Breadcrumb Structured Data', () => {
  test(
    'APP-PAGES-STRUCTUREDDATA-001: should include Organization structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with organization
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
                organization: {
                  '@context': 'https://schema.org',
                  '@type': 'Organization',
                  name: 'My Company',
                  url: 'https://example.com',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: organization property references organization.schema.json
      await page.goto('/')

      // THEN: it should include Organization structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Organization"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-002: should include Person structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with person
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
                person: {
                  '@context': 'https://schema.org',
                  '@type': 'Person',
                  name: 'John Doe',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: person property references person.schema.json
      await page.goto('/')

      // THEN: it should include Person structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Person"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-003: should include LocalBusiness structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with localBusiness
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
                localBusiness: {
                  '@context': 'https://schema.org',
                  '@type': 'LocalBusiness',
                  name: 'Coffee Shop',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: localBusiness property references local-business.schema.json
      await page.goto('/')

      // THEN: it should include LocalBusiness structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"LocalBusiness"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-004: should include Product structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with product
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
                product: {
                  '@context': 'https://schema.org',
                  '@type': 'Product',
                  name: 'Widget',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: product property references product.schema.json
      await page.goto('/')

      // THEN: it should include Product structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Product"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-005: should include Article structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with article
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

      // WHEN: article property references article.schema.json
      await page.goto('/')

      // THEN: it should include Article structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Article"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-006: should include BreadcrumbList structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with breadcrumb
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    {
                      '@type': 'ListItem',
                      position: 1,
                      name: 'Home',
                      item: 'https://example.com',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: breadcrumb property references breadcrumb.schema.json
      await page.goto('/')

      // THEN: it should include BreadcrumbList structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"BreadcrumbList"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-007: should include FAQPage structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with faqPage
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
                  mainEntity: [],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: faqPage property references faq-page.schema.json
      await page.goto('/')

      // THEN: it should include FAQPage structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"FAQPage"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-008: should include EducationEvent structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data with educationEvent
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: educationEvent property references education-event.schema.json
      await page.goto('/')

      // THEN: it should include EducationEvent structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"EducationEvent"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-009: should support multiple Schema.org types on same page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data combining multiple types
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
                organization: {
                  '@context': 'https://schema.org',
                  '@type': 'Organization',
                  name: 'My Company',
                  url: 'https://example.com',
                },
                faqPage: {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: [],
                },
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: object includes organization, faqPage, and breadcrumb
      await page.goto('/')

      // THEN: it should support multiple Schema.org types on same page
      const scriptCount = await page.locator('script[type="application/ld+json"]').count()
      expect(scriptCount).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-010: should enable rich search results and enhanced SERP display',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: structured data for search engine understanding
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
                organization: {
                  '@context': 'https://schema.org',
                  '@type': 'Organization',
                  name: 'Tech Corp',
                  url: 'https://example.com',
                  logo: 'https://example.com/logo.png',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: Schema.org types are included in page metadata
      await page.goto('/')

      // THEN: it should enable rich search results and enhanced SERP display
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-019: a </script> sequence inside an authored JSON-LD value cannot close the script tag',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A direct Schema.org object (`{ '@context', '@type', ... }`) in
      // WHEN: A visitor loads the page.
      // THEN: No element escaped into the document. Asserted FIRST because it
      await runSd019({ page, startServerWithSchema })
      // The workflow ends with no script minted out of the record value.
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-020: a </script> sequence inside an orchestrator-format JSON-LD value cannot close the script tag',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The orchestrator format (`{ organization: {...}, ... }`) — the
      // WHEN: A visitor loads the page.
      // THEN: Nothing broke out into the document — the security property,
      await runSd020({ page, startServerWithSchema })
      // The workflow ends with no script minted out of the override value.
      await expect(page.locator('img[src="y"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-001: should validate minimal BreadcrumbList structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList with required properties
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home' }],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @context is 'https://schema.org', @type is 'BreadcrumbList', and itemListElement is provided
      await page.goto('/')

      // THEN: it should validate minimal BreadcrumbList structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"BreadcrumbList"')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-002: should define navigation path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList with itemListElement array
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home' },
                    { '@type': 'ListItem', position: 2, name: 'Products' },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: itemListElement is array of ListItem objects
      await page.goto('/')

      // THEN: it should define navigation path
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('itemListElement')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-003: should define breadcrumb item structure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList with ListItem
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home' }],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: each item has @type 'ListItem', position, name
      await page.goto('/')

      // THEN: it should define breadcrumb item structure
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"ListItem"')
      expect(scriptContent).toContain('position')
      expect(scriptContent).toContain('name')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-004: should order breadcrumb trail',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList with position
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home' },
                    { '@type': 'ListItem', position: 2, name: 'Products' },
                    { '@type': 'ListItem', position: 3, name: 'Widget' },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: position is integer starting from 1
      await page.goto('/')

      // THEN: it should order breadcrumb trail
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toMatch(/"position":\s*1/)
      expect(scriptContent).toMatch(/"position":\s*2/)
      expect(scriptContent).toMatch(/"position":\s*3/)
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-005: should provide human-readable breadcrumb label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList with name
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home' },
                    { '@type': 'ListItem', position: 2, name: 'Products' },
                    { '@type': 'ListItem', position: 3, name: 'Widget' },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name is 'Home', 'Products', 'Widget'
      await page.goto('/')

      // THEN: it should provide human-readable breadcrumb label
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Home')
      expect(scriptContent).toContain('Products')
      expect(scriptContent).toContain('Widget')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-006: should provide clickable breadcrumb link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList with item URL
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com' },
                    {
                      '@type': 'ListItem',
                      position: 2,
                      name: 'Products',
                      item: 'https://example.com/products',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: item is URL to breadcrumb page
      await page.goto('/')

      // THEN: it should provide clickable breadcrumb link
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('https://example.com/products')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-007: should represent multi-level navigation path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList with multiple levels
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com' },
                    {
                      '@type': 'ListItem',
                      position: 2,
                      name: 'Products',
                      item: 'https://example.com/products',
                    },
                    {
                      '@type': 'ListItem',
                      position: 3,
                      name: 'Widgets',
                      item: 'https://example.com/products/widgets',
                    },
                    {
                      '@type': 'ListItem',
                      position: 4,
                      name: 'Blue Widget',
                      item: 'https://example.com/products/widgets/blue',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: itemListElement has 3+ items (Home > Products > Widget)
      await page.goto('/')

      // THEN: it should represent multi-level navigation path
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      const positions = (scriptContent?.match(/"position":\s*\d+/g) || []).length
      expect(positions).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-008: should help search engines understand site architecture',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList for site hierarchy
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com' },
                    {
                      '@type': 'ListItem',
                      position: 2,
                      name: 'Category',
                      item: 'https://example.com/category',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: breadcrumb reflects site structure
      await page.goto('/')

      // THEN: it should help search engines understand site architecture
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-009: should display breadcrumb trail in Google search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList for rich results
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com' },
                    {
                      '@type': 'ListItem',
                      position: 2,
                      name: 'Products',
                      item: 'https://example.com/products',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: BreadcrumbList structured data is included in page metadata
      await page.goto('/')

      // THEN: it should display breadcrumb trail in Google search results
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('schema.org')
    }
  )

  test(
    'APP-PAGES-BREADCRUMB-010: should improve navigation and reduce bounce rate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: BreadcrumbList for navigation UX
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
                breadcrumb: {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home' },
                    { '@type': 'ListItem', position: 2, name: 'Current Page' },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: breadcrumb shows user's location in site
      await page.goto('/')

      // THEN: it should improve navigation and reduce bounce rate
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-027: $app.* and $t: values inside a raw meta.schema object resolve in the page language before the JSON-LD is emitted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual download page whose SoftwareApplication names `.*` values and a `:` key
      // WHEN: a search engine reads the French page
      // THEN: the JSON-LD carries the app label, the engine version and the French description
      await expectSd027({ page, startServerWithSchema })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 20 @spec tests - covers all structured-data scenarios in this group
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // pages[] schema with a distinct path per @spec scenario. Each test.step
  // navigates to its specific page and asserts on the rendered JSON-LD.
  // ============================================================================
  test(
    'APP-PAGES-STRUCTUREDDATA-GENERIC-BREADCRUMB-REGRESSION: user can complete full generic and breadcrumb structured data workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned pages schema covering all 20 scenarios', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // APP-PAGES-STRUCTUREDDATA-001
            {
              name: 'structureddata-001',
              path: '/structureddata-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'My Company',
                    url: 'https://example.com',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-002
            {
              name: 'structureddata-002',
              path: '/structureddata-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-003
            {
              name: 'structureddata-003',
              path: '/structureddata-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Coffee Shop',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-004
            {
              name: 'structureddata-004',
              path: '/structureddata-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-005
            {
              name: 'structureddata-005',
              path: '/structureddata-005',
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
            // APP-PAGES-STRUCTUREDDATA-006
            {
              name: 'structureddata-006',
              path: '/structureddata-006',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      {
                        '@type': 'ListItem',
                        position: 1,
                        name: 'Home',
                        item: 'https://example.com',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-007
            {
              name: 'structureddata-007',
              path: '/structureddata-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-008
            {
              name: 'structureddata-008',
              path: '/structureddata-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-009
            {
              name: 'structureddata-009',
              path: '/structureddata-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'My Company',
                    url: 'https://example.com',
                  },
                  faqPage: {
                    '@context': 'https://schema.org',
                    '@type': 'FAQPage',
                    mainEntity: [],
                  },
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-STRUCTUREDDATA-010
            {
              name: 'structureddata-010',
              path: '/structureddata-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Tech Corp',
                    url: 'https://example.com',
                    logo: 'https://example.com/logo.png',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-001
            {
              name: 'breadcrumb-001',
              path: '/breadcrumb-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home' }],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-002
            {
              name: 'breadcrumb-002',
              path: '/breadcrumb-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      { '@type': 'ListItem', position: 1, name: 'Home' },
                      { '@type': 'ListItem', position: 2, name: 'Products' },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-003
            {
              name: 'breadcrumb-003',
              path: '/breadcrumb-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home' }],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-004
            {
              name: 'breadcrumb-004',
              path: '/breadcrumb-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      { '@type': 'ListItem', position: 1, name: 'Home' },
                      { '@type': 'ListItem', position: 2, name: 'Products' },
                      { '@type': 'ListItem', position: 3, name: 'Widget' },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-005
            {
              name: 'breadcrumb-005',
              path: '/breadcrumb-005',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      { '@type': 'ListItem', position: 1, name: 'Home' },
                      { '@type': 'ListItem', position: 2, name: 'Products' },
                      { '@type': 'ListItem', position: 3, name: 'Widget' },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-006
            {
              name: 'breadcrumb-006',
              path: '/breadcrumb-006',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      {
                        '@type': 'ListItem',
                        position: 1,
                        name: 'Home',
                        item: 'https://example.com',
                      },
                      {
                        '@type': 'ListItem',
                        position: 2,
                        name: 'Products',
                        item: 'https://example.com/products',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-007
            {
              name: 'breadcrumb-007',
              path: '/breadcrumb-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      {
                        '@type': 'ListItem',
                        position: 1,
                        name: 'Home',
                        item: 'https://example.com',
                      },
                      {
                        '@type': 'ListItem',
                        position: 2,
                        name: 'Products',
                        item: 'https://example.com/products',
                      },
                      {
                        '@type': 'ListItem',
                        position: 3,
                        name: 'Widgets',
                        item: 'https://example.com/products/widgets',
                      },
                      {
                        '@type': 'ListItem',
                        position: 4,
                        name: 'Blue Widget',
                        item: 'https://example.com/products/widgets/blue',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-008
            {
              name: 'breadcrumb-008',
              path: '/breadcrumb-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      {
                        '@type': 'ListItem',
                        position: 1,
                        name: 'Home',
                        item: 'https://example.com',
                      },
                      {
                        '@type': 'ListItem',
                        position: 2,
                        name: 'Category',
                        item: 'https://example.com/category',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-009
            {
              name: 'breadcrumb-009',
              path: '/breadcrumb-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      {
                        '@type': 'ListItem',
                        position: 1,
                        name: 'Home',
                        item: 'https://example.com',
                      },
                      {
                        '@type': 'ListItem',
                        position: 2,
                        name: 'Products',
                        item: 'https://example.com/products',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-BREADCRUMB-010
            {
              name: 'breadcrumb-010',
              path: '/breadcrumb-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  breadcrumb: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                      { '@type': 'ListItem', position: 1, name: 'Home' },
                      { '@type': 'ListItem', position: 2, name: 'Current Page' },
                    ],
                  },
                },
              },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-001: Include Organization structured data', async () => {
        // WHEN: organization property references organization.schema.json
        await page.goto('/structureddata-001')

        // THEN: it should include Organization structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Organization"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-002: Include Person structured data', async () => {
        // WHEN: person property references person.schema.json
        await page.goto('/structureddata-002')

        // THEN: it should include Person structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Person"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-003: Include LocalBusiness structured data', async () => {
        // WHEN: localBusiness property references local-business.schema.json
        await page.goto('/structureddata-003')

        // THEN: it should include LocalBusiness structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"LocalBusiness"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-004: Include Product structured data', async () => {
        // WHEN: product property references product.schema.json
        await page.goto('/structureddata-004')

        // THEN: it should include Product structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Product"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-005: Include Article structured data', async () => {
        // WHEN: article property references article.schema.json
        await page.goto('/structureddata-005')

        // THEN: it should include Article structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Article"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-006: Include BreadcrumbList structured data', async () => {
        // WHEN: breadcrumb property references breadcrumb.schema.json
        await page.goto('/structureddata-006')

        // THEN: it should include BreadcrumbList structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"BreadcrumbList"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-007: Include FAQPage structured data', async () => {
        // WHEN: faqPage property references faq-page.schema.json
        await page.goto('/structureddata-007')

        // THEN: it should include FAQPage structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"FAQPage"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-008: Include EducationEvent structured data', async () => {
        // WHEN: educationEvent property references education-event.schema.json
        await page.goto('/structureddata-008')

        // THEN: it should include EducationEvent structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"EducationEvent"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-009: Support multiple Schema.org types on same page', async () => {
        // WHEN: object includes organization, faqPage, and breadcrumb
        await page.goto('/structureddata-009')

        // THEN: it should support multiple Schema.org types on same page
        const scriptCount = await page.locator('script[type="application/ld+json"]').count()
        expect(scriptCount).toBeGreaterThanOrEqual(3)
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-010: Enable rich search results and enhanced SERP display', async () => {
        // WHEN: Schema.org types are included in page metadata
        await page.goto('/structureddata-010')

        // THEN: it should enable rich search results and enhanced SERP display
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-BREADCRUMB-001: Validate minimal BreadcrumbList structured data', async () => {
        // WHEN: @context is 'https://schema.org', @type is 'BreadcrumbList', and itemListElement is provided
        await page.goto('/breadcrumb-001')

        // THEN: it should validate minimal BreadcrumbList structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"BreadcrumbList"')
      })

      await test.step('APP-PAGES-BREADCRUMB-002: Define navigation path', async () => {
        // WHEN: itemListElement is array of ListItem objects
        await page.goto('/breadcrumb-002')

        // THEN: it should define navigation path
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('itemListElement')
      })

      await test.step('APP-PAGES-BREADCRUMB-003: Define breadcrumb item structure', async () => {
        // WHEN: each item has @type 'ListItem', position, name
        await page.goto('/breadcrumb-003')

        // THEN: it should define breadcrumb item structure
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"ListItem"')
        expect(scriptContent).toContain('position')
        expect(scriptContent).toContain('name')
      })

      await test.step('APP-PAGES-BREADCRUMB-004: Order breadcrumb trail', async () => {
        // WHEN: position is integer starting from 1
        await page.goto('/breadcrumb-004')

        // THEN: it should order breadcrumb trail
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toMatch(/"position":\s*1/)
        expect(scriptContent).toMatch(/"position":\s*2/)
        expect(scriptContent).toMatch(/"position":\s*3/)
      })

      await test.step('APP-PAGES-BREADCRUMB-005: Provide human-readable breadcrumb label', async () => {
        // WHEN: name is 'Home', 'Products', 'Widget'
        await page.goto('/breadcrumb-005')

        // THEN: it should provide human-readable breadcrumb label
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Home')
        expect(scriptContent).toContain('Products')
        expect(scriptContent).toContain('Widget')
      })

      await test.step('APP-PAGES-BREADCRUMB-006: Provide clickable breadcrumb link', async () => {
        // WHEN: item is URL to breadcrumb page
        await page.goto('/breadcrumb-006')

        // THEN: it should provide clickable breadcrumb link
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('https://example.com/products')
      })

      await test.step('APP-PAGES-BREADCRUMB-007: Represent multi-level navigation path', async () => {
        // WHEN: itemListElement has 3+ items (Home > Products > Widget)
        await page.goto('/breadcrumb-007')

        // THEN: it should represent multi-level navigation path
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        const positions = (scriptContent?.match(/"position":\s*\d+/g) || []).length
        expect(positions).toBeGreaterThanOrEqual(3)
      })

      await test.step('APP-PAGES-BREADCRUMB-008: Help search engines understand site architecture', async () => {
        // WHEN: breadcrumb reflects site structure
        await page.goto('/breadcrumb-008')

        // THEN: it should help search engines understand site architecture
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-BREADCRUMB-009: Display breadcrumb trail in Google search results', async () => {
        // WHEN: BreadcrumbList structured data is included in page metadata
        await page.goto('/breadcrumb-009')

        // THEN: it should display breadcrumb trail in Google search results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('schema.org')
      })

      await test.step('APP-PAGES-BREADCRUMB-010: Improve navigation and reduce bounce rate', async () => {
        // WHEN: breadcrumb shows user's location in site
        await page.goto('/breadcrumb-010')

        // THEN: it should improve navigation and reduce bounce rate
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-019: a hostile record value in JSON-LD stays data, never a second script', async () => {
        await runSd019({ page, startServerWithSchema })
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-020: the same escaping holds for an authored JSON-LD override', async () => {
        await runSd020({ page, startServerWithSchema })
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-027: $app.* and $t: values inside a raw meta.schema object resolve in the page language', async () => {
        await expectSd027({ page, startServerWithSchema })
      })
    }
  )
})
