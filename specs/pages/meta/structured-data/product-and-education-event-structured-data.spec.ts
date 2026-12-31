/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Product and Education Event Structured Data
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (26 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-PAGES-META-STRUCTURED-DATA-005: Product and Education Event Structured Data', () => {
  test(
    'APP-PAGES-PRODUCT-001: should validate minimal Product structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with required properties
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
                  name: 'Amazing Widget',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @context is 'https://schema.org', @type is 'Product', and name is provided
      await page.goto('/')

      // THEN: it should validate minimal Product structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Product"')
      expect(scriptContent).toContain('Amazing Widget')
    }
  )

  test(
    'APP-PAGES-PRODUCT-002: should provide product identity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with name and description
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
                  name: 'Premium Headphones',
                  description: 'High-quality wireless headphones with noise cancellation',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name and description describe the product
      await page.goto('/')

      // THEN: it should provide product identity
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Premium Headphones')
      expect(scriptContent).toContain('noise cancellation')
    }
  )

  test(
    'APP-PAGES-PRODUCT-003: should support single or multiple product images',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with image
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
                  image: [
                    'https://example.com/widget-front.jpg',
                    'https://example.com/widget-back.jpg',
                    'https://example.com/widget-side.jpg',
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: image is string URL or array of URLs
      await page.goto('/')

      // THEN: it should support single or multiple product images
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('widget-front.jpg')
      expect(scriptContent).toContain('widget-back.jpg')
      expect(scriptContent).toContain('widget-side.jpg')
    }
  )

  test(
    'APP-PAGES-PRODUCT-004: should identify product manufacturer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with brand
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
                  brand: { '@type': 'Brand', name: 'TechBrand' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: brand is object with @type 'Brand' and name
      await page.goto('/')

      // THEN: it should identify product manufacturer
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Brand"')
      expect(scriptContent).toContain('TechBrand')
    }
  )

  test(
    'APP-PAGES-PRODUCT-005: should provide stock keeping unit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with sku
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
                  sku: 'WDG-12345-BLU',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: sku is unique product identifier
      await page.goto('/')

      // THEN: it should provide stock keeping unit
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('WDG-12345-BLU')
    }
  )

  test(
    'APP-PAGES-PRODUCT-006: should provide standardized product identifier',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with gtin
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
                  gtin: '0123456789012',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: gtin is global trade item number (UPC, EAN, ISBN)
      await page.goto('/')

      // THEN: it should provide standardized product identifier
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('0123456789012')
    }
  )

  test(
    'APP-PAGES-PRODUCT-007: should provide pricing information',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with offers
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
                  offers: { '@type': 'Offer', price: '149.99', priceCurrency: 'USD' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: offers is object with @type 'Offer', price, priceCurrency
      await page.goto('/')

      // THEN: it should provide pricing information
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Offer"')
      expect(scriptContent).toContain('149.99')
    }
  )

  test(
    'APP-PAGES-PRODUCT-008: should specify product price with currency',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with price and priceCurrency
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
                  offers: { '@type': 'Offer', price: '29.99', priceCurrency: 'USD' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: price is '29.99' and priceCurrency is 'USD' (ISO 4217)
      await page.goto('/')

      // THEN: it should specify product price with currency
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('29.99')
      expect(scriptContent).toContain('USD')
    }
  )

  test(
    'APP-PAGES-PRODUCT-009: should show product availability in search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with availability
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
                  offers: {
                    '@type': 'Offer',
                    price: '99',
                    priceCurrency: 'USD',
                    availability: 'https://schema.org/InStock',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: offers.availability indicates stock status
      await page.goto('/')

      // THEN: it should show product availability in search results
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('availability')
      expect(scriptContent).toContain('InStock')
    }
  )

  test(
    'APP-PAGES-PRODUCT-010: should display star ratings in search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product with aggregateRating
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
                  aggregateRating: {
                    '@type': 'AggregateRating',
                    ratingValue: 4.5,
                    reviewCount: 127,
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: aggregateRating has @type 'AggregateRating', ratingValue, reviewCount
      await page.goto('/')

      // THEN: it should display star ratings in search results
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"AggregateRating"')
      expect(scriptContent).toContain('4.5')
      expect(scriptContent).toContain('127')
    }
  )

  test(
    'APP-PAGES-PRODUCT-011: should enable Google Shopping rich results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product for e-commerce SEO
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
                  name: 'Complete Product',
                  description: 'Full product details',
                  image: 'https://example.com/product.jpg',
                  brand: { '@type': 'Brand', name: 'BrandName' },
                  offers: {
                    '@type': 'Offer',
                    price: '199.99',
                    priceCurrency: 'USD',
                    availability: 'https://schema.org/InStock',
                  },
                  aggregateRating: {
                    '@type': 'AggregateRating',
                    ratingValue: 4.8,
                    reviewCount: 250,
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: complete product data with price, availability, and ratings is provided
      await page.goto('/')

      // THEN: it should enable Google Shopping rich results
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-PRODUCT-012: should display price, availability, and ratings in SERPs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Product for rich snippets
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
                  name: 'SERP Optimized Product',
                  offers: {
                    '@type': 'Offer',
                    price: '79.99',
                    priceCurrency: 'EUR',
                    availability: 'https://schema.org/InStock',
                    url: 'https://example.com/buy',
                  },
                  aggregateRating: {
                    '@type': 'AggregateRating',
                    ratingValue: 4.3,
                    reviewCount: 89,
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: Product structured data is included in page metadata
      await page.goto('/')

      // THEN: it should display price, availability, and ratings in SERPs
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Product')
      expect(scriptContent).toContain('79.99')
      expect(scriptContent).toContain('4.3')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-001: should validate minimal EducationEvent structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with required properties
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'React Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @type is 'EducationEvent', name and startDate are provided
      await page.goto('/')

      // THEN: it should validate minimal EducationEvent structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"EducationEvent"')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-002: should provide event identity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with name and description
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Advanced TypeScript Course',
                  description: 'Learn advanced TypeScript patterns',
                  startDate: '2025-06-01T09:00:00Z',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name and description describe the educational event
      await page.goto('/')

      // THEN: it should provide event identity
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Advanced TypeScript Course')
      expect(scriptContent).toContain('Learn advanced TypeScript patterns')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-003: should specify when event begins',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with startDate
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Workshop',
                  startDate: '2025-06-15T14:00:00Z',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: startDate is ISO 8601 date-time
      await page.goto('/')

      // THEN: it should specify when event begins
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('2025-06-15T14:00:00Z')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-004: should specify when event ends',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with endDate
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Workshop',
                  startDate: '2025-06-15T09:00:00Z',
                  endDate: '2025-06-15T17:00:00Z',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: endDate is ISO 8601 date-time
      await page.goto('/')

      // THEN: it should specify when event ends
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('2025-06-15T17:00:00Z')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-005: should specify whether event is in-person, online, or hybrid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with eventAttendanceMode
      const modes = [
        'https://schema.org/OfflineEventAttendanceMode',
        'https://schema.org/OnlineEventAttendanceMode',
        'https://schema.org/MixedEventAttendanceMode',
      ]
      for (const mode of modes) {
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
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventAttendanceMode: mode,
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
        expect(scriptContent).toContain(mode)
      }
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-006: should communicate event status',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with eventStatus
      const statuses = [
        'https://schema.org/EventScheduled',
        'https://schema.org/EventCancelled',
        'https://schema.org/EventPostponed',
        'https://schema.org/EventRescheduled',
      ]
      for (const status of statuses) {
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
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventStatus: status,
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
        expect(scriptContent).toContain(status)
      }
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-007: should provide event venue information',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with location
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                  location: {
                    '@type': 'Place',
                    name: 'Convention Center',
                    address: { '@type': 'PostalAddress', streetAddress: '123 Main St' },
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: eventAttendanceMode is OfflineEventAttendanceMode, OnlineEventAttendanceMode, or MixedEventAttendanceMode
      await page.goto('/')

      // THEN: it should specify whether event is in-person, online, or hybrid
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Place')
      expect(scriptContent).toContain('Convention Center')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-008: should identify event organizer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with organizer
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                  organizer: {
                    '@type': 'Organization',
                    name: 'Education Corp',
                    url: 'https://example.com',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: eventStatus is EventScheduled, EventCancelled, EventPostponed, or EventRescheduled
      await page.goto('/')

      // THEN: it should communicate event status
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Education Corp')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-009: should provide ticket pricing and availability',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with offers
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                  offers: {
                    '@type': 'Offer',
                    price: '29.99',
                    priceCurrency: 'EUR',
                    availability: 'https://schema.org/InStock',
                    url: 'https://example.com/tickets',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: location is object with @type 'Place', name, and address
      await page.goto('/')

      // THEN: it should provide event venue information
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('29.99')
      expect(scriptContent).toContain('EUR')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-010: should specify event ticket price',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with price and priceCurrency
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Free Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                  offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: organizer is object with @type 'Organization' or 'Person', name, and url
      await page.goto('/')

      // THEN: it should identify event organizer
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toMatch(/"price":\s*"0"/)
      expect(scriptContent).toContain('EUR')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-011: should indicate ticket availability status',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with availability enum
      const availabilities = [
        'https://schema.org/InStock',
        'https://schema.org/OutOfStock',
        'https://schema.org/PreOrder',
        'https://schema.org/SoldOut',
      ]
      for (const availability of availabilities) {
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
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR', availability },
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
        expect(scriptContent).toContain(availability)
      }
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-012: should specify event capacity limits',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent with capacity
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                  maximumAttendeeCapacity: 50,
                  minimumAttendeeCapacity: 10,
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: offers has @type 'Offer', price, priceCurrency, availability, url
      await page.goto('/')

      // THEN: it should provide ticket pricing and availability
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('50')
      expect(scriptContent).toContain('10')
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-013: should enable Google Events rich results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent for rich results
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Complete Workshop',
                  description: 'Comprehensive training',
                  startDate: '2025-06-01T09:00:00Z',
                  endDate: '2025-06-01T17:00:00Z',
                  location: { '@type': 'Place', name: 'Venue' },
                  offers: { '@type': 'Offer', price: '99', priceCurrency: 'USD' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: complete event data with dates, location, and offers is provided
      await page.goto('/')

      // THEN: it should enable Google Events rich results
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-EDUCATIONEVENT-014: should display event in Google Search, Maps, and event discovery features',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: EducationEvent for event discovery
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
                educationEvent: {
                  '@type': 'EducationEvent',
                  name: 'Public Workshop',
                  startDate: '2025-06-01T09:00:00Z',
                  eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
                  eventStatus: 'https://schema.org/EventScheduled',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: availability is InStock, OutOfStock, PreOrder, or SoldOut
      await page.goto('/')

      // THEN: it should indicate ticket availability status
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('EducationEvent')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 26 @spec tests - covers all structured-data scenarios in this group
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // pages[] schema with a distinct path per @spec scenario (and per loop
  // variant). Each test.step navigates to its specific page and asserts on the
  // rendered JSON-LD.
  // ============================================================================
  test(
    'APP-PAGES-STRUCTUREDDATA-PRODUCT-EDUCATIONEVENT-REGRESSION: user can complete full product and education event structured data workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned pages schema covering all 26 scenarios', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // APP-PAGES-PRODUCT-001
            {
              name: 'product-001',
              path: '/product-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Amazing Widget',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-002
            {
              name: 'product-002',
              path: '/product-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Premium Headphones',
                    description: 'High-quality wireless headphones with noise cancellation',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-003
            {
              name: 'product-003',
              path: '/product-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    image: [
                      'https://example.com/widget-front.jpg',
                      'https://example.com/widget-back.jpg',
                      'https://example.com/widget-side.jpg',
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-004
            {
              name: 'product-004',
              path: '/product-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    brand: { '@type': 'Brand', name: 'TechBrand' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-005
            {
              name: 'product-005',
              path: '/product-005',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    sku: 'WDG-12345-BLU',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-006
            {
              name: 'product-006',
              path: '/product-006',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    gtin: '0123456789012',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-007
            {
              name: 'product-007',
              path: '/product-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    offers: { '@type': 'Offer', price: '149.99', priceCurrency: 'USD' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-008
            {
              name: 'product-008',
              path: '/product-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    offers: { '@type': 'Offer', price: '29.99', priceCurrency: 'USD' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-009
            {
              name: 'product-009',
              path: '/product-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    offers: {
                      '@type': 'Offer',
                      price: '99',
                      priceCurrency: 'USD',
                      availability: 'https://schema.org/InStock',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-010
            {
              name: 'product-010',
              path: '/product-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Widget',
                    aggregateRating: {
                      '@type': 'AggregateRating',
                      ratingValue: 4.5,
                      reviewCount: 127,
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-011
            {
              name: 'product-011',
              path: '/product-011',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'Complete Product',
                    description: 'Full product details',
                    image: 'https://example.com/product.jpg',
                    brand: { '@type': 'Brand', name: 'BrandName' },
                    offers: {
                      '@type': 'Offer',
                      price: '199.99',
                      priceCurrency: 'USD',
                      availability: 'https://schema.org/InStock',
                    },
                    aggregateRating: {
                      '@type': 'AggregateRating',
                      ratingValue: 4.8,
                      reviewCount: 250,
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PRODUCT-012
            {
              name: 'product-012',
              path: '/product-012',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  product: {
                    '@context': 'https://schema.org',
                    '@type': 'Product',
                    name: 'SERP Optimized Product',
                    offers: {
                      '@type': 'Offer',
                      price: '79.99',
                      priceCurrency: 'EUR',
                      availability: 'https://schema.org/InStock',
                      url: 'https://example.com/buy',
                    },
                    aggregateRating: {
                      '@type': 'AggregateRating',
                      ratingValue: 4.3,
                      reviewCount: 89,
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-001
            {
              name: 'educationevent-001',
              path: '/educationevent-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'React Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-002
            {
              name: 'educationevent-002',
              path: '/educationevent-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Advanced TypeScript Course',
                    description: 'Learn advanced TypeScript patterns',
                    startDate: '2025-06-01T09:00:00Z',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-003
            {
              name: 'educationevent-003',
              path: '/educationevent-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-15T14:00:00Z',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-004
            {
              name: 'educationevent-004',
              path: '/educationevent-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-15T09:00:00Z',
                    endDate: '2025-06-15T17:00:00Z',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-005 (one page per eventAttendanceMode variant)
            {
              name: 'educationevent-005-offline',
              path: '/educationevent-005-offline',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-005-online',
              path: '/educationevent-005-online',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-005-mixed',
              path: '/educationevent-005-mixed',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventAttendanceMode: 'https://schema.org/MixedEventAttendanceMode',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-006 (one page per eventStatus variant)
            {
              name: 'educationevent-006-scheduled',
              path: '/educationevent-006-scheduled',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventStatus: 'https://schema.org/EventScheduled',
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-006-cancelled',
              path: '/educationevent-006-cancelled',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventStatus: 'https://schema.org/EventCancelled',
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-006-postponed',
              path: '/educationevent-006-postponed',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventStatus: 'https://schema.org/EventPostponed',
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-006-rescheduled',
              path: '/educationevent-006-rescheduled',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventStatus: 'https://schema.org/EventRescheduled',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-007
            {
              name: 'educationevent-007',
              path: '/educationevent-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    location: {
                      '@type': 'Place',
                      name: 'Convention Center',
                      address: { '@type': 'PostalAddress', streetAddress: '123 Main St' },
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-008
            {
              name: 'educationevent-008',
              path: '/educationevent-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    organizer: {
                      '@type': 'Organization',
                      name: 'Education Corp',
                      url: 'https://example.com',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-009
            {
              name: 'educationevent-009',
              path: '/educationevent-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    offers: {
                      '@type': 'Offer',
                      price: '29.99',
                      priceCurrency: 'EUR',
                      availability: 'https://schema.org/InStock',
                      url: 'https://example.com/tickets',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-010
            {
              name: 'educationevent-010',
              path: '/educationevent-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Free Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-011 (one page per availability variant)
            {
              name: 'educationevent-011-instock',
              path: '/educationevent-011-instock',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    offers: {
                      '@type': 'Offer',
                      price: '0',
                      priceCurrency: 'EUR',
                      availability: 'https://schema.org/InStock',
                    },
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-011-outofstock',
              path: '/educationevent-011-outofstock',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    offers: {
                      '@type': 'Offer',
                      price: '0',
                      priceCurrency: 'EUR',
                      availability: 'https://schema.org/OutOfStock',
                    },
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-011-preorder',
              path: '/educationevent-011-preorder',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    offers: {
                      '@type': 'Offer',
                      price: '0',
                      priceCurrency: 'EUR',
                      availability: 'https://schema.org/PreOrder',
                    },
                  },
                },
              },
              components: [],
            },
            {
              name: 'educationevent-011-soldout',
              path: '/educationevent-011-soldout',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    offers: {
                      '@type': 'Offer',
                      price: '0',
                      priceCurrency: 'EUR',
                      availability: 'https://schema.org/SoldOut',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-012
            {
              name: 'educationevent-012',
              path: '/educationevent-012',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    maximumAttendeeCapacity: 50,
                    minimumAttendeeCapacity: 10,
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-013
            {
              name: 'educationevent-013',
              path: '/educationevent-013',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Complete Workshop',
                    description: 'Comprehensive training',
                    startDate: '2025-06-01T09:00:00Z',
                    endDate: '2025-06-01T17:00:00Z',
                    location: { '@type': 'Place', name: 'Venue' },
                    offers: { '@type': 'Offer', price: '99', priceCurrency: 'USD' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-EDUCATIONEVENT-014
            {
              name: 'educationevent-014',
              path: '/educationevent-014',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  educationEvent: {
                    '@type': 'EducationEvent',
                    name: 'Public Workshop',
                    startDate: '2025-06-01T09:00:00Z',
                    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
                    eventStatus: 'https://schema.org/EventScheduled',
                  },
                },
              },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PRODUCT-001: Validate minimal Product structured data', async () => {
        // WHEN: @context is 'https://schema.org', @type is 'Product', and name is provided
        await page.goto('/product-001')

        // THEN: it should validate minimal Product structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Product"')
        expect(scriptContent).toContain('Amazing Widget')
      })

      await test.step('APP-PAGES-PRODUCT-002: Provide product identity', async () => {
        // WHEN: name and description describe the product
        await page.goto('/product-002')

        // THEN: it should provide product identity
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Premium Headphones')
        expect(scriptContent).toContain('noise cancellation')
      })

      await test.step('APP-PAGES-PRODUCT-003: Support single or multiple product images', async () => {
        // WHEN: image is string URL or array of URLs
        await page.goto('/product-003')

        // THEN: it should support single or multiple product images
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('widget-front.jpg')
        expect(scriptContent).toContain('widget-back.jpg')
        expect(scriptContent).toContain('widget-side.jpg')
      })

      await test.step('APP-PAGES-PRODUCT-004: Identify product manufacturer', async () => {
        // WHEN: brand is object with @type 'Brand' and name
        await page.goto('/product-004')

        // THEN: it should identify product manufacturer
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Brand"')
        expect(scriptContent).toContain('TechBrand')
      })

      await test.step('APP-PAGES-PRODUCT-005: Provide stock keeping unit', async () => {
        // WHEN: sku is unique product identifier
        await page.goto('/product-005')

        // THEN: it should provide stock keeping unit
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('WDG-12345-BLU')
      })

      await test.step('APP-PAGES-PRODUCT-006: Provide standardized product identifier', async () => {
        // WHEN: gtin is global trade item number (UPC, EAN, ISBN)
        await page.goto('/product-006')

        // THEN: it should provide standardized product identifier
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('0123456789012')
      })

      await test.step('APP-PAGES-PRODUCT-007: Provide pricing information', async () => {
        // WHEN: offers is object with @type 'Offer', price, priceCurrency
        await page.goto('/product-007')

        // THEN: it should provide pricing information
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Offer"')
        expect(scriptContent).toContain('149.99')
      })

      await test.step('APP-PAGES-PRODUCT-008: Specify product price with currency', async () => {
        // WHEN: price is '29.99' and priceCurrency is 'USD' (ISO 4217)
        await page.goto('/product-008')

        // THEN: it should specify product price with currency
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('29.99')
        expect(scriptContent).toContain('USD')
      })

      await test.step('APP-PAGES-PRODUCT-009: Show product availability in search results', async () => {
        // WHEN: offers.availability indicates stock status
        await page.goto('/product-009')

        // THEN: it should show product availability in search results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('availability')
        expect(scriptContent).toContain('InStock')
      })

      await test.step('APP-PAGES-PRODUCT-010: Display star ratings in search results', async () => {
        // WHEN: aggregateRating has @type 'AggregateRating', ratingValue, reviewCount
        await page.goto('/product-010')

        // THEN: it should display star ratings in search results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"AggregateRating"')
        expect(scriptContent).toContain('4.5')
        expect(scriptContent).toContain('127')
      })

      await test.step('APP-PAGES-PRODUCT-011: Enable Google Shopping rich results', async () => {
        // WHEN: complete product data with price, availability, and ratings is provided
        await page.goto('/product-011')

        // THEN: it should enable Google Shopping rich results
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-PRODUCT-012: Display price, availability, and ratings in SERPs', async () => {
        // WHEN: Product structured data is included in page metadata
        await page.goto('/product-012')

        // THEN: it should display price, availability, and ratings in SERPs
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Product')
        expect(scriptContent).toContain('79.99')
        expect(scriptContent).toContain('4.3')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-001: Validate minimal EducationEvent structured data', async () => {
        // WHEN: @type is 'EducationEvent', name and startDate are provided
        await page.goto('/educationevent-001')

        // THEN: it should validate minimal EducationEvent structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"EducationEvent"')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-002: Provide event identity', async () => {
        // WHEN: name and description describe the educational event
        await page.goto('/educationevent-002')

        // THEN: it should provide event identity
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Advanced TypeScript Course')
        expect(scriptContent).toContain('Learn advanced TypeScript patterns')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-003: Specify when event begins', async () => {
        // WHEN: startDate is ISO 8601 date-time
        await page.goto('/educationevent-003')

        // THEN: it should specify when event begins
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('2025-06-15T14:00:00Z')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-004: Specify when event ends', async () => {
        // WHEN: endDate is ISO 8601 date-time
        await page.goto('/educationevent-004')

        // THEN: it should specify when event ends
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('2025-06-15T17:00:00Z')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-005: Specify whether event is in-person, online, or hybrid', async () => {
        // GIVEN: EducationEvent with eventAttendanceMode enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ mode: string; path: string }> = [
          {
            mode: 'https://schema.org/OfflineEventAttendanceMode',
            path: '/educationevent-005-offline',
          },
          {
            mode: 'https://schema.org/OnlineEventAttendanceMode',
            path: '/educationevent-005-online',
          },
          {
            mode: 'https://schema.org/MixedEventAttendanceMode',
            path: '/educationevent-005-mixed',
          },
        ]
        for (const { mode, path } of variants) {
          // WHEN: user navigates to the page for this eventAttendanceMode variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(mode)
        }
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-006: Communicate event status', async () => {
        // GIVEN: EducationEvent with eventStatus enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ status: string; path: string }> = [
          { status: 'https://schema.org/EventScheduled', path: '/educationevent-006-scheduled' },
          { status: 'https://schema.org/EventCancelled', path: '/educationevent-006-cancelled' },
          { status: 'https://schema.org/EventPostponed', path: '/educationevent-006-postponed' },
          {
            status: 'https://schema.org/EventRescheduled',
            path: '/educationevent-006-rescheduled',
          },
        ]
        for (const { status, path } of variants) {
          // WHEN: user navigates to the page for this eventStatus variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(status)
        }
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-007: Provide event venue information', async () => {
        // WHEN: location is object with @type 'Place', name, and address
        await page.goto('/educationevent-007')

        // THEN: it should provide event venue information
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Place')
        expect(scriptContent).toContain('Convention Center')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-008: Identify event organizer', async () => {
        // WHEN: organizer is object with @type 'Organization' or 'Person', name, and url
        await page.goto('/educationevent-008')

        // THEN: it should identify event organizer
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Education Corp')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-009: Provide ticket pricing and availability', async () => {
        // WHEN: offers has @type 'Offer', price, priceCurrency, availability, url
        await page.goto('/educationevent-009')

        // THEN: it should provide ticket pricing and availability
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('29.99')
        expect(scriptContent).toContain('EUR')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-010: Specify event ticket price', async () => {
        // WHEN: price and priceCurrency are provided (including price = "0" for free events)
        await page.goto('/educationevent-010')

        // THEN: it should specify event ticket price
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toMatch(/"price":\s*"0"/)
        expect(scriptContent).toContain('EUR')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-011: Indicate ticket availability status', async () => {
        // GIVEN: EducationEvent with availability enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ availability: string; path: string }> = [
          { availability: 'https://schema.org/InStock', path: '/educationevent-011-instock' },
          { availability: 'https://schema.org/OutOfStock', path: '/educationevent-011-outofstock' },
          { availability: 'https://schema.org/PreOrder', path: '/educationevent-011-preorder' },
          { availability: 'https://schema.org/SoldOut', path: '/educationevent-011-soldout' },
        ]
        for (const { availability, path } of variants) {
          // WHEN: user navigates to the page for this availability variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(availability)
        }
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-012: Specify event capacity limits', async () => {
        // WHEN: maximumAttendeeCapacity and minimumAttendeeCapacity are integers
        await page.goto('/educationevent-012')

        // THEN: it should specify event capacity limits
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('50')
        expect(scriptContent).toContain('10')
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-013: Enable Google Events rich results', async () => {
        // WHEN: complete event data with dates, location, and offers is provided
        await page.goto('/educationevent-013')

        // THEN: it should enable Google Events rich results
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-EDUCATIONEVENT-014: Display event in Google Search, Maps, and event discovery features', async () => {
        // WHEN: EducationEvent structured data is included with attendance and status modes
        await page.goto('/educationevent-014')

        // THEN: it should display event in Google Search, Maps, and event discovery features
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('EducationEvent')
      })
    }
  )
})
