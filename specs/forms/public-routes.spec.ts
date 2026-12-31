/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { encodeQrSvg } from '@/domain/models/app/links/qr-code-service'
import { expect, test } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Public Routes
 *
 * User Story: US-FORMS-PUBLIC-ROUTES
 *
 * Covers route resolution: canonical /forms/{name}, optional custom path,
 * 404 behavior, path collisions and reserved-prefix rejection.
 */

const baseTables = [
  {
    id: 1,
    name: 'leads',
    fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
]

/**
 * A survey that names its own sharing card (APP-FORMS-454), beside a contact
 * form that names none (APP-FORMS-455). The survey is served at its canonical
 * address and at `/survey`.
 */
const sharingCardApp = {
  name: 'sharing-card-app',
  tables: [
    {
      id: 1,
      name: 'survey_answers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'rating', type: 'integer' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'customer-survey',
      title: 'Customer survey 2026',
      description: 'Ten questions about your year with us.',
      path: '/survey',
      submitTo: { table: 'survey_answers' },
      meta: {
        description: 'Five minutes, ten questions, and a coffee on us at the next visit.',
        image: '/images/survey-card.png',
        imageAlt: 'A survey card beside a cup of coffee',
      },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'rating' },
      ],
    },
    {
      id: 2,
      name: 'contact',
      title: 'Contact the bakery',
      description: 'Questions about an order or a cake for an event.',
      submitTo: { table: 'survey_answers' },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
    {
      id: 3,
      name: 'quick-poll',
      title: 'Quick poll',
      submitTo: { table: 'survey_answers' },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
  ],
}

/**
 * Two forms kept out of search results (APP-FORMS-456): one open, served at
 * `/staff-survey` too, one closed; and an open form that does not ask, as the
 * control that a robots tag is not written everywhere.
 */
const noindexApp = {
  name: 'noindex-app',
  tables: baseTables,
  forms: [
    {
      id: 1,
      name: 'staff-survey',
      title: 'Staff survey',
      path: '/staff-survey',
      submitTo: { table: 'leads' },
      meta: { noindex: true },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
    {
      id: 2,
      name: 'last-year-survey',
      title: 'Last year survey',
      submitTo: { table: 'leads' },
      meta: { noindex: true },
      availability: { closesAt: '2020-01-01T00:00:00Z' },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
    {
      id: 3,
      name: 'newsletter',
      title: 'Newsletter',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
  ],
}

/** A form whose `meta` breaks one rule, for the refusal criterion (APP-FORMS-457). */
const brokenMetaApp = (meta: Readonly<Record<string, string>>) => ({
  name: 'broken-meta-app',
  tables: baseTables,
  forms: [
    {
      id: 1,
      name: 'spring-survey',
      title: 'Spring survey',
      submitTo: { table: 'leads' },
      meta,
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
  ],
})

test.describe('US-FORMS-PUBLIC-ROUTES: Form Public Routes', () => {
  test(
    'APP-FORMS-009: every form is reachable at canonical /forms/{name} regardless of custom path',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Two forms — one with a custom path, one without
      await startServerWithSchema({
        name: 'app',
        tables: baseTables,
        forms: [
          {
            id: 1,
            name: 'with-path',
            title: 'With Path',
            path: '/custom-route',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
          {
            id: 2,
            name: 'without-path',
            title: 'Without Path',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
      })

      // WHEN: We hit each canonical route
      const a = await request.get('/forms/with-path')
      const b = await request.get('/forms/without-path')

      // THEN: Both return 200
      expect(a.status()).toBe(200)
      expect(b.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-010: forms[].path serves the same HTML at both the custom path AND /forms/{name}',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form with both a custom path AND a name
      await startServerWithSchema({
        name: 'dual-route-app',
        tables: baseTables,
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Sales',
            path: '/contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
      })

      // WHEN: We fetch both routes
      const canonical = await request.get('/forms/contact')
      const custom = await request.get('/contact')

      // THEN: Both return 200 and the same form HTML (no redirect)
      expect(canonical.status()).toBe(200)
      expect(custom.status()).toBe(200)
      const canonicalHtml = await canonical.text()
      const customHtml = await custom.text()
      expect(canonicalHtml).toContain('Contact Sales')
      expect(customHtml).toContain('Contact Sales')
    }
  )

  test(
    'APP-FORMS-011: /forms/{unknown-name} returns HTTP 404',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A config with one form named "contact"
      await startServerWithSchema({
        name: 'app',
        tables: baseTables,
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
      })

      // WHEN: We request a name that does not exist
      const response = await request.get('/forms/nonexistent')

      // THEN: 404 (not 500, not 200, not 302 — a clean not-found)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-013: forms[].path collision with pages[].path fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form claiming /contact AND a page claiming /contact
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'collision-app',
          tables: baseTables,
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact Form',
              path: '/contact',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
          pages: [
            {
              name: 'contact-page',
              path: '/contact',
              components: [],
            },
          ],
        })
      ).rejects.toThrow(/Path collision.*forms.*pages.*\/contact/)
      // THEN: The error names BOTH the form and the page
    }
  )

  test(
    'APP-FORMS-014: forms[].path without leading slash fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose path lacks a leading slash
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'bad-path-app',
          tables: baseTables,
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              path: 'contact', // missing leading /
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/path.*must start with.*\//)
      // THEN: The error mentions the leading-slash requirement
    }
  )

  test(
    'APP-FORMS-015: forms[].path using reserved prefix fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose path uses the reserved /api/ prefix
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'reserved-path-app',
          tables: baseTables,
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              path: '/api/contact', // reserved
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/reserved prefix.*\/api\//)
      // THEN: The error names the reserved prefix
    }
  )

  test(
    'APP-FORMS-281: after a native form submit the visitor is sent back to the Referer path only when it is a same-origin path; a Referer whose path names another host sends them to /',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a newsletter sign-up form, embedded on blog posts and posted natively
      await startServerWithSchema({
        name: 'newsletter-app',
        tables: baseTables,
        forms: [
          {
            id: 1,
            name: 'newsletter',
            title: 'Get the newsletter',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      /** Submit the form as a browser does, from `referer`, and read where it sends the visitor. */
      const submitFrom = async (referer: string, email: string) => {
        const response = await request.post('/api/forms/newsletter/submissions', {
          form: { email },
          headers: { Referer: referer, Accept: 'text/html' },
          maxRedirects: 0,
        })
        expect(response.status()).toBe(303)
        return response.headers()['location']
      }

      // WHEN (control): a reader signs up from a blog post
      // THEN: they are sent back to that post, query string kept
      expect(
        await submitFrom(
          'https://news.example/blog/spring-reading?utm_source=mail',
          'ana@reader.example'
        )
      ).toBe('/blog/spring-reading?utm_source=mail')

      // WHEN: the Referer's path begins with two slashes, a protocol-relative URL
      // THEN: the visitor is sent to the root, never to //evil.example
      expect(
        await submitFrom('https://news.example//evil.example/phish', 'ben@reader.example')
      ).toBe('/')

      // WHEN: the Referer's path begins with a backslash the URL parser turns into a slash
      // THEN: the same — sent to the root
      expect(
        await submitFrom('https://news.example/\\evil.example/phish', 'cleo@reader.example')
      ).toBe('/')
    }
  )

  test(
    'APP-FORMS-454: a form with meta shares its own card: its title, meta.description, the image as a full address with its alt text, and a large-image Twitter card',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A customer survey naming its sharing text and image
      await startServerWithSchema(sharingCardApp)

      for (const address of ['/forms/customer-survey', '/survey']) {
        // WHEN: A social network fetches the survey at either of its addresses
        await page.goto(address)

        // THEN: The card carries the form title and the meta description, in
        // the meta description tag too
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Customer survey 2026'
        )
        const shared = 'Five minutes, ten questions, and a coffee on us at the next visit.'
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          shared
        )
        await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', shared)

        // THEN: The image is a full address on the host the request arrived on,
        // since a network fetches it with no page around it
        const image = await page.locator('meta[property="og:image"]').getAttribute('content')
        const imageUrl = new URL(image ?? 'relative:')
        expect(imageUrl.origin).toBe(new URL(page.url()).origin)
        expect(imageUrl.pathname).toBe('/images/survey-card.png')
        await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
          'content',
          'A survey card beside a cup of coffee'
        )

        // THEN: The Twitter card is the large-image one, with the same image
        await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
          'content',
          'summary_large_image'
        )
        await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
          'content',
          imageUrl.href
        )
      }
    }
  )

  test(
    'APP-FORMS-455: a form without meta still shares a card from its title and description, a summary Twitter card, and no image',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A contact form with a description, and a poll with none, neither naming meta
      await startServerWithSchema(sharingCardApp)

      // WHEN: The contact form's link is previewed
      await page.goto('/forms/contact')

      // THEN: Its card is its title and its description, with no image
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Contact the bakery'
      )
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
        'content',
        'Questions about an order or a cake for an event.'
      )
      await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary')
      await expect(page.locator('meta[property="og:image"]')).toHaveCount(0)

      // WHEN: The poll, which has no description, is previewed
      await page.goto('/forms/quick-poll')

      // THEN: Its title stands in for the description
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
        'content',
        'Quick poll'
      )
    }
  )

  test(
    'APP-FORMS-456: meta.noindex writes noindex, nofollow at both addresses of a form and on its closed page, and a form without it carries no robots tag',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An open staff survey and a closed survey kept out of search
      // results, and a newsletter form that does not ask
      await startServerWithSchema(noindexApp)

      // WHEN: Each address of the staff survey, and the closed survey, is crawled
      for (const address of ['/forms/staff-survey', '/staff-survey', '/forms/last-year-survey']) {
        await page.goto(address)

        // THEN: Each answers the robots tag
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
          'content',
          'noindex, nofollow'
        )
      }

      // THEN (control): The closed survey really answered its closed page
      await page.goto('/forms/last-year-survey')
      await expect(page.locator('button[type="submit"]')).toHaveCount(0)

      // WHEN: The newsletter form is crawled
      await page.goto('/forms/newsletter')

      // THEN: It is drawn, and it carries no robots tag
      await expect(page.locator('button[type="submit"]')).toBeVisible()
      await expect(page.locator('meta[name="robots"]')).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-457: an AVIF meta.image, or a meta.description over 160 characters, is refused when the config is read, naming the key',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A survey whose sharing image is an AVIF file
      // WHEN: The config is read
      // THEN: The config is refused, naming meta.image and the format
      await expect(
        startServerWithSchema(brokenMetaApp({ image: '/images/spring-card.avif' }))
      ).rejects.toThrow(/meta\.image points at an AVIF file/)

      // GIVEN: A survey whose sharing text runs past 160 characters

      // WHEN: The config is read
      // THEN: The config is refused, naming description
      await expect(
        startServerWithSchema(brokenMetaApp({ description: 'A spring survey. '.repeat(10) }))
      ).rejects.toThrow(/description/)

      // GIVEN (control): The same survey with a PNG card and a short text boots
      await startServerWithSchema(
        brokenMetaApp({ image: '/images/spring-card.png', description: 'Tell us about spring.' })
      )
      // THEN: The form is served
      expect((await request.get('/forms/spring-survey')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-PUBLIC-ROUTES-REGRESSION: canonical, custom, and embed routes',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, browser, startServerWithSchema, request, executeQuery }) => {
      // Covers: APP-FORMS-009, APP-FORMS-010, APP-FORMS-011, APP-FORMS-012,
      //         APP-FORMS-013, APP-FORMS-014, APP-FORMS-015
      await test.step('APP-FORMS-009..015: Boot an app with one form that has both a custom path and embed enabled', async () => {
        await startServerWithSchema({
          name: 'app',
          tables: baseTables,
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact Sales',
              path: '/contact',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
            {
              id: 2,
              name: 'newsletter',
              title: 'Newsletter',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email', label: 'Email' }],
              onSuccess: { type: 'message', message: 'You are on the list.' },
            },
          ],
        })
      })

      await test.step('APP-FORMS-601: a form sent without scripts shows its message, and the record is stored once', async () => {
        await page.goto('/forms/newsletter')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        try {
          const plain = await noScript.newPage()
          await plain.goto('/forms/newsletter')
          await plain.getByRole('textbox', { name: 'Email' }).fill('amara@kiln.example')
          await plain.getByRole('button', { name: 'Submit' }).click()
          await expect(plain.getByText('You are on the list.')).toBeVisible()
        } finally {
          await noScript.close()
        }
        expect(
          (await executeQuery(`SELECT email FROM leads WHERE email = 'amara@kiln.example'`)).rows
        ).toEqual([{ email: 'amara@kiln.example' }])
      })

      await test.step('APP-FORMS-010: the custom path AND the canonical /forms/{name} both serve the same form HTML (no redirect)', async () => {
        const canonical = await request.get('/forms/contact')
        const custom = await request.get('/contact')
        expect(canonical.status()).toBe(200)
        expect(custom.status()).toBe(200)
        // Same form, not a redirect stub: both bodies carry the form title.
        expect(await canonical.text()).toContain('Contact Sales')
        expect(await custom.text()).toContain('Contact Sales')
      })

      await test.step('APP-FORMS-011: Unknown form returns 404', async () => {
        const r = await request.get('/forms/missing')
        expect(r.status()).toBe(404)
      })

      await test.step('APP-FORMS-454: a form with meta shares its own card, the image a full address on this host', async () => {
        await startServerWithSchema(sharingCardApp, { freshDatabase: true })
        await page.goto('/survey')
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          'Five minutes, ten questions, and a coffee on us at the next visit.'
        )
        const image = await page.locator('meta[property="og:image"]').getAttribute('content')
        expect(new URL(image ?? 'relative:').origin).toBe(new URL(page.url()).origin)
        await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
          'content',
          'summary_large_image'
        )
      })

      await test.step('APP-FORMS-455: a form without meta shares its title and description in a summary card', async () => {
        await page.goto('/forms/contact')
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          'Questions about an order or a cake for an event.'
        )
        await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
          'content',
          'summary'
        )
        await page.goto('/forms/quick-poll')
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          'Quick poll'
        )
      })

      await test.step('APP-FORMS-456: meta.noindex answers noindex, nofollow at both addresses and on the closed page', async () => {
        await startServerWithSchema(noindexApp, { freshDatabase: true })
        for (const address of ['/forms/staff-survey', '/staff-survey', '/forms/last-year-survey']) {
          await page.goto(address)
          await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
            'content',
            'noindex, nofollow'
          )
        }
        await page.goto('/forms/newsletter')
        await expect(page.locator('meta[name="robots"]')).toHaveCount(0)
      })

      // The three path-grammar criteria are BOOT REFUSALS, so they each attempt
      // their own server start. They run last so the deliberate failures cannot
      // disturb the route assertions above, which have all completed.
      await test.step('APP-FORMS-013: a forms[].path colliding with a pages[].path refuses the boot, naming both', async () => {
        await expect(
          startServerWithSchema({
            name: 'regression-collision-app',
            tables: baseTables,
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact Form',
                path: '/contact',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field', column: 'email' }],
              },
            ],
            pages: [{ name: 'contact-page', path: '/contact', components: [] }],
          })
        ).rejects.toThrow(/Path collision.*forms.*pages.*\/contact/)
      })

      await test.step('APP-FORMS-014: a forms[].path without a leading slash refuses the boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'regression-bad-path-app',
            tables: baseTables,
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                path: 'contact',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field', column: 'email' }],
              },
            ],
          })
        ).rejects.toThrow(/path.*must start with.*\//)
      })

      await test.step('APP-FORMS-015: a forms[].path on the reserved /api/ prefix refuses the boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'regression-reserved-path-app',
            tables: baseTables,
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                path: '/api/contact',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field', column: 'email' }],
              },
            ],
          })
        ).rejects.toThrow(/reserved prefix.*\/api\//)
      })

      await test.step('APP-FORMS-457: an AVIF sharing image or an over-long sharing text refuses the boot', async () => {
        await expect(
          startServerWithSchema(brokenMetaApp({ image: '/images/spring-card.avif' }))
        ).rejects.toThrow(/meta\.image points at an AVIF file/)
        await expect(
          startServerWithSchema(brokenMetaApp({ description: 'A spring survey. '.repeat(10) }))
        ).rejects.toThrow(/description/)
      })

      // story 2: was APP-FORMS-PUBLIC-ROUTES-REGRESSION-2
      {
        await test.step('APP-FORMS-PUBLIC-ROUTES-REGRESSION-2: a native submit never redirects off-site through its Referer', async () => {
          await startServerWithSchema(
            {
              name: 'newsletter-app',
              tables: baseTables,
              forms: [
                {
                  id: 1,
                  name: 'newsletter',
                  title: 'Get the newsletter',
                  submitTo: { table: 'leads' },
                  fields: [{ kind: 'table-field', column: 'email', required: true }],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-FORMS-281: a same-origin Referer path is kept; a protocol-relative one sends the visitor to /', async () => {
          const cases: ReadonlyArray<readonly [string, string, string]> = [
            [
              'https://news.example/blog/spring-reading?utm_source=mail',
              'ana@reader.example',
              '/blog/spring-reading?utm_source=mail',
            ],
            ['https://news.example//evil.example/phish', 'ben@reader.example', '/'],
            ['https://news.example/\\evil.example/phish', 'cleo@reader.example', '/'],
          ]
          for (const [referer, email, location] of cases) {
            const response = await request.post('/api/forms/newsletter/submissions', {
              form: { email },
              headers: { Referer: referer, Accept: 'text/html' },
              maxRedirects: 0,
            })
            expect(response.status()).toBe(303)
            expect(response.headers()['location']).toBe(location)
          }
        })
      }
    }
  )
})

