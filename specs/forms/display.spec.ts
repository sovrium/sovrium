/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, findSubmissionsByFormName, test, eachDialect } from '@/specs/fixtures'
import { extractUrlFromEmail } from '@/specs/fixtures/email'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  pressAgain,
  recordArrivalOrder,
  showAgainFromCache,
  watchPendingRelease,
} from '@/specs/fixtures/in-flight'
import type { FormField, FormMedia } from '@/domain/models/app/forms'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for Form Display Options
 *
 * User Story: US-FORMS-DISPLAY
 *
 * Covers per-form display overrides: submit-button label (with $t: i18n
 * resolution), per-form theme tokens, and the "all properties independently
 * optional" contract.
 *
 * `APP-FORMS-206` covers inline markdown in form and step descriptions, with its own
 * `APP-FORMS-DISPLAY-REGRESSION-2`.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'company', type: 'single-line-text' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * `APP-FORMS-206`: a form's `description` and a step's `description` take the
 * same inline markdown as `helpText`, each translated before it is rendered.
 * The `<meta name="description">` stays plain text: a search result or a link
 * preview shows it verbatim.
 */
const describedIntakeApp = {
  name: 'described-intake-app',
  tables: [leadsTable],
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
    translations: {
      en: {
        intakeIntro:
          'Read the [programme guide](/guide) before you start. **Every field is required.**',
        companyStepIntro: 'Use the name on your [registration record](/registration).',
      },
    },
  },
  forms: [
    {
      id: 1,
      name: 'intake',
      title: 'Programme intake',
      description: '$t:intakeIntro',
      submitTo: { table: 'leads' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'company', required: true },
      ],
      steps: [
        {
          id: 'company',
          title: 'Your company',
          description: '$t:companyStepIntro',
          fields: ['company'],
        },
        { id: 'contact', title: 'How to reach you', fields: ['email'] },
      ],
    },
  ],
}

/** A long client intake, hosted at `/forms/client-intake`, laid out as a settings page. */
const sideLabelIntakeApp = {
  name: 'client-intake-app',
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
        { id: 3, name: 'phone', type: 'phone-number' as const },
        { id: 4, name: 'address', type: 'long-text' as const },
        { id: 5, name: 'city', type: 'single-line-text' as const },
        { id: 6, name: 'notes', type: 'long-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'client-intake',
      title: 'New client',
      submitTo: { table: 'clients' },
      labelPlacement: 'side' as const,
      stickyActions: true,
      fields: [
        { kind: 'table-field' as const, column: 'company', label: 'Company' },
        { kind: 'table-field' as const, column: 'email', label: 'Email' },
        { kind: 'table-field' as const, column: 'phone', label: 'Phone' },
        { kind: 'table-field' as const, column: 'address', label: 'Address' },
        { kind: 'table-field' as const, column: 'city', label: 'City' },
        { kind: 'table-field' as const, column: 'notes', label: 'Notes' },
      ],
    },
  ],
}

// ── In-flight state of a hosted form's submit ────────────────────────────────
//
// While a submission is on its way, a hosted form's submit is disabled, marked busy and
// draws a spinner, and a second press files nothing. Each spec below holds the
// submission at a gate so the state is observed for as long as it lasts, with no timer
// involved.

/** A sales contact form, hosted at `/forms/contact`, in English and French. */
const pendingContactApp = {
  name: 'pending-contact-app',
  tables: [leadsTable],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { joining: 'Joining the list…' },
      fr: { joining: 'Inscription en cours…' },
    },
  },
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact Sales',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'company', required: true },
      ],
    },
    {
      id: 2,
      name: 'waitlist',
      title: 'Join the waitlist',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'company', required: true },
      ],
      display: { submitLabel: 'Join', pendingLabel: '$t:joining' },
    },
  ],
}

// A regex, not a glob: an embedded form posts to `…/submissions?surface=embed`, which a glob ending in `/submissions` does not match.
const CONTACT_SUBMISSIONS = /\/api\/forms\/contact\/submissions(\?|$)/

/** The printer's own site, which the printed-brochure form leaves for. */
const PRINTED_BROCHURE_URL = 'https://print.northwind-brochures.example/ordered'

/** Answer the printer's site from the test, so the redirect never leaves the machine. */
const answerPrintersSite = (page: Page): Promise<unknown> =>
  page.route('https://print.northwind-brochures.example/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Ordered</h1>' })
  )

/**
 * Brochure requests that leave the page once accepted (after a short or a very
 * long delay), and one whose redirect only moves to an anchor on the same page.
 */
const redirectingFormsApp = {
  name: 'brochure-app',
  tables: [leadsTable],
  forms: [
    {
      id: 1,
      name: 'brochure',
      title: 'Request the brochure',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'company', required: true },
      ],
      onSuccess: { type: 'redirect' as const, url: '/thanks' },
    },
    {
      id: 2,
      name: 'brochure-slow',
      title: 'Request the printed brochure',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'company', required: true },
      ],
      // An off-site page beside a toast: the only redirect that waits, two seconds.
      onSuccess: {
        type: 'redirect' as const,
        url: PRINTED_BROCHURE_URL,
        toast: { message: 'Your printed brochure is on its way', variant: 'success' as const },
      },
    },
    {
      id: 3,
      name: 'brochure-anchor',
      title: 'Request the brochure by email',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'company', required: true },
      ],
      onSuccess: { type: 'redirect' as const, url: '#sent' },
    },
  ],
  pages: [
    {
      name: 'thanks',
      path: '/thanks',
      meta: { lang: 'en-US', title: 'Thank you', description: 'Your brochure is on its way' },
      components: [{ type: 'text', element: 'h1', content: 'Your brochure is on its way' }],
    },
  ],
}

const SUBMIT = 'form button[type="submit"]'

