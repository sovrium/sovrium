/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for Lists and Underline in a Form's Text
 *
 * User Story: US-FORMS-TEXT-FORMATTING (DEC-1525)
 *
 * A form's description, a step's description, a question's help text and the
 * welcome's description draw bulleted and numbered lists and `++underline++`
 * beside the inline markdown they take (APP-FORMS-206). A recalled answer stays text,
 * and the page's meta description keeps no markup.
 */

test.use({ serverMode: 'inprocess' })

// ── A consulate's visa appointment ───────────────────────────────────────────

const appointmentsTable = {
  id: 1,
  name: 'appointments',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'passport_number', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const VISA_INTRO_EN = [
  'Bring these to your appointment:',
  '- your **passport**',
  '- two photos',
  '- the [fee receipt](/fees)',
  '',
  'Then:',
  '3. arrive ++fifteen minutes early++',
  '4. wait for your number',
].join('\n')

const VISA_INTRO_FR = [
  'Apportez à votre rendez-vous :',
  '- votre **passeport**',
  '- deux photos',
  '- le [reçu des frais](/fees)',
].join('\n')

/** The consulate's app: a visa appointment, the same in steps, and one opening on a welcome. */
const consulateApp = {
  name: 'consulate-visas',
  tables: [appointmentsTable],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { 'visa.intro': VISA_INTRO_EN },
      fr: { 'visa.intro': VISA_INTRO_FR },
    },
  },
  forms: [
    {
      id: 1,
      name: 'visa-appointment',
      title: 'Book a visa appointment',
      description: '$t:visa.intro',
      submitTo: { table: 'appointments' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        {
          kind: 'table-field' as const,
          column: 'passport_number',
          label: 'Passport number',
          helpText: 'Where to find it:\n- the photo page\n- under your name',
        },
        {
          kind: 'standalone' as const,
          name: 'nickname',
          inputType: 'short-text' as const,
          label: 'How should we call you?',
        },
        {
          kind: 'standalone' as const,
          name: 'desk',
          inputType: 'short-text' as const,
          label: 'Preferred desk',
          helpText: 'We will greet you as {{nickname}} at the desk.',
        },
      ],
      display: { submitLabel: 'Book my appointment' },
    },
    {
      id: 2,
      name: 'visa-steps',
      title: 'Book a visa appointment, step by step',
      submitTo: { table: 'appointments' },
      layout: 'multi-step' as const,
      steps: [
        {
          id: 'you',
          title: 'You',
          description: 'Have ready:\n1. your passport\n2. your email address',
          fields: ['email'],
        },
        { id: 'passport', title: 'Passport', fields: ['passport_number'] },
      ],
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'passport_number', label: 'Passport number' },
      ],
    },
    {
      id: 3,
      name: 'visa-welcome',
      title: 'Visa appointments',
      submitTo: { table: 'appointments' },
      display: {
        welcome: {
          title: 'Before you book',
          description: 'You will need:\n- a passport valid ++six months++\n- a fee receipt',
          startLabel: 'Start booking',
        },
      },
      fields: [{ kind: 'table-field' as const, column: 'email', label: 'Email', required: true }],
    },
    {
      id: 4,
      name: 'visa-escapes',
      title: 'Written as is',
      description: '\\- this line is not a list\nOpen \\+\\+ hours \\+\\+ apply',
      submitTo: { table: 'appointments' },
      fields: [{ kind: 'table-field' as const, column: 'email', label: 'Email', required: true }],
    },
  ],
}

/**
 * The consulate's document upload, an app of its own: its section's
 * description is the only text of the app drawing a list, so the list styles
 * must be loaded for that text alone.
 */
const consulateDocumentsApp = {
  name: 'consulate-documents',
  tables: [appointmentsTable],
  forms: [
    {
      id: 1,
      name: 'visa-documents',
      title: 'Send your documents',
      submitTo: { table: 'appointments' },
      fields: [
        {
          kind: 'section' as const,
          heading: 'Your passport',
          description:
            'Scan these pages:\n- the photo page\n- the last visa you held\n\nThen:\n1. save the scan as a PDF\n2. upload it below',
        },
        { kind: 'table-field' as const, column: 'passport_number', label: 'Passport number' },
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
      ],
    },
  ],
}

