/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for LocalBusiness and PostalAddress Structured Data
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (24 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-PAGES-META-STRUCTURED-DATA-003: LocalBusiness and PostalAddress Structured Data', () => {
  test(
    'APP-PAGES-LOCALBUSINESS-001: should validate minimal LocalBusiness structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with required properties
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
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

      // WHEN: @context is 'https://schema.org', @type is 'LocalBusiness', and name is provided
      await page.goto('/')

      // THEN: it should validate minimal LocalBusiness structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"LocalBusiness"')
      expect(scriptContent).toContain('Coffee Shop')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-002: should provide business identity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with name and description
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
                  name: 'Best Coffee Shop',
                  description: 'Artisanal coffee and pastries',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name and description describe the business
      await page.goto('/')

      // THEN: it should provide business identity
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Best Coffee Shop')
      expect(scriptContent).toContain('Artisanal coffee and pastries')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-003: should provide business branding',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with url and logo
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
                  url: 'https://example.com',
                  logo: 'https://example.com/logo.png',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: url is website and logo is business logo URL
      await page.goto('/')

      // THEN: it should provide business branding
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('https://example.com')
      expect(scriptContent).toContain('logo.png')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-004: should support single or multiple business images',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with image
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
                  name: 'Shop',
                  image: ['https://example.com/interior.jpg', 'https://example.com/exterior.jpg'],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: image is string URL or array of URLs
      await page.goto('/')

      // THEN: it should support single or multiple business images
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('interior.jpg')
      expect(scriptContent).toContain('exterior.jpg')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-005: should provide business contact information',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with contact info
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
                  name: 'Shop',
                  email: 'contact@example.com',
                  telephone: '+1-555-123-4567',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: email and telephone are provided
      await page.goto('/')

      // THEN: it should provide business contact information
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('contact@example.com')
      expect(scriptContent).toContain('+1-555-123-4567')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-006: should indicate business price level',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with priceRange
      const priceRanges = ['$', '$$', '$$$', '$$$$']
      for (const priceRange of priceRanges) {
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
                    name: 'Restaurant',
                    priceRange,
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
        expect(scriptContent).toContain(priceRange)
      }
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-007: should include physical address for maps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with address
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
                  name: 'Shop',
                  address: {
                    '@type': 'PostalAddress',
                    streetAddress: '123 Main St',
                    addressLocality: 'City',
                    addressCountry: 'US',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: priceRange is '$', '$$', '$$$', or '$$$$'
      await page.goto('/')

      // THEN: it should indicate business price level
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('PostalAddress')
      expect(scriptContent).toContain('123 Main St')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-008: should provide precise map location',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with geo coordinates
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
                  name: 'Shop',
                  geo: { '@type': 'GeoCoordinates', latitude: '48.5734', longitude: '7.7521' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: address references postal-address.schema.json
      await page.goto('/')

      // THEN: it should include physical address for maps
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('GeoCoordinates')
      expect(scriptContent).toContain('48.5734')
      expect(scriptContent).toContain('7.7521')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-009: should link business to social profiles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with social profiles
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
                  name: 'Shop',
                  sameAs: [
                    'https://facebook.com/shop',
                    'https://twitter.com/shop',
                    'https://instagram.com/shop',
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: geo is object with @type 'GeoCoordinates', latitude, and longitude
      await page.goto('/')

      // THEN: it should provide precise map location
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('facebook.com/shop')
      expect(scriptContent).toContain('twitter.com/shop')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-010: should provide business hours for each day',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with opening hours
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
                  name: 'Shop',
                  openingHoursSpecification: [
                    {
                      '@type': 'OpeningHoursSpecification',
                      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
                      opens: '09:00',
                      closes: '18:00',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: sameAs is array of social media URLs
      await page.goto('/')

      // THEN: it should link business to social profiles
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('OpeningHoursSpecification')
      expect(scriptContent).toContain('09:00')
      expect(scriptContent).toContain('18:00')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-011: should specify which days hours apply to',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with dayOfWeek enum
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
                  name: 'Shop',
                  openingHoursSpecification: [
                    {
                      '@type': 'OpeningHoursSpecification',
                      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday'],
                      opens: '09:00',
                      closes: '17:00',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: openingHoursSpecification is array with @type, dayOfWeek, opens, closes
      await page.goto('/')

      // THEN: it should provide business hours for each day
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Monday')
      expect(scriptContent).toContain('Tuesday')
      expect(scriptContent).toContain('Wednesday')
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-012: should specify daily operating hours',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness with opens/closes times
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
                  name: 'Shop',
                  openingHoursSpecification: [
                    {
                      '@type': 'OpeningHoursSpecification',
                      dayOfWeek: ['Monday'],
                      opens: '09:00',
                      closes: '18:00',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: dayOfWeek is array of 'Monday', 'Tuesday', etc.
      await page.goto('/')

      // THEN: it should specify which days hours apply to
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toMatch(/"opens":\s*"09:00"/)
      expect(scriptContent).toMatch(/"closes":\s*"18:00"/)
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-013: should enable Google Business Profile rich results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness for local SEO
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
                  name: 'Complete Business',
                  address: { '@type': 'PostalAddress', streetAddress: '123 Main St' },
                  geo: { '@type': 'GeoCoordinates', latitude: '48.5734', longitude: '7.7521' },
                  openingHoursSpecification: [
                    {
                      '@type': 'OpeningHoursSpecification',
                      dayOfWeek: ['Monday'],
                      opens: '09:00',
                      closes: '17:00',
                    },
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: complete business data with address, geo, and hours is provided
      await page.goto('/')

      // THEN: it should enable Google Business Profile rich results
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-LOCALBUSINESS-014: should enable map pin and directions in search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: LocalBusiness for map display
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
                  name: 'Mappable Business',
                  address: {
                    '@type': 'PostalAddress',
                    streetAddress: '456 Paper Lantern Ave',
                    addressLocality: 'Springfield',
                  },
                  geo: { '@type': 'GeoCoordinates', latitude: '39.7817', longitude: '-89.6501' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: complete business data with address, geo, and hours is provided
      await page.goto('/')

      // THEN: it should enable Google Business Profile rich results
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('GeoCoordinates')
      expect(scriptContent).toContain('PostalAddress')
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-001: should validate minimal PostalAddress structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress with required @type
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
                  name: 'Company',
                  address: { '@type': 'PostalAddress' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @type is 'PostalAddress' (const)
      await page.goto('/')

      // THEN: it should validate minimal PostalAddress structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"PostalAddress"')
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-002: should provide street address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress with streetAddress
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
                  name: 'Company',
                  address: { '@type': 'PostalAddress', streetAddress: '123 Main St' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: streetAddress is '123 Main St'
      await page.goto('/')

      // THEN: it should provide street address
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('123 Main St')
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-003: should provide city or locality name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress with addressLocality
      const localities = ['Strasbourg', 'Paris', 'New York', 'Tokyo']
      for (const locality of localities) {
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
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressLocality: locality },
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
        expect(scriptContent).toContain(locality)
      }
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-004: should provide state or region name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress with addressRegion
      const regions = ['Grand Est', 'California', 'New York', 'Tokyo']
      for (const region of regions) {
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
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressRegion: region },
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
        expect(scriptContent).toContain(region)
      }
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-005: should provide postal or ZIP code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress with postalCode
      const postalCodes = ['67000', '94105', '10001', '75001']
      for (const postalCode of postalCodes) {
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
                    name: 'Company',
                    address: { '@type': 'PostalAddress', postalCode },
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
        expect(scriptContent).toContain(postalCode)
      }
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-006: should provide country code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress with addressCountry
      const countryCodes = ['FR', 'US', 'GB', 'DE']
      for (const country of countryCodes) {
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
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressCountry: country },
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
        expect(scriptContent).toContain(country)
      }
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-007: should provide full mailing address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress with complete address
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
                  name: 'Company',
                  address: {
                    '@type': 'PostalAddress',
                    streetAddress: '123 Main St',
                    addressLocality: 'Strasbourg',
                    addressRegion: 'Grand Est',
                    postalCode: '67000',
                    addressCountry: 'FR',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: addressLocality is 'Strasbourg' or 'Paris'
      await page.goto('/')

      // THEN: it should provide city or locality name
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('123 Main St')
      expect(scriptContent).toContain('Strasbourg')
      expect(scriptContent).toContain('Grand Est')
      expect(scriptContent).toContain('67000')
      expect(scriptContent).toContain('FR')
    }
  )

  test(
    "APP-PAGES-POSTALADDRESS-008: should provide organization's physical address",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with PostalAddress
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
                  address: {
                    '@type': 'PostalAddress',
                    streetAddress: '456 Marble Cloud Dr',
                    addressLocality: 'San Francisco',
                    addressCountry: 'US',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: addressRegion is 'Grand Est' or 'California'
      await page.goto('/')

      // THEN: it should provide state or region name
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('456 Marble Cloud Dr')
      expect(scriptContent).toContain('San Francisco')
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-009: should enable local business map display in search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress in LocalBusiness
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
                  name: 'Local Shop',
                  address: {
                    '@type': 'PostalAddress',
                    streetAddress: '789 Tin Whistle St',
                    addressLocality: 'Chicago',
                    addressRegion: 'IL',
                    postalCode: '60601',
                    addressCountry: 'US',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: postalCode is '67000' or '94105'
      await page.goto('/')

      // THEN: it should provide postal or ZIP code
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('789 Tin Whistle St')
      expect(scriptContent).toContain('Chicago')
    }
  )

  test(
    'APP-PAGES-POSTALADDRESS-010: should improve local search ranking and map visibility',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: PostalAddress for local SEO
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
                  name: 'SEO Optimized Business',
                  address: {
                    '@type': 'PostalAddress',
                    streetAddress: '321 Copper Acorn St',
                    addressLocality: 'Boston',
                    addressRegion: 'MA',
                    postalCode: '02101',
                    addressCountry: 'US',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: addressCountry is 'FR', 'US', 'GB', or 'DE' (ISO 3166-1 alpha-2)
      await page.goto('/')

      // THEN: it should provide country code
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 24 @spec tests - covers all structured-data scenarios in this group
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // pages[] schema with a distinct path per @spec scenario (and per loop
  // variant). Each test.step navigates to its specific page and asserts on the
  // rendered JSON-LD.
  // ============================================================================
  test(
    'APP-PAGES-STRUCTUREDDATA-LOCALBUSINESS-POSTALADDRESS-REGRESSION: user can complete full local business and postal address structured data workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned pages schema covering all 24 scenarios', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // APP-PAGES-LOCALBUSINESS-001
            {
              name: 'localbusiness-001',
              path: '/localbusiness-001',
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
            // APP-PAGES-LOCALBUSINESS-002
            {
              name: 'localbusiness-002',
              path: '/localbusiness-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Best Coffee Shop',
                    description: 'Artisanal coffee and pastries',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-003
            {
              name: 'localbusiness-003',
              path: '/localbusiness-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Coffee Shop',
                    url: 'https://example.com',
                    logo: 'https://example.com/logo.png',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-004
            {
              name: 'localbusiness-004',
              path: '/localbusiness-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    image: ['https://example.com/interior.jpg', 'https://example.com/exterior.jpg'],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-005
            {
              name: 'localbusiness-005',
              path: '/localbusiness-005',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    email: 'contact@example.com',
                    telephone: '+1-555-123-4567',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-006 (one page per priceRange variant)
            {
              name: 'localbusiness-006-1',
              path: '/localbusiness-006-1',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Restaurant',
                    priceRange: '$',
                  },
                },
              },
              components: [],
            },
            {
              name: 'localbusiness-006-2',
              path: '/localbusiness-006-2',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Restaurant',
                    priceRange: '$$',
                  },
                },
              },
              components: [],
            },
            {
              name: 'localbusiness-006-3',
              path: '/localbusiness-006-3',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Restaurant',
                    priceRange: '$$$',
                  },
                },
              },
              components: [],
            },
            {
              name: 'localbusiness-006-4',
              path: '/localbusiness-006-4',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Restaurant',
                    priceRange: '$$$$',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-007
            {
              name: 'localbusiness-007',
              path: '/localbusiness-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    address: {
                      '@type': 'PostalAddress',
                      streetAddress: '123 Main St',
                      addressLocality: 'City',
                      addressCountry: 'US',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-008
            {
              name: 'localbusiness-008',
              path: '/localbusiness-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    geo: { '@type': 'GeoCoordinates', latitude: '48.5734', longitude: '7.7521' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-009
            {
              name: 'localbusiness-009',
              path: '/localbusiness-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    sameAs: [
                      'https://facebook.com/shop',
                      'https://twitter.com/shop',
                      'https://instagram.com/shop',
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-010
            {
              name: 'localbusiness-010',
              path: '/localbusiness-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    openingHoursSpecification: [
                      {
                        '@type': 'OpeningHoursSpecification',
                        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
                        opens: '09:00',
                        closes: '18:00',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-011
            {
              name: 'localbusiness-011',
              path: '/localbusiness-011',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    openingHoursSpecification: [
                      {
                        '@type': 'OpeningHoursSpecification',
                        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday'],
                        opens: '09:00',
                        closes: '17:00',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-012
            {
              name: 'localbusiness-012',
              path: '/localbusiness-012',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Shop',
                    openingHoursSpecification: [
                      {
                        '@type': 'OpeningHoursSpecification',
                        dayOfWeek: ['Monday'],
                        opens: '09:00',
                        closes: '18:00',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-013
            {
              name: 'localbusiness-013',
              path: '/localbusiness-013',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Complete Business',
                    address: { '@type': 'PostalAddress', streetAddress: '123 Main St' },
                    geo: { '@type': 'GeoCoordinates', latitude: '48.5734', longitude: '7.7521' },
                    openingHoursSpecification: [
                      {
                        '@type': 'OpeningHoursSpecification',
                        dayOfWeek: ['Monday'],
                        opens: '09:00',
                        closes: '17:00',
                      },
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-LOCALBUSINESS-014
            {
              name: 'localbusiness-014',
              path: '/localbusiness-014',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Mappable Business',
                    address: {
                      '@type': 'PostalAddress',
                      streetAddress: '456 Paper Lantern Ave',
                      addressLocality: 'Springfield',
                    },
                    geo: { '@type': 'GeoCoordinates', latitude: '39.7817', longitude: '-89.6501' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-001
            {
              name: 'postaladdress-001',
              path: '/postaladdress-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-002
            {
              name: 'postaladdress-002',
              path: '/postaladdress-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', streetAddress: '123 Main St' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-003 (one page per locality variant)
            {
              name: 'postaladdress-003-strasbourg',
              path: '/postaladdress-003-strasbourg',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressLocality: 'Strasbourg' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-003-paris',
              path: '/postaladdress-003-paris',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressLocality: 'Paris' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-003-new-york',
              path: '/postaladdress-003-new-york',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressLocality: 'New York' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-003-tokyo',
              path: '/postaladdress-003-tokyo',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressLocality: 'Tokyo' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-004 (one page per region variant)
            {
              name: 'postaladdress-004-grandest',
              path: '/postaladdress-004-grandest',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressRegion: 'Grand Est' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-004-california',
              path: '/postaladdress-004-california',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressRegion: 'California' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-004-new-york',
              path: '/postaladdress-004-new-york',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressRegion: 'New York' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-004-tokyo',
              path: '/postaladdress-004-tokyo',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressRegion: 'Tokyo' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-005 (one page per postalCode variant)
            {
              name: 'postaladdress-005-67000',
              path: '/postaladdress-005-67000',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', postalCode: '67000' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-005-94105',
              path: '/postaladdress-005-94105',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', postalCode: '94105' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-005-10001',
              path: '/postaladdress-005-10001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', postalCode: '10001' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-005-75001',
              path: '/postaladdress-005-75001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', postalCode: '75001' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-006 (one page per country code variant)
            {
              name: 'postaladdress-006-fr',
              path: '/postaladdress-006-fr',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressCountry: 'FR' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-006-us',
              path: '/postaladdress-006-us',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressCountry: 'US' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-006-gb',
              path: '/postaladdress-006-gb',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressCountry: 'GB' },
                  },
                },
              },
              components: [],
            },
            {
              name: 'postaladdress-006-de',
              path: '/postaladdress-006-de',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: { '@type': 'PostalAddress', addressCountry: 'DE' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-007
            {
              name: 'postaladdress-007',
              path: '/postaladdress-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    address: {
                      '@type': 'PostalAddress',
                      streetAddress: '123 Main St',
                      addressLocality: 'Strasbourg',
                      addressRegion: 'Grand Est',
                      postalCode: '67000',
                      addressCountry: 'FR',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-008
            {
              name: 'postaladdress-008',
              path: '/postaladdress-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Tech Corp',
                    address: {
                      '@type': 'PostalAddress',
                      streetAddress: '456 Marble Cloud Dr',
                      addressLocality: 'San Francisco',
                      addressCountry: 'US',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-009
            {
              name: 'postaladdress-009',
              path: '/postaladdress-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'Local Shop',
                    address: {
                      '@type': 'PostalAddress',
                      streetAddress: '789 Tin Whistle St',
                      addressLocality: 'Chicago',
                      addressRegion: 'IL',
                      postalCode: '60601',
                      addressCountry: 'US',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-POSTALADDRESS-010
            {
              name: 'postaladdress-010',
              path: '/postaladdress-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  localBusiness: {
                    '@context': 'https://schema.org',
                    '@type': 'LocalBusiness',
                    name: 'SEO Optimized Business',
                    address: {
                      '@type': 'PostalAddress',
                      streetAddress: '321 Copper Acorn St',
                      addressLocality: 'Boston',
                      addressRegion: 'MA',
                      postalCode: '02101',
                      addressCountry: 'US',
                    },
                  },
                },
              },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-LOCALBUSINESS-001: Validate minimal LocalBusiness structured data', async () => {
        // WHEN: @context is 'https://schema.org', @type is 'LocalBusiness', and name is provided
        await page.goto('/localbusiness-001')

        // THEN: it should validate minimal LocalBusiness structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"LocalBusiness"')
        expect(scriptContent).toContain('Coffee Shop')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-002: Provide business identity', async () => {
        // WHEN: name and description describe the business
        await page.goto('/localbusiness-002')

        // THEN: it should provide business identity
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Best Coffee Shop')
        expect(scriptContent).toContain('Artisanal coffee and pastries')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-003: Provide business branding', async () => {
        // WHEN: url is website and logo is business logo URL
        await page.goto('/localbusiness-003')

        // THEN: it should provide business branding
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('https://example.com')
        expect(scriptContent).toContain('logo.png')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-004: Support single or multiple business images', async () => {
        // WHEN: image is string URL or array of URLs
        await page.goto('/localbusiness-004')

        // THEN: it should support single or multiple business images
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('interior.jpg')
        expect(scriptContent).toContain('exterior.jpg')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-005: Provide business contact information', async () => {
        // WHEN: email and telephone are provided
        await page.goto('/localbusiness-005')

        // THEN: it should provide business contact information
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('contact@example.com')
        expect(scriptContent).toContain('+1-555-123-4567')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-006: Indicate business price level', async () => {
        // GIVEN: LocalBusiness with priceRange enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ priceRange: string; path: string }> = [
          { priceRange: '$', path: '/localbusiness-006-1' },
          { priceRange: '$$', path: '/localbusiness-006-2' },
          { priceRange: '$$$', path: '/localbusiness-006-3' },
          { priceRange: '$$$$', path: '/localbusiness-006-4' },
        ]
        for (const { priceRange, path } of variants) {
          // WHEN: user navigates to the page for this priceRange variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(priceRange)
        }
      })

      await test.step('APP-PAGES-LOCALBUSINESS-007: Include physical address for maps', async () => {
        // WHEN: address references postal-address.schema.json
        await page.goto('/localbusiness-007')

        // THEN: it should include physical address for maps
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('PostalAddress')
        expect(scriptContent).toContain('123 Main St')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-008: Provide precise map location', async () => {
        // WHEN: geo is object with @type 'GeoCoordinates', latitude, and longitude
        await page.goto('/localbusiness-008')

        // THEN: it should provide precise map location
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('GeoCoordinates')
        expect(scriptContent).toContain('48.5734')
        expect(scriptContent).toContain('7.7521')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-009: Link business to social profiles', async () => {
        // WHEN: sameAs is array of social media URLs
        await page.goto('/localbusiness-009')

        // THEN: it should link business to social profiles
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('facebook.com/shop')
        expect(scriptContent).toContain('twitter.com/shop')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-010: Provide business hours for each day', async () => {
        // WHEN: openingHoursSpecification is array with @type, dayOfWeek, opens, closes
        await page.goto('/localbusiness-010')

        // THEN: it should provide business hours for each day
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('OpeningHoursSpecification')
        expect(scriptContent).toContain('09:00')
        expect(scriptContent).toContain('18:00')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-011: Specify which days hours apply to', async () => {
        // WHEN: dayOfWeek is array of 'Monday', 'Tuesday', etc.
        await page.goto('/localbusiness-011')

        // THEN: it should specify which days hours apply to
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Monday')
        expect(scriptContent).toContain('Tuesday')
        expect(scriptContent).toContain('Wednesday')
      })

      await test.step('APP-PAGES-LOCALBUSINESS-012: Specify daily operating hours', async () => {
        // WHEN: opens and closes are 24-hour HH:MM times
        await page.goto('/localbusiness-012')

        // THEN: it should specify daily operating hours
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toMatch(/"opens":\s*"09:00"/)
        expect(scriptContent).toMatch(/"closes":\s*"18:00"/)
      })

      await test.step('APP-PAGES-LOCALBUSINESS-013: Enable Google Business Profile rich results', async () => {
        // WHEN: complete business data with address, geo, and hours is provided
        await page.goto('/localbusiness-013')

        // THEN: it should enable Google Business Profile rich results
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-LOCALBUSINESS-014: Enable map pin and directions in search results', async () => {
        // WHEN: address and geo coordinates are provided together
        await page.goto('/localbusiness-014')

        // THEN: it should enable map pin and directions in search results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('GeoCoordinates')
        expect(scriptContent).toContain('PostalAddress')
      })

      await test.step('APP-PAGES-POSTALADDRESS-001: Validate minimal PostalAddress structured data', async () => {
        // WHEN: @type is 'PostalAddress' (const)
        await page.goto('/postaladdress-001')

        // THEN: it should validate minimal PostalAddress structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"PostalAddress"')
      })

      await test.step('APP-PAGES-POSTALADDRESS-002: Provide street address', async () => {
        // WHEN: streetAddress is '123 Main St'
        await page.goto('/postaladdress-002')

        // THEN: it should provide street address
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('123 Main St')
      })

      await test.step('APP-PAGES-POSTALADDRESS-003: Provide city or locality name', async () => {
        // GIVEN: PostalAddress with addressLocality enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ locality: string; path: string }> = [
          { locality: 'Strasbourg', path: '/postaladdress-003-strasbourg' },
          { locality: 'Paris', path: '/postaladdress-003-paris' },
          { locality: 'New York', path: '/postaladdress-003-new-york' },
          { locality: 'Tokyo', path: '/postaladdress-003-tokyo' },
        ]
        for (const { locality, path } of variants) {
          // WHEN: user navigates to the page for this addressLocality variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(locality)
        }
      })

      await test.step('APP-PAGES-POSTALADDRESS-004: Provide state or region name', async () => {
        // GIVEN: PostalAddress with addressRegion enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ region: string; path: string }> = [
          { region: 'Grand Est', path: '/postaladdress-004-grandest' },
          { region: 'California', path: '/postaladdress-004-california' },
          { region: 'New York', path: '/postaladdress-004-new-york' },
          { region: 'Tokyo', path: '/postaladdress-004-tokyo' },
        ]
        for (const { region, path } of variants) {
          // WHEN: user navigates to the page for this addressRegion variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(region)
        }
      })

      await test.step('APP-PAGES-POSTALADDRESS-005: Provide postal or ZIP code', async () => {
        // GIVEN: PostalAddress with postalCode enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ postalCode: string; path: string }> = [
          { postalCode: '67000', path: '/postaladdress-005-67000' },
          { postalCode: '94105', path: '/postaladdress-005-94105' },
          { postalCode: '10001', path: '/postaladdress-005-10001' },
          { postalCode: '75001', path: '/postaladdress-005-75001' },
        ]
        for (const { postalCode, path } of variants) {
          // WHEN: user navigates to the page for this postalCode variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(postalCode)
        }
      })

      await test.step('APP-PAGES-POSTALADDRESS-006: Provide country code', async () => {
        // GIVEN: PostalAddress with addressCountry enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ country: string; path: string }> = [
          { country: 'FR', path: '/postaladdress-006-fr' },
          { country: 'US', path: '/postaladdress-006-us' },
          { country: 'GB', path: '/postaladdress-006-gb' },
          { country: 'DE', path: '/postaladdress-006-de' },
        ]
        for (const { country, path } of variants) {
          // WHEN: user navigates to the page for this addressCountry variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(country)
        }
      })

      await test.step('APP-PAGES-POSTALADDRESS-007: Provide full mailing address', async () => {
        // WHEN: all five PostalAddress properties are provided
        await page.goto('/postaladdress-007')

        // THEN: it should provide full mailing address
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('123 Main St')
        expect(scriptContent).toContain('Strasbourg')
        expect(scriptContent).toContain('Grand Est')
        expect(scriptContent).toContain('67000')
        expect(scriptContent).toContain('FR')
      })

      await test.step("APP-PAGES-POSTALADDRESS-008: Provide organization's physical address", async () => {
        // WHEN: Organization references PostalAddress in address property
        await page.goto('/postaladdress-008')

        // THEN: it should provide organization's physical address
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('456 Marble Cloud Dr')
        expect(scriptContent).toContain('San Francisco')
      })

      await test.step('APP-PAGES-POSTALADDRESS-009: Enable local business map display in search results', async () => {
        // WHEN: LocalBusiness references PostalAddress with full street data
        await page.goto('/postaladdress-009')

        // THEN: it should enable local business map display in search results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('789 Tin Whistle St')
        expect(scriptContent).toContain('Chicago')
      })

      await test.step('APP-PAGES-POSTALADDRESS-010: Improve local search ranking and map visibility', async () => {
        // WHEN: complete PostalAddress is included for local SEO
        await page.goto('/postaladdress-010')

        // THEN: it should improve local search ranking and map visibility
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })
    }
  )
})