test.describe('US-FORMS-DISPLAY: Per-Form Display and Theme Overrides', () => {
  test(
    'APP-FORMS-128: defaults when display block is omitted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form with no `display` block
      await startServerWithSchema({
        name: 'defaults-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Sales',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'company', required: true },
            ],
          },
        ],
      })

      // WHEN: The form is rendered
      const response = await request.get('/forms/contact')
      const html = await response.text()

      // THEN: default "Submit" button, and no progress bar — the single-page
      // layout has no per-step boundary to advance through.
      expect(response.status()).toBe(200)
      expect(html).toMatch(/\bSubmit\b/)
      expect(html).not.toMatch(/role="progressbar"/i)
    }
  )

  test(
    'APP-FORMS-131: display.submitLabel honors $t: i18n references',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose submitLabel is a $t: key resolved against app.languages.translations
      await startServerWithSchema({
        name: 'submit-label-i18n-app',
        tables: [leadsTable],
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: {
            en: { submitLabel: 'Send to Sales' },
            fr: { submitLabel: 'Envoyer aux ventes' },
          },
        },
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
            display: { submitLabel: '$t:submitLabel' },
          },
        ],
      })

      // WHEN: Rendering the form in French
      const response = await request.get('/forms/contact?lang=fr')
      const html = await response.text()

      // THEN: Submit button shows the resolved French translation, not the raw $t: key
      expect(html).toContain('Envoyer aux ventes')
      expect(html).not.toContain('$t:submitLabel')
    }
  )

  test(
    'APP-FORMS-132: display.theme overrides scope to this form only',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Two forms — one overrides theme.primaryColor, sibling does not
      await startServerWithSchema({
        name: 'theme-scope-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
            display: { theme: { primaryColor: '#0ea5e9', borderRadius: '0.5rem' } },
          },
          {
            id: 2,
            name: 'sibling',
            title: 'Sibling',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: Both forms are rendered
      const overridden = await (await request.get('/forms/contact')).text()
      const sibling = await (await request.get('/forms/sibling')).text()

      // THEN: Only the overridden form contains the per-form primary color token
      expect(overridden).toContain('#0ea5e9')
      expect(sibling).not.toContain('#0ea5e9')
    }
  )

  test(
    'APP-FORMS-133: all display properties are independently optional',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form that overrides only display.theme.primaryColor and nothing else.
      // The server boots without throwing — proof the partial config is accepted
      // (startServerWithSchema returns void; an invalid config rejects the promise).
      await startServerWithSchema({
        name: 'partial-display-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
            display: { theme: { primaryColor: '#0ea5e9' } },
          },
        ],
      })

      // WHEN: The form is rendered
      const response = await request.get('/forms/contact')
      const html = await response.text()

      // THEN: Schema accepts the partial config; only that token is overridden,
      // every other default (the "Submit" label, app-level theme) remains
      expect(response.status()).toBe(200)
      expect(html).toContain('#0ea5e9')
      expect(html).toMatch(/\bSubmit\b/)
    }
  )

  test(
    'APP-FORMS-206: form and step descriptions render inline markdown after their translation key resolves, and the meta description stays plain text',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a two-step intake form whose description and first-step
      // description are translation keys holding markdown
      await startServerWithSchema(describedIntakeApp)

      // WHEN: a visitor opens the form
      await page.goto('/forms/intake')

      // THEN: the form description reads as prose with a link and a bold line
      const description = page.locator('.form-description')
      await expect(description).toContainText('before you start.')
      const guide = description.getByRole('link', { name: 'programme guide' })
      await expect(guide).toHaveAttribute('href', '/guide')
      await expect(guide).toHaveAttribute('target', '_blank')
      await expect(guide).toHaveAttribute('rel', 'noopener noreferrer')
      await expect(description.locator('strong')).toHaveText('Every field is required.')
      await expect(description).not.toContainText('**')

      // AND: the step description is translated FIRST, then rendered — never
      // the raw key `$t:companyStepIntro`
      const stepDescription = page.locator('.step-description')
      await expect(stepDescription).not.toContainText('$t:')
      await expect(
        stepDescription.getByRole('link', { name: 'registration record' })
      ).toHaveAttribute('href', '/registration')

      // AND: the page's meta description is the same text with no markup —
      // what a search result or a link preview shows verbatim
      const meta = await page.locator('meta[name="description"]').getAttribute('content')
      expect(meta).toContain('Read the programme guide before you start.')
      expect(meta).toContain('Every field is required.')
      for (const markup of ['[', '](', '**', '<', '$t:']) {
        expect(meta).not.toContain(markup)
      }
    }
  )

  /**
   * A second regression for `APP-FORMS-206`, kept apart from the dialect
   * regression above.
   */
  // REGRESSION-SPLIT: dialect — APP-FORMS-DISPLAY-REGRESSION runs on both engines; these stories boot the default engine only
  test(
    'APP-FORMS-DISPLAY-REGRESSION-2: descriptions render inline markdown',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // Descriptions, control sizes, the in-flight state and the required
      // legend: 11 boots. The welcome and media stories, and the brand and
      // shuffle stories, are the two regressions split off below it.
      test.setTimeout(120_000)

      await test.step('Setup: boot the described two-step intake form', async () => {
        await startServerWithSchema(describedIntakeApp)
      })

      await test.step('APP-FORMS-206: descriptions render links, meta stays plain', async () => {
        await page.goto('/forms/intake')
        await expect(
          page.locator('.form-description').getByRole('link', { name: 'programme guide' })
        ).toHaveAttribute('target', '_blank')
        await expect(
          page.locator('.step-description').getByRole('link', { name: 'registration record' })
        ).toBeVisible()
        const meta = await page.locator('meta[name="description"]').getAttribute('content')
        expect(meta).not.toContain('](')
      })

      // ── Story 1: a visitor fills a form whose controls match the input component

      {
        await test.step('APP-FORMS-DISPLAY-REGRESSION-3: a visitor fills a form whose controls match the input component', async () => {
          await startServerWithSchema(waitlistApp as never, { freshDatabase: true })
          await page.goto('/waitlist')
        })

        await test.step('APP-FORMS-248: form controls take the input component height', async () => {
          const standalone = Math.round(
            (await page.locator('#newsletter-email').boundingBox())?.height ?? 0
          )
          expect(standalone).toBe(32)
          const email = await page.locator('form [name="email"]').boundingBox()
          expect(Math.round(email?.height ?? 0)).toBe(standalone)
        })
      }

      // ── Story 2: a visitor meets one control size in every form of a page

      {
        await test.step('APP-FORMS-DISPLAY-REGRESSION-4: a visitor meets one control size in every form of a page', async () => {
          await startServerWithSchema(everyFormKindApp as never, { freshDatabase: true })
          await executeQuery("INSERT INTO waitlist (email) VALUES ('mira@northwind.example')")
          await page.goto('/every-form/1')
        })

        await test.step('APP-FORMS-250: the table, endpoint and sign-in forms take the input component height', async () => {
          const standalone = Math.round(
            (await page.locator('#newsletter-email').boundingBox())?.height ?? 0
          )
          expect(standalone).toBe(32)
          for (const selector of [
            '#crud-form [name="email"]',
            '#endpoint-form [name="nickname"]',
            '#auth-form input[type="email"]',
          ]) {
            await expect(page.locator(selector)).toBeVisible()
            const box = await page.locator(selector).boundingBox()
            expect(Math.round(box?.height ?? 0), selector).toBe(standalone)
          }
        })
      }

      // ── Story 3: a visitor fills a long hosted form laid out as a settings page

      {
        await test.step('APP-FORMS-DISPLAY-REGRESSION-5: a visitor fills a long hosted form laid out as a settings page', async () => {
          await startServerWithSchema(sideLabelIntakeApp, { freshDatabase: true })
          await page.setViewportSize({ width: 1280, height: 500 })
          await page.goto('/forms/client-intake')
        })

        await test.step('APP-FORMS-285: side labels and a sticky bar on a hosted form', async () => {
          await page.getByLabel('Company').fill('Atelier Rousseau')
          await page.evaluate(() => window.scrollTo(0, 0))
          await expect(page.getByText('1 unsaved change')).toBeInViewport()
        })
      }
      {
        // APP-FORMS-DISPLAY-PENDING-REGRESSION: the in-flight state, on its own app
        const submit = page.locator('form button[type="submit"]')

        await test.step('APP-FORMS-DISPLAY-PENDING-REGRESSION: boot the contact and waitlist forms', async () => {
          await startServerWithSchema(pendingContactApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-298 + APP-FORMS-300: one press, one submission, the button says so meanwhile', async () => {
          const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
          await page.goto('/forms/contact')
          await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
          await page.locator('[name="company"]').fill('Atelier Dupont')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          await pressAgain(page, submit)
          await page.locator('[name="company"]').press('Enter')
          expect(submissions.count()).toBe(1)
          submissions.release()
          await expectAtRest(submit, 'Submit')
          const result = await executeQuery('SELECT count(*)::int AS n FROM leads')
          expect((result.rows[0] as { readonly n: number }).n).toBe(1)
          await page.unroute(CONTACT_SUBMISSIONS)
        })

        await test.step('APP-FORMS-301: the configured word, translated, and the French default', async () => {
          const waitlist = await holdRequests(page, /\/api\/forms\/waitlist\/submissions(\?|$)/)
          await page.goto('/forms/waitlist?lang=fr')
          await page.locator('[name="email"]').fill('paul@boulangerie-martin.example')
          await page.locator('[name="company"]').fill('Boulangerie Martin')
          await submit.click()
          await expectInFlight(submit, 'Inscription en cours…')
          waitlist.release()
          const contact = await holdRequests(page, CONTACT_SUBMISSIONS)
          await page.goto('/forms/contact?lang=fr')
          await page.locator('[name="email"]').fill('lea@cafe-lumiere.example')
          await page.locator('[name="company"]').fill('Café Lumière')
          await submit.click()
          await expectInFlight(submit, 'Envoi…')
          contact.release()
          await page.unroute(CONTACT_SUBMISSIONS)
        })

        await test.step('APP-FORMS-302: a refusal gives the button back and focuses the named field', async () => {
          const refusal = await holdRequests(page, CONTACT_SUBMISSIONS, {
            answer: {
              status: 422,
              body: {
                message: 'Please check the highlighted fields.',
                fieldErrors: [{ name: 'company', message: 'company is already a customer' }],
              },
            },
          })
          await page.goto('/forms/contact')
          await page.locator('[name="email"]').fill('ada@northwind.example')
          await page.locator('[name="company"]').fill('Northwind')
          await submit.click()
          refusal.release()
          await expectAtRest(submit, 'Submit')
          await expect(page.locator('[name="company"]')).toBeFocused()
          await expect(page.locator('[data-form-toast]')).toContainText(
            'Please check the highlighted fields.'
          )
          await page.unroute(CONTACT_SUBMISSIONS)
        })

        await test.step('APP-FORMS-303: a refusal naming no field gives the button back focused', async () => {
          const outage = await holdRequests(page, CONTACT_SUBMISSIONS, {
            answer: {
              status: 503,
              body: { message: 'The service is unavailable, try again shortly.' },
            },
          })
          await page.goto('/forms/contact')
          await page.locator('[name="email"]').fill('lea@cafe-lumiere.example')
          await page.locator('[name="company"]').fill('Café Lumière')
          await submit.click()
          outage.release()
          await expectAtRest(submit, 'Submit')
          await expect(submit).toBeFocused()
          await page.unroute(CONTACT_SUBMISSIONS)
        })

        await test.step('APP-FORMS-299: the same form placed on an app page with formRef', async () => {
          await startServerWithSchema(
            {
              ...pendingContactApp,
              pages: [
                {
                  name: 'contact-page',
                  path: '/contact',
                  meta: { lang: 'en-US', title: 'Contact us', description: 'Talk to sales' },
                  components: [{ type: 'form', formRef: 'contact' }],
                },
              ],
            } as never,
            { freshDatabase: true }
          )
          const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
          await page.goto('/contact')
          await page.locator('[name="email"]').fill('ada@northwind.example')
          await page.locator('[name="company"]').fill('Northwind')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          expect(submissions.count()).toBe(1)
          submissions.release()
          await expectAtRest(submit, 'Submit')
          await page.unroute(CONTACT_SUBMISSIONS)
        })

        await test.step('APP-FORMS-304: the spinner stands still under reduced motion', async () => {
          const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
          await page.emulateMedia({ reducedMotion: 'reduce' })
          await page.goto('/forms/contact')
          await page.locator('[name="email"]').fill('grace@harbour.example')
          await page.locator('[name="company"]').fill('Harbour')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          expect(
            await submit
              .locator('[data-loading="true"]')
              .evaluate((element) => getComputedStyle(element).animationName)
          ).toBe('none')
          submissions.release()
          await page.emulateMedia({ reducedMotion: 'no-preference' })
        })

        await test.step('APP-FORMS-307: a redirect to another page keeps the submit in flight until it leaves', async () => {
          await startServerWithSchema(redirectingFormsApp as never, { freshDatabase: true })
          const brochure = await holdRequests(page, /\/api\/forms\/brochure\/submissions(\?|$)/)
          await page.goto('/forms/brochure')
          await page.locator('[name="email"]').fill('ada@northwind.example')
          await page.locator('[name="company"]').fill('Northwind')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          const released = await watchPendingRelease(page, SUBMIT)
          brochure.release()
          await expect(page).toHaveURL('/thanks')
          expect(released()).toBe(false)
        })

        await test.step('APP-FORMS-308: a page shown again from the back-forward cache shows the submit at rest', async () => {
          await answerPrintersSite(page)
          await page.goto('/forms/brochure-slow')
          await page.locator('[name="email"]').fill('grace@harbour.example')
          await page.locator('[name="company"]').fill('Harbour')
          const accepted = page.waitForResponse(
            (response) =>
              response.url().includes('/api/forms/brochure-slow/submissions') && response.ok()
          )
          await submit.click()
          await accepted
          await expectInFlight(submit, 'Sending…')
          await showAgainFromCache(page)
          await expectAtRest(submit, 'Submit')
        })

        await test.step('APP-FORMS-309: after a submission that stays on the page, the focus is back on the submit', async () => {
          await startServerWithSchema(pendingContactApp, { freshDatabase: true })
          const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
          await page.goto('/forms/contact')
          await page.locator('[name="email"]').fill('lea@cafe-lumiere.example')
          await page.locator('[name="company"]').fill('Café Lumière')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          submissions.release()
          await expectAtRest(submit, 'Submit')
          await expect(submit).toBeFocused()
          expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('MAIN')
        })
      }

      await test.step('APP-FORMS-381: the required legend and a refused field reason are set at the label size', async () => {
        await startServerWithSchema(
          {
            name: 'volunteer-signup',
            tables: [
              {
                id: 1,
                name: 'volunteers',
                fields: [{ id: 1, name: 'email', type: 'email', required: true }],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'volunteer',
                title: 'Volunteer at the food bank',
                submitTo: { table: 'volunteers' },
                fields: [{ kind: 'table-field', column: 'email', label: 'Email', required: true }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/volunteer')
        const legend = page.locator('[data-form-required-legend]')
        await expect(legend).toHaveText('Fields marked * are required')
        await page.locator('form button[type="submit"]').click()
        const reason = page.locator('[data-field-error="email"]')
        await expect(reason).toBeVisible()
        const label = await fontSizeOf(page.locator('label[for="field-email"]'))
        expect(await fontSizeOf(legend)).toBe(label)
        expect(await fontSizeOf(reason)).toBe(label)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 53s — one regression of 27 boots ran 48-53 s alone and 66 s under file load against 120 s; the welcome and media stories are split off so each of the three finishes inside a third of its timeout
  test(
    'APP-FORMS-DISPLAY-WELCOME-MEDIA-REGRESSION: a guest is welcomed to a tasting survey and meets its pictures, videos, sounds, menu and embeds',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      test.setTimeout(120_000)

      await test.step('APP-FORMS-515: media read from outside the rules, or a lookalike of YouTube, is refused when the config is read', async () => {
        for (const [media, quoted] of [
          [{ ...TAGINE_IMAGE, src: 'javascript:alert(1)' }, /javascript:alert\(1\)/],
          [
            { ...SPRING_MENU_PDF, src: 'https://files.example.org/menu.pdf' },
            /files\.example\.org/,
          ],
          [
            { ...CHEF_EMBED, src: 'https://www.youtube.com.example.org/watch?v=M7lc1UVf-VE' },
            /www\.youtube\.com\.example\.org/,
          ],
        ] as const) {
          await expect(
            startServerWithSchema(
              mediaTastingApp('tasting-media-refused-app', [
                { kind: 'section' as const, heading: 'The tagine', media },
              ])
            )
          ).rejects.toThrow(quoted)
        }
      })

      await test.step('APP-FORMS-575: the welcome holds the questions until its start button is pressed, then focuses the first', async () => {
        await startServerWithSchema(
          tastingApp(
            'tasting-welcome-defaults-app',
            { description: 'Five questions. [How we use your answers](/privacy)' },
            {}
          ),
          { freshDatabase: true }
        )
        await page.goto('/forms/tasting')
        await expect(emailBox(page)).toBeHidden()
        await startButton(page, 'Start').click()
        await expect(emailBox(page)).toBeFocused()
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      })

      await test.step("APP-FORMS-576: the welcome takes the form's title and description, and its button reads Commencer in French", async () => {
        await page.goto('/forms/tasting')
        await expect(
          page.getByRole('heading', { level: 1, name: 'Taste the new menu' })
        ).toBeVisible()
        await expect(page.getByRole('link', { name: 'How we use your answers' })).toHaveAttribute(
          'target',
          '_blank'
        )
        await page.goto('/forms/tasting?lang=fr')
        await expect(startButton(page, 'Commencer')).toBeVisible()
      })

      await test.step('APP-FORMS-509: a formRef placement draws no welcome, and a reload shows it again', async () => {
        await page.goto('/tasting-evening')
        await expect(emailBox(page)).toBeVisible()
        await expect(startButton(page, 'Start')).toHaveCount(0)
        await page.goto('/forms/tasting')
        await startButton(page, 'Start').click()
        await page.reload()
        await expect(startButton(page, 'Start')).toBeVisible()
      })

      await test.step('APP-FORMS-510: a {{name}} in the welcome is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            tastingApp(
              'tasting-welcome-recall-app',
              {},
              { description: 'Welcome back, {{email}}.' }
            )
          )
        ).rejects.toThrow(/tasting[\s\S]*email/)
      })

      await test.step('APP-FORMS-506: a multi-step form shows the welcome before its first step only', async () => {
        await startServerWithSchema(
          tastingApp('tasting-welcome-steps-app', {
            layout: 'multi-step' as const,
            steps: [
              { id: 'you', title: 'About you', fields: ['email'] },
              { id: 'dish', title: 'The tagine', fields: ['tagine_taste'] },
            ],
          }),
          { freshDatabase: true }
        )
        await page.goto('/forms/tasting')
        await expect(page.getByRole('button', { name: 'Next' })).toBeHidden()
        await startButton(page).click()
        await emailBox(page).fill('karim.benali@example.org')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(
          page.getByRole('radiogroup', { name: 'How did the tagine taste?' })
        ).toBeVisible()
        await expect(startButton(page)).toBeHidden()
      })

      await test.step('APP-FORMS-507: an edit link opens on the questions with the answers, never on the welcome', async () => {
        await startServerWithSchema(
          tastingApp('tasting-welcome-return-app', { editAfterSubmit: { window: '48h' } }),
          { freshDatabase: true }
        )
        const sent = await page.request.post('/api/forms/tasting/submissions', {
          data: { email: 'lea.moreau@example.org', tagine_taste: 'bland' },
        })
        const { editUrl } = (await sent.json()) as { readonly editUrl: string }
        await page.goto(editUrl)
        await expect(emailBox(page)).toHaveValue('lea.moreau@example.org')
        await expect(startButton(page)).toHaveCount(0)
      })

      await test.step('APP-FORMS-508: without JavaScript the start is a link to the questions, and a refused post opens on them', async () => {
        await startServerWithSchema(
          tastingApp('tasting-welcome-nojs-app', {
            fields: [
              tastingEmail,
              {
                kind: 'standalone' as const,
                name: 'dish_moments',
                label: 'When would you order each dish?',
                inputType: 'matrix' as const,
                required: true,
                matrix: {
                  rows: [{ value: 'tagine', label: 'Lamb tagine' }],
                  columns: [
                    { value: 'lunch', label: 'At lunch' },
                    { value: 'dinner', label: 'At dinner' },
                  ],
                  multiple: true,
                },
              },
            ],
          }),
          { freshDatabase: true }
        )
        await page.goto('/forms/tasting')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/forms/tasting')
        const start = still.getByRole('link', { name: 'Begin the tasting' })
        await expect(still.locator((await start.getAttribute('href')) ?? '')).toHaveCount(1)
        await emailBox(still).fill('paul.girard@example.org')
        await still.getByRole('button', { name: 'Send my answers' }).click()
        await expect(emailBox(still)).toHaveValue('paul.girard@example.org')
        await expect(still.getByRole('link', { name: 'Begin the tasting' })).toHaveCount(0)
        await noScript.close()
      })

      await test.step('APP-FORMS-511: a section picture is drawn at its place, lazily, and a question picture between its label and its control', async () => {
        await startServerWithSchema(
          mediaTastingApp('tasting-media-app', [
            { kind: 'section' as const, heading: 'The tagine', media: TAGINE_IMAGE },
            { kind: 'section' as const, heading: 'In the kitchen', media: KITCHEN_VIDEO },
            { kind: 'section' as const, heading: 'From the chef', media: CHEF_AUDIO },
            { kind: 'section' as const, heading: 'How we cook it', media: CHEF_EMBED },
            {
              kind: 'table-field' as const,
              column: 'comments',
              label: 'Anything on the printed menu we should change?',
              media: SPRING_MENU_PDF,
            },
            {
              ...tagineQuestion,
              media: {
                ...TAGINE_IMAGE,
                alt: 'The tagine as it is served',
                caption: 'With mint tea',
              },
            },
          ]),
          { freshDatabase: true }
        )
        await page.route(/youtube|ytimg|vimeo/, (route) =>
          route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>player</title>' })
        )
        await page.goto('/forms/tasting')
        await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toHaveAttribute(
          'loading',
          'lazy'
        )
        const plated = fieldWrapper(page, 'tagine_taste').getByRole('img', {
          name: 'The tagine as it is served',
        })
        expect(
          await comesBefore(plated, page.getByRole('radio', { name: 'Bland', exact: true }))
        ).toBe(true)
        await expect(page.getByText('With mint tea')).toBeVisible()
      })

      await test.step('APP-FORMS-512: a video asks for its size only, with captions, and a sound for nothing', async () => {
        const video = page.locator('video')
        await expect(video).toHaveAccessibleName('In our kitchen')
        await expect(video).toHaveAttribute('preload', 'metadata')
        await expect(video.locator('track')).toHaveAttribute('kind', 'captions')
        await expect(page.locator('audio')).toHaveAttribute('preload', 'none')
      })

      await test.step('APP-FORMS-513: a PDF of this site is framed by its title, with a new-tab link', async () => {
        await expect(page.locator('iframe[title="The spring menu"]')).toHaveAttribute(
          'src',
          SPRING_MENU_PDF.src
        )
        await expect(page.getByRole('link', { name: /The spring menu/ })).toHaveAttribute(
          'target',
          '_blank'
        )
      })

      await test.step('APP-FORMS-514: an embed is a button until pressed, then a sandboxed frame on the player built from its id', async () => {
        await page.getByRole('button', { name: /Our chef cooks the tagine/ }).click()
        const player = page.locator('iframe[title="Our chef cooks the tagine"]')
        await expect(player).toHaveAttribute(
          'src',
          'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE'
        )
        await expect(player).toHaveAttribute(
          'sandbox',
          'allow-scripts allow-same-origin allow-presentation'
        )
      })

      await test.step("APP-FORMS-516: markup in a media's alt text, title or caption is printed as written", async () => {
        const hostile = '<img src=x onerror="window.__mediaRan=true">'
        await startServerWithSchema(
          mediaTastingApp('tasting-media-text-app', [
            {
              kind: 'section' as const,
              heading: 'The tagine',
              media: { ...TAGINE_IMAGE, caption: `Chef's pick ${hostile}` },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/forms/tasting')
        await expect(page.getByText(`Chef's pick ${hostile}`)).toBeVisible()
        await expect(page.locator('img[src="x"]')).toHaveCount(0)
      })

      await test.step("APP-FORMS-517: a hidden section hides its media, and a question's media moves with it", async () => {
        await startServerWithSchema(
          mediaTastingApp(
            'tasting-media-shuffle-app',
            [
              {
                kind: 'standalone' as const,
                name: 'had_tagine',
                label: 'Did you have the tagine?',
                inputType: 'radio' as const,
                options: [
                  { value: 'yes', label: 'Yes' },
                  { value: 'no', label: 'No' },
                ],
              },
              {
                kind: 'section' as const,
                heading: 'The tagine',
                media: TAGINE_IMAGE,
                visibleWhen: { field: 'had_tagine', operator: 'eq' as const, value: 'yes' },
              },
              {
                ...menuQuestion('dessert', 'Which dessert did you have?'),
                media: { ...TAGINE_IMAGE, src: '/menu/pear-tart.avif', alt: 'A pear tart' },
              },
              menuQuestion('drink', 'What did you drink?'),
            ],
            { shuffle: { questions: true } }
          ),
          { freshDatabase: true }
        )
        await page.goto('/forms/tasting')
        await expect(
          fieldWrapper(page, 'dessert').getByRole('img', { name: 'A pear tart' })
        ).toBeVisible()
        await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeHidden()
        await page.getByRole('radio', { name: 'Yes', exact: true }).check()
        await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeVisible()
      })

      await test.step('APP-FORMS-550: captions read from another site are refused when the config is read', async () => {
        const captions = 'https://cdn.example.org/kitchen.en.vtt'
        await expect(
          startServerWithSchema(
            mediaTastingApp('tasting-captions-refused-app', [
              {
                kind: 'section' as const,
                heading: 'In the kitchen',
                media: { ...KITCHEN_VIDEO, captions },
              },
            ])
          )
        ).rejects.toThrow(captions)
      })

      await test.step('APP-FORMS-545: one level-1 heading with or without JavaScript, the form title a level-2 heading under the welcome', async () => {
        await startServerWithSchema(
          tastingApp(
            'tasting-welcome-headings-app',
            {},
            { ...TASTING_WELCOME, title: 'Welcome to the tasting evening' }
          ),
          { freshDatabase: true }
        )
        await page.goto('/forms/tasting')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/forms/tasting')
        await expect(still.getByRole('heading', { level: 1 })).toHaveText(
          'Welcome to the tasting evening'
        )
        await expect(
          still.getByRole('heading', { level: 2, name: 'Taste the new menu' })
        ).toBeVisible()
        await noScript.close()
        await startButton(page).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Taste the new menu')
      })

      await test.step('APP-FORMS-546: an embed on a step fetched later is a button that loads its player in place', async () => {
        await startServerWithSchema(embedOnLaterStepApp('tasting-embed-steps-app'), {
          freshDatabase: true,
        })
        await page.goto('/forms/tasting')
        await emailBox(page).fill('nadia.haddad@example.org')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByRole('button', { name: /Our chef cooks the tagine/ }).click()
        await expect(
          fieldWrapper(page, 'tagine_taste').locator('iframe[title="Our chef cooks the tagine"]')
        ).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE')
      })

      await test.step("APP-FORMS-549: a refused post without JavaScript keeps the embeddable form page's policy and its media", async () => {
        await startServerWithSchema(embeddableMediaApp('tasting-embeddable-media-app'), {
          mode: 'spawn',
          env: { SOVRIUM_FORM_EMBED_ORIGINS: RESTAURANT_ORIGIN },
        })
        await page.goto('/forms/tasting')
        const servedPolicy =
          (await page.request.get('/forms/tasting')).headers()['content-security-policy'] ?? ''
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/forms/tasting')
        await emailBox(still).fill('omar.chaoui@example.org')
        await still
          .locator('form[data-form-name="tasting"]')
          .evaluate((form) => form.setAttribute('novalidate', ''))
        const refused = still.waitForResponse(
          (response) =>
            response.url().includes('/api/forms/tasting/submissions') &&
            response.request().method() === 'POST'
        )
        await still.getByRole('button', { name: 'Send my answers' }).click()
        const answer = await refused
        expect(answer.status()).toBe(400)
        expect(answer.headers()['content-security-policy']).toBe(servedPolicy)
        expect(servedPolicy).toContain(`frame-ancestors 'self' ${RESTAURANT_ORIGIN}`)
        await expect(still.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeVisible()
        await noScript.close()
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 53s — one regression of 27 boots ran 48-53 s alone and 66 s under file load against 120 s; the brand and shuffle stories are split off so each of the three finishes inside a third of its timeout
  test(
    'APP-FORMS-DISPLAY-BRAND-SHUFFLE-REGRESSION: a volunteer meets the food bank brand on every step, and a diner the menu questions in an order of their own',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      test.setTimeout(120_000)

      await test.step('APP-FORMS-425: a form image read from outside this site and https is refused when the config is read', async () => {
        await expect(
          startServerWithSchema({
            ...foodBankApp,
            forms: [
              {
                ...brandedVolunteerForm,
                display: {
                  coverImage: { src: 'javascript:alert(document.cookie)', alt: 'Cover' },
                },
              },
            ],
          })
        ).rejects.toThrow(/javascript:alert\(document\.cookie\)/)
        await expect(
          startServerWithSchema({
            ...foodBankApp,
            forms: [
              {
                ...brandedVolunteerForm,
                display: { favicon: 'data:image/png;base64,iVBORw0KGgo=' },
              },
            ],
          })
        ).rejects.toThrow(/data:image\/png;base64/)
        await startServerWithSchema(foodBankApp, { freshDatabase: true })
        await page.goto('/forms/volunteer')
        await expect(page.getByLabel('Full name')).toBeVisible()
      })

      await test.step('APP-FORMS-422: the cover image, then the logo, then the title', async () => {
        const title = page.getByRole('heading', { level: 1, name: 'Volunteer at the spring fair' })
        const cover = page.getByRole('img', { name: SPRING_FAIR_COVER.alt })
        const logo = page.getByRole('img', { name: FOOD_BANK_LOGO.alt })
        await expect(cover).toHaveAttribute('src', SPRING_FAIR_COVER.src)
        await expect(logo).toHaveAttribute('src', FOOD_BANK_LOGO.src)
        expect(await comesBefore(cover, logo)).toBe(true)
        expect(await comesBefore(logo, title)).toBe(true)
      })

      await test.step('APP-FORMS-492: the cover sits in a 3:1 frame and is asked for first', async () => {
        const cover = page.getByRole('img', { name: SPRING_FAIR_COVER.alt })
        await expect(cover).toHaveAttribute('fetchpriority', 'high')
        const box = await cover.boundingBox()
        expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(3, 1)
      })

      await test.step('APP-FORMS-424: the form page links its own icon, the home page the app one', async () => {
        const formIcon = iconHrefOf(await (await page.request.get('/forms/volunteer')).text())
        expect(new URL(formIcon!, 'http://app.test/forms/volunteer').pathname).toBe(
          '/brand/food-bank.png'
        )
        expect(iconHrefOf(await (await page.request.get('/')).text())).toContain('favicon.svg')
      })

      await test.step('APP-FORMS-426: a formRef placement draws no brand and keeps the page icon', async () => {
        await page.goto('/get-involved')
        await expect(page.getByLabel('Full name')).toBeVisible()
        await expect(page.getByRole('img', { name: SPRING_FAIR_COVER.alt })).toHaveCount(0)
        await expect(page.getByRole('img', { name: FOOD_BANK_LOGO.alt })).toHaveCount(0)
        const icon = iconHrefOf(await (await page.request.get('/get-involved')).text())
        expect(icon).toContain('favicon.svg')
        expect(icon).not.toContain('food-bank.png')
      })

      await test.step('APP-FORMS-423: the brand stays at the top of every step', async () => {
        await startServerWithSchema(
          {
            ...foodBankApp,
            forms: [
              {
                ...brandedVolunteerForm,
                layout: 'multi-step' as const,
                steps: [
                  { id: 'about', title: 'About you', fields: ['full_name'] },
                  { id: 'contact', title: 'How to reach you', fields: ['email'] },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/volunteer')
        await page.getByLabel('Full name').fill('Amara Okafor')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(page.getByLabel('Email')).toBeVisible()
        const title = page.getByRole('heading', { level: 1, name: 'Volunteer at the spring fair' })
        const cover = page.getByRole('img', { name: SPRING_FAIR_COVER.alt })
        await expect(cover).toBeVisible()
        await expect(page.getByRole('img', { name: FOOD_BANK_LOGO.alt })).toBeVisible()
        expect(await comesBefore(cover, title)).toBe(true)
      })

      await test.step('APP-FORMS-431: a shuffle naming a stray or choiceless field is refused', async () => {
        await expect(
          startServerWithSchema(menuSurveyShuffled({ questions: true, keepInPlace: ['emial'] }))
        ).rejects.toThrow(/menu-survey[\s\S]*emial|emial[\s\S]*menu-survey/)
        await expect(
          startServerWithSchema(menuSurveyShuffled({ options: ['comments'] }))
        ).rejects.toThrow(/comments/)
        await expect(
          startServerWithSchema(menuSurveyShuffled({ options: ['dessrt'] }))
        ).rejects.toThrow(/dessrt/)
      })

      await test.step('APP-FORMS-427 + APP-FORMS-428: questions shuffle under their section, keepInPlace stays', async () => {
        await startServerWithSchema(
          menuSurveyShuffled({ questions: true, keepInPlace: ['email', 'comments'] }),
          { freshDatabase: true }
        )
        const everyName = ['email', ...MENU_QUESTION_NAMES, 'comments']
        const orders = new Set<string>()
        for (let visit = 0; visit < VISITS; visit++) {
          await page.goto('/forms/menu-survey')
          const order = await visibleQuestionOrder(page, everyName)
          expect(order[0]).toBe('email')
          expect(order.at(-1)).toBe('comments')
          expect([...order.slice(1, -1)].sort()).toEqual([...MENU_QUESTION_NAMES].sort())
          orders.add(order.join(','))
        }
        expect(orders.size).toBeGreaterThan(1)
      })

      await test.step('APP-FORMS-429 + APP-FORMS-430: shuffled options store the chosen value', async () => {
        const dishes = [
          { value: 'leek-soup', label: 'Leek soup' },
          { value: 'risotto', label: 'Mushroom risotto' },
          { value: 'tagine', label: 'Lamb tagine' },
          { value: 'pear-tart', label: 'Pear tart' },
        ]
        await startServerWithSchema(
          {
            name: 'menu-vote-app',
            tables: [menuSurveyTable],
            forms: [
              {
                id: 1,
                name: 'menu-vote',
                title: 'Keep one dish',
                submitTo: { table: 'menu_responses' },
                layout: 'multi-step' as const,
                fields: [
                  ...MENU_QUESTIONS.slice(0, 3),
                  { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                  {
                    kind: 'standalone' as const,
                    name: 'dish_to_keep',
                    label: 'Which dish should stay on the menu?',
                    inputType: 'radio' as const,
                    options: dishes,
                  },
                ],
                steps: [
                  { id: 'meal', title: 'Your meal', fields: ['starter', 'main_course', 'dessert'] },
                  { id: 'vote', title: 'Your vote', fields: ['email', 'dish_to_keep'] },
                ],
                display: { shuffle: { questions: true, options: ['dish_to_keep'] } },
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/menu-vote')
        const meal = ['starter', 'main_course', 'dessert']
        expect([...(await visibleQuestionOrder(page, [...meal, 'email']))].sort()).toEqual(
          [...meal].sort()
        )
        await page.getByLabel('Which starter did you have?').fill('Leek soup')
        await page.getByLabel('Which main course did you have?').fill('Mushroom risotto')
        await page.getByLabel('Which dessert did you have?').fill('Pear tart')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('Email').fill('theo.lambert@example.org')
        await page.getByRole('radio', { name: 'Lamb tagine', exact: true }).click()
        await page.locator(SUBMIT).click()
        await expect
          .poll(async () => (await findSubmissionsByFormName(executeQuery, 'menu-vote'))[0]?.data)
          .toMatchObject({ starter: 'Leek soup', dessert: 'Pear tart', dish_to_keep: 'tagine' })
      })
    }
  )

  eachDialect('APP-FORMS-DISPLAY-REGRESSION', (dialect) => {
    test(
      'APP-FORMS-DISPLAY-REGRESSION: full display-overrides workflow',
      { tag: ['@regression', '@domain:forms'] },
      async ({ startServerWithSchema, request }) => {
        // Covers: APP-FORMS-128, APP-FORMS-131, APP-FORMS-132, APP-FORMS-133

        await test.step('APP-FORMS-128 + APP-FORMS-132 + APP-FORMS-133: Boot one form with full display overrides + a sibling with defaults', async () => {
          await startServerWithSchema(
            {
              name: 'display-regression-app',
              tables: [leadsTable],
              languages: {
                default: 'en',
                supported: [
                  { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
                ],
                translations: {
                  en: { submitLabel: 'Send to Sales' },
                },
              },
              forms: [
                {
                  id: 1,
                  name: 'contact',
                  title: 'Contact Sales',
                  submitTo: { table: 'leads' },
                  fields: [
                    { kind: 'table-field', column: 'email', required: true },
                    { kind: 'table-field', column: 'company', required: true },
                  ],
                  display: {
                    submitLabel: '$t:submitLabel',
                    theme: {
                      primaryColor: '#0ea5e9',
                      backgroundColor: '#f8fafc',
                      borderRadius: '0.5rem',
                    },
                  },
                },
                {
                  id: 2,
                  name: 'defaults',
                  title: 'Defaults Form',
                  submitTo: { table: 'leads' },
                  fields: [{ kind: 'table-field', column: 'email', required: true }],
                },
              ],
            },
            { databaseEngine: dialect }
          )
        })

        await test.step('APP-FORMS-131: Submit label resolves through $t: chain', async () => {
          const html = await (await request.get('/forms/contact')).text()
          expect(html).toContain('Send to Sales')
        })

        await test.step('APP-FORMS-132: Theme tokens scope to overriding form only', async () => {
          const overridden = await (await request.get('/forms/contact')).text()
          const sibling = await (await request.get('/forms/defaults')).text()
          expect(overridden).toContain('#0ea5e9')
          expect(sibling).not.toContain('#0ea5e9')
        })

        await test.step('APP-FORMS-128: Defaults form has no progress bar and the default Submit label', async () => {
          const html = await (await request.get('/forms/defaults')).text()
          expect(html).toMatch(/\bSubmit\b/)
          expect(html).not.toMatch(/role="progressbar"/i)
        })
      }
    )
  })

  // ───────────────────────────────────────────────────────────────────────────
  // One control size for forms and standalone inputs (248)
  //
  // One recipe (DEC-244 point 7a): a form's controls take the `input` component's size,
  // the design system's control height (32 px, h-8), and its labels a 19 px line.
  // ───────────────────────────────────────────────────────────────────────────

  const waitlistApp = {
    name: 'waitlist-app',
    tables: [
      {
        id: 1,
        name: 'waitlist',
        fields: [
          { id: 1, name: 'email', type: 'email' as const, required: true },
          { id: 2, name: 'company', type: 'single-line-text' as const },
          {
            id: 3,
            name: 'team_size',
            type: 'single-select' as const,
            options: ['1–10', '11–50', '51+'],
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'join-waitlist',
        title: 'Join the waitlist',
        submitTo: { table: 'waitlist' },
        fields: [
          { kind: 'table-field' as const, column: 'email', required: true },
          { kind: 'table-field' as const, column: 'company' },
          { kind: 'table-field' as const, column: 'team_size' },
        ],
      },
    ],
    pages: [
      {
        name: 'waitlist',
        path: '/waitlist',
        meta: { lang: 'en-US', title: 'Waitlist', description: 'Join the Fieldday waitlist' },
        components: [
          {
            type: 'input',
            props: { id: 'newsletter-email', placeholder: 'you@company.example' },
          },
          { type: 'form', formRef: 'join-waitlist' },
        ],
      },
    ],
  }

  test(
    'APP-FORMS-248: a form draws its controls at the size of an input component, under 19 px labels',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a waitlist page holding an input component and the waitlist form
      await startServerWithSchema(waitlistApp as never)

      // WHEN: a visitor opens it
      await page.goto('/waitlist')
      const form = page.locator('form')
      await expect(form.locator('[name="email"]')).toBeVisible()

      // THEN (control): the input component is drawn at the design system's
      // control height
      const standalone = page.locator('#newsletter-email')
      const controlHeight = Math.round((await standalone.boundingBox())?.height ?? 0)
      expect(controlHeight).toBe(32)

      // THEN: every control of the form is drawn at that same height
      for (const name of ['email', 'company', 'team_size']) {
        const box = await form.locator(`[name="${name}"]`).boundingBox()
        expect(Math.round(box?.height ?? 0), `${name} control height`).toBe(controlHeight)
      }

      // AND: each label reads on a 19 px line above its control
      const labels = form.locator('label')
      await expect(labels.first()).toBeVisible()
      for (const label of await labels.all()) {
        const box = await label.boundingBox()
        expect(Math.round(box?.height ?? 0), `label "${await label.innerText()}"`).toBe(19)
      }
    }
  )

  // Every form the engine draws, one control size (APP-FORMS-250)
  //
  // A hosted `app.forms[]` form (APP-FORMS-248), a page form bound to a table (`action:
  // crud`), a page form posting to an endpoint (`endpoint`) and a sign-in form
  // (`action: auth`) draw one size: every single-line input and dropdown the engine
  // draws in a FORM is the input component's height (DEC-247 point 10); the compact
  // controls an island draws outside any form — a filter bar, a pager's page box, a
  // grid cell editor — are not forms and keep their size.
  const everyFormKindApp = {
    name: 'every-form-kind',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'waitlist',
        fields: [
          { id: 1, name: 'email', type: 'email' as const, required: true },
          { id: 2, name: 'company', type: 'single-line-text' as const },
          {
            id: 3,
            name: 'team_size',
            type: 'single-select' as const,
            options: ['1–10', '11–50', '51+'],
          },
        ],
        permissions: { create: 'all' as const, read: 'all' as const, update: 'all' as const },
      },
    ],
    pages: [
      {
        // A page form bound to a table EDITS a row (adding one is a `forms[]` entry,
        // measured above), so the page reads one waitlist row.
        name: 'forms',
        path: '/every-form/:id',
        meta: { lang: 'en-US', title: 'Forms', description: 'Every kind of form' },
        components: [
          {
            type: 'input',
            props: { id: 'newsletter-email', placeholder: 'you@company.example' },
          },
          {
            type: 'form',
            props: { id: 'crud-form' },
            dataSource: { table: 'waitlist', mode: 'single' as const, param: 'id' },
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'waitlist',
              submitLabel: 'Save',
            },
          },
          {
            type: 'form',
            props: { id: 'endpoint-form' },
            endpoint: {
              url: '/api/mock/preferences',
              method: 'POST' as const,
              submitLabel: 'Save',
            },
            fields: [
              { field: 'nickname', control: 'text' as const, label: 'Nickname' },
              {
                field: 'plan',
                control: 'select' as const,
                label: 'Plan',
                options: [
                  { label: 'Monthly', value: 'monthly' },
                  { label: 'Annual', value: 'annual' },
                ],
              },
            ],
          },
          {
            type: 'form',
            props: { id: 'auth-form' },
            action: { type: 'auth' as const, method: 'login' as const, strategy: 'email' as const },
          },
        ],
      },
    ],
  }

  test(
    'APP-FORMS-250: a form bound to a table, a form posting to an endpoint and a sign-in form draw their controls at the size of an input component',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one page holding an input component and one form of each kind
      await startServerWithSchema(everyFormKindApp as never)
      await executeQuery("INSERT INTO waitlist (email) VALUES ('mira@northwind.example')")

      // WHEN: a visitor opens it
      await page.goto('/every-form/1')
      for (const form of ['#crud-form', '#endpoint-form', '#auth-form']) {
        await expect(page.locator(`${form} input:not([type="hidden"])`).first()).toBeVisible()
      }

      // THEN (control): the input component is drawn at the control height
      const controlHeight = Math.round(
        (await page.locator('#newsletter-email').boundingBox())?.height ?? 0
      )
      expect(controlHeight).toBe(32)

      // THEN: every single-line control of every form is drawn at that height
      const heights: Record<string, number> = {}
      for (const form of ['#crud-form', '#endpoint-form', '#auth-form']) {
        const controls = page.locator(
          `${form} input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]), ${form} select:not([multiple])`
        )
        expect(await controls.count(), `${form} holds controls`).toBeGreaterThan(0)
        for (const [index, control] of (await controls.all()).entries()) {
          const name = (await control.getAttribute('name')) ?? `#${index}`
          heights[`${form} ${name}`] = Math.round((await control.boundingBox())?.height ?? 0)
        }
      }
      expect(heights).toEqual(
        Object.fromEntries(Object.keys(heights).map((key) => [key, controlHeight]))
      )
    }
  )
})

test.describe('US-FORMS-DISPLAY: the page form layout keys on a hosted form', () => {
  test(
    'APP-FORMS-285: a hosted form takes the page form labelPlacement and stickyActions with the same meaning — labels beside their controls, and a submit bar that stays in view and counts changes',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intake declares side labels and a sticky bar, read on a short wide screen
      await startServerWithSchema(sideLabelIntakeApp)
      await page.setViewportSize({ width: 1280, height: 500 })

      // WHEN: a visitor opens the form
      await page.goto('/forms/client-intake')

      // THEN: each label sits on the left of its control, on the same row
      const label = await page.locator('label', { hasText: 'Email' }).first().boundingBox()
      const control = await page.getByLabel('Email').boundingBox()
      expect(label !== null && control !== null).toBe(true)
      expect((label?.x ?? 0) + (label?.width ?? 0)).toBeLessThanOrEqual(control?.x ?? 0)
      expect(Math.abs((label?.y ?? 0) - (control?.y ?? 0))).toBeLessThan(24)

      // WHEN: two fields are filled and the page scrolls back to the top
      await page.getByLabel('Company').fill('Atelier Rousseau')
      await page.getByLabel('City').fill('Lyon')
      await page.evaluate(() => window.scrollTo(0, 0))

      // THEN: the bar counts the two changes and stays in view with its submit
      await expect(page.getByText('2 unsaved changes')).toBeInViewport()
      await expect(page.getByRole('button', { name: /submit/i })).toBeInViewport()
    }
  )
})

test.describe('US-FORMS-DISPLAY: the submit button while a submission is on its way', () => {
  test(
    'APP-FORMS-298: a hosted form submit is disabled, busy, spinning and reads Sending… until the answer, then reads its own label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the contact form, with its submission held open at a gate
      await startServerWithSchema(pendingContactApp)
      const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
      await page.goto('/forms/contact')
      const submit = page.locator('form button[type="submit"]')
      await expectAtRest(submit, 'Submit')

      // WHEN: a visitor fills the form and sends it
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await submit.click()

      // THEN: while the submission is on its way, the button says so
      await expectInFlight(submit, 'Sending…')

      // WHEN: the answer arrives
      submissions.release()

      // THEN: the button is given back with its own label, and the lead is stored
      await expectAtRest(submit, 'Submit')
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT count(*)::int AS n FROM leads')
          return (result.rows[0] as { readonly n: number }).n
        })
        .toBe(1)
    }
  )

  test(
    'APP-FORMS-299: the same form placed on an app page with formRef shows the same in-flight state',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contact form placed on the app's own contact page — the way
      // a record is created from a page, since a page cannot declare a create
      // form of its own
      await startServerWithSchema({
        ...pendingContactApp,
        pages: [
          {
            name: 'contact-page',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact us', description: 'Talk to sales' },
            components: [
              { type: 'text', element: 'h1', content: 'Talk to sales' },
              { type: 'form', formRef: 'contact' },
            ],
          },
        ],
      } as never)
      const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
      await page.goto('/contact')
      const submit = page.locator('form button[type="submit"]')

      // WHEN: a visitor fills it and sends it
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await submit.click()

      // THEN: the button says the submission is on its way, then is given back
      await expectInFlight(submit, 'Sending…')
      // The hold caught the embedded post — proof the state above was seen while it was open
      expect(submissions.count()).toBe(1)
      submissions.release()
      await expectAtRest(submit, 'Submit')
    }
  )

  test(
    'APP-FORMS-300: a second press or Enter while the submission is on its way sends nothing more',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the contact form, with its submission held open
      await startServerWithSchema(pendingContactApp)
      const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
      await page.goto('/forms/contact')
      const submit = page.locator('form button[type="submit"]')
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')

      // WHEN: the visitor presses Submit, then — the page seeming stuck —
      // presses it again and hits Enter in the company field
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      await pressAgain(page, submit)
      await page.locator('[name="company"]').press('Enter')

      // THEN: one submission left the page
      expect(submissions.count()).toBe(1)

      // AND: once answered, exactly one lead is stored
      submissions.release()
      await expectAtRest(submit, 'Submit')
      const result = await executeQuery('SELECT count(*)::int AS n FROM leads')
      expect((result.rows[0] as { readonly n: number }).n).toBe(1)
      expect(submissions.count()).toBe(1)
    }
  )

  test(
    'APP-FORMS-301: display.pendingLabel replaces the in-flight word through a $t: key, and a French page without one reads Envoi…',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contact form with no pendingLabel, and a waitlist form whose
      // pendingLabel is a $t: key translated in English and French
      await startServerWithSchema(pendingContactApp)
      const contact = await holdRequests(page, CONTACT_SUBMISSIONS)
      const waitlist = await holdRequests(page, /\/api\/forms\/waitlist\/submissions(\?|$)/)

      // WHEN: a French visitor sends the contact form
      await page.goto('/forms/contact?lang=fr')
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await page.locator('form button[type="submit"]').click()

      // THEN: the built-in French word shows
      await expectInFlight(page.locator('form button[type="submit"]'), 'Envoi…')
      contact.release()

      // WHEN: a French visitor sends the waitlist form
      await page.goto('/forms/waitlist?lang=fr')
      await page.locator('[name="email"]').fill('paul@boulangerie-martin.example')
      await page.locator('[name="company"]').fill('Boulangerie Martin')
      await page.locator('form button[type="submit"]').click()

      // THEN: the configured word shows, translated, never the raw key
      await expectInFlight(page.locator('form button[type="submit"]'), 'Inscription en cours…')

      // WHEN: an English visitor sends it
      await page.goto('/forms/waitlist')
      await page.locator('[name="email"]').fill('ada@northwind.example')
      await page.locator('[name="company"]').fill('Northwind')
      await page.locator('form button[type="submit"]').click()

      // THEN: the English translation shows
      await expectInFlight(page.locator('form button[type="submit"]'), 'Joining the list…')
      waitlist.release()
    }
  )

  test(
    'APP-FORMS-302: a refused submission gives the button back, shows the field errors, focuses the first named field, then shows onError',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contact form, whose server refuses the company it is sent
      await startServerWithSchema(pendingContactApp)
      const refusal = await holdRequests(page, CONTACT_SUBMISSIONS, {
        answer: {
          status: 422,
          body: {
            message: 'Please check the highlighted fields.',
            fieldErrors: [{ name: 'company', message: 'company is already a customer' }],
          },
        },
      })
      await page.goto('/forms/contact')
      const submit = page.locator('form button[type="submit"]')
      const arrivals = await recordArrivalOrder(page, {
        fieldError: '[data-field-error]',
        notice: '[data-form-toast]',
      })

      // WHEN: a visitor sends it and the refusal comes back
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      refusal.release()

      // THEN: the button is given back, the company field shows its error and
      // holds the focus, and the onError notice came after the field error
      await expectAtRest(submit, 'Submit')
      await expect(page.locator('[data-field-error="company"]')).toBeVisible()
      await expect(page.locator('[name="company"]')).toBeFocused()
      await expect(page.locator('[data-form-toast]')).toContainText(
        'Please check the highlighted fields.'
      )
      expect(await arrivals()).toEqual(['fieldError', 'notice'])
    }
  )

  test(
    'APP-FORMS-303: a refusal that names no field puts the focus back on the submit button',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contact form, whose server is unavailable
      await startServerWithSchema(pendingContactApp)
      const outage = await holdRequests(page, CONTACT_SUBMISSIONS, {
        answer: {
          status: 503,
          body: { message: 'The service is unavailable, try again shortly.' },
        },
      })
      await page.goto('/forms/contact')
      const submit = page.locator('form button[type="submit"]')

      // WHEN: a visitor sends it and the refusal comes back
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      outage.release()

      // THEN: the button is given back with the focus on it, and the notice shows
      await expectAtRest(submit, 'Submit')
      await expect(submit).toBeFocused()
      await expect(page.locator('[data-form-toast]')).toContainText(
        'The service is unavailable, try again shortly.'
      )
    }
  )

  test(
    'APP-FORMS-304: under a reduced-motion preference the in-flight spinner stands still and the word still shows',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contact form, with its submission held open
      await startServerWithSchema(pendingContactApp)
      const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
      const submit = page.locator('form button[type="submit"]')
      const spinnerAnimation = () =>
        submit
          .locator('[data-loading="true"]')
          .evaluate((element) => getComputedStyle(element).animationName)

      // WHEN (control): a visitor with no motion preference sends it
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.goto('/forms/contact')
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await submit.click()

      // THEN (control): the spinner turns
      await expectInFlight(submit, 'Sending…')
      expect(await spinnerAnimation()).not.toBe('none')

      // WHEN: a visitor who asked for reduced motion sends it
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/forms/contact')
      await page.locator('[name="email"]').fill('paul@boulangerie-martin.example')
      await page.locator('[name="company"]').fill('Boulangerie Martin')
      await submit.click()

      // THEN: the button still says it is working, and the spinner stands still
      await expectInFlight(submit, 'Sending…')
      expect(await spinnerAnimation()).toBe('none')
      submissions.release()
    }
  )

  test(
    'APP-FORMS-307: a form whose success redirects to another page keeps its submit in flight until the page leaves, and an anchor redirect gives it back',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the brochure form, which redirects to /thanks once the submission
      // is accepted, with its submission held open
      await startServerWithSchema(redirectingFormsApp as never)
      const brochure = await holdRequests(page, /\/api\/forms\/brochure\/submissions(\?|$)/)
      await page.goto('/forms/brochure')
      const submit = page.locator(SUBMIT)

      // WHEN: a visitor requests the brochure
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      const released = await watchPendingRelease(page, SUBMIT)

      // WHEN: the submission is accepted
      brochure.release()

      // THEN: the page moves on, and the submit never came back in between
      await expect(page).toHaveURL('/thanks')
      expect(released()).toBe(false)

      // GIVEN (control): a form whose redirect is only an anchor on the same page
      const anchor = await holdRequests(page, /\/api\/forms\/brochure-anchor\/submissions(\?|$)/)
      await page.goto('/forms/brochure-anchor')
      await page.locator('[name="email"]').fill('paul@boulangerie-martin.example')
      await page.locator('[name="company"]').fill('Boulangerie Martin')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      anchor.release()

      // THEN: the page stays, so the submit is given back
      await expect(page).toHaveURL(/#sent$/)
      await expectAtRest(submit, 'Submit')
    }
  )

  test(
    'APP-FORMS-308: a page shown again from the back-forward cache shows a submit left in flight at rest',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the printed-brochure form, which shows a toast and waits two
      // seconds before leaving for the printer's site
      await startServerWithSchema(redirectingFormsApp as never)
      await answerPrintersSite(page)
      await page.goto('/forms/brochure-slow')
      const submit = page.locator(SUBMIT)
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')

      // WHEN: the visitor sends it and it is accepted
      const accepted = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/brochure-slow/submissions') && response.ok()
      )
      await submit.click()
      await accepted

      // THEN: the submit stays in flight while the page waits to leave
      await expectInFlight(submit, 'Sending…')

      // WHEN: the browser shows the page again from its back-forward cache
      await showAgainFromCache(page)

      // THEN: the submit is at rest, with its own label
      await expectAtRest(submit, 'Submit')
    }
  )

  test(
    'APP-FORMS-309: after a submission that leaves the visitor on the page, the focus is back on the submit, never on the main region',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contact form, which shows a toast and stays, its submission held
      await startServerWithSchema(pendingContactApp)
      const submissions = await holdRequests(page, CONTACT_SUBMISSIONS)
      await page.goto('/forms/contact')
      const submit = page.locator(SUBMIT)

      // WHEN: a visitor sends it from the keyboard and it is accepted
      await page.locator('[name="email"]').fill('marie@atelier-dupont.example')
      await page.locator('[name="company"]').fill('Atelier Dupont')
      await page.locator('[name="company"]').press('Enter')
      await expectInFlight(submit, 'Sending…')
      submissions.release()

      // THEN: the submit is given back and holds the focus, not the main region
      await expectAtRest(submit, 'Submit')
      await expect(submit).toBeFocused()
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('MAIN')
    }
  )
})

// The two lines a submitter most needs when something goes wrong — the
// required legend and the reason under a refused field — are set at the label's size
// (APP-FORMS-381).

/** The computed font size of one element, in CSS pixels. */
const fontSizeOf = async (locator: Locator): Promise<number> =>
  Number.parseFloat(await locator.evaluate((element) => getComputedStyle(element).fontSize))

test.describe('US-FORMS-DISPLAY: the required legend and field reasons are readable', () => {
  test(
    'APP-FORMS-381: the required legend and the reason under a refused field are set at the same size as the field labels',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a hosted volunteer sign-up with one required email field
      await startServerWithSchema({
        name: 'volunteer-signup',
        tables: [
          {
            id: 1,
            name: 'volunteers',
            fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'volunteer',
            title: 'Volunteer at the food bank',
            submitTo: { table: 'volunteers' },
            fields: [{ kind: 'table-field', column: 'email', label: 'Email', required: true }],
          },
        ],
      })

      // WHEN: a visitor opens the form and sends it empty
      await page.goto('/forms/volunteer')
      const legend = page.locator('[data-form-required-legend]')
      await expect(legend).toHaveText('Fields marked * are required')
      await page.locator('form button[type="submit"]').click()
      const reason = page.locator('[data-field-error="email"]')
      await expect(reason).toBeVisible()

      // THEN: the legend and the reason are set at the label's size
      const sizes = {
        label: await fontSizeOf(page.locator('label[for="field-email"]')),
        legend: await fontSizeOf(legend),
        reason: await fontSizeOf(reason),
      }
      expect(sizes.legend, `legend ${sizes.legend}px vs label ${sizes.label}px`).toBe(sizes.label)
      expect(sizes.reason, `reason ${sizes.reason}px vs label ${sizes.label}px`).toBe(sizes.label)
    }
  )
})

// ── A hosted form's brand, and its questions in a shuffled order ─────────────
//
// A hosted form carries its own brand, and may ask its questions and options in a
// shuffled order: `display.coverImage`, `display.logo`, `display.favicon` and
// `display.shuffle` (APP-FORMS-422 to APP-FORMS-431).

/** A volunteer register: a name and an email. */
const volunteersTable = {
  id: 1,
  name: 'volunteers',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const SPRING_FAIR_COVER = {
  src: '/brand/spring-fair.avif',
  alt: 'Volunteers sorting crates at the spring fair',
}
const FOOD_BANK_LOGO = { src: '/brand/food-bank-logo.svg', alt: 'Example Food Bank' }

/** The food bank's volunteer sign-up, hosted at `/forms/volunteer`, with its brand. */
const brandedVolunteerForm = {
  id: 1,
  name: 'volunteer',
  title: 'Volunteer at the spring fair',
  submitTo: { table: 'volunteers' },
  fields: [
    { kind: 'table-field' as const, column: 'full_name', label: 'Full name', required: true },
    { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
  ],
  display: {
    coverImage: SPRING_FAIR_COVER,
    logo: FOOD_BANK_LOGO,
    favicon: '/brand/food-bank.png',
  },
}

/** The food bank's app: a home page with its own icon, and a page placing the sign-up. */
const foodBankApp = {
  name: 'example-food-bank',
  tables: [volunteersTable],
  forms: [brandedVolunteerForm],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-GB',
        title: 'Example Food Bank',
        description: 'Food parcels every Saturday',
        favicon: './favicon.svg',
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Example Food Bank' }],
    },
    {
      name: 'get-involved',
      path: '/get-involved',
      meta: {
        lang: 'en-GB',
        title: 'Get involved',
        description: 'Give a Saturday morning',
        favicon: './favicon.svg',
      },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Get involved' },
        { type: 'form' as const, formRef: 'volunteer' },
      ],
    },
  ],
}

/** The `href` of the first `<link rel="icon">` of a served page. */
const iconHrefOf = (html: string): string | undefined =>
  /<link[^>]*rel="icon"[^>]*href="([^"]+)"/.exec(html)?.[1] ??
  /<link[^>]*href="([^"]+)"[^>]*rel="icon"/.exec(html)?.[1]