/** The weight and underline offset of an element of the form's description. */
async function underlineStyleIn(page: Page, selector: string) {
  return page.locator(`main .form-description ${selector}`).evaluate((element) => {
    const style = getComputedStyle(element)
    return { weight: Number(style.fontWeight), offset: style.textUnderlineOffset }
  })
}

/** How each list of a container draws its items' markers, list by list. */
async function markersIn(page: Page, container: string) {
  return page
    .locator(container)
    .locator('ul, ol')
    .evaluateAll((lists) =>
      lists.map((list) => ({
        kind: list.tagName.toLowerCase(),
        marker: getComputedStyle(list).listStyleType,
        items: Array.from(list.querySelectorAll('li')).map((item) => ({
          text: (item.textContent ?? '').trim(),
          display: getComputedStyle(item).display,
        })),
      }))
    )
}

/** The items of the lists of a container, as text, list by list. */
async function listsIn(page: Page, container: string) {
  return page
    .locator(container)
    .locator('ul, ol')
    .evaluateAll((lists) =>
      lists.map((list) => ({
        kind: list.tagName.toLowerCase(),
        start: list.getAttribute('start'),
        items: Array.from(list.querySelectorAll('li')).map((item) =>
          (item.textContent ?? '').trim()
        ),
      }))
    )
}

