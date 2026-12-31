/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for record data printed into a page: it is text, never markup.
 *
 * Source story: docs/user-stories/as-developer/security/stored-xss-record-content.md
 *
 * THE CONTRACT
 * ------------
 * The author's template decides whether a string is markup or text, before any
 * record value is read. A `$record` value is then written as text in page
 * content, through an HTML-safe serializer in the JSON-LD block, and only as a
 * web address or a same-site path where it sets a whole address. The write side
 * stores a plain text field byte for byte (API-TABLES-RECORDS-UPDATE-020), so
 * the rule is held where the value is printed.
 *
 * ASSERTING ON EFFECTS
 * --------------------
 * Status codes prove nothing here. Each test asserts on the rendered DOM and
 * on whether script actually RAN, via a sentinel the payload sets on `window`.
 * The sentinel is the load-bearing oracle: an escape that missed one character
 * class would still yield a live element, and only execution tells "escaped"
 * from "mangled but live" with certainty.
 *
 * FALSIFIABILITY
 * --------------
 * Every test also asserts the payload is PRESENT as visible text, and -002
 * renders the same stored value through a template with a prefix. Without
 * those, "no <img> in the DOM" would hold trivially against a build that
 * rendered nothing at all, dropped the field, or 500-ed. The text assertion is
 * also what catches a value escaped twice: `&lt;img …&gt;` on screen is not
 * what the person typed.
 */

/** Fires only if the browser parses this as markup and runs the handler. */
const IMG_PAYLOAD = `<img src=x onerror="window.__xssRan = true">`

/** Closes `<script type="application/ld+json">` unless `<` and `/` are escaped. */
const SCRIPT_BREAKOUT = `</script><img src=x onerror="window.__xssRan = true"><script>`