/** True when `first` comes before `second` in the document. */
const comesBefore = async (first: Locator, second: Locator): Promise<boolean> => {
  const other = await second.elementHandle()
  return first.evaluate(
    (element, later) =>
      later !== null &&
      (element.compareDocumentPosition(later as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    other
  )
}

/**
 * The names of the given fields, in the order their visible controls appear on
 * the page: a hidden step's controls and the honeypot are left out.
 */
const visibleQuestionOrder = (page: Page, names: readonly string[]): Promise<readonly string[]> =>
  page
    .locator('form')
    .first()
    .evaluate((form, wanted) => {
      const order: string[] = []
      for (const control of Array.from(form.querySelectorAll('[name]'))) {
        const name = control.getAttribute('name') ?? ''
        const shown = (control as HTMLElement).checkVisibility?.() ?? true
        if (shown && wanted.includes(name) && !order.includes(name)) order.push(name)
      }
      return order
    }, names)

/** The option labels of one choice question, top to bottom as drawn. */
const drawnOptionOrder = async (
  page: Page,
  labels: readonly string[]
): Promise<readonly string[]> => {
  const placed = await Promise.all(
    labels.map(async (label) => {
      const box = await page.getByRole('radio', { name: label, exact: true }).boundingBox()
      return { label, top: box?.y ?? Number.NaN, left: box?.x ?? Number.NaN }
    })
  )
  return [...placed].sort((a, b) => a.top - b.top || a.left - b.left).map((option) => option.label)
}

/** A short-answer question of the menu survey. */
const menuQuestion = (name: string, label: string) => ({
  kind: 'standalone' as const,
  name,
  label,
  inputType: 'short-text' as const,
})

/** A restaurant's menu survey, hosted at `/forms/menu-survey`. */
const menuSurveyTable = {
  id: 1,
  name: 'menu_responses',
  fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const MENU_QUESTIONS = [
  menuQuestion('starter', 'Which starter did you have?'),
  menuQuestion('main_course', 'Which main course did you have?'),
  menuQuestion('dessert', 'Which dessert did you have?'),
  menuQuestion('drink', 'What did you drink?'),
  menuQuestion('dish_to_keep', 'Which dish should stay on the menu?'),
] as const

const MENU_QUESTION_NAMES = MENU_QUESTIONS.map((question) => question.name)

/** How many visits each shuffle spec makes; 5 questions give 120 orders. */
const VISITS = 8

/** The menu survey with a free-text question last, shuffled as `shuffle` says. */
const menuSurveyShuffled = (shuffle: Record<string, unknown>) => ({
  name: 'menu-survey-typo-app',
  tables: [menuSurveyTable],
  forms: [
    {
      id: 1,
      name: 'menu-survey',
      title: 'Our new menu',
      submitTo: { table: 'menu_responses' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        ...MENU_QUESTIONS,
        {
          kind: 'standalone' as const,
          name: 'comments',
          label: 'Anything else?',
          inputType: 'long-text' as const,
        },
      ],
      display: { shuffle },
    },
  ],
})

test.describe("US-FORMS-DISPLAY: a hosted form's brand and its shuffled order", () => {
  test(
    'APP-FORMS-422: a hosted form draws its cover image above the title and its logo above the title, each with its alt text',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the food bank's volunteer sign-up, with a cover image and a logo
      await startServerWithSchema(foodBankApp)

      // WHEN: a visitor opens the form's own page
      await page.goto('/forms/volunteer')
      const title = page.getByRole('heading', { level: 1, name: 'Volunteer at the spring fair' })
      await expect(title).toBeVisible()

      // THEN: the cover image is drawn from its address, named by its alt text
      const cover = page.getByRole('img', { name: SPRING_FAIR_COVER.alt })
      await expect(cover).toHaveAttribute('src', SPRING_FAIR_COVER.src)

      // THEN: the logo is drawn from its address, named by its alt text
      const logo = page.getByRole('img', { name: FOOD_BANK_LOGO.alt })
      await expect(logo).toHaveAttribute('src', FOOD_BANK_LOGO.src)

      // THEN: both come before the title, the cover first
      expect(await comesBefore(cover, title)).toBe(true)
      expect(await comesBefore(logo, title)).toBe(true)
      expect(await comesBefore(cover, logo)).toBe(true)
    }
  )

  test(
    'APP-FORMS-423: on a multi-step form the cover image and the logo stay at the top of every step',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same sign-up in two steps, the name first and the email second
      await startServerWithSchema({
        ...foodBankApp,
        forms: [
          {
            ...brandedVolunteerForm,
            layout: 'multi-step' as const,
            steps: [
              { id: 'about', title: 'About you', fields: ['full_name'] },
              { id: 'contact', title: 'How to reach you', fields: ['email'] },
            ],
          },
        ],
      })
      await page.goto('/forms/volunteer')
      const cover = page.getByRole('img', { name: SPRING_FAIR_COVER.alt })
      const logo = page.getByRole('img', { name: FOOD_BANK_LOGO.alt })
      await expect(cover).toBeVisible()
      await expect(logo).toBeVisible()

      // WHEN: the visitor gives their name and moves to the second step
      await page.getByLabel('Full name').fill('Amara Okafor')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByLabel('Email')).toBeVisible()

      // THEN: the cover image and the logo are still drawn above the title
      const title = page.getByRole('heading', { level: 1, name: 'Volunteer at the spring fair' })
      await expect(cover).toBeVisible()
      await expect(logo).toBeVisible()
      expect(await comesBefore(cover, title)).toBe(true)
      expect(await comesBefore(logo, title)).toBe(true)
    }
  )

  test(
    "APP-FORMS-424: display.favicon is the icon the hosted form's page links, and the app's own pages keep theirs",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app whose home page declares favicon.svg, and a form declaring its own icon
      await startServerWithSchema(foodBankApp)

      // WHEN: the hosted form page is fetched
      const form = await request.get('/forms/volunteer')
      expect(form.status()).toBe(200)

      // THEN: its head links the form's own icon
      const formIcon = iconHrefOf(await form.text())
      expect(formIcon).toBeDefined()
      expect(new URL(formIcon!, 'http://app.test/forms/volunteer').pathname).toBe(
        '/brand/food-bank.png'
      )

      // THEN: the home page still links the app's icon
      const homeIcon = iconHrefOf(await (await request.get('/')).text())
      expect(homeIcon).toContain('favicon.svg')
    }
  )

  test(
    'APP-FORMS-425: a cover image, logo or favicon read from an address outside this site and https is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where the sign-up's cover image is read from a javascript: address
      // WHEN: that config is read at startup
      // THEN: the config is refused, the message quoting the address
      await expect(
        startServerWithSchema({
          ...foodBankApp,
          forms: [
            {
              ...brandedVolunteerForm,
              display: {
                coverImage: { src: 'javascript:alert(document.cookie)', alt: 'Cover' },
              },
            },
          ],
        })
      ).rejects.toThrow(/javascript:alert\(document\.cookie\)/)

      // GIVEN: a version of the config where the logo is read from an address opening with two slashes

      // WHEN: that config is read at startup
      // THEN: refused, quoting it
      await expect(
        startServerWithSchema({
          ...foodBankApp,
          forms: [
            {
              ...brandedVolunteerForm,
              display: { logo: { src: '//images.example.org/logo.svg', alt: 'Logo' } },
            },
          ],
        })
      ).rejects.toThrow(/\/\/images\.example\.org\/logo\.svg/)

      // GIVEN: a version of the config where the favicon is an inline data: address

      // WHEN: that config is read at startup
      // THEN: refused, quoting it
      await expect(
        startServerWithSchema({
          ...foodBankApp,
          forms: [
            {
              ...brandedVolunteerForm,
              display: { favicon: 'data:image/png;base64,iVBORw0KGgo=' },
            },
          ],
        })
      ).rejects.toThrow(/data:image\/png;base64/)

      // THEN (control): the same brand read from this site's own files starts and serves the form
      await startServerWithSchema(foodBankApp)
      expect((await request.get('/forms/volunteer')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-426: a form placed in a page with formRef draws neither its cover image nor its logo, and the page keeps its own icon',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the branded sign-up, hosted on its own and placed on the Get involved page
      await startServerWithSchema(foodBankApp)

      // THEN (control): its own page draws the cover image
      await page.goto('/forms/volunteer')
      await expect(page.getByRole('img', { name: SPRING_FAIR_COVER.alt })).toBeVisible()

      // WHEN: a visitor opens the page that places the form
      await page.goto('/get-involved')
      await expect(page.getByLabel('Full name')).toBeVisible()

      // THEN: neither the cover image nor the logo is drawn there
      await expect(page.getByRole('img', { name: SPRING_FAIR_COVER.alt })).toHaveCount(0)
      await expect(page.getByRole('img', { name: FOOD_BANK_LOGO.alt })).toHaveCount(0)

      // THEN: the page links its own icon, not the form's
      const icon = iconHrefOf(await (await request.get('/get-involved')).text())
      expect(icon).toContain('favicon.svg')
      expect(icon).not.toContain('food-bank.png')
    }
  )

  test(
    'APP-FORMS-427: with display.shuffle.questions the questions appear in an order drawn anew at each visit, each once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the menu survey, five questions shuffled
      await startServerWithSchema({
        name: 'menu-survey-app',
        tables: [menuSurveyTable],
        forms: [
          {
            id: 1,
            name: 'menu-survey',
            title: 'Our new menu',
            submitTo: { table: 'menu_responses' },
            fields: [...MENU_QUESTIONS],
            display: { shuffle: { questions: true } },
          },
        ],
      })

      // WHEN: the survey is opened several times
      const orders: string[] = []
      for (let visit = 0; visit < VISITS; visit++) {
        await page.goto('/forms/menu-survey')
        const order = await visibleQuestionOrder(page, MENU_QUESTION_NAMES)

        // THEN: every visit shows each of the five questions exactly once
        expect([...order].sort()).toEqual([...MENU_QUESTION_NAMES].sort())
        orders.push(order.join(','))
      }

      // THEN: the order is not the same at every visit
      expect(new Set(orders).size).toBeGreaterThan(1)
    }
  )

  test(
    'APP-FORMS-428: while questions are shuffled, keepInPlace fields and section headings keep their place, and each question stays under its section',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an email asked first, two sections of shuffled questions, a consent asked last
      await startServerWithSchema({
        name: 'menu-survey-sections-app',
        tables: [menuSurveyTable],
        forms: [
          {
            id: 1,
            name: 'menu-survey',
            title: 'Our new menu',
            submitTo: { table: 'menu_responses' },
            fields: [
              { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
              { kind: 'section' as const, heading: 'Your meal' },
              menuQuestion('starter', 'Which starter did you have?'),
              menuQuestion('main_course', 'Which main course did you have?'),
              menuQuestion('dessert', 'Which dessert did you have?'),
              { kind: 'section' as const, heading: 'Your visit' },
              menuQuestion('table_service', 'How was the table service?'),
              menuQuestion('waiting_time', 'How long did you wait?'),
              menuQuestion('noise', 'How was the noise level?'),
              {
                kind: 'standalone' as const,
                name: 'consent',
                label: 'You may contact me about my answers',
                inputType: 'checkbox' as const,
              },
            ],
            display: { shuffle: { questions: true, keepInPlace: ['email', 'consent'] } },
          },
        ],
      })
      const meal = ['starter', 'main_course', 'dessert']
      const visitQuestions = ['table_service', 'waiting_time', 'noise']
      const everyName = ['email', ...meal, ...visitQuestions, 'consent']

      const orders: string[] = []
      for (let visit = 0; visit < VISITS; visit++) {
        // WHEN: the survey is opened
        await page.goto('/forms/menu-survey')
        const order = await visibleQuestionOrder(page, everyName)

        // THEN: the email is first and the consent last
        expect(order[0]).toBe('email')
        expect(order.at(-1)).toBe('consent')

        // THEN: the meal questions fill the three places after the email, the visit ones the next three
        expect([...order.slice(1, 4)].sort()).toEqual([...meal].sort())
        expect([...order.slice(4, 7)].sort()).toEqual([...visitQuestions].sort())

        // THEN: each section heading sits above its own questions and below the other section's
        const mealHeading = page.getByRole('heading', { name: 'Your meal' })
        const visitHeading = page.getByRole('heading', { name: 'Your visit' })
        expect(await comesBefore(page.getByLabel('Email'), mealHeading)).toBe(true)
        expect(await comesBefore(page.getByLabel(/Which dessert/), visitHeading)).toBe(true)
        expect(await comesBefore(visitHeading, page.getByLabel(/noise level/))).toBe(true)
        orders.push(order.join(','))
      }

      // THEN: the shuffled questions still change places between visits
      expect(new Set(orders).size).toBeGreaterThan(1)
    }
  )

  test(
    'APP-FORMS-429: on a multi-step form shuffled questions stay in their own step, and every step is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the menu survey in two steps of three shuffled questions
      await startServerWithSchema({
        name: 'menu-survey-steps-app',
        tables: [menuSurveyTable],
        forms: [
          {
            id: 1,
            name: 'menu-survey',
            title: 'Our new menu',
            submitTo: { table: 'menu_responses' },
            layout: 'multi-step' as const,
            fields: [
              menuQuestion('starter', 'Which starter did you have?'),
              menuQuestion('main_course', 'Which main course did you have?'),
              menuQuestion('dessert', 'Which dessert did you have?'),
              menuQuestion('table_service', 'How was the table service?'),
              menuQuestion('waiting_time', 'How long did you wait?'),
              { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
            ],
            steps: [
              { id: 'meal', title: 'Your meal', fields: ['starter', 'main_course', 'dessert'] },
              {
                id: 'visit',
                title: 'Your visit',
                fields: ['table_service', 'waiting_time', 'email'],
              },
            ],
            display: { submitLabel: 'Send my answers', shuffle: { questions: true } },
          },
        ],
      })
      const meal = ['starter', 'main_course', 'dessert']
      const visitStep = ['table_service', 'waiting_time', 'email']

      const firstSteps: string[] = []
      for (let visit = 0; visit < VISITS; visit++) {
        // WHEN: the survey is opened
        await page.goto('/forms/menu-survey')

        // THEN: the first step shows the three meal questions, and none of the second step's
        const order = await visibleQuestionOrder(page, [...meal, ...visitStep])
        expect([...order].sort()).toEqual([...meal].sort())
        firstSteps.push(order.join(','))
      }

      // THEN: the meal questions change places between visits
      expect(new Set(firstSteps).size).toBeGreaterThan(1)

      // WHEN: a guest answers both steps and sends the survey
      await page.getByLabel('Which starter did you have?').fill('Leek soup')
      await page.getByLabel('Which main course did you have?').fill('Mushroom risotto')
      await page.getByLabel('Which dessert did you have?').fill('Pear tart')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByLabel('Email')).toBeVisible()
      expect([...(await visibleQuestionOrder(page, [...meal, ...visitStep]))].sort()).toEqual(
        [...visitStep].sort()
      )
      await page.getByLabel('How was the table service?').fill('Warm and quick')
      await page.getByLabel('How long did you wait?').fill('Ten minutes')
      await page.getByLabel('Email').fill('ines.marchand@example.org')
      await page.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the ledger holds every answer, under its field name
      await expect
        .poll(async () => (await findSubmissionsByFormName(executeQuery, 'menu-survey'))[0]?.data)
        .toMatchObject({
          starter: 'Leek soup',
          main_course: 'Mushroom risotto',
          dessert: 'Pear tart',
          table_service: 'Warm and quick',
          waiting_time: 'Ten minutes',
        })
    }
  )

  test(
    "APP-FORMS-430: a choice field named in display.shuffle.options lists its options in an order drawn anew at each visit, and stores the chosen option's value",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a survey asking which dish to keep, its five options shuffled
      const dishes = [
        { value: 'leek-soup', label: 'Leek soup' },
        { value: 'risotto', label: 'Mushroom risotto' },
        { value: 'curry', label: 'Chickpea curry' },
        { value: 'tagine', label: 'Lamb tagine' },
        { value: 'pear-tart', label: 'Pear tart' },
      ]
      const labels = dishes.map((dish) => dish.label)
      await startServerWithSchema({
        name: 'menu-vote-app',
        tables: [menuSurveyTable],
        forms: [
          {
            id: 1,
            name: 'menu-vote',
            title: 'Keep one dish',
            submitTo: { table: 'menu_responses' },
            fields: [
              { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
              {
                kind: 'standalone' as const,
                name: 'dish_to_keep',
                label: 'Which dish should stay on the menu?',
                inputType: 'radio' as const,
                options: dishes,
              },
            ],
            display: { shuffle: { options: ['dish_to_keep'] } },
          },
        ],
      })

      // WHEN: the survey is opened several times
      const orders: string[] = []
      for (let visit = 0; visit < VISITS; visit++) {
        await page.goto('/forms/menu-vote')
        const order = await drawnOptionOrder(page, labels)

        // THEN: every visit lists each of the five dishes once
        expect([...order].sort()).toEqual([...labels].sort())
        orders.push(order.join(','))
      }

      // THEN: the options are not listed in the same order at every visit
      expect(new Set(orders).size).toBeGreaterThan(1)

      // WHEN: a guest picks the tagine wherever it is drawn, and sends the form
      await page.getByLabel('Email').fill('theo.lambert@example.org')
      await page.getByRole('radio', { name: 'Lamb tagine', exact: true }).click()
      await page.locator(SUBMIT).click()

      // THEN: the stored answer is the option's value
      await expect
        .poll(async () => (await findSubmissionsByFormName(executeQuery, 'menu-vote'))[0]?.data)
        .toMatchObject({ dish_to_keep: 'tagine' })
    }
  )

  test(
    'APP-FORMS-431: a shuffle naming a field the form does not have, or shuffling the options of a field without choices, is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where keepInPlace names a field the survey does not have
      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the form and the name
      await expect(
        startServerWithSchema(menuSurveyShuffled({ questions: true, keepInPlace: ['emial'] }))
      ).rejects.toThrow(/menu-survey[\s\S]*emial|emial[\s\S]*menu-survey/)

      // GIVEN: a version of the config where options names a free-text question, which offers no choices

      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the field
      await expect(
        startServerWithSchema(menuSurveyShuffled({ options: ['comments'] }))
      ).rejects.toThrow(/comments/)

      // GIVEN: a version of the config where options names a field the survey does not have

      // WHEN: that config is read at startup
      // THEN: refused, naming it
      await expect(
        startServerWithSchema(menuSurveyShuffled({ options: ['dessrt'] }))
      ).rejects.toThrow(/dessrt/)

      // THEN (control): the same survey naming its own fields starts
      await startServerWithSchema(menuSurveyShuffled({ questions: true, keepInPlace: ['email'] }))
      expect((await request.get('/forms/menu-survey')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-492: the cover image takes a 3:1 frame before its file arrives and is asked for first, so the title under it does not move as it loads',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the food bank's volunteer sign-up with its cover image
      await startServerWithSchema(foodBankApp)

      // GIVEN: the cover file held back until it is let through, a wide 4:1 picture once it comes
      let letThrough: (() => void) | undefined
      const held = new Promise<void>((resolve) => {
        letThrough = resolve
      })
      await page.route('**/brand/spring-fair.avif', async (route) => {
        await held
        await route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><rect width="800" height="200" fill="#4a7c59"/></svg>',
        })
      })

      // WHEN: a visitor opens the form while the cover is still on its way
      await page.goto('/forms/volunteer', { waitUntil: 'domcontentloaded' })
      const title = page.getByRole('heading', { level: 1, name: 'Volunteer at the spring fair' })
      await expect(title).toBeVisible()
      const cover = page.getByRole('img', { name: SPRING_FAIR_COVER.alt })

      // THEN: the cover is the image the page asks for first
      await expect(cover).toHaveAttribute('fetchpriority', 'high')

      // THEN: its place is already a frame three times as wide as it is tall
      const waiting = await cover.boundingBox()
      expect(waiting?.height ?? 0).toBeGreaterThan(0)
      expect((waiting?.width ?? 0) / (waiting?.height ?? 1)).toBeCloseTo(3, 1)
      const titleTop = (await title.boundingBox())?.y

      // WHEN: the file arrives
      letThrough?.()
      await expect
        .poll(() =>
          cover.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)
        )
        .toBe(true)

      // THEN: the frame keeps its 3:1 shape, the picture cropped to fill it
      const loaded = await cover.boundingBox()
      expect((loaded?.width ?? 0) / (loaded?.height ?? 1)).toBeCloseTo(3, 1)

      // THEN: the title has not moved
      expect((await title.boundingBox())?.y).toBe(titleTop)
    }
  )
})

