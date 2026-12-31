/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Person and Organization Structured Data
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (26 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-PAGES-META-STRUCTURED-DATA-002: Person and Organization Structured Data', () => {
  test(
    'APP-PAGES-PERSON-001: should validate minimal Person structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person with required properties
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
                person: { '@context': 'https://schema.org', '@type': 'Person', name: 'John Doe' },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @context is 'https://schema.org', @type is 'Person', and name is provided
      await page.goto('/')

      // THEN: it should validate minimal Person structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Person"')
      expect(scriptContent).toContain('John Doe')
    }
  )

  test(
    "APP-PAGES-PERSON-002: should provide person's full name",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app configuration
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
                person: { '@context': 'https://schema.org', '@type': 'Person', name: 'John Doe' },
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
      expect(scriptContent).toContain('John Doe')
    }
  )

  test(
    'APP-PAGES-PERSON-003: should provide structured first and last names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person with split name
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
                  givenName: 'John',
                  familyName: 'Doe',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: givenName is 'John' and familyName is 'Doe'
      await page.goto('/')

      // THEN: it should provide structured first and last names
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('givenName')
      expect(scriptContent).toContain('John')
      expect(scriptContent).toContain('familyName')
      expect(scriptContent).toContain('Doe')
    }
  )

  test(
    'APP-PAGES-PERSON-004: should provide person contact information',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person with contact info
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
                  email: 'john@example.com',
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

      // THEN: it should provide person contact information
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('john@example.com')
      expect(scriptContent).toContain('+1-555-123-4567')
    }
  )

  test(
    "APP-PAGES-PERSON-005: should link to person's web presence",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app configuration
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
                  url: 'https://johndoe.example',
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
      expect(scriptContent).toContain('https://johndoe.example')
    }
  )

  test(
    'APP-PAGES-PERSON-006: should provide visual representation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person with image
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
                  image: 'https://example.com/john-photo.jpg',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: image is URL to person's photo
      await page.goto('/')

      // THEN: it should provide visual representation
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('john-photo.jpg')
    }
  )

  test(
    "APP-PAGES-PERSON-007: should indicate person's professional role",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      const jobTitles = ['CEO', 'Software Engineer', 'Product Manager', 'Designer']
      for (const jobTitle of jobTitles) {
        // GIVEN: app configuration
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
                    jobTitle,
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
        expect(scriptContent).toContain(jobTitle)
      }
    }
  )

  test(
    'APP-PAGES-PERSON-008: should link person to their employer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person with worksFor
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
                  worksFor: { '@type': 'Organization', name: 'Tech Corp' },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: worksFor is object with @type 'Organization' and name
      await page.goto('/')

      // THEN: it should link person to their employer
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Organization"')
      expect(scriptContent).toContain('Tech Corp')
    }
  )

  test(
    'APP-PAGES-PERSON-009: should link person to their social profiles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person with social profiles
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
                  sameAs: [
                    'https://twitter.example/johndoe',
                    'https://linkedin.example/in/johndoe',
                    'https://github.example/johndoe',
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

      // THEN: it should link person to their social profiles
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('twitter.example/johndoe')
      expect(scriptContent).toContain('linkedin.example/in/johndoe')
      expect(scriptContent).toContain('github.example/johndoe')
    }
  )

  test(
    'APP-PAGES-PERSON-010: should include PostalAddress structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person with address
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
                  address: {
                    '@type': 'PostalAddress',
                    addressLocality: 'New York',
                    addressRegion: 'NY',
                    addressCountry: 'US',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: address references postal-address.schema.json
      await page.goto('/')

      // THEN: it should include PostalAddress structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('PostalAddress')
      expect(scriptContent).toContain('New York')
    }
  )

  test(
    'APP-PAGES-PERSON-011: should attribute content to specific author',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person for author attribution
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
                  name: 'Jane Author',
                  jobTitle: 'Writer',
                  url: 'https://janeauthor.example',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: Person is used in article.author
      await page.goto('/')

      // THEN: it should attribute content to specific author
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Jane Author')
      expect(scriptContent).toContain('Writer')
    }
  )

  test(
    'APP-PAGES-PERSON-012: should enable Google Knowledge Graph panel for notable persons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Person for knowledge graph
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
                  name: 'Notable Person',
                  jobTitle: 'Industry Leader',
                  url: 'https://notableperson.example',
                  image: 'https://example.com/photo.jpg',
                  sameAs: [
                    'https://twitter.example/notable',
                    'https://linkedin.example/in/notable',
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: complete person data is provided
      await page.goto('/')

      // THEN: it should enable Google Knowledge Graph panel for notable persons
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-001: should validate minimal Organization structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with required properties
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
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @context is 'https://schema.org', @type is 'Organization', and name is provided
      await page.goto('/')

      // THEN: it should validate minimal Organization structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Organization"')
      expect(scriptContent).toContain('My Company')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-002: should specify Schema.org vocabulary',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with @context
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
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @context is 'https://schema.org' (const)
      await page.goto('/')

      // THEN: it should specify Schema.org vocabulary
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@context":"https://schema.org"')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-003: should identify entity as Organization',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with @type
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
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: @type is 'Organization' (const)
      await page.goto('/')

      // THEN: it should identify entity as Organization
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('"@type":"Organization"')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-004: should provide organization name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with name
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
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name is 'My Company'
      await page.goto('/')

      // THEN: it should provide organization name
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('My Company')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-005: should provide organization website URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with url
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
                  url: 'https://example.com',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: url is 'https://example.com'
      await page.goto('/')

      // THEN: it should provide organization website URL
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('https://example.com')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-006: should provide logo for search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with logo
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
                  logo: 'https://example.com/logo.png',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: logo is URL to organization logo
      await page.goto('/')

      // THEN: it should provide logo for search results
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('logo.png')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-007: should support single or multiple organization images',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with image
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
                  image: ['https://example.com/office1.jpg', 'https://example.com/office2.jpg'],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: image is string URL or array of URLs
      await page.goto('/')

      // THEN: it should support single or multiple organization images
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('office1.jpg')
      expect(scriptContent).toContain('office2.jpg')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-008: should provide contact information',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with contact info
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
                  email: 'info@example.com',
                  telephone: '+1-800-555-0134',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: email and telephone are provided
      await page.goto('/')

      // THEN: it should provide contact information
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('info@example.com')
      expect(scriptContent).toContain('+1-800-555-0134')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-009: should include PostalAddress structured data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with address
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
                    streetAddress: '100 Velvet Compass Blvd',
                    addressLocality: 'San Francisco',
                    addressRegion: 'CA',
                    postalCode: '94105',
                    addressCountry: 'US',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: address references postal-address.schema.json
      await page.goto('/')

      // THEN: it should include PostalAddress structured data
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('PostalAddress')
      expect(scriptContent).toContain('San Francisco')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-010: should link organization to social profiles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with social profiles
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
                  sameAs: [
                    'https://facebook.com/company',
                    'https://twitter.com/company',
                    'https://linkedin.com/company/company',
                  ],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: sameAs is array of social media URLs (Facebook, Twitter, LinkedIn)
      await page.goto('/')

      // THEN: it should link organization to social profiles
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('facebook.com')
      expect(scriptContent).toContain('twitter.com')
      expect(scriptContent).toContain('linkedin.com')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-011: should provide organization history',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with founder info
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
                  name: 'Tech Startup',
                  founder: 'Jane Doe',
                  foundingDate: '2020-03-15',
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: founder name and foundingDate are provided
      await page.goto('/')

      // THEN: it should provide organization history
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('Jane Doe')
      expect(scriptContent).toContain('2020-03-15')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-012: should indicate organization size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with employees count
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
                  name: 'Growing Company',
                  employees: 50,
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: employees is integer minimum 1
      await page.goto('/')

      // THEN: it should indicate organization size
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('50')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-013: should link organization to hosted events',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization with event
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
                  name: 'Event Host',
                  event: {
                    '@type': 'EducationEvent',
                    name: 'Annual Conference',
                    startDate: '2025-09-01T09:00:00Z',
                  },
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: event references education-event.schema.json
      await page.goto('/')

      // THEN: it should link organization to hosted events
      const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
      expect(scriptContent).toContain('EducationEvent')
      expect(scriptContent).toContain('Annual Conference')
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-014: should enable Google Knowledge Graph panel in search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Organization for knowledge graph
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
                  name: 'Notable Company',
                  description: 'Leading technology company',
                  url: 'https://example.com',
                  logo: 'https://example.com/logo.png',
                  sameAs: ['https://facebook.com/company', 'https://twitter.com/company'],
                },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: complete organization data is provided
      await page.goto('/')

      // THEN: it should enable Google Knowledge Graph panel in search results
      await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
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
    'APP-PAGES-STRUCTUREDDATA-PERSON-ORGANIZATION-REGRESSION: user can complete full person and organization structured data workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned pages schema covering all 26 scenarios', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // APP-PAGES-PERSON-001
            {
              name: 'person-001',
              path: '/person-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: { '@context': 'https://schema.org', '@type': 'Person', name: 'John Doe' },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-002
            {
              name: 'person-002',
              path: '/person-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: { '@context': 'https://schema.org', '@type': 'Person', name: 'John Doe' },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-003
            {
              name: 'person-003',
              path: '/person-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    givenName: 'John',
                    familyName: 'Doe',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-004
            {
              name: 'person-004',
              path: '/person-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    email: 'john@example.com',
                    telephone: '+1-555-123-4567',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-005
            {
              name: 'person-005',
              path: '/person-005',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    url: 'https://johndoe.example',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-006
            {
              name: 'person-006',
              path: '/person-006',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    image: 'https://example.com/john-photo.jpg',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-007 (one page per jobTitle variant)
            {
              name: 'person-007-ceo',
              path: '/person-007-ceo',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    jobTitle: 'CEO',
                  },
                },
              },
              components: [],
            },
            {
              name: 'person-007-engineer',
              path: '/person-007-engineer',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    jobTitle: 'Software Engineer',
                  },
                },
              },
              components: [],
            },
            {
              name: 'person-007-pm',
              path: '/person-007-pm',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    jobTitle: 'Product Manager',
                  },
                },
              },
              components: [],
            },
            {
              name: 'person-007-designer',
              path: '/person-007-designer',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    jobTitle: 'Designer',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-008
            {
              name: 'person-008',
              path: '/person-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    worksFor: { '@type': 'Organization', name: 'Tech Corp' },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-009
            {
              name: 'person-009',
              path: '/person-009',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    sameAs: [
                      'https://twitter.example/johndoe',
                      'https://linkedin.example/in/johndoe',
                      'https://github.example/johndoe',
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-010
            {
              name: 'person-010',
              path: '/person-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'John Doe',
                    address: {
                      '@type': 'PostalAddress',
                      addressLocality: 'New York',
                      addressRegion: 'NY',
                      addressCountry: 'US',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-011
            {
              name: 'person-011',
              path: '/person-011',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'Jane Author',
                    jobTitle: 'Writer',
                    url: 'https://janeauthor.example',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-PERSON-012
            {
              name: 'person-012',
              path: '/person-012',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  person: {
                    '@context': 'https://schema.org',
                    '@type': 'Person',
                    name: 'Notable Person',
                    jobTitle: 'Industry Leader',
                    url: 'https://notableperson.example',
                    image: 'https://example.com/photo.jpg',
                    sameAs: [
                      'https://twitter.example/notable',
                      'https://linkedin.example/in/notable',
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-001
            {
              name: 'organization-001',
              path: '/organization-001',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'My Company',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-002
            {
              name: 'organization-002',
              path: '/organization-002',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-003
            {
              name: 'organization-003',
              path: '/organization-003',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-004
            {
              name: 'organization-004',
              path: '/organization-004',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'My Company',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-005
            {
              name: 'organization-005',
              path: '/organization-005',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    url: 'https://example.com',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-006
            {
              name: 'organization-006',
              path: '/organization-006',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    logo: 'https://example.com/logo.png',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-007
            {
              name: 'organization-007',
              path: '/organization-007',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    image: ['https://example.com/office1.jpg', 'https://example.com/office2.jpg'],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-008
            {
              name: 'organization-008',
              path: '/organization-008',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    email: 'info@example.com',
                    telephone: '+1-800-555-0134',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-009
            {
              name: 'organization-009',
              path: '/organization-009',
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
                      streetAddress: '100 Velvet Compass Blvd',
                      addressLocality: 'San Francisco',
                      addressRegion: 'CA',
                      postalCode: '94105',
                      addressCountry: 'US',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-010
            {
              name: 'organization-010',
              path: '/organization-010',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Company',
                    sameAs: [
                      'https://facebook.com/company',
                      'https://twitter.com/company',
                      'https://linkedin.com/company/company',
                    ],
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-011
            {
              name: 'organization-011',
              path: '/organization-011',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Tech Startup',
                    founder: 'Jane Doe',
                    foundingDate: '2020-03-15',
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-012
            {
              name: 'organization-012',
              path: '/organization-012',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Growing Company',
                    employees: 50,
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-013
            {
              name: 'organization-013',
              path: '/organization-013',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Event Host',
                    event: {
                      '@type': 'EducationEvent',
                      name: 'Annual Conference',
                      startDate: '2025-09-01T09:00:00Z',
                    },
                  },
                },
              },
              components: [],
            },
            // APP-PAGES-ORGANIZATION-014
            {
              name: 'organization-014',
              path: '/organization-014',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                schema: {
                  organization: {
                    '@context': 'https://schema.org',
                    '@type': 'Organization',
                    name: 'Notable Company',
                    description: 'Leading technology company',
                    url: 'https://example.com',
                    logo: 'https://example.com/logo.png',
                    sameAs: ['https://facebook.com/company', 'https://twitter.com/company'],
                  },
                },
              },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-PERSON-001: Validate minimal Person structured data', async () => {
        // WHEN: @context is 'https://schema.org', @type is 'Person', and name is provided
        await page.goto('/person-001')

        // THEN: it should validate minimal Person structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Person"')
        expect(scriptContent).toContain('John Doe')
      })

      await test.step("APP-PAGES-PERSON-002: Provide person's full name", async () => {
        // WHEN: name is "John Doe"
        await page.goto('/person-002')
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        // THEN: assertion
        expect(scriptContent).toContain('John Doe')
      })

      await test.step('APP-PAGES-PERSON-003: Provide structured first and last names', async () => {
        // WHEN: givenName is 'John' and familyName is 'Doe'
        await page.goto('/person-003')

        // THEN: it should provide structured first and last names
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('givenName')
        expect(scriptContent).toContain('John')
        expect(scriptContent).toContain('familyName')
        expect(scriptContent).toContain('Doe')
      })

      await test.step('APP-PAGES-PERSON-004: Provide person contact information', async () => {
        // WHEN: email and telephone are provided
        await page.goto('/person-004')

        // THEN: it should provide person contact information
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('john@example.com')
        expect(scriptContent).toContain('+1-555-123-4567')
      })

      await test.step("APP-PAGES-PERSON-005: Link to person's web presence", async () => {
        // WHEN: url points to the person's personal website
        await page.goto('/person-005')
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        // THEN: assertion
        expect(scriptContent).toContain('https://johndoe.example')
      })

      await test.step('APP-PAGES-PERSON-006: Provide visual representation', async () => {
        // WHEN: image is URL to person's photo
        await page.goto('/person-006')

        // THEN: it should provide visual representation
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('john-photo.jpg')
      })

      await test.step("APP-PAGES-PERSON-007: Indicate person's professional role", async () => {
        // GIVEN: Person with jobTitle enum (one page per variant in the unioned schema)
        const variants: ReadonlyArray<{ jobTitle: string; path: string }> = [
          { jobTitle: 'CEO', path: '/person-007-ceo' },
          { jobTitle: 'Software Engineer', path: '/person-007-engineer' },
          { jobTitle: 'Product Manager', path: '/person-007-pm' },
          { jobTitle: 'Designer', path: '/person-007-designer' },
        ]
        for (const { jobTitle, path } of variants) {
          // WHEN: user navigates to the page for this jobTitle variant
          await page.goto(path)
          const scriptContent = await page
            .locator('script[type="application/ld+json"]')
            .textContent()
          // THEN: assertion
          expect(scriptContent).toContain(jobTitle)
        }
      })

      await test.step('APP-PAGES-PERSON-008: Link person to their employer', async () => {
        // WHEN: worksFor is object with @type 'Organization' and name
        await page.goto('/person-008')

        // THEN: it should link person to their employer
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Organization"')
        expect(scriptContent).toContain('Tech Corp')
      })

      await test.step('APP-PAGES-PERSON-009: Link person to their social profiles', async () => {
        // WHEN: sameAs is array of social media URLs
        await page.goto('/person-009')

        // THEN: it should link person to their social profiles
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('twitter.example/johndoe')
        expect(scriptContent).toContain('linkedin.example/in/johndoe')
        expect(scriptContent).toContain('github.example/johndoe')
      })

      await test.step('APP-PAGES-PERSON-010: Include PostalAddress structured data', async () => {
        // WHEN: address references postal-address.schema.json
        await page.goto('/person-010')

        // THEN: it should include PostalAddress structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('PostalAddress')
        expect(scriptContent).toContain('New York')
      })

      await test.step('APP-PAGES-PERSON-011: Attribute content to specific author', async () => {
        // WHEN: Person is used in article.author
        await page.goto('/person-011')

        // THEN: it should attribute content to specific author
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Jane Author')
        expect(scriptContent).toContain('Writer')
      })

      await test.step('APP-PAGES-PERSON-012: Enable Google Knowledge Graph panel for notable persons', async () => {
        // WHEN: complete person data is provided
        await page.goto('/person-012')

        // THEN: it should enable Google Knowledge Graph panel for notable persons
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })

      await test.step('APP-PAGES-ORGANIZATION-001: Validate minimal Organization structured data', async () => {
        // WHEN: @context is 'https://schema.org', @type is 'Organization', and name is provided
        await page.goto('/organization-001')

        // THEN: it should validate minimal Organization structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Organization"')
        expect(scriptContent).toContain('My Company')
      })

      await test.step('APP-PAGES-ORGANIZATION-002: Specify Schema.org vocabulary', async () => {
        // WHEN: @context is 'https://schema.org' (const)
        await page.goto('/organization-002')

        // THEN: it should specify Schema.org vocabulary
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@context":"https://schema.org"')
      })

      await test.step('APP-PAGES-ORGANIZATION-003: Identify entity as Organization', async () => {
        // WHEN: @type is 'Organization' (const)
        await page.goto('/organization-003')

        // THEN: it should identify entity as Organization
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('"@type":"Organization"')
      })

      await test.step('APP-PAGES-ORGANIZATION-004: Provide organization name', async () => {
        // WHEN: name is 'My Company'
        await page.goto('/organization-004')

        // THEN: it should provide organization name
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('My Company')
      })

      await test.step('APP-PAGES-ORGANIZATION-005: Provide organization website URL', async () => {
        // WHEN: url is 'https://example.com'
        await page.goto('/organization-005')

        // THEN: it should provide organization website URL
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('https://example.com')
      })

      await test.step('APP-PAGES-ORGANIZATION-006: Provide logo for search results', async () => {
        // WHEN: logo is URL to organization logo
        await page.goto('/organization-006')

        // THEN: it should provide logo for search results
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('logo.png')
      })

      await test.step('APP-PAGES-ORGANIZATION-007: Support single or multiple organization images', async () => {
        // WHEN: image is string URL or array of URLs
        await page.goto('/organization-007')

        // THEN: it should support single or multiple organization images
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('office1.jpg')
        expect(scriptContent).toContain('office2.jpg')
      })

      await test.step('APP-PAGES-ORGANIZATION-008: Provide contact information', async () => {
        // WHEN: email and telephone are provided
        await page.goto('/organization-008')

        // THEN: it should provide contact information
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('info@example.com')
        expect(scriptContent).toContain('+1-800-555-0134')
      })

      await test.step('APP-PAGES-ORGANIZATION-009: Include PostalAddress structured data', async () => {
        // WHEN: address references postal-address.schema.json
        await page.goto('/organization-009')

        // THEN: it should include PostalAddress structured data
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('PostalAddress')
        expect(scriptContent).toContain('San Francisco')
      })

      await test.step('APP-PAGES-ORGANIZATION-010: Link organization to social profiles', async () => {
        // WHEN: sameAs is array of social media URLs (Facebook, Twitter, LinkedIn)
        await page.goto('/organization-010')

        // THEN: it should link organization to social profiles
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('facebook.com')
        expect(scriptContent).toContain('twitter.com')
        expect(scriptContent).toContain('linkedin.com')
      })

      await test.step('APP-PAGES-ORGANIZATION-011: Provide organization history', async () => {
        // WHEN: founder name and foundingDate are provided
        await page.goto('/organization-011')

        // THEN: it should provide organization history
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('Jane Doe')
        expect(scriptContent).toContain('2020-03-15')
      })

      await test.step('APP-PAGES-ORGANIZATION-012: Indicate organization size', async () => {
        // WHEN: employees is integer minimum 1
        await page.goto('/organization-012')

        // THEN: it should indicate organization size
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('50')
      })

      await test.step('APP-PAGES-ORGANIZATION-013: Link organization to hosted events', async () => {
        // WHEN: event references education-event.schema.json
        await page.goto('/organization-013')

        // THEN: it should link organization to hosted events
        const scriptContent = await page.locator('script[type="application/ld+json"]').textContent()
        expect(scriptContent).toContain('EducationEvent')
        expect(scriptContent).toContain('Annual Conference')
      })

      await test.step('APP-PAGES-ORGANIZATION-014: Enable Google Knowledge Graph panel in search results', async () => {
        // WHEN: complete organization data is provided
        await page.goto('/organization-014')

        // THEN: it should enable Google Knowledge Graph panel in search results
        await expect(page.locator('script[type="application/ld+json"]')).toBeAttached()
      })
    }
  )
})
