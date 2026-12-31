/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The real options the contact form's `priority` Select offers in `lang` —
 * stored value and label — read from the listbox its trigger opens, then
 * closed again. The leading "no answer" option is left out.
 */
async function priorityOptions(
  page: Page,
  lang: string
): Promise<{ readonly value: string; readonly label: string }[]> {
  await page.goto(`/forms/contact?lang=${lang}`)
  await page.locator('[role="combobox"][data-name="priority"]').click()
  const listbox = page.getByRole('listbox')
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const options = await listbox.getByRole('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: element.getAttribute('data-value') ?? '',
      label: (element.textContent ?? '').trim(),
    }))
  )
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return options.filter((option) => option.value !== '')
}

/**
 * E2E Tests for Form Internationalization
 *
 * User Story: US-FORMS-I18N
 *
 * Covers $t: resolution from form string properties against the unified
 * `app.languages.translations` catalog. There is no per-form override layer:
 * the entire app shares a single translation source.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'message', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * An app whose DEFAULT language is Arabic, written right to left, with English
 * beside it as the left-to-right control.
 */
const arEn = {
  default: 'ar',
  supported: [
    { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' as const },
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
  ],
  translations: {
    ar: { formTitle: 'تواصل مع المبيعات' },
    en: { formTitle: 'Contact Sales' },
  },
}

/** The `lang` and `dir` a served document declares on its `<html>` element. */
function htmlLangAndDir(html: string): { readonly lang?: string; readonly dir?: string } {
  const tag = /<html\b[^>]*>/i.exec(html)?.[0]
  if (!tag) throw new Error('The response carries no <html> element')
  return {
    lang: /\blang="([^"]*)"/.exec(tag)?.[1],
    dir: /\bdir="([^"]*)"/.exec(tag)?.[1],
  }
}

/**
 * An app whose DEFAULT language is French — a language the engine ships its own
 * closed-form copy in — with English beside it.
 */
const frEn = {
  default: 'fr',
  supported: [
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
  ],
}

/** The closed-page sentences the engine writes when an author wrote none. */
const CLOSED_COPY_EN = 'This form is closed.'
const CLOSED_COPY_FR = 'Ce formulaire est fermé.'
const NOT_YET_OPEN_FR = 'Ce formulaire n’est pas encore ouvert.'

const enFr = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
}

// ── A multi-step form's navigation in the page language ──────────────────────
//
// A hosted multi-step form writes its step navigation ("Previous", "Next", "Step 1 of
// 2") in the page language, like the submit beside it.

/** A French-first two-step lead form. */
const frenchTwoStepApp = {
  name: 'french-two-step-app',
  languages: frEn,
  tables: [leadsTable],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Adresse e-mail', required: true },
        { kind: 'table-field' as const, column: 'message', label: 'Votre message' },
      ],
      steps: [
        { id: 'qui', title: 'Vous', fields: ['email'] },
        { id: 'quoi', title: 'Votre demande', fields: ['message'] },
      ],
    },
  ],
}

/** An English app that also speaks French, its sign-in and its enquiry form (APP-FORMS-665). */
const chosenLanguageApp = {
  name: 'chosen-language-form-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [leadsTable],
  languages: {
    ...enFr,
    translations: {
      en: { formTitle: 'Contact us' },
      fr: { formTitle: 'Nous écrire' },
    },
  },
  pages: [{ id: '1', name: 'home', path: '/', components: [] }],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: '$t:formTitle',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
} as const