// ── The tasting survey of a restaurant: a welcome screen, and media ─────────

/** The tasting survey's table: the guest's email and two bound answers. */
const tastingTable = {
  id: 1,
  name: 'tasting_answers',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'comments', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** English by default, and French, with the words of the welcome in both. */
const tastingLanguages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
  translations: {
    en: { tastingStart: 'Begin the tasting' },
    fr: { tastingStart: 'Commencer la dégustation' },
  },
}

/** How the tagine tasted: a required radio question. */
const tagineQuestion = {
  kind: 'standalone' as const,
  name: 'tagine_taste',
  label: 'How did the tagine taste?',
  inputType: 'radio' as const,
  required: true,
  options: [
    { value: 'bland', label: 'Bland' },
    { value: 'right', label: 'Just right' },
    { value: 'too-spicy', label: 'Too spicy' },
  ],
}

/** The guest's email, asked first. */
const tastingEmail = {
  kind: 'table-field' as const,
  column: 'email',
  label: 'Email',
  required: true,
}

/** The welcome the tasting survey opens on. */
const TASTING_WELCOME = {
  description: 'Thank you for joining the tasting. [How we use your answers](/privacy)',
  startLabel: 'Begin the tasting',
}

/**
 * The tasting survey hosted at `/forms/tasting`, opening on `welcome`, asking
 * `fields`; `form` adds keys (a layout, an edit window, save and resume).
 */