// ============================================================================
// A QR code of the form's address (APP-FORMS-589 to -592, -598, -599,
// DEC-1441 amended by DEC-1451). A café
// prints the code of its booking form on its table cards. The code points at
// the instance's own address, never at whatever Host a request names, and it
// answers as the form does: a draft or a staff-only form reveals nothing.
// ============================================================================

/** The café's public origin, the one its printed cards must point at. */
const CAFE_ORIGIN = 'https://cafe-lumiere.example'
const VIP_PASSWORD = 'saffron-terrace-9'

const cafeAuth = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
  roles: [{ name: 'barista', level: 20 }],
}

const cafeTable = (id: number, name: string) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'guest_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const },
  ],
  permissions: { read: ['admin'], create: 'all', update: ['admin'], delete: ['admin'] } as const,
})

/** The café: a booking form at /book, a brunch form whose title holds markup, a draft, a staff survey and a VIP list. */
const cafeApp = {
  name: 'cafe-lumiere',
  auth: cafeAuth,
  env: [{ key: 'VIP_LIST_PASSWORD', description: 'VIP list password', required: true }],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [cafeTable(1, 'bookings'), cafeTable(2, 'staff_answers')],
  forms: [
    {
      id: 1,
      name: 'table-booking',
      title: 'Book a table',
      path: '/book',
      submitTo: { table: 'bookings' },
      fields: [{ kind: 'table-field', column: 'guest_name', required: true }],
    },
    {
      id: 2,
      name: 'jazz-brunch',
      title: 'Brunch & <b>jazz</b>',
      submitTo: { table: 'bookings' },
      fields: [{ kind: 'table-field', column: 'guest_name', required: true }],
    },
    {
      id: 3,
      name: 'pastry-preorder',
      title: 'Pre-order your pastries',
      submitTo: { table: 'bookings' },
      availability: { draft: true },
      fields: [{ kind: 'table-field', column: 'guest_name', required: true }],
    },
    {
      id: 4,
      name: 'staff-survey',
      title: 'Staff survey',
      submitTo: { table: 'staff_answers' },
      access: { require: ['barista'] },
      fields: [{ kind: 'table-field', column: 'guest_name', required: true }],
    },
    {
      id: 5,
      name: 'vip-list',
      title: 'VIP list',
      submitTo: { table: 'bookings' },
      access: { require: 'all', password: '$env.VIP_LIST_PASSWORD' },
      fields: [{ kind: 'table-field', column: 'guest_name', required: true }],
    },
  ],
} as const