test.describe('US-FORMS-I18N: Form $t: Resolution Against App Catalog', () => {
  test(
    'APP-FORMS-140: $t:keyName resolves with active → fallback → literal chain',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app whose translations catalog declares `formTitle` for `en` only,
      // with `fr` supported but missing the key. Fallback set to `en`.
      await startServerWithSchema({
        name: 'chain-fallback-app',
        tables: [leadsTable],
        languages: {
          ...enFr,
          fallback: 'en',
          translations: {
            en: { formTitle: 'Contact Sales' },
          },
        },
        forms: [
          {
            id: 1,
            name: 'contact',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: Rendering in French (no `fr` entry in catalog → falls back to `en`)
      const html = await (await request.get('/forms/contact?lang=fr')).text()

      // THEN: English title resolves via the fallback chain, raw $t: never leaks
      expect(html).toContain('Contact Sales')
      expect(html).not.toContain('$t:formTitle')
    }
  )

  test(
    'APP-FORMS-141: $t: renders verbatim when app.languages is omitted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose title contains a $t: key, but the app declares no `languages` block
      await startServerWithSchema({
        name: 'no-languages-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: Rendering the form
      const html = await (await request.get('/forms/contact')).text()

      // THEN: No resolution attempted; literal `$t:formTitle` renders verbatim
      expect(html).toContain('$t:formTitle')
    }
  )

  test(
    'APP-FORMS-142: unsupported active language falls back to fallback ?? default',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app supporting only `en`, with fallback explicitly `en` and `de` requested
      await startServerWithSchema({
        name: 'unsupported-lang-app',
        tables: [leadsTable],
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
          fallback: 'en',
          translations: {
            en: { formTitle: 'Contact Sales' },
          },
        },
        forms: [
          {
            id: 1,
            name: 'contact',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: Request asks for unsupported `de`
      const html = await (await request.get('/forms/contact?lang=de')).text()

      // THEN: Renderer immediately falls back to `en` and resolves the catalog
      expect(html).toContain('Contact Sales')
    }
  )

  test(
    'APP-FORMS-143: $t: only honored on the documented allow-list of properties',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form using $t: in title, description, display.submitLabel,
      // and field label/placeholder/helpText (the entire allow-list)
      await startServerWithSchema({
        name: 'allow-list-app',
        tables: [leadsTable],
        languages: {
          ...enFr,
          translations: {
            en: {
              formTitle: 'Contact Us',
              formDesc: 'Get in touch',
              submitLabel: 'Send',
              emailLabel: 'Email',
              emailPlaceholder: 'you@example.com',
              emailHelp: 'We will reply within 24h',
            },
          },
        },
        forms: [
          {
            id: 1,
            name: 'contact',
            title: '$t:formTitle',
            description: '$t:formDesc',
            submitTo: { table: 'leads' },
            display: { submitLabel: '$t:submitLabel' },
            fields: [
              {
                kind: 'table-field',
                column: 'email',
                label: '$t:emailLabel',
                placeholder: '$t:emailPlaceholder',
                helpText: '$t:emailHelp',
                required: true,
              },
            ],
          },
        ],
      })

      // WHEN: Rendering the form in en
      const html = await (await request.get('/forms/contact?lang=en')).text()

      // THEN: All allow-listed properties resolve; raw $t: keys gone from output
      expect(html).toContain('Contact Us')
      expect(html).toContain('Get in touch')
      expect(html).toContain('Send')
      expect(html).toContain('Email')
      expect(html).toContain('you@example.com')
      expect(html).toContain('We will reply within 24h')
      expect(html).not.toContain('$t:emailLabel')
      expect(html).not.toContain('$t:formTitle')
    }
  )

  test(
    'APP-FORMS-145: single-select option labels resolve $t: per active locale while the option value stays stable',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, page }) => {
      // GIVEN: a form bound to a `priority` single-select column whose options use
      // the { value, label } object form with $t: display labels. The stored value
      // (`low` / `high`) is never localized; only the label is.
      await startServerWithSchema({
        name: 'select-option-i18n-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'email', type: 'email' as const, required: true },
              {
                id: 2,
                name: 'priority',
                type: 'single-select' as const,
                options: [
                  { value: 'low', label: '$t:priorityLow' },
                  { value: 'high', label: '$t:priorityHigh' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        languages: {
          ...enFr,
          fallback: 'en',
          translations: {
            en: { priorityLow: 'Low', priorityHigh: 'High' },
            fr: { priorityLow: 'Faible', priorityHigh: 'Élevée' },
          },
        },
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'priority' },
            ],
          },
        ],
      })

      // WHEN: the form renders in French
      const fr = await (await request.get('/forms/contact?lang=fr')).text()

      // THEN: the raw $t: token never leaks into the served page
      expect(fr).not.toContain('$t:priorityLow')
      expect(fr).not.toContain('$t:priorityHigh')

      // AND: the Select offers the French labels, each option keeping its
      // stable stored value
      expect(await priorityOptions(page, 'fr')).toEqual([
        { value: 'low', label: 'Faible' },
        { value: 'high', label: 'Élevée' },
      ])

      // AND: English resolves the English labels (values unchanged)
      expect(await priorityOptions(page, 'en')).toEqual([
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ])
    }
  )

  test(
    'APP-FORMS-189: a hosted form page is served in the app language and its text direction',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app whose default language is Arabic (right to left), with
      // English (left to right) also supported, and a form titled from the
      // shared catalog
      await startServerWithSchema({
        name: 'rtl-form-app',
        tables: [leadsTable],
        languages: arEn,
        forms: [
          {
            id: 1,
            name: 'contact',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor opens the hosted form page with no language asked for
      const arabic = await (await request.get('/forms/contact')).text()

      // THEN: The document is Arabic AND reads right to left. A page that says
      // `lang="ar"` but no `dir` lays an Arabic form out left to right: labels,
      // inputs and the submit button all sit on the wrong side.
      expect(arabic).toContain('تواصل مع المبيعات')
      expect(htmlLangAndDir(arabic)).toEqual({ lang: 'ar', dir: 'rtl' })

      // AND — THE CONTROL: asking for English serves the same form left to
      // right, so the direction follows the language rather than being pinned
      const english = await (await request.get('/forms/contact?lang=en')).text()
      expect(english).toContain('Contact Sales')
      expect(htmlLangAndDir(english)).toEqual({ lang: 'en', dir: 'ltr' })
    }
  )

  test(
    'APP-FORMS-190: a closed form page is served in the app language and its text direction, not in English',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: The same Arabic-default app, with a form whose window closed in
      // 1999 — so its page is the closed-form document, not the form itself
      await startServerWithSchema({
        name: 'rtl-closed-form-app',
        tables: [leadsTable],
        languages: arEn,
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor opens the closed form's page
      const response = await request.get('/forms/old-survey')
      const html = await response.text()

      // THEN: It is the closed-form document (served 200, not the form)
      expect(response.status()).toBe(200)
      expect(html).toContain('data-form-closed="closed"')

      // AND: It declares the app's language and direction — the same pair the
      // open form carries — rather than an English left-to-right document
      // wrapped around an Arabic app
      expect(htmlLangAndDir(html)).toEqual({ lang: 'ar', dir: 'rtl' })
    }
  )

  test(
    'APP-FORMS-191: a closed form page resolves a $t: form title through the catalog',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The Arabic-default app, with a form titled from the shared
      // catalog whose window closed in 1999
      await startServerWithSchema({
        name: 'closed-title-app',
        tables: [leadsTable],
        languages: arEn,
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor opens the closed form's page
      await page.goto('/forms/old-survey')

      // THEN: The tab title and the heading both read the catalog entry for the
      // app's language — the same title the open form shows — never the key
      await expect(page).toHaveTitle('تواصل مع المبيعات')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('تواصل مع المبيعات')
      expect(await page.content()).not.toContain('$t:formTitle')
    }
  )

  test(
    'APP-FORMS-192: the default closed-page copy is written in the document language, English when the engine has none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A French-default app with one form that has closed and one that
      // has not opened yet, neither carrying a closedPage of its own
      await startServerWithSchema({
        name: 'closed-copy-fr-app',
        tables: [leadsTable],
        languages: frEn,
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: 'Enquête de satisfaction',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
          {
            id: 2,
            name: 'launch',
            title: 'Inscription au lancement',
            submitTo: { table: 'leads' },
            availability: { opensAt: '2099-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor opens the closed form's page
      await page.goto('/forms/old-survey')

      // THEN: The sentence the engine writes is French, like the document
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.locator('[data-form-closed] p')).toHaveText(CLOSED_COPY_FR)

      // AND: The not-yet-open sentence is French too, still quoting the date
      await page.goto('/forms/launch')
      const notYetOpen = page.locator('[data-form-closed="not-yet-open"] p')
      await expect(notYetOpen).toContainText(NOT_YET_OPEN_FR)
      await expect(notYetOpen).toContainText('2099-01-01T00:00:00Z')

      // GIVEN (fallback): An Arabic-default app — a language the engine ships
      // no closed-page copy in
      await startServerWithSchema({
        name: 'closed-copy-ar-app',
        tables: [leadsTable],
        languages: arEn,
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor opens its closed form's page
      await page.goto('/forms/old-survey')

      // THEN: The sentence falls back to English rather than rendering blank
      // or leaking a key — inside a document that still reads right to left
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.locator('[data-form-closed] p')).toHaveText(CLOSED_COPY_EN)
    }
  )

  test(
    'APP-FORMS-193: an authored closedPage title, message and link label resolve $t: keys',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The Arabic-default app whose closed form carries its own
      // closedPage, every piece of text written as a catalog key
      await startServerWithSchema({
        name: 'closed-page-keys-app',
        tables: [leadsTable],
        languages: {
          ...arEn,
          translations: {
            ar: {
              ...arEn.translations.ar,
              closedTitle: 'انتهى التسجيل',
              closedMessage: 'شكراً لاهتمامك. سنعود قريباً.',
              closedCta: 'العودة إلى الموقع',
            },
            en: {
              ...arEn.translations.en,
              closedTitle: 'Registration has ended',
              closedMessage: 'Thank you for your interest. We will be back soon.',
              closedCta: 'Back to the site',
            },
          },
        },
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            availability: {
              closesAt: '1999-01-01T00:00:00Z',
              closedPage: {
                type: 'page',
                title: '$t:closedTitle',
                message: '$t:closedMessage',
                cta: { label: '$t:closedCta', href: '/' },
              },
            },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor opens the closed form's page
      await page.goto('/forms/old-survey')

      // THEN: The authored heading, message and link read their catalog entries
      // in the app's language, and the link still points where it was written
      await expect(page).toHaveTitle('انتهى التسجيل')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('انتهى التسجيل')
      await expect(page.locator('[data-form-closed] p')).toHaveText('شكراً لاهتمامك. سنعود قريباً.')
      const cta = page.getByRole('link', { name: 'العودة إلى الموقع' })
      await expect(cta).toHaveAttribute('href', '/')
      expect(await page.content()).not.toContain('$t:')
    }
  )

  test(
    'APP-FORMS-194: a closed form page honours the ?lang= language the open form honours',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The Arabic-default app with a catalog-titled form closed in 1999
      await startServerWithSchema({
        name: 'closed-lang-override-app',
        tables: [leadsTable],
        languages: arEn,
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: '$t:formTitle',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor asks for the closed page in English
      await page.goto('/forms/old-survey?lang=en')

      // THEN: The whole document is English and left to right — language,
      // direction, title and the engine's sentence alike
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
      await expect(page).toHaveTitle('Contact Sales')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contact Sales')
      await expect(page.locator('[data-form-closed] p')).toHaveText(CLOSED_COPY_EN)

      // AND — THE CONTROL: without the parameter the same page stays Arabic and
      // right to left, so the language follows the request, not a pinned value
      await page.goto('/forms/old-survey')
      await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    }
  )

  test(
    'APP-FORMS-665: a form’s own page opened with no language in its address follows the language chosen in the app, and refuses in it; a browser’s own language changes nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an English app that also speaks French, and its enquiry form
      await startServerWithSchema(chosenLanguageApp)
      const openedLanguage = async (address: string, headers: Record<string, string> = {}) => {
        const answer = await page.request.get(address, { headers })
        return htmlLangAndDir(await answer.text()).lang
      }

      // CONTROL: a stranger reads the app's default language, a French browser included
      expect(await openedLanguage('/forms/contact')).toMatch(/^en/)
      expect(await openedLanguage('/forms/contact', { 'Accept-Language': 'fr-FR,fr' })).toMatch(
        /^en/
      )

      // WHEN: a visitor who chose French in the app opens the form from a link
      await page.goto('/')
      await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: page.url() }])
      await page.goto('/forms/contact')

      // THEN: it is the French form, and an answer it refuses is refused in French
      await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
      await expect(page.getByRole('heading', { name: 'Nous écrire' })).toBeVisible()
      const action = (await page.locator('form').first().getAttribute('action')) ?? ''
      const refused = await page.request.post(action, {
        form: { _hp: '', _idempotency: '', email: '' },
        headers: { Accept: 'text/html', Referer: page.url() },
      })
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toMatch(/data-field-error="email"[^>]*>[^<]*obligatoire/)

      // AND: a language named in the address still decides
      expect(await openedLanguage('/forms/contact?lang=en')).toMatch(/^en/)

      // WHEN: a colleague whose account is set to French opens it where nothing was chosen
      await page.context().clearCookies({ name: 'sovrium_language' })
      await createAuthenticatedUser({ email: 'ines@atelier.example' })
      const saved = await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })
      expect(saved.status()).toBe(200)

      // THEN: it is the French form for her too
      expect(await openedLanguage('/forms/contact')).toMatch(/^fr/)
    }
  )

  test(
    'APP-FORMS-I18N-REGRESSION: full $t: resolution with two active languages',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // Covers: APP-FORMS-140, APP-FORMS-141, APP-FORMS-142, APP-FORMS-143, APP-FORMS-189, APP-FORMS-190, APP-FORMS-191, APP-FORMS-192, APP-FORMS-193, APP-FORMS-194, APP-FORMS-371, APP-FORMS-372, APP-FORMS-373, APP-FORMS-374, APP-FORMS-504, APP-FORMS-505, APP-FORMS-602, APP-FORMS-603, APP-FORMS-665, APP-FORMS-MESSAGES-001, APP-FORMS-MESSAGES-002, APP-FORMS-MESSAGES-003, APP-FORMS-MESSAGES-004, APP-FORMS-MESSAGES-005, APP-FORMS-MESSAGES-006

      await test.step('APP-FORMS-140, 143: Boot app with bilingual catalog and form using all allow-listed $t: properties', async () => {
        await startServerWithSchema({
          name: 'i18n-regression-app',
          tables: [leadsTable],
          languages: {
            ...enFr,
            fallback: 'en',
            translations: {
              en: {
                formTitle: 'Contact Sales',
                emailLabel: 'Email',
                submitLabel: 'Send',
              },
              fr: {
                formTitle: 'Contacter les ventes',
                emailLabel: 'E-mail',
                submitLabel: 'Envoyer',
              },
            },
          },
          forms: [
            {
              id: 1,
              name: 'contact',
              title: '$t:formTitle',
              submitTo: { table: 'leads' },
              display: { submitLabel: '$t:submitLabel' },
              fields: [
                {
                  kind: 'table-field',
                  column: 'email',
                  label: '$t:emailLabel',
                  required: true,
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-FORMS-140 + APP-FORMS-143: Render in en — title, label, submit resolve from catalog', async () => {
        const html = await (await request.get('/forms/contact?lang=en')).text()
        expect(html).toContain('Contact Sales')
        expect(html).toContain('Email')
        expect(html).toContain('Send')
      })

      await test.step('APP-FORMS-140: Render in fr — all properties resolve to French', async () => {
        const html = await (await request.get('/forms/contact?lang=fr')).text()
        expect(html).toContain('Contacter les ventes')
        expect(html).toContain('E-mail')
        expect(html).toContain('Envoyer')
      })

      await test.step('APP-FORMS-142: Unsupported lang `de` falls back to en (fallback ?? default)', async () => {
        const html = await (await request.get('/forms/contact?lang=de')).text()
        expect(html).toContain('Contact Sales')
      })

      await test.step('APP-FORMS-145: single-select option labels resolve $t: per locale; value stays stable', async () => {
        await startServerWithSchema({
          name: 'i18n-regression-options-app',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [
                { id: 1, name: 'email', type: 'email' as const, required: true },
                {
                  id: 2,
                  name: 'priority',
                  type: 'single-select' as const,
                  options: [
                    { value: 'low', label: '$t:priorityLow' },
                    { value: 'high', label: '$t:priorityHigh' },
                  ],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          languages: {
            ...enFr,
            fallback: 'en',
            translations: {
              en: { priorityLow: 'Low', priorityHigh: 'High' },
              fr: { priorityLow: 'Faible', priorityHigh: 'Élevée' },
            },
          },
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'priority' },
              ],
            },
          ],
        })
        const fr = await (await request.get('/forms/contact?lang=fr')).text()
        expect(fr).not.toContain('$t:priorityLow')
        expect(await priorityOptions(page, 'fr')).toContainEqual({ value: 'low', label: 'Faible' })
      })

      await test.step('APP-FORMS-141: with no languages block declared, a $t: key renders verbatim instead of resolving', async () => {
        await startServerWithSchema({
          name: 'i18n-regression-no-languages-app',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [
                { id: 1, name: 'email', type: 'email' as const, required: true },
                {
                  id: 2,
                  name: 'priority',
                  type: 'single-select' as const,
                  options: [
                    { value: 'low', label: 'Low' },
                    { value: 'high', label: 'High' },
                  ],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: '$t:formTitle',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
          ],
        })
        const html = await (await request.get('/forms/contact')).text()
        expect(html).toContain('$t:formTitle')
      })

      await test.step('APP-FORMS-189 + APP-FORMS-190: an Arabic app serves its open and closed form pages right to left', async () => {
        await startServerWithSchema({
          name: 'i18n-regression-rtl-app',
          tables: [leadsTable],
          languages: arEn,
          forms: [
            {
              id: 1,
              name: 'contact',
              title: '$t:formTitle',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
            {
              id: 2,
              name: 'old-survey',
              title: '$t:formTitle',
              submitTo: { table: 'leads' },
              availability: { closesAt: '1999-01-01T00:00:00Z' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
          ],
        })
        const open = await (await request.get('/forms/contact')).text()
        expect(htmlLangAndDir(open)).toEqual({ lang: 'ar', dir: 'rtl' })
        const english = await (await request.get('/forms/contact?lang=en')).text()
        expect(htmlLangAndDir(english)).toEqual({ lang: 'en', dir: 'ltr' })
        const closed = await (await request.get('/forms/old-survey')).text()
        expect(closed).toContain('data-form-closed="closed"')
        expect(htmlLangAndDir(closed)).toEqual({ lang: 'ar', dir: 'rtl' })
      })

      await test.step('APP-FORMS-191, 193, 194: Boot an Arabic-default app with a catalog-titled closed form and a closed form carrying keyed closedPage text', async () => {
        await startServerWithSchema({
          name: 'i18n-regression-closed-ar-app',
          tables: [leadsTable],
          languages: {
            ...arEn,
            translations: {
              ar: {
                ...arEn.translations.ar,
                closedTitle: 'انتهى التسجيل',
                closedMessage: 'شكراً لاهتمامك. سنعود قريباً.',
                closedCta: 'العودة إلى الموقع',
              },
              en: {
                ...arEn.translations.en,
                closedTitle: 'Registration has ended',
                closedMessage: 'Thank you for your interest. We will be back soon.',
                closedCta: 'Back to the site',
              },
            },
          },
          forms: [
            {
              id: 1,
              name: 'old-survey',
              title: '$t:formTitle',
              submitTo: { table: 'leads' },
              availability: { closesAt: '1999-01-01T00:00:00Z' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
            {
              id: 2,
              name: 'ended',
              title: '$t:formTitle',
              submitTo: { table: 'leads' },
              availability: {
                closesAt: '1999-01-01T00:00:00Z',
                closedPage: {
                  type: 'page',
                  title: '$t:closedTitle',
                  message: '$t:closedMessage',
                  cta: { label: '$t:closedCta', href: '/' },
                },
              },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
          ],
        })
      })

      await test.step('APP-FORMS-191: the closed page resolves a $t: form title through the catalog', async () => {
        await page.goto('/forms/old-survey')
        await expect(page).toHaveTitle('تواصل مع المبيعات')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('تواصل مع المبيعات')
      })

      await test.step('APP-FORMS-192: an Arabic app with no engine copy falls back to the English sentence', async () => {
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
        await expect(page.locator('[data-form-closed] p')).toHaveText(CLOSED_COPY_EN)
      })

      await test.step('APP-FORMS-193: authored closedPage title, message and link label resolve $t: keys', async () => {
        await page.goto('/forms/ended')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('انتهى التسجيل')
        await expect(page.locator('[data-form-closed] p')).toHaveText(
          'شكراً لاهتمامك. سنعود قريباً.'
        )
        await expect(page.getByRole('link', { name: 'العودة إلى الموقع' })).toHaveAttribute(
          'href',
          '/'
        )
      })

      await test.step('APP-FORMS-194: ?lang=en serves the closed page in English, left to right', async () => {
        await page.goto('/forms/old-survey?lang=en')
        await expect(page.locator('html')).toHaveAttribute('lang', 'en')
        await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contact Sales')
        await expect(page.locator('[data-form-closed] p')).toHaveText(CLOSED_COPY_EN)
      })

      await test.step('APP-FORMS-192: a French-default app gets the engine sentence in French', async () => {
        await startServerWithSchema({
          name: 'i18n-regression-closed-fr-app',
          tables: [leadsTable],
          languages: frEn,
          forms: [
            {
              id: 1,
              name: 'old-survey',
              title: 'Enquête de satisfaction',
              submitTo: { table: 'leads' },
              availability: { closesAt: '1999-01-01T00:00:00Z' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
            {
              id: 2,
              name: 'launch',
              title: 'Inscription au lancement',
              submitTo: { table: 'leads' },
              availability: { opensAt: '2099-01-01T00:00:00Z' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
          ],
        })
        await page.goto('/forms/old-survey')
        await expect(page.locator('[data-form-closed] p')).toHaveText(CLOSED_COPY_FR)
        await page.goto('/forms/launch')
        await expect(page.locator('[data-form-closed="not-yet-open"] p')).toContainText(
          NOT_YET_OPEN_FR
        )
      })

      {
        // APP-FORMS-I18N-MULTI-STEP-REGRESSION, on the same boot
        await test.step('APP-FORMS-I18N-MULTI-STEP-REGRESSION: boot its app', async () => {
          await startServerWithSchema(frenchTwoStepApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-322: Suivant, Précédent and the progress line read French on both steps', async () => {
          await page.goto('/forms/contact')
          const progress = page.getByRole('status', { name: 'Progression' })
          await expect(progress).toHaveText('Étape 1 sur 2')
          await page.getByLabel('Adresse e-mail').fill('camille@atelier-lumen.example')
          await page.getByRole('button', { name: 'Suivant' }).click()
          await expect(page.getByRole('button', { name: 'Précédent' })).toBeVisible()
          await expect(progress).toHaveText('Étape 2 sur 2')
        })

        await test.step('APP-FORMS-322: an English reader keeps English on the step fetched after the first', async () => {
          await page.goto('/forms/contact?lang=en')
          await page.getByLabel('Adresse e-mail').fill('oliver@atelier-lumen.example')
          await page.getByRole('button', { name: 'Next' }).click()
          await expect(page.getByRole('button', { name: 'Previous' })).toBeVisible()
        })
      }

      // ── Story: the form runtime speaks the page language
      {
        await test.step('APP-FORMS-371, 372: boot the French-first newsletter', async () => {
          await startServerWithSchema(studioNewsletterApp(), { freshDatabase: true })
        })

        await test.step('APP-FORMS-371: a malformed email reads its reason in French, naming the field by its label', async () => {
          await page.goto('/forms/join')
          await page.getByLabel('Adresse e-mail').fill('camille.atelier-lumen.example')
          await page.getByRole('button', { name: 'Envoyer' }).click()
          await expect(page.locator('[data-field-error="email"]')).toHaveText(
            'Le champ Adresse e-mail doit contenir une adresse e-mail valide'
          )
          await expect(page.getByLabel('Adresse e-mail')).toHaveAttribute('aria-invalid', 'true')
        })

        await test.step('APP-FORMS-372: the server answers a malformed value in the served language, by label', async () => {
          const french = await request.post(
            '/api/forms/join/submissions?surface=embed&lang=fr-FR',
            { data: { email: 'camille.atelier-lumen.example' } }
          )
          expect(french.status()).toBe(400)
          expect(((await french.json()) as FieldErrorsBody).fieldErrors).toEqual([
            {
              name: 'email',
              message: 'Le champ Adresse e-mail doit contenir une adresse e-mail valide',
            },
          ])
          const english = await request.post(
            '/api/forms/join/submissions?surface=embed&lang=en-US',
            { data: { email: 'camille.atelier-lumen.example' } }
          )
          expect(english.status()).toBe(400)
          expect(((await english.json()) as FieldErrorsBody).fieldErrors).toEqual([
            { name: 'email', message: 'Email address must be a valid email address' },
          ])
        })

        await test.step('APP-FORMS-374: a $t: takenMessage reads in the served language, and the key never reaches the visitor', async () => {
          await executeQuery(
            "INSERT INTO subscribers (email) VALUES ('camille@atelier-lumen.example')"
          )
          const taken = { data: { email: 'camille@atelier-lumen.example' } }
          const french = await request.post(
            '/api/forms/join/submissions?surface=embed&lang=fr-FR',
            taken
          )
          expect(((await french.json()) as FieldErrorsBody).fieldErrors).toEqual([
            { name: 'email', message: 'Cette adresse est déjà inscrite à la lettre.' },
          ])
          const english = await request.post(
            '/api/forms/join/submissions?surface=embed&lang=en-US',
            taken
          )
          expect(((await english.json()) as FieldErrorsBody).fieldErrors).toEqual([
            { name: 'email', message: 'This address is already on the list.' },
          ])
          await page.goto('/forms/join')
          await page.getByLabel('Adresse e-mail').fill('camille@atelier-lumen.example')
          await page.getByRole('button', { name: 'Envoyer' }).click()
          await expect(page.locator('[data-field-error="email"]')).toHaveText(
            'Cette adresse est déjà inscrite à la lettre.'
          )
          await expect(page.locator('body')).not.toContainText('$t:')
        })

        await test.step('APP-FORMS-373: the too-many-submissions notice reads as French prose with a Fermer button', async () => {
          await startServerWithSchema(studioNewsletterApp(), { freshDatabase: true })
          await spendTheAddressBudget(page)
          await page.goto('/forms/join')
          await page.getByLabel('Adresse e-mail').fill('hugo@atelier-lumen.example')
          await page.getByRole('button', { name: 'Envoyer' }).click()
          const notice = page.locator('[data-form-toast="join"]')
          await expect(notice).toContainText('Trop d’envois')
          await expect(notice).not.toContainText(/\s[—–-]\s/)
          await expect(notice.getByRole('button', { name: 'Fermer' })).toBeVisible()
        })
      }

      // ── Story: an empty required field is refused in the reader's language
      {
        await test.step('APP-FORMS-504: an empty required field is refused in the served language, by label', async () => {
          await startServerWithSchema(waitingListApp, { freshDatabase: true })
          const french = await request.post(
            '/api/forms/signup/submissions?surface=embed&lang=fr-FR',
            { data: { first_name: '' } }
          )
          expect(french.status()).toBe(400)
          const frenchBody = (await french.json()) as RefusalBody
          expect(frenchBody.fieldErrors).toEqual([
            { name: 'first_name', message: 'Le champ Prénom est obligatoire' },
          ])
          expect(frenchBody.message).toBe('Le champ Prénom est obligatoire')
          const english = await request.post(
            '/api/forms/signup/submissions?surface=embed&lang=en-US',
            { data: { first_name: '' } }
          )
          expect(((await english.json()) as RefusalBody).message).toBe('First name is required')
        })

        await test.step('APP-FORMS-505: a native post with an empty required field reads the client’s French words', async () => {
          await page.goto('/fr/rejoindre')
          const action = (await page.locator('form').first().getAttribute('action')) ?? ''
          const answer = await request.post(action, {
            form: { _hp: '', _idempotency: '', first_name: '' },
            headers: { Accept: 'text/html', Referer: page.url() },
          })
          expect(answer.status()).toBe(400)
          expect(await answer.text()).toMatch(
            /data-field-error="first_name"[^>]*>Ce champ est obligatoire</
          )
        })

        await test.step('APP-FORMS-602 + APP-FORMS-603: a multi-step form refuses a step in the reader’s language, by label, the default language when none is named', async () => {
          await startServerWithSchema(workshopSignupTwoStepApp, { freshDatabase: true })
          const french = await request.post(`${WORKSHOP_STEP_ADVANCE}?lang=fr-FR`, {
            data: { first_name: '' },
          })
          expect(french.status()).toBe(400)
          const frenchBody = (await french.json()) as RefusalBody
          expect(frenchBody.error).toBe('validation_failed')
          expect(frenchBody.fieldErrors).toEqual([
            { name: 'first_name', message: 'Le champ Prénom est obligatoire' },
          ])
          const unnamed = await request.post(WORKSHOP_STEP_ADVANCE, { data: { first_name: '' } })
          expect(((await unnamed.json()) as RefusalBody).message).toBe(
            'Le champ Prénom est obligatoire'
          )
          const english = await request.post(`${WORKSHOP_STEP_ADVANCE}?lang=en-US`, {
            data: { first_name: '' },
          })
          expect(((await english.json()) as RefusalBody).fieldErrors).toEqual([
            { name: 'first_name', message: 'First name is required' },
          ])
          const answered = await request.post(`${WORKSHOP_STEP_ADVANCE}?lang=fr-FR`, {
            data: { first_name: 'Camille' },
          })
          expect(answered.status()).toBe(200)
        })
      }

      // ── Story: every refusal keyed, and reworded by the app
      {
        type Refused = { readonly fieldErrors?: unknown; readonly message?: string }
        const reservation = '/api/forms/reservation/submissions?surface=embed&lang=fr-FR'
        const fieldErrorsOf = async (data: Record<string, unknown>) =>
          ((await (await request.post(reservation, { data })).json()) as Refused).fieldErrors
        const refusedOn = async (data: Record<string, unknown>) =>
          (
            (await (
              await request.post('/api/forms/avis-atelier/submissions?surface=embed&lang=fr-FR', {
                data: { email: 'claire.dubois@example.org', ...data },
              })
            ).json()) as Refused
          ).fieldErrors

        await test.step('APP-FORMS-MESSAGES-001: the server refuses a taken value, a number above its maximum, a choice not offered and a missing record in French, by label', async () => {
          await startServerWithSchema(workshopBookingApp(), { freshDatabase: true })
          await executeQuery(`INSERT INTO ateliers (nom) VALUES ('Reliure japonaise')`)
          const first = await request.post(reservation, {
            data: { prenom: 'Claire', code: 'ATL-2026-041', places: 2, salle: 'atelier-nord' },
          })
          expect(first.status()).toBe(201)
          expect(await fieldErrorsOf({ prenom: 'Bastien', code: 'ATL-2026-041' })).toEqual([
            {
              name: 'code',
              message: 'Le champ Code de réservation contient une valeur déjà utilisée',
            },
          ])
          expect(await fieldErrorsOf({ prenom: 'Bastien', places: 40 })).toEqual([
            { name: 'places', message: 'Le champ Places doit valoir au plus 12' },
          ])
          expect(await fieldErrorsOf({ prenom: 'Bastien', salle: 'grenier' })).toEqual([
            { name: 'salle', message: 'Le champ Salle ne propose pas ce choix' },
          ])
          expect(await fieldErrorsOf({ prenom: 'Bastien', atelier: 999 })).toEqual([
            { name: 'atelier', message: 'L’enregistrement choisi pour Atelier n’existe plus' },
          ])
        })

        await test.step('APP-FORMS-MESSAGES-006: a submission before the form opens is refused in French', async () => {
          const french = await request.post(
            '/api/forms/saison-prochaine/submissions?surface=embed&lang=fr-FR',
            { data: { prenom: 'Claire' } }
          )
          expect(((await french.json()) as Refused).message).toBe(
            'Ce formulaire n’est pas encore ouvert'
          )
        })

        await test.step('APP-FORMS-MESSAGES-004: an unknown sovrium.form key, or a placeholder its message does not take, is refused when the config is read', async () => {
          await expect(
            startServerWithSchema(workshopBookingApp({ 'sovrium.form.requird': 'Champ à remplir' }))
          ).rejects.toThrow(/fr[\s\S]*sovrium\.form\.requird[\s\S]*sovrium\.form\.required\b/)
          await expect(
            startServerWithSchema(
              workshopBookingApp({ 'sovrium.form.requiredNamed': 'Merci de renseigner {column}' })
            )
          ).rejects.toThrow(/sovrium\.form\.requiredNamed[\s\S]*\{column\}/)
        })

        await test.step('APP-FORMS-MESSAGES-007 + APP-FORMS-MESSAGES-008: an override under the old name sovrium.forms.notYetOpen is refused when the config is read, naming the new name', async () => {
          await expect(
            startServerWithSchema(
              workshopBookingApp({ 'sovrium.forms.notYetOpen': 'Les inscriptions ouvrent en mars' })
            )
          ).rejects.toThrow(
            /sovrium\.forms\.notYetOpen[\s\S]*sovrium\.form\.notYetOpen[\s\S]*Rename the key/
          )
        })

        await test.step('APP-FORMS-MESSAGES-002 + APP-FORMS-MESSAGES-003 + APP-FORMS-MESSAGES-006: an override rewords a refusal in JSON, in the browser and on the native redraw; the English form keeps the engine words', async () => {
          await startServerWithSchema(
            workshopBookingApp({
              'sovrium.form.aboveMaxNamed': 'Pas plus de {max} pour {label}',
              'sovrium.form.requiredNamed': 'Ce champ manque',
              'sovrium.form.notYetOpen': 'Les inscriptions ouvrent bientôt',
            }),
            { freshDatabase: true }
          )
          expect(await fieldErrorsOf({ prenom: 'Claire', places: 40 })).toEqual([
            { name: 'places', message: 'Pas plus de 12 pour Places' },
          ])
          expect(await fieldErrorsOf({ prenom: '' })).toEqual([
            { name: 'prenom', message: 'Ce champ manque' },
          ])
          const english = await request.post(
            '/api/forms/reservation/submissions?surface=embed&lang=en-US',
            { data: { prenom: 'Claire', places: 40 } }
          )
          expect(((await english.json()) as Refused).fieldErrors).toEqual([
            { name: 'places', message: 'Places must be at most 12' },
          ])
          const reworded = await request.post(
            '/api/forms/saison-prochaine/submissions?surface=embed&lang=fr-FR',
            { data: { prenom: 'Claire' } }
          )
          expect(((await reworded.json()) as Refused).message).toBe(
            'Les inscriptions ouvrent bientôt'
          )
          await page.goto('/forms/reservation')
          await page.getByLabel('Prénom').fill('Claire')
          await page.getByLabel('Places').fill('40')
          await page.getByRole('button', { name: 'Envoyer' }).click()
          await expect(page.locator('[data-field-error="places"]')).toHaveText(
            'Pas plus de 12 pour Places'
          )
          await expect(page.getByLabel('Places')).toBeFocused()
          const action = (await page.locator('form').first().getAttribute('action')) ?? ''
          const native = await request.post(action, {
            form: { _hp: '', _idempotency: '', prenom: 'Claire', places: '40' },
            headers: { Accept: 'text/html', Referer: page.url() },
          })
          expect(native.status()).toBe(400)
          expect(await native.text()).toMatch(
            /data-field-error="places"[^>]*>Pas plus de 12 pour Places</
          )
        })

        await test.step('APP-FORMS-MESSAGES-009: a ranking, a grid naming a row it does not list and a grid with a row unanswered are refused in French by label', async () => {
          await startServerWithSchema(avisApp, { freshDatabase: true })
          expect(
            await refusedOn({ themes: ['cuisson'], seances: { matin: 'bien', soir: 'bien' } })
          ).toEqual([
            {
              name: 'themes',
              message: 'Le champ Vos thèmes préférés doit classer chaque option une seule fois',
            },
          ])
          expect(await refusedOn({ seances: { matin: 'bien', apres_midi: 'bien' } })).toEqual([
            {
              name: 'seances',
              message:
                'Le champ Les séances n’accepte que les lignes et les colonnes qu’il propose',
            },
          ])
          expect(await refusedOn({ seances: { matin: 'bien' } })).toEqual([
            { name: 'seances', message: 'Le champ Les séances attend une réponse à chaque ligne' },
          ])
        })

        await test.step('APP-FORMS-MESSAGES-005: an override written with markup is shown as text, and carried verbatim in JSON', async () => {
          const markup = '<img src=x onerror=alert(1)> <b>{label}</b> : {max} au plus'
          const shown = '<img src=x onerror=alert(1)> <b>Places</b> : 12 au plus'
          await startServerWithSchema(
            workshopBookingApp({ 'sovrium.form.aboveMaxNamed': markup }),
            { freshDatabase: true }
          )
          await page.goto('/forms/reservation')
          await page.getByLabel('Prénom').fill('Claire')
          await page.getByLabel('Places').fill('40')
          await page.getByRole('button', { name: 'Envoyer' }).click()
          const error = page.locator('[data-field-error="places"]')
          await expect(error).toHaveText(shown)
          await expect(error.locator('img, b')).toHaveCount(0)
          expect(await fieldErrorsOf({ prenom: 'Claire', places: 40 })).toEqual([
            { name: 'places', message: shown },
          ])
        })
      }

      await test.step('APP-FORMS-665: a form opened with no language in its address follows the language chosen in the app', async () => {
        await startServerWithSchema(chosenLanguageApp, { freshDatabase: true })
        const openedLanguage = async (address: string, headers: Record<string, string> = {}) => {
          const answer = await page.request.get(address, { headers })
          return htmlLangAndDir(await answer.text()).lang
        }

        // CONTROL: a stranger reads the app's default language, a French browser included
        expect(await openedLanguage('/forms/contact')).toMatch(/^en/)
        expect(await openedLanguage('/forms/contact', { 'Accept-Language': 'fr-FR,fr' })).toMatch(
          /^en/
        )

        // WHEN: a visitor who chose French in the app opens the form from a link
        await page.goto('/')
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: page.url() }])
        await page.goto('/forms/contact')

        // THEN: it is the French form, and an answer it refuses is refused in French
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
        await expect(page.getByRole('heading', { name: 'Nous écrire' })).toBeVisible()
        const action = (await page.locator('form').first().getAttribute('action')) ?? ''
        const refused = await page.request.post(action, {
          form: { _hp: '', _idempotency: '', email: '' },
          headers: { Accept: 'text/html', Referer: page.url() },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toMatch(/data-field-error="email"[^>]*>[^<]*obligatoire/)

        // AND: a language named in the address still decides
        expect(await openedLanguage('/forms/contact?lang=en')).toMatch(/^en/)

        // WHEN: a colleague whose account is set to French opens it where nothing was chosen
        await page.context().clearCookies({ name: 'sovrium_language' })
        await createAuthenticatedUser({ email: 'ines@atelier.example' })
        const saved = await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })
        expect(saved.status()).toBe(200)

        // THEN: it is the French form for her too
        expect(await openedLanguage('/forms/contact')).toMatch(/^fr/)
      })
    }
  )
})

test.describe('US-FORMS-I18N: a multi-step form navigates in the page language', () => {
  test(
    'APP-FORMS-322: on a French app, a multi-step form reads Suivant, Précédent and Étape 1 sur 2 then Étape 2 sur 2, and no English navigation word is left',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French-first app with a two-step contact form
      await startServerWithSchema(frenchTwoStepApp)

      // WHEN: a visitor opens the form
      await page.goto('/forms/contact')

      // THEN: the way on reads « Suivant » and the progress line « Étape 1 sur 2 »,
      // named « Progression »
      await expect(page.getByRole('button', { name: 'Suivant' })).toBeVisible()
      const progress = page.getByRole('status', { name: 'Progression' })
      await expect(progress).toHaveText('Étape 1 sur 2')
      await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0)

      // WHEN: they answer the first step and move on
      await page.getByLabel('Adresse e-mail').fill('camille@atelier-lumen.example')
      await page.getByRole('button', { name: 'Suivant' }).click()
      await expect(page.getByLabel('Votre message')).toBeVisible()

      // THEN: the way back reads « Précédent », and the progress line, rewritten
      // in the browser, still speaks French
      await expect(page.getByRole('button', { name: 'Précédent' })).toBeVisible()
      await expect(progress).toHaveText('Étape 2 sur 2')
      await expect(page.getByRole('button', { name: 'Previous' })).toHaveCount(0)
      await expect(page.locator('form')).not.toContainText(/\bStep \d of \d\b/)

      // WHEN: an English reader opens the same form with ?lang=en and moves on
      await page.goto('/forms/contact?lang=en')
      await page.getByLabel('Adresse e-mail').fill('oliver@atelier-lumen.example')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByLabel('Votre message')).toBeVisible()

      // THEN: the step fetched after the first keeps the reader's English
      await expect(page.getByRole('button', { name: 'Previous' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Précédent' })).toHaveCount(0)
    }
  )
})

// ── The runtime's own words follow the page ──────────────
//
// On a French page, the reason under a malformed email, the server's `fieldErrors`, the
// rate-limit notice with its dismiss button and a `takenMessage` written as
// `$t:join.taken` all read in French, and name a field by its label.

/** Ten sign-ups from this browser's address, the most any form takes from one address a minute. */
const spendTheAddressBudget = async (page: Page): Promise<void> => {
  for (let i = 1; i <= 10; i++) {
    const response = await page.request.post('/api/forms/join/submissions', {
      data: { email: `abonne${String(i)}@atelier-lumen.example` },
    })
    expect(response.status()).toBe(201)
  }
}

/** A French-first studio newsletter whose labels and duplicate wording come from the catalog. */
const studioNewsletterApp = () => ({
  name: 'atelier-lumen-newsletter',
  languages: {
    ...frEn,
    translations: {
      fr: {
        'join.email': 'Adresse e-mail',
        'join.taken': 'Cette adresse est déjà inscrite à la lettre.',
      },
      en: {
        'join.email': 'Email address',
        'join.taken': 'This address is already on the list.',
      },
    },
  },
  tables: [
    {
      id: 1,
      name: 'subscribers',
      fields: [{ id: 1, name: 'email', type: 'email' as const, required: true, unique: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'join',
      title: 'La lettre de l’atelier',
      submitTo: { table: 'subscribers' },
      onSuccess: { type: 'successPage' as const, title: 'Merci', message: 'Vous êtes inscrit.' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'email',
          label: '$t:join.email',
          required: true,
          takenMessage: '$t:join.taken',
        },
      ],
    },
  ],
})

type FieldErrorsBody = {
  readonly error?: string
  readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
}

test.describe('US-FORMS-I18N: the form runtime speaks the page language', () => {
  test(
    'APP-FORMS-371: on a French page, an email the browser refuses as malformed reads its reason in French, naming the field by its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French-first newsletter, its email field labelled « Adresse e-mail »
      await startServerWithSchema(studioNewsletterApp())

      // WHEN: a visitor types an address with no @ and submits
      await page.goto('/forms/join')
      await page.getByLabel('Adresse e-mail').fill('camille.atelier-lumen.example')
      await page.getByRole('button', { name: 'Envoyer' }).click()

      // THEN: the reason under the field is French and names the field by its label
      const reason = page.locator('[data-field-error="email"]')
      await expect(reason).toHaveText(
        'Le champ Adresse e-mail doit contenir une adresse e-mail valide'
      )

      // AND: no English word is left in it, and the field points at it
      await expect(reason).not.toContainText(/\b(please|enter|valid|email address)\b/i)
      await expect(page.getByLabel('Adresse e-mail')).toHaveAttribute('aria-invalid', 'true')
    }
  )

  test(
    'APP-FORMS-372: the server answers a malformed value in the language the form was served in, naming the field by its label in that language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the newsletter, whose email label is « Adresse e-mail » in French
      // and « Email address » in English
      await startServerWithSchema(studioNewsletterApp())

      // WHEN: a script posts a malformed address to the French form
      const french = await request.post('/api/forms/join/submissions?surface=embed&lang=fr-FR', {
        data: { email: 'camille.atelier-lumen.example' },
      })

      // THEN: the field error is French and names the field by its French label
      expect(french.status()).toBe(400)
      expect(((await french.json()) as FieldErrorsBody).fieldErrors).toEqual([
        {
          name: 'email',
          message: 'Le champ Adresse e-mail doit contenir une adresse e-mail valide',
        },
      ])

      // WHEN: the same address is posted to the English form
      const english = await request.post('/api/forms/join/submissions?surface=embed&lang=en-US', {
        data: { email: 'camille.atelier-lumen.example' },
      })

      // THEN: the field error is English and names the field by its English label, not its column
      expect(english.status()).toBe(400)
      expect(((await english.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'email', message: 'Email address must be a valid email address' },
      ])

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT email FROM subscribers')
      expect(rows).toEqual([])
    }
  )

  test(
    'APP-FORMS-373: on a French page, the too-many-submissions notice reads as French prose and its dismiss button is named Fermer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French newsletter, which like every form takes ten
      // submissions per visitor address a minute
      await startServerWithSchema(studioNewsletterApp())

      // AND: an address that has already sent its ten this minute
      await spendTheAddressBudget(page)

      // WHEN: a colleague signs up from it straight after
      await page.goto('/forms/join')
      await page.getByLabel('Adresse e-mail').fill('hugo@atelier-lumen.example')
      await page.getByRole('button', { name: 'Envoyer' }).click()

      // THEN: the notice is French, with no spaced dash joining two sentences
      const notice = page.locator('[data-form-toast="join"]')
      await expect(notice).toContainText('Trop d’envois')
      await expect(notice).not.toContainText(/\s[—–-]\s/)

      // AND: its dismiss button is named in French, and no English name is left
      await expect(notice.getByRole('button', { name: 'Fermer' })).toBeVisible()
      await expect(notice.getByRole('button', { name: 'Dismiss' })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-374: a takenMessage written as a $t: key reads in the language the form was served in, and the raw key never reaches the visitor',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, page, executeQuery }) => {
      // GIVEN: the newsletter, with Camille already on the list
      await startServerWithSchema(studioNewsletterApp())
      await executeQuery("INSERT INTO subscribers (email) VALUES ('camille@atelier-lumen.example')")

      // WHEN: her address is posted again to the French form
      const french = await request.post('/api/forms/join/submissions?surface=embed&lang=fr-FR', {
        data: { email: 'camille@atelier-lumen.example' },
      })

      // THEN: the field error is the French catalog entry
      expect(french.status()).toBe(400)
      expect(((await french.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'email', message: 'Cette adresse est déjà inscrite à la lettre.' },
      ])

      // WHEN: it is posted to the English form
      const english = await request.post('/api/forms/join/submissions?surface=embed&lang=en-US', {
        data: { email: 'camille@atelier-lumen.example' },
      })

      // THEN: the field error is the English catalog entry
      expect(english.status()).toBe(400)
      expect(((await english.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'email', message: 'This address is already on the list.' },
      ])

      // WHEN: she signs up again from the French page
      await page.goto('/forms/join')
      await page.getByLabel('Adresse e-mail').fill('camille@atelier-lumen.example')
      await page.getByRole('button', { name: 'Envoyer' }).click()

      // THEN: the French wording is drawn under the field, and the key appears nowhere
      await expect(page.locator('[data-field-error="email"]')).toHaveText(
        'Cette adresse est déjà inscrite à la lettre.'
      )
      await expect(page.locator('body')).not.toContainText('$t:')

      // AND: she is on the list once
      const { rows } = await executeQuery('SELECT email FROM subscribers')
      expect(rows).toEqual([{ email: 'camille@atelier-lumen.example' }])
    }
  )
})

// ── An empty required field, refused by the server in the reader's words ──
//
// A form posted without JavaScript on a French page with its required first name left empty
// comes back as the French page, its field error French and by the field's label. A JSON
// caller reads the same sentence. DEC-1354.

/** A bilingual waiting list whose one required field is labelled per language. */
const waitingListApp = {
  name: 'atelier-lumen-waiting-list',
  languages: {
    ...frEn,
    translations: {
      fr: { 'signup.firstName': 'Prénom' },
      en: { 'signup.firstName': 'First name' },
    },
  },
  tables: [
    {
      id: 2,
      name: 'signups',
      fields: [{ id: 1, name: 'first_name', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'signup',
      title: 'Liste d’attente',
      access: { require: 'all' as const },
      submitTo: { table: 'signups' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'first_name',
          required: true,
          label: '$t:signup.firstName',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'join-en',
      path: '/en/join',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Join the waiting list' },
        { type: 'form' as const, formRef: 'signup' },
      ],
    },
    {
      name: 'join-fr',
      path: '/fr/rejoindre',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Rejoindre la liste d’attente' },
        { type: 'form' as const, formRef: 'signup' },
      ],
    },
  ],
}

type RefusalBody = FieldErrorsBody & { readonly message?: string }

test.describe('US-FORMS-I18N: an empty required field is refused in the reader’s language', () => {
  test(
    'APP-FORMS-504: the server refuses an empty required field in the language the form was served in, naming the field by its label, while the error slug and the field name stay machine-readable',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the bilingual waiting list, its required field labelled « Prénom »
      // in French and « First name » in English
      await startServerWithSchema(waitingListApp)

      // WHEN: a script posts the French form with the first name left empty
      const french = await request.post('/api/forms/signup/submissions?surface=embed&lang=fr-FR', {
        data: { first_name: '' },
      })

      // THEN: the refusal is French and names the field by its French label
      expect(french.status()).toBe(400)
      const frenchBody = (await french.json()) as RefusalBody
      expect(frenchBody.error).toBe('validation_failed')
      expect(frenchBody.fieldErrors).toEqual([
        { name: 'first_name', message: 'Le champ Prénom est obligatoire' },
      ])
      expect(frenchBody.message).toBe('Le champ Prénom est obligatoire')

      // WHEN: the same empty answer is posted to the English form
      const english = await request.post('/api/forms/signup/submissions?surface=embed&lang=en-US', {
        data: { first_name: '' },
      })

      // THEN: the refusal is English and names the field by its English label, never its column
      expect(english.status()).toBe(400)
      const englishBody = (await english.json()) as RefusalBody
      expect(englishBody.error).toBe('validation_failed')
      expect(englishBody.fieldErrors).toEqual([
        { name: 'first_name', message: 'First name is required' },
      ])
      expect(englishBody.message).toBe('First name is required')

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT first_name FROM signups')
      expect(rows).toEqual([])
    }
  )
})

// ── A multi-step form's step, refused in the reader's words ─────────────────
//
// The step a multi-step form checks before moving on is refused in the reader's
// language and by the field's label, like the whole form above. The browser checks the
// step before posting it, so a visitor rarely reads it; an API caller, and any client
// without the runtime, always does.

/** A French-first workshop sign-up in two steps, its first name labelled per language. */
const workshopSignupTwoStepApp = {
  name: 'atelier-lumen-workshops',
  languages: {
    ...frEn,
    translations: {
      fr: { 'workshop.firstName': 'Prénom', 'workshop.choice': 'Atelier choisi' },
      en: { 'workshop.firstName': 'First name', 'workshop.choice': 'Chosen workshop' },
    },
  },
  tables: [
    {
      id: 3,
      name: 'workshop_signups',
      fields: [
        { id: 1, name: 'first_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'workshop', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'workshop-signup',
      title: 'Inscription à un atelier',
      access: { require: 'all' as const },
      submitTo: { table: 'workshop_signups' },
      layout: 'multi-step' as const,
      fields: [
        {
          kind: 'table-field' as const,
          column: 'first_name',
          required: true,
          label: '$t:workshop.firstName',
        },
        { kind: 'table-field' as const, column: 'workshop', label: '$t:workshop.choice' },
      ],
      steps: [
        { id: 'you', title: 'Vous', fields: ['first_name'] },
        { id: 'workshop', title: 'Votre atelier', fields: ['workshop'] },
      ],
    },
  ],
}

const WORKSHOP_STEP_ADVANCE = '/api/forms/workshop-signup/steps/you/advance'

test.describe('US-FORMS-I18N: a multi-step form refuses a step in the reader’s language', () => {
  test(
    'APP-FORMS-602: a multi-step form served in French refuses a step whose required field is empty in French, naming the field by its French label, and reads the form’s default language when the request names none, while the error slug and the field name stay machine-readable',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the French-first workshop sign-up, its first step asking for a
      // first name labelled « Prénom » in French and « First name » in English
      await startServerWithSchema(workshopSignupTwoStepApp)

      // WHEN: a client moves on from the French form's first step with the first name empty
      const french = await request.post(`${WORKSHOP_STEP_ADVANCE}?lang=fr-FR`, {
        data: { first_name: '' },
      })

      // THEN: the step is refused in French, naming the field by its French label
      expect(french.status()).toBe(400)
      const frenchBody = (await french.json()) as RefusalBody
      expect(frenchBody.error).toBe('validation_failed')
      expect(frenchBody.fieldErrors).toEqual([
        { name: 'first_name', message: 'Le champ Prénom est obligatoire' },
      ])
      expect(frenchBody.message).toBe('Le champ Prénom est obligatoire')

      // WHEN: the same step is posted with no language named
      const unnamed = await request.post(WORKSHOP_STEP_ADVANCE, { data: { first_name: '' } })

      // THEN: the refusal reads the form's default language, French, never the raw column sentence
      expect(unnamed.status()).toBe(400)
      const unnamedBody = (await unnamed.json()) as RefusalBody
      expect(unnamedBody.error).toBe('validation_failed')
      expect(unnamedBody.fieldErrors).toEqual([
        { name: 'first_name', message: 'Le champ Prénom est obligatoire' },
      ])
      expect(unnamedBody.message).not.toContain('first_name')

      // AND (control): an answered first step moves on to the workshop step
      const answered = await request.post(`${WORKSHOP_STEP_ADVANCE}?lang=fr-FR`, {
        data: { first_name: 'Camille' },
      })
      expect(answered.status()).toBe(200)
      expect(await answered.json()).toEqual({ nextStepId: 'workshop' })
    }
  )

  test(
    'APP-FORMS-603: the same step posted in English is refused in English, naming the field by its English label, with the same error slug and field name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the French-first workshop sign-up
      await startServerWithSchema(workshopSignupTwoStepApp)

      // WHEN: an English reader's client moves on from the first step with the first name empty
      const english = await request.post(`${WORKSHOP_STEP_ADVANCE}?lang=en-US`, {
        data: { first_name: '' },
      })

      // THEN: the refusal is English and names the field by its English label, never its column
      expect(english.status()).toBe(400)
      const englishBody = (await english.json()) as RefusalBody
      expect(englishBody.error).toBe('validation_failed')
      expect(englishBody.fieldErrors).toEqual([
        { name: 'first_name', message: 'First name is required' },
      ])
      expect(englishBody.message).toBe('First name is required')
    }
  )
})

test.describe('US-FORMS-I18N: an empty required field posted without JavaScript', () => {
  test.use({ javaScriptEnabled: false, locale: 'fr-FR' })

  test(
    'APP-FORMS-505: a form posted without JavaScript on a French page with an empty required field is answered 400 with its French page, the field marked invalid and its reason under it in the client’s own words',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the French waiting-list page, in a browser that runs no scripts
      await startServerWithSchema(waitingListApp)
      await page.goto('/fr/rejoindre')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const action = (await page.locator('form').first().getAttribute('action')) ?? ''
      expect(action).toContain('/api/forms/signup/submissions')

      // WHEN: the form is posted natively with the first name left empty, as a
      // browser that ignores the required attribute posts it
      const answer = await request.post(action, {
        form: { _hp: '', _idempotency: '', first_name: '' },
        headers: { Accept: 'text/html', Referer: page.url() },
      })

      // THEN: the answer is a 400 carrying the French page, not JSON
      expect(answer.status()).toBe(400)
      expect(answer.headers()['content-type']).toMatch(/text\/html/)
      await page.setContent(await answer.text())
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expect(
        page.getByRole('heading', { name: 'Rejoindre la liste d’attente' })
      ).toBeVisible()

      // AND: the Prénom field is marked invalid, with the client's own French
      // reason under it (the label already stands above it)
      await expect(page.locator('[data-field-error="first_name"]')).toHaveText(
        'Ce champ est obligatoire'
      )
      await expect(page.getByLabel('Prénom')).toHaveAttribute('aria-invalid', 'true')

      // AND: no English sentence and no column name reach the visitor
      await expect(page.locator('body')).not.toContainText('is required')
      await expect(page.locator('body')).not.toContainText('first_name')

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT first_name FROM signups')
      expect(rows).toEqual([])
    }
  )
})

// ── Every refusal keyed, and reworded by the app (DEC-1458) ──────────────────
//
// The server makes some refusals itself: a value already used in a column whose rule
// refuses it, a choice the field does not offer, a link to a record that no longer
// exists, a form not open yet. Every one reads from a `form.` catalogue key, and an app
// rewords any of them for every form with `sovrium.form.<key>`.

/** A French workshop survey ranking three themes and grading two sessions. */
const avisApp = {
  name: 'atelier-lumen-avis',
  languages: frEn,
  tables: [
    {
      id: 5,
      name: 'avis',
      fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
      permissions: {
        read: ['admin'],
        create: 'all' as const,
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  forms: [
    {
      id: 3,
      name: 'avis-atelier',
      title: 'Votre avis sur l’atelier',
      access: { require: 'all' as const },
      submitTo: { table: 'avis' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'email',
          label: 'Adresse e-mail',
          required: true,
        },
        {
          kind: 'standalone' as const,
          name: 'themes',
          label: 'Vos thèmes préférés',
          inputType: 'ranking' as const,
          options: [
            { value: 'cuisson', label: 'La cuisson' },
            { value: 'emaux', label: 'Les émaux' },
            { value: 'tournage', label: 'Le tournage' },
          ],
        },
        {
          kind: 'standalone' as const,
          name: 'seances',
          label: 'Les séances',
          inputType: 'matrix' as const,
          required: true,
          matrix: {
            rows: [
              { value: 'matin', label: 'Le matin' },
              { value: 'soir', label: 'Le soir' },
            ],
            columns: [
              { value: 'bien', label: 'Bien' },
              { value: 'tres-bien', label: 'Très bien' },
            ],
          },
        },
      ],
    },
  ],
}

/** The workshop booking app: French first, its overrides passed in. */
const workshopBookingApp = (overrides: Readonly<Record<string, string>> = {}) => ({
  name: 'atelier-lumen-bookings',
  languages: { ...frEn, translations: { fr: overrides } },
  tables: [
    {
      id: 3,
      name: 'ateliers',
      fields: [{ id: 1, name: 'nom', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [{ field: 'nom', read: 'all' as const }],
      },
    },
    {
      id: 4,
      name: 'reservations',
      fields: [
        { id: 1, name: 'prenom', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const },
        { id: 3, name: 'code', type: 'single-line-text' as const, unique: true },
        { id: 4, name: 'places', type: 'integer' as const, min: 1, max: 12 },
        {
          id: 5,
          name: 'salle',
          type: 'single-select' as const,
          options: ['atelier-nord', 'atelier-sud'],
        },
        {
          id: 6,
          name: 'atelier',
          type: 'relationship' as const,
          relatedTable: 'ateliers',
          displayField: 'nom',
        },
      ],
      // Readable by everyone: a taken value is named only to a submitter who may read it.
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'reservation',
      title: 'Réserver un atelier',
      access: { require: 'all' as const },
      submitTo: { table: 'reservations' },
      fields: [
        { kind: 'table-field' as const, column: 'prenom', label: 'Prénom', required: true },
        { kind: 'table-field' as const, column: 'email', label: 'Adresse e-mail' },
        { kind: 'table-field' as const, column: 'code', label: 'Code de réservation' },
        { kind: 'table-field' as const, column: 'places', label: 'Places' },
        { kind: 'table-field' as const, column: 'salle', label: 'Salle' },
        { kind: 'table-field' as const, column: 'atelier', label: 'Atelier' },
      ],
    },
    {
      id: 2,
      name: 'saison-prochaine',
      title: 'Saison prochaine',
      access: { require: 'all' as const },
      submitTo: { table: 'reservations' },
      availability: { opensAt: '2999-01-01T00:00:00Z' },
      fields: [{ kind: 'table-field' as const, column: 'prenom', label: 'Prénom', required: true }],
    },
  ],
})

type MessageBody = FieldErrorsBody & { readonly message?: string }

const FRENCH_RESERVATION = '/api/forms/reservation/submissions?surface=embed&lang=fr-FR'

test.describe('US-FORMS-I18N: every refusal keyed, and reworded by the app', () => {
  test(
    'APP-FORMS-MESSAGES-001: on a French form the server refuses a value already used, a number above its maximum, a choice not offered and a missing linked record each in French, by label, with machine-readable slugs and names',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the French booking form, one workshop and one booking already made
      await startServerWithSchema(workshopBookingApp())
      await executeQuery(`INSERT INTO ateliers (nom) VALUES ('Reliure japonaise')`)
      const first = await request.post(FRENCH_RESERVATION, {
        data: { prenom: 'Claire', code: 'ATL-2026-041', places: 2, salle: 'atelier-nord' },
      })
      expect(first.status()).toBe(201)

      const cases = [
        {
          data: { prenom: 'Bastien', code: 'ATL-2026-041' },
          name: 'code',
          message: 'Le champ Code de réservation contient une valeur déjà utilisée',
        },
        {
          data: { prenom: 'Bastien', places: 40 },
          name: 'places',
          message: 'Le champ Places doit valoir au plus 12',
        },
        {
          data: { prenom: 'Bastien', salle: 'grenier' },
          name: 'salle',
          message: 'Le champ Salle ne propose pas ce choix',
        },
        {
          data: { prenom: 'Bastien', atelier: 999 },
          name: 'atelier',
          message: 'L’enregistrement choisi pour Atelier n’existe plus',
        },
      ]
      for (const refusal of cases) {
        // WHEN: a booking breaking one rule is posted to the French form
        const answer = await request.post(FRENCH_RESERVATION, { data: refusal.data })

        // THEN: it is refused in French, naming the field by its label
        expect(answer.status(), refusal.name).toBeGreaterThanOrEqual(400)
        expect(answer.status(), refusal.name).toBeLessThan(500)
        const body = (await answer.json()) as MessageBody
        expect(body.fieldErrors, refusal.name).toEqual([
          { name: refusal.name, message: refusal.message },
        ])

        // AND: the slug stays machine-readable, and no English word or column name is left
        expect(body.error ?? '', refusal.name).toMatch(/^[a-z_]+$/)
        expect(JSON.stringify(body.fieldErrors), refusal.name).not.toMatch(
          /\b(is|must|already|does not|value|record|options)\b/
        )
      }

      // AND: only the first booking was stored
      const { rows } = await executeQuery('SELECT prenom FROM reservations')
      expect(rows).toEqual([{ prenom: 'Claire' }])
    }
  )

  test(
    'APP-FORMS-MESSAGES-002: an override of a message only the server writes rewords it in fieldErrors and on the page posted without JavaScript, as the required-field override already does, while the English form keeps the engine’s words',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the booking app, rewording in French the refusal of a number
      // above its maximum, and (control) of an empty required field
      await startServerWithSchema(
        workshopBookingApp({
          'sovrium.form.aboveMaxNamed': 'Pas plus de {max} pour {label}',
          'sovrium.form.requiredNamed': 'Merci de renseigner {label}',
        })
      )

      // WHEN: a script posts the French form with 40 places, then with no first name
      const tooMany = await request.post(FRENCH_RESERVATION, {
        data: { prenom: 'Claire', places: 40 },
      })
      const empty = await request.post(FRENCH_RESERVATION, { data: { prenom: '' } })

      // THEN: both refusals read the app's own words
      expect(((await tooMany.json()) as MessageBody).fieldErrors).toEqual([
        { name: 'places', message: 'Pas plus de 12 pour Places' },
      ])
      expect(((await empty.json()) as MessageBody).fieldErrors).toEqual([
        { name: 'prenom', message: 'Merci de renseigner Prénom' },
      ])

      // WHEN: the French form is posted natively with 40 places
      await page.goto('/forms/reservation')
      const action = (await page.locator('form').first().getAttribute('action')) ?? ''
      const native = await request.post(action, {
        form: { _hp: '', _idempotency: '', prenom: 'Claire', places: '40' },
        headers: { Accept: 'text/html', Referer: page.url() },
      })

      // THEN: the page it is answered with carries the app's words under the field, once
      expect(native.status()).toBe(400)
      await page.setContent(await native.text())
      await expect(page.locator('[data-field-error="places"]')).toHaveText(
        'Pas plus de 12 pour Places'
      )
      await expect(page.getByText('Pas plus de 12 pour Places')).toHaveCount(1)

      // AND: the English form keeps the engine's wording
      const english = await request.post(
        '/api/forms/reservation/submissions?surface=embed&lang=en-US',
        { data: { prenom: 'Claire', places: 40 } }
      )
      expect(((await english.json()) as MessageBody).fieldErrors).toEqual([
        { name: 'places', message: 'Places must be at most 12' },
      ])
    }
  )

  test(
    'APP-FORMS-MESSAGES-003: an override of the above-maximum message is the text under the field when the page sends too large a number, and the words of the server’s refusal of the same number',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the booking app, rewording the above-maximum message in French
      await startServerWithSchema(
        workshopBookingApp({ 'sovrium.form.aboveMaxNamed': 'Pas plus de {max} pour {label}' })
      )

      // WHEN: a visitor asks for 40 places in her browser and sends
      await page.goto('/forms/reservation')
      await page.getByLabel('Prénom').fill('Claire')
      await page.getByLabel('Places').fill('40')
      await page.getByRole('button', { name: 'Envoyer' }).click()

      // THEN: the app's words stand under the places field, and the focus is on it
      await expect(page.locator('[data-field-error="places"]')).toHaveText(
        'Pas plus de 12 pour Places'
      )
      await expect(page.getByLabel('Places')).toBeFocused()

      // WHEN: a script posts the same number
      const answer = await request.post(FRENCH_RESERVATION, {
        data: { prenom: 'Claire', places: 40 },
      })

      // THEN: the server refuses it with the same words
      expect(((await answer.json()) as MessageBody).fieldErrors).toEqual([
        { name: 'places', message: 'Pas plus de 12 pour Places' },
      ])
    }
  )

  test(
    'APP-FORMS-MESSAGES-004: a sovrium.form key that names no engine message, or an override using a placeholder its message does not take, is refused when the config is read, naming the language, the key and the nearest known key',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a misspelt key is read
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the language, the key and the nearest known one
      await expect(
        startServerWithSchema(workshopBookingApp({ 'sovrium.form.requird': 'Champ à remplir' }))
      ).rejects.toThrow(/fr[\s\S]*sovrium\.form\.requird[\s\S]*sovrium\.form\.required\b/)

      // GIVEN: an override naming a placeholder its message does not take
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the key and the placeholder
      await expect(
        startServerWithSchema(
          workshopBookingApp({ 'sovrium.form.requiredNamed': 'Merci de renseigner {column}' })
        )
      ).rejects.toThrow(/sovrium\.form\.requiredNamed[\s\S]*\{column\}/)

      // GIVEN (control): an override that leaves its placeholder out
      await startServerWithSchema(
        workshopBookingApp({ 'sovrium.form.requiredNamed': 'Ce champ manque' })
      )

      // THEN: it boots, and the refusal reads it
      const answer = await request.post(FRENCH_RESERVATION, { data: { prenom: '' } })
      expect(((await answer.json()) as MessageBody).fieldErrors).toEqual([
        { name: 'prenom', message: 'Ce champ manque' },
      ])
    }
  )

  test(
    'APP-FORMS-MESSAGES-005: an override and the label it names are shown as text, markup creating no element under the field with or without JavaScript, and the JSON refusal carries them verbatim',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: an above-maximum override written with markup
      await startServerWithSchema(
        workshopBookingApp({
          'sovrium.form.aboveMaxNamed':
            '<img src=x onerror=alert(1)> <b>{label}</b> : {max} au plus',
        })
      )

      // WHEN: the French form is sent from the browser with 40 places
      await page.goto('/forms/reservation')
      await page.getByLabel('Prénom').fill('Claire')
      await page.getByLabel('Places').fill('40')
      await page.getByRole('button', { name: 'Envoyer' }).click()

      // THEN: the words are shown as text, and no element was created from them
      const error = page.locator('[data-field-error="places"]')
      await expect(error).toHaveText('<img src=x onerror=alert(1)> <b>Places</b> : 12 au plus')
      await expect(error.locator('img, b')).toHaveCount(0)

      // WHEN: the same answer is posted natively
      const action = (await page.locator('form').first().getAttribute('action')) ?? ''
      const native = await request.post(action, {
        form: { _hp: '', _idempotency: '', prenom: 'Claire', places: '40' },
        headers: { Accept: 'text/html', Referer: page.url() },
      })

      // THEN: the page it is answered with shows them as text too
      await page.setContent(await native.text())
      await expect(
        page.locator('[data-field-error="places"] img, [data-field-error="places"] b')
      ).toHaveCount(0)
      await expect(page.locator('[data-field-error="places"]')).toHaveText(
        '<img src=x onerror=alert(1)> <b>Places</b> : 12 au plus'
      )

      // WHEN: a script posts the same answer
      const answer = await request.post(FRENCH_RESERVATION, {
        data: { prenom: 'Claire', places: 40 },
      })

      // THEN: the JSON carries the override verbatim, the label and the maximum in place
      expect(((await answer.json()) as MessageBody).fieldErrors).toEqual([
        { name: 'places', message: '<img src=x onerror=alert(1)> <b>Places</b> : 12 au plus' },
      ])
    }
  )

  test(
    'APP-FORMS-MESSAGES-006: a submission sent before the form opens is refused in the served language, and sovrium.form.notYetOpen rewords it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the next season's form, not open until 2999
      await startServerWithSchema(workshopBookingApp())

      // WHEN: a script posts it from the French page
      const french = await request.post(
        '/api/forms/saison-prochaine/submissions?surface=embed&lang=fr-FR',
        { data: { prenom: 'Claire' } }
      )

      // THEN: the refusal reads in French
      expect(french.status()).toBeGreaterThanOrEqual(400)
      expect(((await french.json()) as MessageBody).message).toBe(
        'Ce formulaire n’est pas encore ouvert'
      )

      // GIVEN: the same app, rewording that refusal
      await startServerWithSchema(
        workshopBookingApp({ 'sovrium.form.notYetOpen': 'Les inscriptions ouvrent bientôt' }),
        { freshDatabase: true }
      )

      // WHEN / THEN: the refusal reads the app's words
      const reworded = await request.post(
        '/api/forms/saison-prochaine/submissions?surface=embed&lang=fr-FR',
        { data: { prenom: 'Claire' } }
      )
      expect(((await reworded.json()) as MessageBody).message).toBe(
        'Les inscriptions ouvrent bientôt'
      )
    }
  )

  test(
    'APP-FORMS-MESSAGES-007: an app whose override is written under the old name sovrium.forms.notYetOpen does not start, naming the old and the new name, and under sovrium.form.notYetOpen it starts and rewords the refusal of a form not open yet',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app whose config, written for an earlier release, words the
      // not-yet-open refusal under its old name, alone and beside the new one
      const writtenUnderTheOldName: ReadonlyArray<Readonly<Record<string, string>>> = [
        { 'sovrium.forms.notYetOpen': 'Les inscriptions ouvrent en mars' },
        {
          'sovrium.forms.notYetOpen': 'Les inscriptions ouvrent en mars',
          'sovrium.form.notYetOpen': 'Revenez le 1er mars',
        },
      ]
      for (const overrides of writtenUnderTheOldName) {
        // WHEN: the app is started
        // THEN: the start is refused, naming the old key and the new one
        await expect(startServerWithSchema(workshopBookingApp(overrides))).rejects.toThrow(
          /sovrium\.forms\.notYetOpen[\s\S]*sovrium\.form\.notYetOpen/
        )
      }

      // GIVEN: the same words under the new name
      await startServerWithSchema(
        workshopBookingApp({ 'sovrium.form.notYetOpen': 'Les inscriptions ouvrent en mars' }),
        { freshDatabase: true }
      )

      // WHEN: a script posts the next season's form from the French page
      const renamed = await request.post(
        '/api/forms/saison-prochaine/submissions?surface=embed&lang=fr-FR',
        { data: { prenom: 'Claire' } }
      )

      // THEN: the refusal reads the app's words
      expect(((await renamed.json()) as MessageBody).message).toBe(
        'Les inscriptions ouvrent en mars'
      )
    }
  )

  test(
    'APP-FORMS-MESSAGES-008: sovrium validate refuses an override written under the old name sovrium.forms.notYetOpen, naming where it is and the new name sovrium.form.notYetOpen, and validates the override renamed',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: the app with an override under the old name
      const configPath = await createTempConfigFile(
        JSON.stringify(
          workshopBookingApp({ 'sovrium.forms.notYetOpen': 'Les inscriptions ouvrent en mars' })
        ),
        'json'
      )

      // WHEN: the author validates it
      const { exitCode, stdout, stderr } = await captureCliCommand('validate', [
        configPath,
      ]).finally(() => cleanupTempConfigFile(configPath))
      const output = `${stdout}\n${stderr}`

      // THEN: it is refused
      expect(exitCode, output).not.toBe(0)

      // AND: the refusal names the language, the old key and the new one, and
      // asks for the key to be renamed; no notice says the old name is still read
      expect(output).toContain("languages.translations.fr['sovrium.forms.notYetOpen']")
      expect(output).toContain('sovrium.form.notYetOpen')
      expect(output).toContain('Rename the key')
      expect(output).not.toContain('still read')

      // AND (control): the override renamed validates, with no word about a rename
      const renamedPath = await createTempConfigFile(
        JSON.stringify(
          workshopBookingApp({ 'sovrium.form.notYetOpen': 'Les inscriptions ouvrent en mars' })
        ),
        'json'
      )
      const renamed = await captureCliCommand('validate', [renamedPath]).finally(() =>
        cleanupTempConfigFile(renamedPath)
      )
      expect(renamed.exitCode, `${renamed.stdout}\n${renamed.stderr}`).toBe(0)
      expect(renamed.stderr).not.toContain('renamed')
    }
  )

  test(
    'APP-FORMS-MESSAGES-009: on a French form the server refuses a ranking that does not rank each option once, a grid naming a row it does not list, and a required grid with a row unanswered, each in French by its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a French workshop survey ranking three themes and grading two sessions
      await startServerWithSchema(avisApp)
      const send = async (data: Record<string, unknown>) => {
        const answer = await request.post(
          '/api/forms/avis-atelier/submissions?surface=embed&lang=fr-FR',
          { data: { email: 'claire.dubois@example.org', ...data } }
        )
        expect(answer.status()).toBe(400)
        return ((await answer.json()) as MessageBody).fieldErrors
      }

      // WHEN: a ranking leaving a theme out is posted
      // THEN: it is refused in French, by its label
      expect(await send({ themes: ['cuisson'], seances: { matin: 'bien', soir: 'bien' } })).toEqual(
        [
          {
            name: 'themes',
            message: 'Le champ Vos thèmes préférés doit classer chaque option une seule fois',
          },
        ]
      )

      // WHEN: a grid naming a row it does not list is posted
      // THEN: it is refused in French, by its label
      expect(await send({ seances: { matin: 'bien', apres_midi: 'bien' } })).toEqual([
        {
          name: 'seances',
          message: 'Le champ Les séances n’accepte que les lignes et les colonnes qu’il propose',
        },
      ])

      // WHEN: the required grid leaves a row unanswered
      // THEN: it is refused in French, by its label
      expect(await send({ seances: { matin: 'bien' } })).toEqual([
        { name: 'seances', message: 'Le champ Les séances attend une réponse à chaque ligne' },
      ])
    }
  )
})