const tastingApp = (
  name: string,
  form: Readonly<Record<string, unknown>> = {},
  welcome: Readonly<Record<string, unknown>> = TASTING_WELCOME
) => ({
  name,
  tables: [tastingTable],
  languages: tastingLanguages,
  forms: [
    {
      id: 1,
      name: 'tasting',
      title: 'Taste the new menu',
      description: 'Five questions, two minutes.',
      submitTo: { table: 'tasting_answers' },
      fields: [tastingEmail, tagineQuestion],
      ...form,
      display: {
        submitLabel: 'Send my answers',
        welcome,
        ...(form['display'] as object | undefined),
      },
    },
  ],
  pages: [
    {
      name: 'tasting-page',
      path: '/tasting-evening',
      meta: { lang: 'en-GB', title: 'Tasting evening', description: 'Taste the new menu with us' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Tasting evening' },
        { type: 'form' as const, formRef: 'tasting' },
      ],
    },
  ],
})

/** The start button of the welcome screen. */
const startButton = (page: Page, name: string | RegExp = 'Begin the tasting'): Locator =>
  page.getByRole('button', { name })

/** The email box of the survey, by its role (a heading may also say "email"). */
const emailBox = (page: Page): Locator => page.getByRole('textbox', { name: 'Email' })

/** Every entry the page's local and session storage hold, as `kind:key=value` lines. */
const storageEntries = (page: Page): Promise<readonly string[]> =>
  page.evaluate(() =>
    (
      [
        ['local', localStorage],
        ['session', sessionStorage],
      ] as const
    )
      .flatMap(([kind, store]) =>
        Array.from({ length: store.length }, (_, index) => {
          const key = store.key(index) ?? ''
          return `${kind}:${key}=${store.getItem(key) ?? ''}`
        })
      )
      .sort()
  )