const cafeEnv = { BASE_URL: CAFE_ORIGIN, VIP_LIST_PASSWORD: VIP_PASSWORD }

/** The SVG the engine's own encoder draws for an address, its image named `title`. */
const expectedQrNamed = (address: string, title: string): string => {
  const svg = encodeQrSvg(address, { title })
  if (!svg.ok) throw new Error(svg.error.message)
  return svg.value
}

/** The SVG the engine's own encoder draws for an address, named for the form. */
const expectedQr = (address: string, formTitle: string): string =>
  expectedQrNamed(address, `QR code for ${formTitle}`)

/** The symbol an SVG code draws (its one merged path), which depends on the address alone. */
const symbolOf = (svg: string): string | undefined => svg.match(/<path\b[^>]*>/)?.[0]

/** APP-FORMS-589: the code encodes the form's absolute address, its path and a declared language. */
const expectCodeOfTheFormsAddress = async (request: APIRequestContext): Promise<void> => {
  const booking = await request.get('/forms/table-booking/qr.svg')
  expect(booking.status()).toBe(200)
  expect(await booking.text()).toBe(expectedQr(`${CAFE_ORIGIN}/book`, 'Book a table'))

  // The French code is compared by its symbol: its image is named in French (APP-FORMS-599).
  const french = await request.get('/forms/table-booking/qr.svg?lang=fr&utm_source=poster')
  expect(symbolOf(await french.text())).toBe(
    symbolOf(expectedQr(`${CAFE_ORIGIN}/book?lang=fr`, 'Book a table'))
  )

  const undeclared = await request.get('/forms/table-booking/qr.svg?lang=de')
  expect(await undeclared.text()).toBe(expectedQr(`${CAFE_ORIGIN}/book`, 'Book a table'))
}