const xssApp = {
  name: 'xss-app',
  tables: [
    {
      id: 1,
      name: 'profiles',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'bio', type: 'single-line-text' as const },
        { id: 3, name: 'headline', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  // No `access` block: this form takes anonymous submissions.
  forms: [
    {
      id: 1,
      name: 'profile',
      title: 'Create your profile',
      submitTo: { table: 'profiles' as const },
      fields: [
        { kind: 'table-field' as const, column: 'slug' },
        { kind: 'table-field' as const, column: 'bio' },
        { kind: 'table-field' as const, column: 'headline' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'profile-page',
      path: '/p/:slug',
      collection: { table: 'profiles' as const, slugField: 'slug' as const },
      meta: {
        title: '$record.headline',
        structuredData: [
          {
            type: 'Person',
            properties: {
              name: '$record.slug',
              description: '$record.headline',
            },
          },
        ],
      },
      components: [
        // BARE reference: `$record.bio` does not start with '<', so the author
        // asked for a text render, whatever the value holds.
        {
          type: 'container' as const,
          props: { 'data-testid': 'bare-bio' },
          content: '$record.bio',
        },
      ],
    },
    // The contrast page carries ONLY the prefixed template. It has to be a
    // SEPARATE page: the execution sentinel below is a single `window` flag,
    // shared by everything on a page, so the two containers cannot share one.
    {
      id: '2',
      name: 'profile-page-contrast',
      path: '/pc/:slug',
      collection: { table: 'profiles' as const, slugField: 'slug' as const },
      components: [
        // PREFIXED reference. Post-substitution this still does not start with
        // '<', so the same stored value takes the text branch. The contrast
        // isolates the flip as the mechanism.
        {
          type: 'container' as const,
          props: { 'data-testid': 'prefixed-bio' },
          content: 'Bio: $record.bio',
        },
      ],
    },
  ],
}

/**
 * API-SECURITY-XSS-004 — a directory page whose author markup takes a member's
 * web address and portrait from the record. The rows are written straight to
 * the table, as rows stored before a url field accepted only web addresses.
 */
const addressApp = {
  name: 'directory',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'website', type: 'url' as const },
        { id: 3, name: 'portrait', type: 'url' as const },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
  pages: [
    {
      id: '1',
      name: 'member-page',
      path: '/m/:slug',
      collection: { table: 'members' as const, slugField: 'slug' as const },
      components: [
        {
          type: 'container' as const,
          props: { 'data-testid': 'member-card' },
          content:
            '<p><a data-testid="member-site" href="$record.website">Website</a><img data-testid="member-portrait" src="$record.portrait" alt="Portrait"><a data-testid="member-self" href="/m/$record.slug">Permalink</a></p>',
        },
      ],
    },
  ],
}

test.describe('US-SECURITY-STORED-XSS-RECORD-CONTENT: Record data cannot reach an HTML sink unescaped', () => {
  test(
    'API-SECURITY-XSS-001: a payload stored through a public form is escaped, not executed, in page content',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an app with a public profile form and a collection page that
      // renders the submitted bio.
      await startServerWithSchema(xssApp)

      // WHEN: an ANONYMOUS visitor submits a scripted bio. No sign-up, no
      // session, no token — this is the front door.
      const submission = await request.post('/api/forms/profile/submissions', {
        data: { slug: 'victim', bio: IMG_PAYLOAD, headline: 'Harmless headline' },
      })
      expect(submission.status()).toBe(201)

      // POSITIVE CONTROL (STORAGE): the payload really is on disk, byte for
      // byte: a plain text field keeps what was typed.
      const stored = await executeQuery(`SELECT bio FROM profiles WHERE slug = 'victim'`)
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0]?.['bio']).toBe(IMG_PAYLOAD)

      // WHEN: any visitor — including one who never used the form — opens the
      // page that renders it.
      await page.goto('/p/victim')

      // POSITIVE CONTROL (RENDERING): the page really rendered this record.
      // Without this, every assertion below would also pass on a 404.
      await expect(page.getByTestId('bare-bio')).toBeVisible()

      // THEN: no element was created from the stored value.
      await expect(page.locator('[data-testid="bare-bio"] img')).toHaveCount(0)

      // THEN: the payload survives as TEXT, which is what escaping produces. Stripping the value
      // would satisfy the count-0 assertion above while silently discarding user content, and this
      // line is what refuses that.
      await expect(page.getByTestId('bare-bio')).toHaveText(IMG_PAYLOAD)

      // THEN — THE EFFECT THAT MATTERS: nothing executed.
      const ran = await page.evaluate(() => (window as { __xssRan?: boolean }).__xssRan)
      expect(ran).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-XSS-002: the same stored value is inert when the template does not begin with the record reference',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, request }) => {
      // GIVEN/WHEN: the identical payload, stored identically.
      await startServerWithSchema(xssApp)
      const submission = await request.post('/api/forms/profile/submissions', {
        data: { slug: 'contrast', bio: IMG_PAYLOAD, headline: 'Harmless headline' },
      })
      expect(submission.status()).toBe(201)
      await page.goto('/pc/contrast')

      // THEN: rendered through `content: 'Bio: $record.bio'` the value is the
      // same readable text. Same data, same sink, same page: only the template
      // prefix differs, and it changes nothing.
      await expect(page.getByTestId('prefixed-bio')).toContainText(IMG_PAYLOAD)
      await expect(page.locator('[data-testid="prefixed-bio"] img')).toHaveCount(0)

      const ran = await page.evaluate(() => (window as { __xssRan?: boolean }).__xssRan)
      expect(ran).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-XSS-003: a record value cannot terminate the JSON-LD script element',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, request }) => {
      // GIVEN/WHEN: an anonymous submission whose headline closes the script
      // element that will carry it. `substituteRecordInMeta` deep-walks
      // `meta.structuredData`, so the value lands inside the JSON-LD payload.
      await startServerWithSchema(xssApp)
      const submission = await request.post('/api/forms/profile/submissions', {
        data: { slug: 'ld-victim', bio: 'Harmless bio', headline: SCRIPT_BREAKOUT },
      })
      expect(submission.status()).toBe(201)

      await page.goto('/p/ld-victim')

      // POSITIVE CONTROL: a JSON-LD block was emitted for this record at all.
      // Without it the assertions below would pass on any page that simply
      // omits structured data.
      const ldScripts = page.locator('script[type="application/ld+json"]')
      await expect(ldScripts.first()).toHaveCount(1)

      // THEN: the emitted JSON-LD is still well-formed JSON. If `</script>`
      // terminated the element, the browser hands back a TRUNCATED body and
      // this parse throws — which is the cleanest possible witness that the
      // breakout worked.
      const ldText = (await ldScripts.first().textContent()) ?? ''
      const parsed = JSON.parse(ldText) as unknown
      expect(parsed).not.toBeNull()

      // THEN: the payload is carried as DATA — present in the parsed object,
      // not lost. A serializer that dropped the value would pass the parse
      // assertion above while silently corrupting legitimate content.
      expect(JSON.stringify(parsed)).toContain('img src=x')

      // THEN: the breakout produced no element in the document.
      await expect(page.locator('img[src="x"]')).toHaveCount(0)

      // THEN — THE EFFECT THAT MATTERS: nothing executed.
      const ran = await page.evaluate(() => (window as { __xssRan?: boolean }).__xssRan)
      expect(ran).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-XSS-004: a record value that sets the address of an author link or image is written only when it is a web address, and leaves the address empty otherwise',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two members — one whose stored addresses are web addresses, one
      // whose website is a script address and whose portrait is an inline image
      await startServerWithSchema(addressApp)
      await executeQuery(
        `INSERT INTO members (id, slug, website, portrait) VALUES
          (1, 'ada', 'https://ada.example/', 'https://ada.example/portrait.avif'),
          (2, 'eve', 'javascript:window.__xssRan=true', 'data:image/svg+xml,<svg onload="window.__xssRan=true"/>')`
      )

      // WHEN: a visitor opens the first member's page
      await page.goto('/m/ada')

      // THEN: the author's link and image carry the stored web addresses
      await expect(page.getByTestId('member-site')).toHaveAttribute('href', 'https://ada.example/')
      await expect(page.getByTestId('member-portrait')).toHaveAttribute(
        'src',
        'https://ada.example/portrait.avif'
      )

      // WHEN: a visitor opens the second member's page
      await page.goto('/m/eve')

      // THEN: the link and the image keep the author's markup with an empty
      // address, while a value placed after the author's own path is untouched
      await expect(page.getByTestId('member-site')).toHaveAttribute('href', '')
      await expect(page.getByTestId('member-portrait')).toHaveAttribute('src', '')
      await expect(page.getByTestId('member-self')).toHaveAttribute('href', '/m/eve')

      // THEN — THE EFFECT THAT MATTERS: following the link runs nothing
      await page.getByTestId('member-site').click()
      const ran = await page.evaluate(() => (window as { __xssRan?: boolean }).__xssRan)
      expect(ran).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-XSS-REGRESSION: an anonymous visitor cannot store script that runs in another visitor’s browser',
    { tag: ['@regression', '@domain:security'] },
    async ({ page, startServerWithSchema, request, executeQuery }) => {
      await test.step('API-SECURITY-XSS-001: an anonymous form submission stores a scripted payload verbatim', async () => {
        await startServerWithSchema(xssApp)
        const submission = await request.post('/api/forms/profile/submissions', {
          data: { slug: 'victim', bio: IMG_PAYLOAD, headline: SCRIPT_BREAKOUT },
        })
        expect(submission.status()).toBe(201)

        const stored = await executeQuery(`SELECT bio FROM profiles WHERE slug = 'victim'`)
        expect(stored.rows[0]?.['bio']).toBe(IMG_PAYLOAD)
      })

      await test.step('API-SECURITY-XSS-001: the page content sink escapes it', async () => {
        await page.goto('/p/victim')
        await expect(page.getByTestId('bare-bio')).toBeVisible()
        await expect(page.locator('[data-testid="bare-bio"] img')).toHaveCount(0)
        await expect(page.getByTestId('bare-bio')).toHaveText(IMG_PAYLOAD)
      })

      await test.step('API-SECURITY-XSS-002: a prefixed template renders the same value as readable text', async () => {
        await page.goto('/pc/victim')
        await expect(page.getByTestId('prefixed-bio')).toContainText(IMG_PAYLOAD)
        await expect(page.locator('[data-testid="prefixed-bio"] img')).toHaveCount(0)
      })

      await test.step('API-SECURITY-XSS-003: the JSON-LD sink stays well-formed', async () => {
        await page.goto('/p/victim')
        const ldText =
          (await page.locator('script[type="application/ld+json"]').first().textContent()) ?? ''
        expect(() => JSON.parse(ldText)).not.toThrow()
      })

      await test.step('no script from any sink executed in the visitor browser', async () => {
        await expect(page.locator('img[src="x"]')).toHaveCount(0)
        const ran = await page.evaluate(() => (window as { __xssRan?: boolean }).__xssRan)
        expect(ran).toBeUndefined()
      })

      await test.step('API-SECURITY-XSS-004: a record value that sets the address of an author link or image is written only when it is a web address', async () => {
        await startServerWithSchema(addressApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO members (id, slug, website, portrait) VALUES
            (1, 'ada', 'https://ada.example/', 'https://ada.example/portrait.avif'),
            (2, 'eve', 'javascript:window.__xssRan=true', 'data:image/svg+xml,<svg onload="window.__xssRan=true"/>')`
        )

        await page.goto('/m/ada')
        await expect(page.getByTestId('member-site')).toHaveAttribute(
          'href',
          'https://ada.example/'
        )
        await expect(page.getByTestId('member-portrait')).toHaveAttribute(
          'src',
          'https://ada.example/portrait.avif'
        )

        await page.goto('/m/eve')
        await expect(page.getByTestId('member-site')).toHaveAttribute('href', '')
        await expect(page.getByTestId('member-portrait')).toHaveAttribute('src', '')
        await expect(page.getByTestId('member-self')).toHaveAttribute('href', '/m/eve')

        await page.getByTestId('member-site').click()
        const ran = await page.evaluate(() => (window as { __xssRan?: boolean }).__xssRan)
        expect(ran).toBeUndefined()
      })
    }
  )
})