/** A picture of this site, a video, a sound, a PDF and a YouTube video for the tasting survey. */
const TAGINE_IMAGE = {
  type: 'image' as const,
  src: '/menu/tagine.avif',
  alt: 'A lamb tagine with apricots and almonds',
}
const KITCHEN_VIDEO = {
  type: 'video' as const,
  src: '/media/kitchen.mp4',
  title: 'In our kitchen',
  captions: '/media/kitchen.en.vtt',
}
const CHEF_AUDIO = { type: 'audio' as const, src: '/media/chef.mp3', title: 'A word from the chef' }
const SPRING_MENU_PDF = {
  type: 'pdf' as const,
  src: '/menu/spring-menu.pdf',
  title: 'The spring menu',
}
const CHEF_EMBED = {
  type: 'embed' as const,
  src: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
  title: 'Our chef cooks the tagine',
}

/** The tasting survey showing `media` on a section before the tagine question. */
const mediaTastingApp = (
  name: string,
  fields: readonly FormField[],
  form: { readonly layout?: 'one-question'; readonly shuffle?: { readonly questions: true } } = {}
) => ({
  name,
  tables: [tastingTable],
  forms: [
    {
      id: 1,
      name: 'tasting',
      title: 'Taste the new menu',
      submitTo: { table: 'tasting_answers' },
      fields: [tastingEmail, ...fields],
      ...(form.layout === undefined ? {} : { layout: form.layout }),
      display: {
        submitLabel: 'Send my answers',
        ...(form.shuffle === undefined ? {} : { shuffle: form.shuffle }),
      },
    },
  ],
  pages: [
    {
      name: 'tasting-page',
      path: '/tasting-evening',
      meta: { lang: 'en-GB', title: 'Tasting evening', description: 'Taste the new menu with us' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Tasting evening' },
        { type: 'form' as const, formRef: 'tasting' },
      ],
    },
  ],
})

/** The tasting survey in two steps, the chef's video on the tagine question of the second. */
const embedOnLaterStepApp = (name: string) => {
  const app = mediaTastingApp(name, [{ ...tagineQuestion, media: CHEF_EMBED }])
  return {
    ...app,
    forms: [
      {
        ...app.forms[0]!,
        layout: 'multi-step' as const,
        steps: [
          { id: 'you', title: 'About you', fields: ['email'] },
          { id: 'dish', title: 'The tagine', fields: ['tagine_taste'] },
        ],
      },
    ],
  }
}

/** The restaurant's own site, which frames the tasting survey. */
const RESTAURANT_ORIGIN = 'https://bistro-lumiere.example.org'

/** The tasting survey, embeddable, showing a picture and the chef's video before the tagine question. */
const embeddableMediaApp = (name: string) => {
  const app = mediaTastingApp(name, [
    { kind: 'section' as const, heading: 'The tagine', media: TAGINE_IMAGE },
    { kind: 'section' as const, heading: 'How we cook it', media: CHEF_EMBED },
    tagineQuestion,
  ])
  return { ...app, forms: [{ ...app.forms[0]!, embed: { enabled: true } }] }
}

/** The `.form-field` wrapper holding the named control. */
const fieldWrapper = (page: Page, name: string): Locator =>
  page.locator('.form-field', { has: page.locator(`[name="${name}"]`) })