/** APP-FORMS-591: the answer for a form a reader may not open, compared whole with an unknown name's. */
const expectAnsweredAsUnknown = async (
  label: string,
  hidden: APIResponse,
  unknown: APIResponse
): Promise<void> => {
  expect(hidden.status(), label).toBe(404)
  expect(hidden.status(), label).toBe(unknown.status())
  expect(hidden.headers()['content-type'], label).toBe(unknown.headers()['content-type'])
  expect(hidden.headers()['cache-control'], label).toBe(unknown.headers()['cache-control'])
  expect(await hidden.text(), label).toBe(await unknown.text())
}

test.describe("US-FORMS-PUBLIC-ROUTES: a QR code of the form's address", () => {
  test(
    "APP-FORMS-589: /forms/{name}/qr.svg answers the code of the form's absolute address, at its path, on BASE_URL, with a declared language and no other query",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The café, whose public address is set by the operator
      await startServerWithSchema(cafeApp, { env: cafeEnv, mode: 'spawn' })

      // WHEN: Its booking form's code is read, plain, in French, and in an undeclared language
      // THEN: Each encodes the booking form's address at /book on the café's origin
      await expectCodeOfTheFormsAddress(request)

      // THEN: A form with no path encodes its canonical address
      const brunch = await request.get('/forms/jazz-brunch/qr.svg')
      expect(await brunch.text()).toBe(
        expectedQr(`${CAFE_ORIGIN}/forms/jazz-brunch`, 'Brunch & <b>jazz</b>')
      )
    }
  )

  test(
    "APP-FORMS-590: the code never follows the request's Host, answers an inline SVG no cache keeps, and names its form with the title's markup printed as text",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The café
      await startServerWithSchema(cafeApp, { env: cafeEnv, mode: 'spawn' })

      // WHEN: Someone asks for the booking code naming another host
      const forged = await request.get('/forms/table-booking/qr.svg', {
        headers: { Host: 'evil.example', 'X-Forwarded-Host': 'evil.example' },
      })

      // THEN: The code still points at the café
      expect(await forged.text()).toBe(expectedQr(`${CAFE_ORIGIN}/book`, 'Book a table'))

      // THEN: It is an inline SVG with a file name, which no cache keeps
      expect(forged.headers()['content-type']).toBe('image/svg+xml; charset=utf-8')
      expect(forged.headers()['content-disposition']).toBe(
        'inline; filename="table-booking-qr.svg"'
      )
      expect(forged.headers()['cache-control']).toBe('no-store')

      // WHEN: The brunch form's code is read
      const brunch = await (await request.get('/forms/jazz-brunch/qr.svg')).text()

      // THEN: The image is named for the form, the markup of its title printed as text
      expect(brunch).toContain('role="img"')
      expect(brunch).toContain('<title>QR code for Brunch &amp; &lt;b&gt;jazz&lt;/b&gt;</title>')
      expect(brunch).not.toContain('<b>jazz</b>')
    }
  )

  test(
    'APP-FORMS-591: the code of a draft and of a staff form, to a visitor and to an account without the role, answers as an unknown name; a password form draws its code',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: The café, its pastry pre-order still a draft, its staff survey for baristas
      // (no BASE_URL here: an https origin would hold a local sign-in to its Origin check,
      // so the code encodes the server's own address)
      await startServerWithSchema(cafeApp, {
        env: { VIP_LIST_PASSWORD: VIP_PASSWORD },
        mode: 'spawn',
      })
      const origin = new URL((await request.get('/robots.txt')).url()).origin
      const unknown = () => request.get('/forms/winter-terrace/qr.svg')

      // WHEN: A signed-out visitor asks for the draft's and the staff survey's codes
      // THEN: Both answer exactly as a name nothing declares
      await expectAnsweredAsUnknown(
        'draft',
        await request.get('/forms/pastry-preorder/qr.svg'),
        await unknown()
      )
      await expectAnsweredAsUnknown(
        'staff, signed out',
        await request.get('/forms/staff-survey/qr.svg'),
        await unknown()
      )

      // WHEN: An account without the barista role asks for the staff survey's code
      await createAuthenticatedUser({
        email: 'noemie.client@cafe-lumiere.example',
        password: 'NoemieQr2026!',
        name: 'Noémie Client',
      })

      // THEN: It is answered as an unknown name too
      await expectAnsweredAsUnknown(
        'staff, no role',
        await request.get('/forms/staff-survey/qr.svg'),
        await unknown()
      )

      // THEN: The VIP list, behind a password, draws its code; the system routes still answer
      const vip = await request.get('/forms/vip-list/qr.svg')
      expect(vip.status()).toBe(200)
      expect(await vip.text()).toBe(expectedQr(`${origin}/forms/vip-list`, 'VIP list'))
      expect((await request.get('/robots.txt')).status()).toBe(200)
      expect((await request.get('/api/health')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-592: reading a code writes nothing: no submission, no analytics event and no cookie',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The café, with its built-in analytics on
      await startServerWithSchema({ ...cafeApp, analytics: true }, { env: cafeEnv, mode: 'spawn' })
      const eventsBefore = (
        await executeQuery('SELECT COUNT(*)::int AS count FROM system.analytics_events')
      ).count

      // WHEN: The booking form's code is read three times
      const answers = [
        await request.get('/forms/table-booking/qr.svg'),
        await request.get('/forms/table-booking/qr.svg?lang=fr'),
        await request.get('/forms/table-booking/qr.svg'),
      ]

      // THEN: No answer sets a cookie
      for (const answer of answers) {
        expect(answer.status()).toBe(200)
        expect(answer.headers()['set-cookie']).toBeUndefined()
      }

      // THEN: No submission and no analytics event were recorded
      expect(
        (await executeQuery('SELECT COUNT(*)::int AS count FROM system.form_submissions')).count
      ).toBe(0)
      expect(
        (await executeQuery('SELECT COUNT(*)::int AS count FROM system.analytics_events')).count
      ).toBe(eventsBefore)
    }
  )

  test(
    "APP-FORMS-598: with no BASE_URL on a server listening on every address, a form's code answers as an unknown name and the boot warns once, naming BASE_URL",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: The café on a server listening on every address, its operator having set no BASE_URL
      await startServerWithSchema(cafeApp, {
        env: { VIP_LIST_PASSWORD: VIP_PASSWORD, SOVRIUM_BIND_HOST: '0.0.0.0' },
        mode: 'spawn',
      })

      // WHEN: The booking form's code is read
      const booking = await request.get('/forms/table-booking/qr.svg')

      // THEN: It answers exactly as a name nothing declares, while the form itself is served
      await expectAnsweredAsUnknown(
        'no BASE_URL',
        booking,
        await request.get('/forms/winter-terrace/qr.svg')
      )
      expect((await request.get('/book')).status()).toBe(200)

      // THEN: The boot printed one warning naming BASE_URL and the codes it holds back
      const output = serverOutput()
      expect(output).toContain('[CLI] App: cafe-lumiere')
      const warnings = output
        .split('\n')
        .filter((line) => /BASE_URL/.test(line) && /QR/i.test(line))
      expect(warnings).toHaveLength(1)
    }
  )

  test(
    'APP-FORMS-599: the code of a form that only requires a sign-in answers a signed-out visitor as an unknown name, and a French code is named in French',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The café with a loyalty-card form for signed-in guests
      await startServerWithSchema(
        {
          ...cafeApp,
          forms: [
            ...cafeApp.forms,
            {
              id: 6,
              name: 'loyalty-card',
              title: 'Loyalty card',
              submitTo: { table: 'bookings' },
              access: { require: 'authenticated' },
              fields: [{ kind: 'table-field', column: 'guest_name', required: true }],
            },
          ],
        },
        { env: cafeEnv, mode: 'spawn' }
      )

      // WHEN: A signed-out visitor asks for the loyalty card's code
      // THEN: It answers exactly as a name nothing declares
      await expectAnsweredAsUnknown(
        'sign-in only, signed out',
        await request.get('/forms/loyalty-card/qr.svg'),
        await request.get('/forms/winter-terrace/qr.svg')
      )

      // WHEN: The booking form's code is read in French
      const french = await (await request.get('/forms/table-booking/qr.svg?lang=fr')).text()

      // THEN: The image is named in French, for the address in French
      expect(french).toBe(
        expectedQrNamed(`${CAFE_ORIGIN}/book?lang=fr`, 'Code QR du formulaire Book a table')
      )
      expect(french).not.toContain('QR code for')
    }
  )

  // REGRESSION-SPLIT: suite-perf 20s — the public-routes regression already boots seven configs on the in-process server; the code needs the operator's BASE_URL, which a spawned server reads, so it boots here instead of growing that regression
  test(
    'APP-FORMS-PUBLIC-ROUTES-QR-REGRESSION: a café prints the code of its booking form, and a stranger cannot learn of the staff survey from its code',
    { tag: ['@regression', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, serverOutput }) => {
      // The café with a loyalty-card form for signed-in guests (APP-FORMS-599).
      await startServerWithSchema(
        {
          ...cafeApp,
          analytics: true,
          forms: [
            ...cafeApp.forms,
            {
              id: 6,
              name: 'loyalty-card',
              title: 'Loyalty card',
              submitTo: { table: 'bookings' },
              access: { require: 'authenticated' },
              fields: [{ kind: 'table-field', column: 'guest_name', required: true }],
            },
          ],
        },
        { env: cafeEnv, mode: 'spawn' }
      )
      const eventsBefore = (
        await executeQuery('SELECT COUNT(*)::int AS count FROM system.analytics_events')
      ).count

      await test.step("APP-FORMS-589: the code encodes the booking form's address on the café's origin", async () => {
        await expectCodeOfTheFormsAddress(request)
      })

      await test.step("APP-FORMS-590: a forged Host still gets the café's code, as an SVG no cache keeps", async () => {
        const forged = await request.get('/forms/table-booking/qr.svg', {
          headers: { Host: 'evil.example', 'X-Forwarded-Host': 'evil.example' },
        })
        expect(await forged.text()).toBe(expectedQr(`${CAFE_ORIGIN}/book`, 'Book a table'))
        expect(forged.headers()['cache-control']).toBe('no-store')
        const brunch = await (await request.get('/forms/jazz-brunch/qr.svg')).text()
        expect(brunch).toContain('<title>QR code for Brunch &amp; &lt;b&gt;jazz&lt;/b&gt;</title>')
      })

      await test.step("APP-FORMS-591: the staff survey's code answers as an unknown name", async () => {
        await expectAnsweredAsUnknown(
          'staff, signed out',
          await request.get('/forms/staff-survey/qr.svg'),
          await request.get('/forms/winter-terrace/qr.svg')
        )
      })

      await test.step('APP-FORMS-592: reading the codes set no cookie and recorded nothing', async () => {
        const answer = await request.get('/forms/table-booking/qr.svg')
        expect(answer.headers()['set-cookie']).toBeUndefined()
        expect(
          (await executeQuery('SELECT COUNT(*)::int AS count FROM system.form_submissions')).count
        ).toBe(0)
        expect(
          (await executeQuery('SELECT COUNT(*)::int AS count FROM system.analytics_events')).count
        ).toBe(eventsBefore)
      })

      await test.step('APP-FORMS-599: a sign-in-only form answers a signed-out visitor as an unknown name, and a French code is named in French', async () => {
        await expectAnsweredAsUnknown(
          'sign-in only, signed out',
          await request.get('/forms/loyalty-card/qr.svg'),
          await request.get('/forms/winter-terrace/qr.svg')
        )
        const french = await (await request.get('/forms/table-booking/qr.svg?lang=fr')).text()
        expect(french).toBe(
          expectedQrNamed(`${CAFE_ORIGIN}/book?lang=fr`, 'Code QR du formulaire Book a table')
        )
      })

      await test.step('APP-FORMS-598: with no BASE_URL on a server listening on every address, no code is drawn and the boot warns once', async () => {
        await startServerWithSchema(cafeApp, {
          env: { VIP_LIST_PASSWORD: VIP_PASSWORD, SOVRIUM_BIND_HOST: '0.0.0.0' },
          mode: 'spawn',
          freshDatabase: true,
        })
        await expectAnsweredAsUnknown(
          'no BASE_URL',
          await request.get('/forms/table-booking/qr.svg'),
          await request.get('/forms/winter-terrace/qr.svg')
        )
        expect((await request.get('/book')).status()).toBe(200)
        const warnings = serverOutput()
          .split('\n')
          .filter((line) => /BASE_URL/.test(line) && /QR/i.test(line))
        expect(warnings).toHaveLength(1)
      })
    }
  )
})

test.describe('US-FORMS-PUBLIC-ROUTES: a form sent without scripts', () => {
  test(
    'APP-FORMS-601: a form sent without scripts and answered with a message shows that message, and the record is stored once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a newsletter form answering with a message
      await startServerWithSchema({
        name: 'newsletter-app',
        tables: baseTables,
        forms: [
          {
            id: 1,
            name: 'newsletter',
            title: 'Newsletter',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field' as const, column: 'email', label: 'Email' }],
            onSuccess: { type: 'message' as const, message: 'You are on the list.' },
          },
        ],
      })
      await page.goto('/forms/newsletter')

      // WHEN: a reader whose browser runs no script signs up
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const plain = await noScript.newPage()
      await plain.goto('/forms/newsletter')
      await plain.getByRole('textbox', { name: 'Email' }).fill('amara@kiln.example')
      await plain.getByRole('button', { name: 'Submit' }).click()

      // THEN: she reads the form's message, and her address is stored once
      await expect(plain.getByText('You are on the list.')).toBeVisible()
      expect((await executeQuery('SELECT email FROM leads')).rows).toEqual([
        { email: 'amara@kiln.example' },
      ])
      await noScript.close()
    }
  )
})