test.describe("US-FORMS-TEXT-FORMATTING: lists and underline in a form's text", () => {
  test(
    "APP-FORMS-TEXT-001: a form's description draws a bulleted list, a numbered list starting at its first number and an underlined phrase, while the meta description keeps no markup",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the consulate's visa appointment, its description listing what to bring
      await startServerWithSchema(consulateApp)

      // WHEN: an applicant opens it
      await page.goto('/forms/visa-appointment')

      // THEN: the description draws a bulleted list of three items, then a
      // numbered list starting at 3
      expect(await listsIn(page, 'main .form-description')).toEqual([
        { kind: 'ul', start: null, items: ['your passport', 'two photos', 'the fee receipt'] },
        {
          kind: 'ol',
          start: '3',
          items: ['arrive fifteen minutes early', 'wait for your number'],
        },
      ])

      // AND: each list is read as a list, its items keep their own markup
      const bring = page.getByRole('list').first()
      await expect(bring.getByRole('listitem')).toHaveCount(3)
      await expect(bring.locator('strong')).toHaveText('passport')
      await expect(bring.getByRole('link', { name: 'fee receipt' })).toHaveAttribute(
        'href',
        '/fees'
      )

      // AND: the phrase between ++ is underlined, and no ++ is left on the page
      await expect(page.locator('main u')).toHaveText('fifteen minutes early')
      await expect(page.locator('main')).not.toContainText('++')

      // AND: the page's meta description keeps the text without markup
      const meta = (await page.locator('meta[name="description"]').getAttribute('content')) ?? ''
      expect(meta).toContain('your passport')
      expect(meta).toContain('fifteen minutes early')
      expect(meta).not.toContain('++')
      expect(meta).not.toContain('**')
      expect(meta).not.toMatch(/(^|\s)- /)
    }
  )

  test(
    "APP-FORMS-TEXT-002: a help text holding a list is drawn as a list and is still the field's accessible description, and a step's description and the welcome's description draw their lists",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the consulate's forms
      await startServerWithSchema(consulateApp)

      // WHEN: an applicant opens the visa appointment
      await page.goto('/forms/visa-appointment')

      // THEN: the passport number's help text draws a list of two items
      const passport = page.getByLabel('Passport number')
      const helpId = (await passport.getAttribute('aria-describedby')) ?? ''
      expect(helpId).not.toBe('')
      const help = page.locator(`[id="${helpId.split(' ')[0]}"]`)
      await expect(help.getByRole('listitem')).toHaveText(['the photo page', 'under your name'])

      // AND: the field is still described by its help text, items included
      await expect(passport).toHaveAccessibleDescription(
        /Where to find it:.*the photo page.*under your name/
      )

      // WHEN: she opens the same booking in steps
      await page.goto('/forms/visa-steps')

      // THEN: the first step's description draws a numbered list
      expect(await listsIn(page, 'main')).toEqual([
        { kind: 'ol', start: null, items: ['your passport', 'your email address'] },
      ])

      // WHEN: she opens the booking that starts on a welcome
      await page.goto('/forms/visa-welcome')

      // THEN: the welcome's description draws a bulleted list, one item underlined
      expect(await listsIn(page, 'main')).toEqual([
        { kind: 'ul', start: null, items: ['a passport valid six months', 'a fee receipt'] },
      ])
      await expect(page.locator('main u')).toHaveText('six months')
    }
  )

  test(
    'APP-FORMS-TEXT-003: escaped characters stay as written, and an answer recalled into a help text that holds ++loud++ or starts with - is shown as typed, creating no element',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the consulate's forms, one of them written with escaped characters
      await startServerWithSchema(consulateApp)

      // WHEN: an applicant opens the form written as is
      await page.goto('/forms/visa-escapes')

      // THEN: the escaped dash and plus signs are printed, and no list or underline is drawn
      await expect(page.locator('main')).toContainText('- this line is not a list')
      await expect(page.locator('main')).toContainText('Open ++ hours ++ apply')
      await expect(page.locator('main').locator('ul, ol, li, u')).toHaveCount(0)

      // GIVEN (control): the visa appointment draws its own lists
      await page.goto('/forms/visa-appointment')
      await expect(page.locator('main u')).toHaveCount(1)

      // WHEN: the applicant types a nickname written as markup
      await page.getByLabel('How should we call you?').fill('- ++loud++ Sam')

      // THEN: the desk's help text shows the nickname as typed
      const deskHelpId =
        (await page.getByLabel('Preferred desk').getAttribute('aria-describedby')) ?? ''
      const deskHelp = page.locator(`[id="${deskHelpId.split(' ')[0]}"]`)
      await expect(deskHelp).toContainText('We will greet you as - ++loud++ Sam at the desk.')

      // AND: the typed characters created no list and no underline
      await expect(deskHelp.locator('ul, ol, li, u')).toHaveCount(0)
      await expect(page.locator('main u')).toHaveCount(1)
    }
  )

  test(
    "APP-FORMS-TEXT-004: a description written as a $t: key draws its list in the page's language, and without JavaScript the lists and the underline are the same",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the consulate's forms, the visa appointment described in English and French
      await startServerWithSchema(consulateApp)

      // WHEN: a French applicant opens the visa appointment
      await page.goto('/forms/visa-appointment?lang=fr')

      // THEN: the French description draws its own list
      expect(await listsIn(page, 'main .form-description')).toEqual([
        {
          kind: 'ul',
          start: null,
          items: ['votre passeport', 'deux photos', 'le reçu des frais'],
        },
      ])

      // WHEN: an applicant whose browser runs no script opens the English form
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/visa-appointment')

      // THEN: the same lists and the same underline are drawn
      expect(await listsIn(still, 'main .form-description')).toEqual([
        { kind: 'ul', start: null, items: ['your passport', 'two photos', 'the fee receipt'] },
        {
          kind: 'ol',
          start: '3',
          items: ['arrive fifteen minutes early', 'wait for your number'],
        },
      ])
      await expect(still.locator('main u')).toHaveText('fifteen minutes early')
      await noScript.close()
    }
  )

  test(
    "APP-FORMS-TEXT-005: a section's description draws a bulleted list whose items show their bullet markers, and a numbered list whose items show their numbers",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the consulate's document upload, its passport section telling
      // which pages to scan and what to do next, the only list of its app
      await startServerWithSchema(consulateDocumentsApp)

      // WHEN: an applicant opens it
      await page.goto('/forms/visa-documents')

      // THEN: the section's description draws a bulleted list and a numbered
      // list, each item a list item that shows its marker
      expect(await markersIn(page, 'main form')).toEqual([
        {
          kind: 'ul',
          marker: 'disc',
          items: [
            { text: 'the photo page', display: 'list-item' },
            { text: 'the last visa you held', display: 'list-item' },
          ],
        },
        {
          kind: 'ol',
          marker: 'decimal',
          items: [
            { text: 'save the scan as a PDF', display: 'list-item' },
            { text: 'upload it below', display: 'list-item' },
          ],
        },
      ])

      // AND: no dash or plus written by the author is left on the page
      await expect(page.locator('main form')).not.toContainText('- the photo page')
      await expect(page.getByRole('heading', { name: 'Your passport' })).toBeVisible()
    }
  )

  test(
    "APP-FORMS-TEXT-006: a link in a form's description is told apart from an underlined phrase without colour: the link is heavier and underlined further below the text than the phrase",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the visa appointment, whose description holds the link « fee
      // receipt » and the underlined phrase « fifteen minutes early »
      await startServerWithSchema(consulateApp)

      // WHEN: an applicant opens it
      await page.goto('/forms/visa-appointment')
      const styleOf = (selector: string) =>
        page.locator(`main .form-description ${selector}`).evaluate((element) => {
          const style = getComputedStyle(element)
          return {
            weight: Number(style.fontWeight),
            line: style.textDecorationLine,
            offset: style.textUnderlineOffset,
          }
        })
      const link = await styleOf('a')
      const underlined = await styleOf('u')
      const text = await page
        .locator('main .form-description li')
        .nth(1)
        .evaluate((element) => Number(getComputedStyle(element).fontWeight))

      // THEN: both are underlined
      expect(link.line).toContain('underline')
      expect(underlined.line).toContain('underline')

      // AND: the link is medium weight and heavier than the phrase, which keeps
      // the weight of the text around it
      expect(link.weight).toBe(500)
      expect(underlined.weight).toBe(text)
      expect(link.weight).toBeGreaterThan(underlined.weight)

      // AND: the link's underline sits 4 pixels below the text, the phrase's at
      // the browser's default offset
      expect(link.offset).toBe('4px')
      expect(underlined.offset).toBe('auto')
    }
  )

  // @regression — the file's one regression
  test(
    "APP-FORMS-TEXT-REGRESSION: a visitor reads a form's instructions as lists, in two languages",
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // Boot 1 of 2: the consulate's forms (steps 001 to 004, 006)
      await startServerWithSchema(consulateApp)

      await test.step("APP-FORMS-TEXT-001: the description's lists and underline", async () => {
        await page.goto('/forms/visa-appointment')
        expect(await listsIn(page, 'main .form-description')).toEqual([
          { kind: 'ul', start: null, items: ['your passport', 'two photos', 'the fee receipt'] },
          {
            kind: 'ol',
            start: '3',
            items: ['arrive fifteen minutes early', 'wait for your number'],
          },
        ])
        await expect(page.locator('main u')).toHaveText('fifteen minutes early')
      })

      await test.step('APP-FORMS-TEXT-006: a link is told apart from an underlined phrase without colour', async () => {
        expect(await underlineStyleIn(page, 'a')).toEqual({ weight: 500, offset: '4px' })
        expect((await underlineStyleIn(page, 'u')).offset).toBe('auto')
        expect((await underlineStyleIn(page, 'u')).weight).toBeLessThan(500)
      })

      await test.step('APP-FORMS-TEXT-003: a recalled answer stays text', async () => {
        await page.getByLabel('How should we call you?').fill('++loud++')
        await expect(page.locator('main u')).toHaveCount(1)
      })

      await test.step('APP-FORMS-TEXT-002: a step description draws its list', async () => {
        await page.goto('/forms/visa-steps')
        expect(await listsIn(page, 'main')).toEqual([
          { kind: 'ol', start: null, items: ['your passport', 'your email address'] },
        ])
      })

      await test.step('APP-FORMS-TEXT-004: the French description draws its list', async () => {
        await page.goto('/forms/visa-appointment?lang=fr')
        expect((await listsIn(page, 'main .form-description'))[0]?.items).toEqual([
          'votre passeport',
          'deux photos',
          'le reçu des frais',
        ])
      })

      // Boot 2 of 2: the consulate's document upload (step 005)
      await test.step("APP-FORMS-TEXT-005: a section's description shows its list markers", async () => {
        await startServerWithSchema(consulateDocumentsApp)
        await page.goto('/forms/visa-documents')
        expect(
          (await markersIn(page, 'main form')).map((list) => [list.kind, list.marker])
        ).toEqual([
          ['ul', 'disc'],
          ['ol', 'decimal'],
        ])
      })
    }
  )
})