test.describe('US-FORMS-DISPLAY: a welcome screen before the first question', () => {
  test(
    'APP-FORMS-575: a form with display.welcome opens on a welcome screen, its questions not shown, and the start button shows the first question with the focus on it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the tasting survey, its cover drawn, opening on a welcome screen
      await startServerWithSchema(
        tastingApp('tasting-welcome-app', {
          display: { coverImage: { src: '/brand/kitchen.avif', alt: 'The kitchen at night' } },
        })
      )

      // WHEN: a guest opens the survey
      await page.goto('/forms/tasting')

      // THEN: the welcome shows the cover, the form's title as the page heading, its text and the start button
      await expect(page.getByRole('img', { name: 'The kitchen at night' })).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: 'Taste the new menu' })
      ).toBeVisible()
      await expect(page.getByText('Thank you for joining the tasting.')).toBeVisible()
      await expect(startButton(page)).toBeVisible()

      // THEN: no question is shown yet, and there is nothing to send
      await expect(emailBox(page)).toBeHidden()
      await expect(page.getByRole('radiogroup', { name: 'How did the tagine taste?' })).toBeHidden()
      await expect(page.getByRole('button', { name: 'Send my answers' })).toBeHidden()

      // WHEN: the guest presses the start button
      await startButton(page).click()

      // THEN: the first question is shown, with the focus on it, and the start button is gone
      await expect(emailBox(page)).toBeVisible()
      await expect(emailBox(page)).toBeFocused()
      await expect(startButton(page)).toBeHidden()

      // THEN: one heading of level 1 is on screen
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)

      // WHEN: the guest answers and sends the survey
      await emailBox(page).fill('nadia.haddad@example.org')
      await page.getByRole('radio', { name: 'Just right', exact: true }).check()
      await page.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the answers are stored
      await expect
        .poll(async () => (await findSubmissionsByFormName(executeQuery, 'tasting'))[0]?.data)
        .toMatchObject({ email: 'nadia.haddad@example.org', tagine_taste: 'right' })
    }
  )

  test(
    "APP-FORMS-576: the welcome takes the form's title and description when it names none, opens its links in a new tab, and its button reads Start, Commencer or the startLabel given",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the tasting survey whose welcome names nothing of its own, its description linking the privacy page
      await startServerWithSchema(
        tastingApp(
          'tasting-welcome-defaults-app',
          { description: 'Five questions. [How we use your answers](/privacy)' },
          {}
        )
      )

      // WHEN: a guest opens the survey in English
      await page.goto('/forms/tasting')

      // THEN: the welcome heading is the form's title, its text the form's description
      await expect(
        page.getByRole('heading', { level: 1, name: 'Taste the new menu' })
      ).toBeVisible()
      await expect(page.getByText('Five questions.')).toBeVisible()

      // THEN: the description's link opens in a new tab
      const privacy = page.getByRole('link', { name: 'How we use your answers' })
      await expect(privacy).toHaveAttribute('href', '/privacy')
      await expect(privacy).toHaveAttribute('target', '_blank')

      // THEN: the button reads "Start"
      await expect(startButton(page, 'Start')).toBeVisible()

      // WHEN: the same survey is opened in French
      await page.goto('/forms/tasting?lang=fr')

      // THEN: the button reads « Commencer »
      await expect(startButton(page, 'Commencer')).toBeVisible()

      // GIVEN: the survey whose start label is a translation key
      await startServerWithSchema(
        tastingApp('tasting-welcome-keyed-app', {}, { startLabel: '$t:tastingStart' })
      )

      // WHEN: it is opened in English, then in French
      await page.goto('/forms/tasting')

      // THEN: the button reads the key's words in the page language
      await expect(startButton(page, 'Begin the tasting')).toBeVisible()
      await page.goto('/forms/tasting?lang=fr')
      await expect(startButton(page, 'Commencer la dégustation')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-506: a multi-step form shows the welcome before its first step only, and a one-question form shows it as the screen before its first question',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the tasting survey in two steps, the email first and the tagine second
      await startServerWithSchema(
        tastingApp('tasting-welcome-steps-app', {
          layout: 'multi-step' as const,
          steps: [
            { id: 'you', title: 'About you', fields: ['email'] },
            { id: 'dish', title: 'The tagine', fields: ['tagine_taste'] },
          ],
        })
      )

      // WHEN: a guest opens it
      await page.goto('/forms/tasting')

      // THEN: the welcome comes first, with no step shown
      await expect(startButton(page)).toBeVisible()
      await expect(emailBox(page)).toBeHidden()
      await expect(page.getByRole('button', { name: 'Next' })).toBeHidden()

      // WHEN: the guest starts and answers the first step
      await startButton(page).click()
      await expect(emailBox(page)).toBeFocused()
      await emailBox(page).fill('karim.benali@example.org')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the second step follows, with no welcome between the steps
      await expect(
        page.getByRole('radiogroup', { name: 'How did the tagine taste?' })
      ).toBeVisible()
      await expect(startButton(page)).toBeHidden()

      // GIVEN: the same survey asked one question at a time
      await startServerWithSchema(
        tastingApp('tasting-welcome-one-question-app', { layout: 'one-question' as const })
      )

      // WHEN: a guest opens it
      await page.goto('/forms/tasting')

      // THEN: the welcome is the first screen, and the first question waits behind it
      await expect(startButton(page)).toBeVisible()
      await expect(emailBox(page)).toBeHidden()

      // WHEN: the guest starts
      await startButton(page).click()

      // THEN: the screen of the first question is shown, with the focus on its control
      await expect(emailBox(page)).toBeVisible()
      await expect(emailBox(page)).toBeFocused()
    }
  )

  test(
    'APP-FORMS-507: an edit link, a draft resumed from the mailed link and a draft restored by autosave open on the questions with their answers, never on the welcome',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      request,
      mailpit,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: the tasting survey with a two-day edit window and save and continue later
      await startServerWithSchema(
        tastingApp('tasting-welcome-return-app', {
          editAfterSubmit: { window: '48h' },
          saveAndResume: { enabled: true },
        })
      )

      // WHEN: a guest's answers are sent, and the guest opens the edit link
      const sent = await request.post('/api/forms/tasting/submissions', {
        data: { email: 'lea.moreau@example.org', tagine_taste: 'bland' },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      await page.goto(editUrl)

      // THEN: the edit opens on the questions with the answers given, and no welcome
      await expect(emailBox(page)).toHaveValue('lea.moreau@example.org')
      await expect(page.getByRole('radio', { name: 'Bland', exact: true })).toBeChecked()
      await expect(startButton(page)).toHaveCount(0)

      // WHEN: another guest starts, picks an answer and saves the survey for later
      await page.goto('/forms/tasting')
      await startButton(page).click()
      await page.getByRole('radio', { name: 'Too spicy', exact: true }).check()
      const address = mailpit.email('omar.cherif')
      await page.getByRole('button', { name: 'Save and continue later' }).click()
      await page.getByLabel('Your email address').fill(address)
      await page.getByRole('button', { name: 'Send me the link' }).click()
      const mail = await mailpit.waitForEmail((email) => email.To[0]?.Address === address)
      const href = extractUrlFromEmail(mail.HTML, /\/forms\/tasting\?resume=/)
      expect(href).not.toBeNull()
      const link = new URL((href ?? '').replaceAll('&amp;', '&'))
      await page.context().clearCookies()
      await page.goto(`${link.pathname}${link.search}`)

      // THEN: the resumed draft opens on the questions with the answer saved, and no welcome
      await expect(page.getByRole('radio', { name: 'Too spicy', exact: true })).toBeChecked()
      await expect(emailBox(page)).toBeVisible()
      await expect(startButton(page)).toHaveCount(0)

      // GIVEN: the survey for members, keeping a signed-in member's answers as she types
      await startServerWithSchema(
        {
          ...tastingApp('tasting-welcome-autosave-app', {
            access: { require: 'authenticated' as const },
            saveAndResume: { enabled: true, autosave: true },
          }),
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          // (a fresh database: the mailed draft above is a draft of the same form)
        },
        { freshDatabase: true }
      )
      const ines = { email: 'ines.dubois@example.org', password: 'InesTasting2026!' }
      await createAuthenticatedUser({ ...ines, name: 'Inès Dubois' })

      // WHEN: the member starts and gives her email, which is kept as she types
      await page.goto('/forms/tasting')
      await startButton(page).click()
      await emailBox(page).fill('ines.dubois@example.org')
      await emailBox(page).blur()
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT data->>'email' AS email FROM system.form_submissions
                 WHERE form_name = 'tasting' AND status = 'draft'`
              )
            ).rows[0]?.['email']
        )
        .toBe('ines.dubois@example.org')

      // WHEN: she signs out and in again, and opens the survey
      await signOut()
      await signIn(ines)
      await page.goto('/forms/tasting')

      // THEN: the restored draft opens on the questions, and no welcome
      await expect(emailBox(page)).toHaveValue('ines.dubois@example.org')
      await expect(startButton(page)).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-508: without JavaScript the welcome is drawn above the questions with a start link to them, the form is stored, and a refused post draws the page again on the questions',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the tasting survey opening on its welcome, and a browser that runs no scripts
      await startServerWithSchema(
        tastingApp('tasting-welcome-nojs-app', {
          fields: [
            tastingEmail,
            { ...tagineQuestion, required: false },
            {
              kind: 'standalone' as const,
              name: 'dish_moments',
              label: 'When would you order each dish?',
              inputType: 'matrix' as const,
              required: true,
              matrix: {
                rows: [
                  { value: 'tagine', label: 'Lamb tagine' },
                  { value: 'curry', label: 'Chickpea curry' },
                ],
                columns: [
                  { value: 'lunch', label: 'At lunch' },
                  { value: 'dinner', label: 'At dinner' },
                ],
                multiple: true,
              },
            },
          ],
        })
      )
      await page.goto('/forms/tasting')
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()

      // WHEN: a guest without scripts opens the survey
      await still.goto('/forms/tasting')

      // THEN: the welcome is drawn, and its start is a link to the questions on the same page
      const start = still.getByRole('link', { name: 'Begin the tasting' })
      await expect(start).toBeVisible()
      const target = (await start.getAttribute('href')) ?? ''
      expect(target.startsWith('#')).toBe(true)
      await expect(still.locator(target)).toHaveCount(1)

      // THEN: the questions are drawn under it, and can be answered
      await expect(emailBox(still)).toBeVisible()
      expect(await comesBefore(start, emailBox(still))).toBe(true)

      // WHEN: the guest answers the tagine question and sends the survey, the dishes' moments left unanswered
      await emailBox(still).fill('paul.girard@example.org')
      await still.getByRole('radio', { name: 'Just right', exact: true }).check()
      const refused = still.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/tasting/submissions') &&
          response.request().method() === 'POST'
      )
      await still.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: it is refused, and the page drawn again opens on the questions with the email kept
      expect((await refused).status()).toBe(400)
      await expect(emailBox(still)).toHaveValue('paul.girard@example.org')
      await expect(still.getByRole('link', { name: 'Begin the tasting' })).toHaveCount(0)

      // WHEN: the guest answers both dishes and sends it again
      await still
        .getByRole('group', { name: 'Lamb tagine' })
        .getByRole('checkbox', { name: 'At dinner', exact: true })
        .check()
      await still
        .getByRole('group', { name: 'Chickpea curry' })
        .getByRole('checkbox', { name: 'At lunch', exact: true })
        .check()
      await still.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the answers are stored
      await expect
        .poll(async () => (await findSubmissionsByFormName(executeQuery, 'tasting'))[0]?.data)
        .toMatchObject({
          email: 'paul.girard@example.org',
          tagine_taste: 'right',
          dish_moments: { tagine: ['dinner'], curry: ['lunch'] },
        })
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-509: a formRef placement draws no welcome, a query prefill is kept behind it, a reload shows it again, and nothing about having started is stored in a cookie or the browser storage',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the tasting survey whose email is read from the invitation link
      await startServerWithSchema(
        tastingApp('tasting-welcome-prefill-app', {
          fields: [{ ...tastingEmail, defaultValue: '$query.email' }, tagineQuestion],
        })
      )

      // WHEN: a guest opens the page placing the survey
      await page.goto('/tasting-evening')

      // THEN: the placement draws no welcome: the questions are there at once
      await expect(emailBox(page)).toBeVisible()
      await expect(startButton(page)).toHaveCount(0)

      // WHEN: a guest follows the invitation link to the survey's own page
      await page.goto('/forms/tasting?email=yasmin.toure%40example.org')
      const cookiesBefore = (await page.context().cookies()).map((cookie) => cookie.name).sort()
      const storageBefore = await storageEntries(page)

      // WHEN: the guest presses the start button
      await startButton(page).click()

      // THEN: the email read from the link is in place behind the welcome
      await expect(emailBox(page)).toHaveValue('yasmin.toure@example.org')

      // THEN: pressing start stored nothing, in a cookie or in the browser storage
      expect((await page.context().cookies()).map((cookie) => cookie.name).sort()).toEqual(
        cookiesBefore
      )
      expect(await storageEntries(page)).toEqual(storageBefore)

      // WHEN: the guest reloads the page
      await page.reload()

      // THEN: the welcome is shown again
      await expect(startButton(page)).toBeVisible()
      await expect(emailBox(page)).toBeHidden()
    }
  )

  test(
    "APP-FORMS-510: markup in the welcome's title is printed as written, a {{name}} in the welcome is refused, a shared password comes first, and a form already answered says so instead of welcoming",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: a welcome title holding markup
      await startServerWithSchema(
        tastingApp('tasting-welcome-markup-app', {}, { title: '<b>Taste</b> the <i>new</i> menu' })
      )

      // WHEN: a guest opens the survey
      await page.goto('/forms/tasting')

      // THEN: the heading prints the characters written, and draws no bold or italic
      const heading = page.getByRole('heading', { level: 1 })
      await expect(heading).toHaveText('<b>Taste</b> the <i>new</i> menu')
      await expect(heading.locator('b, i')).toHaveCount(0)

      // GIVEN: a version of the config whose welcome recalls the email
      // WHEN: that config is read at startup
      // THEN: it is refused, naming the form and the recalled name
      await expect(
        startServerWithSchema(
          tastingApp('tasting-welcome-recall-app', {}, { description: 'Welcome back, {{email}}.' })
        )
      ).rejects.toThrow(/tasting[\s\S]*email|email[\s\S]*tasting/)

      // GIVEN: the survey behind a shared password, opening on its welcome (a
      // password form is not placed in a page, so the placing page is left out)
      await startServerWithSchema(
        {
          ...tastingApp('tasting-welcome-password-app', {
            access: { require: 'all' as const, password: '$env.TASTING_PASSWORD' },
          }),
          pages: undefined,
          env: [{ key: 'TASTING_PASSWORD', description: 'Tasting password', required: true }],
        },
        { env: { TASTING_PASSWORD: 'saffron-evening-7' } }
      )

      // WHEN: a guest opens it
      await page.goto('/forms/tasting')

      // THEN: the password is asked first, and the welcome waits behind it
      await expect(page.getByLabel('Password')).toBeVisible()
      await expect(startButton(page)).toHaveCount(0)

      // WHEN: the guest types the password
      await page.getByLabel('Password').fill('saffron-evening-7')
      await page.getByRole('button', { name: 'Unlock' }).click()

      // THEN: the welcome follows
      await expect(startButton(page)).toBeVisible()

      // GIVEN: the survey answered once per browser
      await startServerWithSchema(
        tastingApp('tasting-welcome-once-app', { availability: { oneResponsePer: 'browser' } })
      )

      // WHEN: a guest answers it, then opens it again
      await page.goto('/forms/tasting')
      await startButton(page).click()
      await emailBox(page).fill('sofia.rossi@example.org')
      await page.getByRole('radio', { name: 'Bland', exact: true }).check()
      // (the answer is waited for, so the next visit carries the marker it sets)
      const answered = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/tasting/submissions') &&
          response.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Send my answers' }).click()
      expect((await answered).status()).toBe(201)
      await page.goto('/forms/tasting')

      // THEN: the guest is told they have answered, and is not welcomed to a form they cannot send
      await expect(page.getByText(/already answered/i)).toBeVisible()
      await expect(startButton(page)).toHaveCount(0)
      expect((await request.get('/forms/tasting')).status()).toBe(200)
    }
  )

  test(
    "APP-FORMS-545: without JavaScript a form with a welcome holds one level-1 heading, the welcome's, with the form's title a level-2 heading under it, and with JavaScript one level-1 heading before and after the start",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the tasting survey opening on a welcome titled apart from the form
      await startServerWithSchema(
        tastingApp(
          'tasting-welcome-headings-app',
          {},
          { ...TASTING_WELCOME, title: 'Welcome to the tasting evening' }
        )
      )
      await page.goto('/forms/tasting')
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()

      // WHEN: a guest whose browser runs no scripts opens the survey
      await still.goto('/forms/tasting')

      // THEN: the page holds one level-1 heading, the welcome's
      const stillTopHeadings = still.getByRole('heading', { level: 1 })
      await expect(stillTopHeadings).toHaveCount(1)
      await expect(stillTopHeadings).toHaveText('Welcome to the tasting evening')

      // THEN: the form's own title is a level-2 heading, drawn after the welcome's
      const formTitle = still.getByRole('heading', { level: 2, name: 'Taste the new menu' })
      await expect(formTitle).toBeVisible()
      expect(await comesBefore(stillTopHeadings, formTitle)).toBe(true)
      await noScript.close()

      // WHEN: a guest with scripts opens the survey
      await page.goto('/forms/tasting')

      // THEN: one level-1 heading is on screen, the welcome's
      const topHeadings = page.getByRole('heading', { level: 1 })
      await expect(topHeadings).toHaveCount(1)
      await expect(topHeadings).toHaveText('Welcome to the tasting evening')

      // WHEN: the guest presses the start button
      await startButton(page).click()

      // THEN: one level-1 heading is on screen, the form's title
      await expect(topHeadings).toHaveCount(1)
      await expect(topHeadings).toHaveText('Taste the new menu')
      await expect(page.getByRole('heading', { level: 2, name: 'Taste the new menu' })).toHaveCount(
        0
      )
    }
  )
})

test.describe('US-FORMS-DISPLAY: pictures, videos, sounds, documents and embeds on a form', () => {
  test(
    'APP-FORMS-511: an image section draws its picture at its place, loaded lazily, a question image sits between its label and its control, a caption is printed under it, and the submission is unchanged',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the tasting survey with a picture of the tagine between the email and the question, and a picture on the question
      await startServerWithSchema(
        mediaTastingApp('tasting-image-app', [
          { kind: 'section' as const, heading: 'The tagine', media: TAGINE_IMAGE },
          {
            ...tagineQuestion,
            media: {
              type: 'image' as const,
              src: '/menu/tagine-plated.avif',
              alt: 'The tagine as it is served',
              caption: 'Served with couscous and mint tea',
            },
          },
        ])
      )

      // WHEN: a guest opens the survey
      await page.goto('/forms/tasting')

      // THEN: the section's picture is drawn after the email and before the question, named by its alt, loaded lazily
      const sectionImage = page.getByRole('img', { name: TAGINE_IMAGE.alt })
      await expect(sectionImage).toHaveAttribute('src', TAGINE_IMAGE.src)
      await expect(sectionImage).toHaveAttribute('loading', 'lazy')
      const question = page.getByRole('radiogroup', { name: 'How did the tagine taste?' })
      expect(await comesBefore(emailBox(page), sectionImage)).toBe(true)
      expect(await comesBefore(sectionImage, question)).toBe(true)

      // THEN: the question's picture sits inside the question, between its label and its first option, with its caption under it
      const plated = fieldWrapper(page, 'tagine_taste').getByRole('img', {
        name: 'The tagine as it is served',
      })
      await expect(plated).toBeVisible()
      expect(
        await comesBefore(
          fieldWrapper(page, 'tagine_taste').getByText('How did the tagine taste?').first(),
          plated
        )
      ).toBe(true)
      expect(
        await comesBefore(plated, page.getByRole('radio', { name: 'Bland', exact: true }))
      ).toBe(true)
      const caption = page.getByText('Served with couscous and mint tea')
      await expect(caption).toBeVisible()
      expect(await comesBefore(plated, caption)).toBe(true)

      // WHEN: the guest answers and sends the survey
      await emailBox(page).fill('chloe.martin@example.org')
      await page.getByRole('radio', { name: 'Too spicy', exact: true }).check()
      await page.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the submission holds the answers and nothing for the media
      await expect
        .poll(async () => (await findSubmissionsByFormName(executeQuery, 'tasting'))[0]?.data)
        .toEqual({ email: 'chloe.martin@example.org', tagine_taste: 'too-spicy' })
    }
  )

  test(
    'APP-FORMS-512: a video file is drawn with controls, named by its title, never playing by itself and fetching only its size, with its captions; a sound fetches nothing until played',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the tasting survey showing a kitchen video and a word from the chef between its questions
      await startServerWithSchema(
        mediaTastingApp('tasting-video-audio-app', [
          { kind: 'section' as const, heading: 'In the kitchen', media: KITCHEN_VIDEO },
          { kind: 'section' as const, heading: 'From the chef', media: CHEF_AUDIO },
          tagineQuestion,
        ])
      )
      const soundRequests: string[] = []
      page.on('request', (sent) => {
        if (sent.url().includes('/media/chef.mp3')) soundRequests.push(sent.url())
      })

      // WHEN: a guest opens the survey
      await page.goto('/forms/tasting')

      // THEN: the video is drawn with the browser's controls, named by its title
      const video = page.locator('video')
      await expect(video).toHaveCount(1)
      await expect(video).toHaveAccessibleName('In our kitchen')
      await expect(video).toHaveAttribute('controls', '')
      await expect(video).toHaveAttribute('src', KITCHEN_VIDEO.src)

      // THEN: it never plays by itself, and asks for its size only
      await expect(video).not.toHaveAttribute('autoplay', /.*/)
      await expect(video).toHaveAttribute('preload', 'metadata')

      // THEN: its captions are offered as a captions track
      const track = video.locator('track')
      await expect(track).toHaveAttribute('kind', 'captions')
      await expect(track).toHaveAttribute('src', KITCHEN_VIDEO.captions)

      // THEN: the sound is drawn with controls, named by its title, and asks for nothing until played
      const sound = page.locator('audio')
      await expect(sound).toHaveAccessibleName('A word from the chef')
      await expect(sound).toHaveAttribute('controls', '')
      await expect(sound).toHaveAttribute('preload', 'none')
      await expect(sound).not.toHaveAttribute('autoplay', /.*/)
      await page.waitForLoadState('load')
      expect(soundRequests).toEqual([])
    }
  )

  test(
    'APP-FORMS-513: a PDF of this site is drawn in a frame named by its title, with a link that opens the file in a new tab',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the tasting survey showing the spring menu on the question about it
      await startServerWithSchema(
        mediaTastingApp('tasting-pdf-app', [
          {
            kind: 'table-field' as const,
            column: 'comments',
            label: 'Anything on the printed menu we should change?',
            media: SPRING_MENU_PDF,
          },
        ])
      )

      // WHEN: a guest opens the survey
      await page.goto('/forms/tasting')

      // THEN: the menu is drawn in a frame named by its title, read from this site
      const frame = page.locator('iframe[title="The spring menu"]')
      await expect(frame).toHaveCount(1)
      await expect(frame).toHaveAttribute('src', SPRING_MENU_PDF.src)

      // THEN: a link opens the file in a new tab
      const open = page.getByRole('link', { name: /The spring menu/ })
      await expect(open).toHaveAttribute('href', SPRING_MENU_PDF.src)
      await expect(open).toHaveAttribute('target', '_blank')
      await expect(open).toHaveAttribute('rel', /noopener/)
    }
  )

  test(
    'APP-FORMS-514: a YouTube or Vimeo embed asks nothing of the provider until pressed, then opens the player the engine builds in a sandboxed frame named by its title, and is a link without JavaScript',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the tasting survey showing the chef's YouTube video and a Vimeo tour of the dining room
      await startServerWithSchema(
        mediaTastingApp('tasting-embed-app', [
          { kind: 'section' as const, heading: 'How we cook it', media: CHEF_EMBED },
          {
            kind: 'section' as const,
            heading: 'The dining room',
            media: {
              type: 'embed' as const,
              src: 'https://vimeo.com/76979871',
              title: 'A tour of the dining room',
            },
          },
          tagineQuestion,
        ])
      )
      const providerRequests: string[] = []
      await page.route(/youtube|ytimg|vimeo/, async (route) => {
        providerRequests.push(route.request().url())
        await route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>player</title>',
        })
      })

      // WHEN: a guest opens the survey
      await page.goto('/forms/tasting')
      await page.waitForLoadState('load')

      // THEN: each video is a button, and nothing has been asked of YouTube or Vimeo
      const load = page.getByRole('button', { name: /Our chef cooks the tagine/ })
      await expect(load).toBeVisible()
      await expect(page.getByRole('button', { name: /A tour of the dining room/ })).toBeVisible()
      await expect(page.locator('iframe')).toHaveCount(0)
      expect(providerRequests).toEqual([])

      // WHEN: the guest presses the YouTube video's button
      await load.click()

      // THEN: the player opens in a frame named by the title, at the no-cookie address built from the video's id
      const player = page.locator('iframe[title="Our chef cooks the tagine"]')
      await expect(player).toHaveCount(1)
      const address = new URL((await player.getAttribute('src')) ?? '')
      expect(address.origin).toBe('https://www.youtube-nocookie.com')
      expect(address.pathname).toBe('/embed/M7lc1UVf-VE')

      // THEN: the frame is sandboxed and sends no full referrer
      const sandbox = ((await player.getAttribute('sandbox')) ?? '').split(/\s+/)
      expect([...sandbox].sort()).toEqual([
        'allow-presentation',
        'allow-same-origin',
        'allow-scripts',
      ])
      await expect(player).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin')

      // THEN: the Vimeo video stays a button, its player not asked for
      await expect(page.locator('iframe[title="A tour of the dining room"]')).toHaveCount(0)
      expect(providerRequests.some((url) => url.includes('vimeo'))).toBe(false)

      // WHEN: a guest whose browser runs no scripts opens the survey
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/tasting')

      // THEN: the video is a link to its page, opening in a new tab
      const watch = still.getByRole('link', { name: /Our chef cooks the tagine/ })
      await expect(watch).toHaveAttribute('href', CHEF_EMBED.src)
      await expect(watch).toHaveAttribute('target', '_blank')
      await expect(watch).toHaveAttribute('rel', /noopener/)
      await expect(still.locator('iframe')).toHaveCount(0)
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-515: a media address outside this site and https, a PDF of another site, a file of the wrong kind, another video site or a lookalike of YouTube is refused when the config is read, quoting it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      const withMedia = (media: FormMedia) =>
        mediaTastingApp('tasting-media-refused-app', [
          { kind: 'section' as const, heading: 'The tagine', media },
          tagineQuestion,
        ])

      // GIVEN: versions of the config whose media is read from an address outside the rules
      // WHEN: each is read at startup
      // THEN: each is refused, the message quoting the address
      for (const [media, quoted] of [
        [
          { ...TAGINE_IMAGE, src: 'javascript:alert(document.cookie)' },
          /javascript:alert\(document\.cookie\)/,
        ],
        [
          { ...TAGINE_IMAGE, src: 'http://cdn.example.org/tagine.avif' },
          /http:\/\/cdn\.example\.org\/tagine\.avif/,
        ],
        [
          { ...KITCHEN_VIDEO, src: '//cdn.example.org/kitchen.mp4' },
          /\/\/cdn\.example\.org\/kitchen\.mp4/,
        ],
        [
          { ...SPRING_MENU_PDF, src: 'https://files.example.org/menu.pdf' },
          /https:\/\/files\.example\.org\/menu\.pdf/,
        ],
        [{ ...CHEF_AUDIO, src: '/media/chef.exe' }, /\/media\/chef\.exe/],
        [
          { ...CHEF_EMBED, src: 'https://videos.example.org/watch?v=M7lc1UVf-VE' },
          /videos\.example\.org/,
        ],
        [
          { ...CHEF_EMBED, src: 'https://www.youtube.com.example.org/watch?v=M7lc1UVf-VE' },
          /www\.youtube\.com\.example\.org/,
        ],
        [
          { ...CHEF_EMBED, src: 'https://youtube.com@example.org/watch?v=M7lc1UVf-VE' },
          /youtube\.com@example\.org/,
        ],
      ] as const) {
        await expect(startServerWithSchema(withMedia(media))).rejects.toThrow(quoted)
      }

      // THEN (control): the same media read from this site, and the chef's YouTube page, start and serve the survey
      await startServerWithSchema(
        mediaTastingApp('tasting-media-accepted-app', [
          { kind: 'section' as const, heading: 'The tagine', media: TAGINE_IMAGE },
          { kind: 'section' as const, heading: 'How we cook it', media: CHEF_EMBED },
          tagineQuestion,
        ])
      )
      expect((await request.get('/forms/tasting')).status()).toBe(200)
    }
  )

  test(
    "APP-FORMS-516: markup written in a media's alt text, title or caption is printed as the characters written, and nothing it holds runs",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: media whose alt, title and caption hold markup and a script
      const hostile = '<img src=x onerror="window.__mediaRan=true">'
      await startServerWithSchema(
        mediaTastingApp('tasting-media-text-app', [
          {
            kind: 'section' as const,
            heading: 'The tagine',
            media: {
              ...TAGINE_IMAGE,
              alt: `<b>Tagine</b> ${hostile}`,
              caption: `Chef's pick ${hostile}`,
            },
          },
          {
            kind: 'section' as const,
            heading: 'From the chef',
            media: { ...CHEF_AUDIO, title: `<i>Chef</i> ${hostile}` },
          },
          tagineQuestion,
        ])
      )
      const dialogs: string[] = []
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message())
        await dialog.dismiss()
      })

      // WHEN: a guest opens the survey
      await page.goto('/forms/tasting')

      // THEN: the alt text and the sound's name are the characters written
      await expect(page.locator(`img[src="${TAGINE_IMAGE.src}"]`)).toHaveAttribute(
        'alt',
        `<b>Tagine</b> ${hostile}`
      )
      await expect(page.locator('audio')).toHaveAccessibleName(`<i>Chef</i> ${hostile}`)

      // THEN: the caption is printed as text
      await expect(page.getByText(`Chef's pick ${hostile}`)).toBeVisible()

      // THEN: none of it became an element, and nothing it holds ran
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
      expect(
        await page.evaluate(() => (window as { __mediaRan?: boolean }).__mediaRan)
      ).toBeUndefined()
      expect(dialogs).toEqual([])
    }
  )

  test(
    "APP-FORMS-517: a question's media moves with it when shuffled while a section's keeps its place, a hidden section hides its media, a one-question form shows it with the next question, and a formRef placement draws it",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the tasting survey, shuffled, asking whether the guest had the tagine, its picture shown only then
      const hadTagine = {
        kind: 'standalone' as const,
        name: 'had_tagine',
        label: 'Did you have the tagine?',
        inputType: 'radio' as const,
        options: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ],
      }
      const questions: readonly FormField[] = [
        hadTagine,
        {
          kind: 'section' as const,
          heading: 'The tagine',
          media: TAGINE_IMAGE,
          visibleWhen: { field: 'had_tagine', operator: 'eq' as const, value: 'yes' },
        },
        menuQuestion('starter', 'Which starter did you have?'),
        {
          ...menuQuestion('dessert', 'Which dessert did you have?'),
          media: { ...TAGINE_IMAGE, src: '/menu/pear-tart.avif', alt: 'A pear tart' },
        },
        menuQuestion('drink', 'What did you drink?'),
      ]
      await startServerWithSchema(
        mediaTastingApp('tasting-media-shuffle-app', questions, { shuffle: { questions: true } })
      )

      for (let visit = 0; visit < 4; visit++) {
        // WHEN: the survey is opened
        await page.goto('/forms/tasting')

        // THEN: the pear tart sits in the dessert question wherever it was drawn
        await expect(
          fieldWrapper(page, 'dessert').getByRole('img', { name: 'A pear tart' })
        ).toBeVisible()

        // THEN: the tagine section keeps its place, before the starter, dessert and drink questions
        // (read while the section is still hidden by its condition)
        const section = page.getByRole('heading', { name: 'The tagine', includeHidden: true })
        for (const name of ['starter', 'dessert', 'drink'])
          expect(await comesBefore(section, page.locator(`[name="${name}"]`))).toBe(true)
      }

      // THEN: while the guest has not said they had the tagine, its picture is hidden
      await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeHidden()

      // WHEN: the guest says they had it
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the picture is shown with its section
      await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeVisible()

      // WHEN: a guest opens the page placing the survey
      await page.goto('/tasting-evening')
      await page.getByRole('radio', { name: 'Yes', exact: true }).check()

      // THEN: the placement draws the media like its questions
      await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeVisible()
      await expect(page.getByRole('img', { name: 'A pear tart' })).toBeVisible()

      // GIVEN: the survey asked one question at a time, a picture section before the tagine question
      await startServerWithSchema(
        mediaTastingApp(
          'tasting-media-one-question-app',
          [
            { kind: 'section' as const, heading: 'The tagine', media: TAGINE_IMAGE },
            tagineQuestion,
          ],
          { layout: 'one-question' }
        )
      )

      // WHEN: a guest answers the email and moves on
      await page.goto('/forms/tasting')
      await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeHidden()
      await emailBox(page).fill('anna.kowalska@example.org')
      await emailBox(page).press('Enter')

      // THEN: the section's picture is shown on the screen of the tagine question
      await expect(
        page.getByRole('radiogroup', { name: 'How did the tagine taste?' })
      ).toBeVisible()
      await expect(page.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-546: an embed on a question of a step fetched later is a button like any other, and loads its player in place when pressed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the tasting survey in two steps, the chef's video on the tagine question of the second
      await startServerWithSchema(embedOnLaterStepApp('tasting-embed-steps-app'))
      const providerRequests: string[] = []
      await page.route(/youtube|ytimg|vimeo/, async (route) => {
        providerRequests.push(route.request().url())
        await route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>player</title>',
        })
      })

      // WHEN: a guest answers the first step and moves on to the second
      await page.goto('/forms/tasting')
      await emailBox(page).fill('nadia.haddad@example.org')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(
        page.getByRole('radiogroup', { name: 'How did the tagine taste?' })
      ).toBeVisible()

      // THEN: the video is a button, not a link, and nothing was asked of YouTube
      const load = page.getByRole('button', { name: /Our chef cooks the tagine/ })
      await expect(load).toBeVisible()
      await expect(page.getByRole('link', { name: /Our chef cooks the tagine/ })).toHaveCount(0)
      expect(providerRequests).toEqual([])

      // WHEN: the guest presses it
      await load.click()

      // THEN: the player opens in place, on the step, at the no-cookie address built from the id
      const player = fieldWrapper(page, 'tagine_taste').locator(
        'iframe[title="Our chef cooks the tagine"]'
      )
      await expect(player).toHaveAttribute(
        'src',
        'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE'
      )
      await expect(page).toHaveURL(/\/forms\/tasting/)
      await expect(load).toHaveCount(0)
    }
  )

  test(
    "APP-FORMS-549: a page drawn again for a refused post without JavaScript keeps the form page's framing and media policy, so an embeddable form still shows inside the host site, and draws its media again",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the tasting survey, embeddable by the restaurant's site, showing a picture and the chef's video
      await startServerWithSchema(embeddableMediaApp('tasting-embeddable-media-app'), {
        mode: 'spawn',
        env: { SOVRIUM_FORM_EMBED_ORIGINS: RESTAURANT_ORIGIN },
      })
      await page.goto('/forms/tasting')
      const served = await page.request.get('/forms/tasting')
      const servedPolicy = served.headers()['content-security-policy'] ?? ''
      expect(servedPolicy).toContain(`frame-ancestors 'self' ${RESTAURANT_ORIGIN}`)
      expect(servedPolicy).toContain('https://www.youtube-nocookie.com')

      // WHEN: a guest whose browser runs no scripts sends the survey with the tagine unanswered
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/tasting')
      await emailBox(still).fill('omar.chaoui@example.org')
      // (the browser's own required check is set aside, so the server's refusal is what is read)
      await still
        .locator('form[data-form-name="tasting"]')
        .evaluate((form) => form.setAttribute('novalidate', ''))
      const refused = still.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/tasting/submissions') &&
          response.request().method() === 'POST'
      )
      await still.getByRole('button', { name: 'Send my answers' }).click()
      const answer = await refused

      // THEN: the page drawn again answers with the form page's own policy: the restaurant may still frame it,
      // and the picture and the player stay allowed
      expect(answer.status()).toBe(400)
      expect(answer.headers()['content-security-policy']).toBe(servedPolicy)
      expect(answer.headers()['x-frame-options']).toBeUndefined()

      // THEN: the page drawn again draws the picture and the video again, the email kept
      await expect(emailBox(still)).toHaveValue('omar.chaoui@example.org')
      await expect(still.getByRole('img', { name: TAGINE_IMAGE.alt })).toBeVisible()
      await expect(still.getByRole('link', { name: /Our chef cooks the tagine/ })).toHaveAttribute(
        'href',
        CHEF_EMBED.src
      )
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-550: a video whose captions are read from another site is refused when the config is read, quoting the address, while captions on this site are accepted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: versions of the config whose kitchen video reads its captions from another site
      // WHEN: each is read at startup
      // THEN: each is refused, the message quoting the address
      for (const captions of [
        'https://cdn.example.org/kitchen.en.vtt',
        '//cdn.example.org/kitchen.en.vtt',
      ]) {
        await expect(
          startServerWithSchema(
            mediaTastingApp('tasting-captions-refused-app', [
              {
                kind: 'section' as const,
                heading: 'In the kitchen',
                media: { ...KITCHEN_VIDEO, captions },
              },
              tagineQuestion,
            ])
          )
        ).rejects.toThrow(captions)
      }

      // THEN (control): captions on this site start and serve the survey
      await startServerWithSchema(
        mediaTastingApp('tasting-captions-accepted-app', [
          { kind: 'section' as const, heading: 'In the kitchen', media: KITCHEN_VIDEO },
          tagineQuestion,
        ])
      )
      expect((await request.get('/forms/tasting')).status()).toBe(200)
    }
  )
})
